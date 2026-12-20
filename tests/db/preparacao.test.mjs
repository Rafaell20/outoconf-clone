import test from 'node:test';
import assert from 'node:assert/strict';
import {autenticar,consultar,preparar,id} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {consultarPlaca} from '../../apps/painel/lib/entrada.ts';

const rpc='select public.rp_preparacao($1,$2,$3::jsonb) as p';
const foto='data:image/jpeg;base64,'+Buffer.from([255,216,255,...Array(38).fill(0),255,217]).toString('base64');
const invalido={code:'PT422'},conflito={code:'PT409'},ausente={code:'PT404'};
test('F4 · da avaliação à vistoria e ao custo efetivo',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const g=consultar(db,await autenticar(db,4)),b=consultar(db,await autenticar(db,2)),v=consultar(db,await autenticar(db,3));
  for(const q of [g,b,v])await q('select public.rp_entrar_conta()');
  const pessoa=async(tipo,documento)=>g("select public.rp_pessoas('1','salvar',$1::jsonb)",
    [JSON.stringify({tipo,documento,nome:tipo+' Teste',telefone:'',email:'',nascimento:null,
      detalhes:tipo==='PF'?{}:{tipoFornecedor:'Financeiras',tabela:'Piloto'}})]);
  await pessoa('PF','97000001410');await pessoa('Fornecedor','77000014000130');
  const api=async(acao,dados={},q=g,loja='1')=>(await q(rpc,[loja,acao,JSON.stringify(dados)]))[0].p;
  let painel=await api('listar'),atual;
  const dados=()=>({id:id(88),versao:atual?.versao??0});
  async function executar(acao,d={}){
    painel=await api(acao,{...dados(),...d});
    atual=painel.atual;
  }
  const veiculo={...consultarPlaca('RPT1A23'),modalidade:'Compra',canal:'Showroom',semFipe:false,
    zeroKm:false,autopropelido:false,serie:'',motor:'',detalhes:{},opcionais:'',compra:5000000,venda:6000000};
  const laudo={cliente:painel.clientes[0].id,etapa:4,estado:'Risco no para-choque',fotos:[foto],
    pericia:'',documentacao:'Conferida',previsoes:[{descricao:'Pintura',valor:100000}],referencia:6000000};
  const fornecedor=painel.fornecedores[0].id;
  await t.test('Acesso exige perfil, loja e sessão ativos',async()=>{
    for(const acao of ['listar','salvar','aprovar','consultar','finalizar']){
      await assert.rejects(api(acao,{},v),{code:'PT403'});
      await assert.rejects(api(acao,{},b),ausente);
    }
    await assert.rejects(g('select * from app_private.avaliacoes'),{code:'42501'});
    await assert.rejects(consultar(db,await autenticar(db,4),'anon')(rpc,['1','listar','{}']),{code:'42501'});
  });
  await executar('salvar',{veiculo,laudo});
  await t.test('QA-AVL-02 · retomar e impedir aceite com perícia incompleta',async()=>{
    const retomada=(await api('abrir',{id:atual.id})).atual;
    assert.equal(retomada.laudo.etapa,4);assert.equal(retomada.laudo.fotos[0],foto);
    await assert.rejects(executar('solicitar'),{code:'PT422',detail:'pericia'});
    await assert.rejects(executar('aprovar'),conflito);
    await assert.rejects(api('abrir',{id:atual.id},b,'2'),ausente);
    await assert.rejects(executar('salvar',{veiculo,laudo,versao:0}),conflito);
  });
  await executar('salvar',{veiculo,laudo:{...laudo,pericia:'Estrutura íntegra',etapa:9}});
  await executar('solicitar');
  await executar('aprovar');
  const ciclo=atual.ciclo;
  await t.test('QA-AVL-01 · aprovação única e previsão sem despesa',async()=>{
    const tentar=alteracao=>api('salvar',{id:id(818),versao:0,veiculo:{...veiculo,...alteracao},laudo});
    for(const [campo,dados] of [['placa',{placa:'ABC'}],['chassi',{chassi:'1M8GDM9A0KP042788'}]])
      await assert.rejects(tentar(dados),{...invalido,detail:campo});
    for(const [campo,dados] of [['placa',{chassi:'1M8GDM9AXKP042788'}],['chassi',{placa:'PRD1A42'}]])
      await assert.rejects(tentar(dados),{...conflito,detail:campo});
    assert.equal((await api('listar')).resumos.length,1);
    assert.ok(ciclo);assert.equal(atual.status,'Aprovada');
    assert.ok(atual.historico.at(-1).autor);assert.ok(atual.historico.at(-1).quando);
    await assert.rejects(executar('aprovar'),conflito);
    assert.equal((await db.query('select * from app_private.ciclos_estoque')).rows.length,1);
    assert.equal((await db.query('select * from app_private.custos')).rows.length,0);
    const contatos=await db.query("select pessoa,ciclo from app_private.contatos where revenda_id=1 and origem='Avaliação'");
    assert.deepEqual(contatos.rows,[{pessoa:laudo.cliente,ciclo}]);
    assert.equal((await api('listar')).atual,null);
  });
  await t.test('RP-017 · conciliação bloqueia nova consulta e cobra uma vez',async()=>{
    const d={protocolo:id(903),tipo:'Histórico',resultado:'Incerta',incerta:true,ativo:true,autorizado:true};
    await assert.rejects(executar('consultar',{...d,autorizado:false}),invalido);
    await executar('consultar',d);
    await assert.rejects(executar('consultar',{...d,protocolo:id(904)}),conflito);
    await executar('conciliar',{protocolo:d.protocolo});
    await assert.rejects(executar('conciliar',{protocolo:d.protocolo}),conflito);
    await assert.rejects(executar('consultar',d),conflito);
    assert.equal(atual.consultas.length,1);
    assert.equal(atual.consultas[0].resultado,'Concluída');
    assert.deepEqual((await db.query('select valor::int from app_private.custos')).rows,[{valor:12}]);
  });
  const recebimento={itens:['Chave cópia','Certificado de garantia','Itens de segurança','Manual'],fotos:[foto],observacao:'Em dia',despachante:'Teste'};
  await t.test('RP-052 · fechar e reabrir preservando autoria',async()=>{
    await assert.rejects(executar('receber',{recebimento:{...recebimento,itens:[]},fechar:true}),invalido);
    await executar('receber',{recebimento,fechar:true});
    assert.ok(atual.recebimento.fechado);
    await executar('reabrir');
    assert.equal(atual.recebimento.fechado,false);
    assert.ok(atual.historico.at(-1).autor);
    await executar('receber',{recebimento,fechar:true});
  });
  const abrirOS=async valor=>executar('ordem',{descricao:'Reparo',responsavel:'Oficina',prazo:'2026-12-27',
    fornecedor,itens:[{descricao:'Pintura',valor}]});
  const vistoria={motivo:'Rever pintura',fotos:[foto]};
  await abrirOS(75025);await abrirOS(44975);
  const [a,b2]=atual.ordens;
  await executar('iniciar',{ordem:a.id});
  await executar('vistoriar',{ordem:a.id,aprovada:false,...vistoria});
  await assert.rejects(executar('finalizar',{ordem:a.id}),conflito);
  await executar('vistoriar',{ordem:a.id,aprovada:true,...vistoria,motivo:'Corrigido'});
  const confirmar={...dados(),ordem:a.id};
  await executar('finalizar',confirmar);
  await t.test('RP-016 e QA-PRE-02 · duas vistorias, um custo após repetir',async()=>{
    await api('finalizar',confirmar);
    assert.equal(atual.ordens.filter(o=>o.status!=='Finalizado').length,1);
    assert.equal(atual.ordens[0].vistorias.length,2);
    assert.equal((await db.query('select 1 from app_private.custos where valor=750.25')).rows.length,1);
  });
  await executar('iniciar',{ordem:b2.id});
  await executar('vistoriar',{ordem:b2.id,aprovada:true,motivo:'Conferido',fotos:[foto]});
  await executar('finalizar',{ordem:b2.id});
  await t.test('QA-PRE-01 · realizado R$ 1.200 vinculado aos dois serviços',async()=>{
    assert.ok(atual.ordens.every(o=>o.status==='Finalizado'));
    assert.equal(atual.ordens.reduce((s,o)=>s+o.realizado,0),120000);
    const [r]=await g("select public.rp_financeiro_veiculo('1','listar','{}') as p");
    assert.equal(r.p.lancamentos.filter(l=>l.id===ciclo&&l.descricao.startsWith('OS ')).reduce((s,l)=>s+l.valor,0),120000);
  });
});
