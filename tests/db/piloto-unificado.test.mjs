import test from 'node:test';
import assert from 'node:assert/strict';
import { preparar, autenticar, consultar, id } from '../apoio/base.mjs';
import { prepararLojas } from '../apoio/lojas.mjs';

const chamada='select public.rp_custos_conta($1,$2,$3::jsonb) as dados';
const criarAntigo='select public.rp_cadastrar_custo($1,$2,$3,$4,$5,$6,$7) as dados';
const pagarAntigo='select public.rp_pagar_custo($1,$2) as item';
const listarAntigo='select public.rp_custos() as dados';
const vincular='select public.rp_entrar_conta() as loja';
const ausente={code:'PT404'}, conflito={code:'PT409'}, semSessao={code:'PT401'}, bloqueado={code:'PT403'};
const invalido=detail=>({code:'PT422',detail});
const exemplo={descricao:'Reparo de teste',categoria:'preparacao',valor:12599,competencia:'2026-12',
  vencimento:'2026-12-30',veiculo:'Carro fictício'};
const pagamento='2026-12-20';
const motivo='Conferência do lançamento';
const custos=q=>async(loja,acao='listar',dados={})=>(await q(chamada,[loja,acao,JSON.stringify(dados)]))[0].dados;

test('F1-H04 e H05 · conta e custos no mesmo vínculo',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const claims=await autenticar(db,4);
  const g=consultar(db,claims), gestor=custos(g);
  const b=consultar(db,await autenticar(db,2)), filial=custos(b);
  const v=consultar(db,await autenticar(db,3)), vendedor=custos(v);
  const trocar=async(loja,destino)=>(await g("select public.rp_conta('trocar',$1::jsonb) as p",
    [JSON.stringify({loja,destino})]))[0].p;
  await assert.rejects(gestor('1'),semSessao);
  assert.equal((await g(vincular))[0].loja,'1');
  assert.equal((await b(vincular))[0].loja,'2');
  assert.equal((await v(vincular))[0].loja,'1');

  await t.test('sem concessão por metadados e sem leitura direta do histórico',async()=>{
    for(const papel of ['anon','service_role']){
      await assert.rejects(custos(consultar(db,claims,papel))('1'),{code:'42501'});
    }
    await assert.rejects(g('select * from app_private.historico_custos'),{code:'42501'});
    await assert.rejects(g('delete from app_private.historico_custos'),{code:'42501'});
    await assert.rejects(g('update app_private.custos set versao=99'),{code:'42501'});
    await assert.rejects(v(listarAntigo),bloqueado);
    for(const acao of ['listar','cadastrar','editar','pagar','estornar','excluir','historico']){
      await assert.rejects(vendedor('1',acao,{gestor:true,gerencia_custos:true}),bloqueado);
      await assert.rejects(filial('1',acao,{}),ausente);
    }
    await assert.rejects(gestor(null),ausente);
    await assert.rejects(gestor('1','outra'),invalido('acao'));
  });

  await t.test('troca na conta invalida aba antiga em todos os comandos SQL',async()=>{
    const dados={...exemplo,chave:id(501)};
    const a=await gestor('1','cadastrar',dados);
    assert.deepEqual(a,{criado:true,item:{id:a.item.id,...exemplo,pagamento:null,versao:1,excluido:false}});
    assert.deepEqual(await gestor('1','cadastrar',dados),{...a,criado:false});
    await assert.rejects(gestor('1','cadastrar',{...dados,valor:1}),conflito);
    assert.equal((await trocar('1','2')).loja,'2');
    assert.equal((await g(vincular))[0].loja,'2');
    assert.deepEqual((await g(listarAntigo))[0].dados,{loja:'2',itens:[]});
    for(const acao of ['listar','cadastrar','editar','pagar','estornar','excluir','historico']){
      await assert.rejects(gestor('1',acao,{...dados,id:a.item.id,versao:1,motivo,pagamento}),ausente);
    }
    for(const acao of ['editar','pagar','estornar','excluir','historico']){
      await assert.rejects(gestor('2',acao,{...dados,id:a.item.id,versao:1,motivo,pagamento}),ausente);
    }
    // Uma versão anterior não envia a loja esperada e não pode gravar após a troca.
    await assert.rejects(g(criarAntigo,[id(512),exemplo.descricao,exemplo.categoria,exemplo.valor,
      exemplo.competencia,exemplo.vencimento,exemplo.veiculo]),{code:'42501'});
    assert.deepEqual((await filial('2')).itens,[]);
    const f=await gestor('2','cadastrar',dados);
    assert.notEqual(f.item.id,a.item.id);
    assert.deepEqual(await filial('2'),{loja:'2',itens:[f.item]});
    const alteracao={id:f.item.id,versao:1,pagamento};
    await filial('2','pagar',alteracao);
    await assert.rejects(gestor('2','pagar',alteracao),conflito);
    const h=await gestor('2','historico',{id:f.item.id});
    assert.deepEqual(h.historico.map(e=>e.autor),['Gestor da filial','Gestor de teste']);
    assert.equal((await trocar('2','1')).loja,'1');
    assert.deepEqual(await gestor('1'),{loja:'1',itens:[a.item]});
    await assert.rejects(gestor('1','historico',{id:f.item.id}),ausente);
  });

  await t.test('validação por campo sem gravar conteúdo inválido',async()=>{
    const antes=await gestor('1');
    for(const [campo,valor] of [['descricao',' '],['categoria','outros'],['valor','100'],['valor',0],
      ['valor',12.5],['valor',100000000000],['vencimento','2026-02-30'],['competencia','2026-13'],
      ['veiculo',''],['chave','invalida']]){
      await assert.rejects(gestor('1','cadastrar',{...exemplo,chave:id(503),[campo]:valor}),invalido(campo));
    }
    assert.deepEqual(await gestor('1'),antes);
  });

  await t.test('versões, repetição e histórico de edição, baixa, estorno e exclusão lógica',async()=>{
    const dados={...exemplo,chave:id(504)};
    const inicial=(await gestor('1','cadastrar',dados)).item;
    const custo=inicial.id;
    const operar=(acao,versao,campos={})=>gestor('1',acao,{id:custo,versao,...campos});
    const repetir=async(acao,versao,campos)=>{
      const resultado=await operar(acao,versao,campos);
      assert.equal(resultado.item.versao,versao+1);
      assert.deepEqual(await operar(acao,versao,campos),resultado);
      return resultado.item;
    };
    const editar={...exemplo,valor:40801,motivo};
    await assert.rejects(operar('editar',1,{...editar,motivo:' '}),invalido('motivo'));
    await assert.rejects(operar('editar',1,{...editar,valor:-5}),invalido('valor'));
    await assert.rejects(operar('editar',undefined,editar),invalido('versao'));
    await assert.rejects(operar('estornar',1,{motivo}),conflito);
    const editado=await repetir('editar',1,editar);
    assert.equal(editado.valor,40801);
    await assert.rejects(operar('editar',1,{...editar,motivo:'Revisão'}),conflito);
    await assert.rejects(operar('pagar',1,{pagamento}),conflito);
    await assert.rejects(operar('pagar',2,{pagamento:'2026-02-30'}),invalido('pagamento'));
    const pago=await repetir('pagar',2,{pagamento});
    assert.equal(pago.pagamento,pagamento);
    await assert.rejects(operar('editar',3,editar),conflito);
    await assert.rejects(operar('excluir',3,{motivo}),conflito);
    await assert.rejects(operar('pagar',3,{pagamento}),conflito);
    await assert.rejects(operar('estornar',3),invalido('motivo'));
    const estornado=await repetir('estornar',3,{motivo});
    assert.equal(estornado.pagamento,null);
    await assert.rejects(operar('pagar',2,{pagamento}),conflito);
    await assert.rejects(g(pagarAntigo,[custo,pagamento]),conflito);
    await assert.rejects(operar('excluir',4,{motivo:'x'.repeat(301)}),invalido('motivo'));
    const excluido=await repetir('excluir',4,{motivo});
    assert.equal(excluido.excluido,true);
    assert.ok(!(await gestor('1')).itens.some(c=>c.id===custo));
    assert.ok(!(await g(listarAntigo))[0].dados.itens.some(c=>c.id===custo));
    await assert.rejects(g(pagarAntigo,[custo,pagamento]),ausente);
    await assert.rejects(operar('pagar',5,{pagamento}),ausente);
    await assert.rejects(gestor('1','cadastrar',dados),conflito);
    const historico=await gestor('1','historico',{id:custo});
    assert.equal(historico.loja,'1');
    assert.equal(historico.id,custo);
    const eventos=historico.historico.reverse();
    assert.deepEqual(eventos.map(e=>e.acao),['cadastrar','editar','pagar','estornar','excluir']);
    const estados=[null,inicial,editado,pago,estornado,excluido];
    eventos.forEach((e,i)=>{
      assert.equal(e.versao,i+1);
      assert.equal(e.autor,'Gestor de teste');
      assert.ok(Number.isFinite(Date.parse(e.quando)));
      assert.ok(e.motivo.trim());
      assert.deepEqual(e.antes,estados[i]);
      assert.deepEqual(e.depois,estados[i+1]);
    });
  });

  await t.test('funções existentes preservam resposta e entram na auditoria',async()=>{
    await assert.rejects(b(`insert into app_private.custos
      (revenda_id,chave,descricao,categoria,valor,competencia,vencimento,veiculo,criado_por)
      values(2,$1,'Autoria inválida','pessoal',1.10,'2026-12','2026-12-30','',4)`,[id(506)]),{code:'42501'});
    const [{dados:{item}}]=await b(criarAntigo,[id(505),exemplo.descricao,exemplo.categoria,exemplo.valor,
      exemplo.competencia,exemplo.vencimento,exemplo.veiculo]);
    assert.deepEqual(item,{id:item.id,...exemplo,pagamento:null});
    await assert.rejects(b(`update app_private.custos set pagamento=$1,pago_por=4,pago_em=clock_timestamp()
      where revenda_id=2 and id=$2`,[pagamento,item.id]),{code:'42501'});
    for(let i=0;i<2;i++)assert.deepEqual((await b(pagarAntigo,[item.id,pagamento]))[0].item,{...item,pagamento});
    const {historico}=await filial('2','historico',{id:item.id});
    assert.deepEqual(historico.map(e=>e.acao),['pagar','cadastrar']);
    assert.equal(historico[0].depois.pagamento,pagamento);
    assert.equal(historico[0].autor,'Gestor da filial');
  });

  await t.test('revalidar direito financeiro e revogação a cada chamada',async()=>{
    await db.exec('update app_private.usuario_revenda set gerencia_custos=false where revenda_id=1 and usuario_id=4');
    await assert.rejects(gestor('1'),bloqueado);
    await assert.rejects(g(listarAntigo),bloqueado);
    await g('select public.rp_revogar($1)',[claims.session_id]);
    await assert.rejects(gestor('1'),semSessao);
    await assert.rejects(g(listarAntigo),semSessao);
    await assert.rejects(g("select public.rp_conta('painel','{}')"),semSessao);
  });
});
