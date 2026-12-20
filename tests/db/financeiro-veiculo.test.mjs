import test from 'node:test';
import assert from 'node:assert/strict';
import {preparar,autenticar,consultar,id} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';

const acesso='select public.rp_entrar_conta()';
const consulta='select public.rp_financeiro_veiculo($1,$2,$3::jsonb) as p';
const financeiro=q=>async(loja='1',acao='listar',dados={})=>(await q(consulta,[loja,acao,JSON.stringify(dados)]))[0].p;
const negado={code:'PT403'},ausente={code:'PT404'},invalido={code:'PT422'},conflito={code:'PT409'};

test('F3-H03 · títulos por loja, histórico, permissão, rateio e resultado após corrigir custo',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const claims=await autenticar(db,4),g=consultar(db,claims),fin=financeiro(g);
  const b=consultar(db,await autenticar(db,2)),v=consultar(db,await autenticar(db,3));
  const custos=async(acao='listar',d={})=>(await g('select public.rp_custos_conta($1,$2,$3::jsonb) as p',
    ['1',acao,JSON.stringify(d)]))[0].p;
  await assert.rejects(fin(),{code:'PT401'});
  for(const q of [g,b,v]) await q(acesso);
  for(const role of ['anon','service_role'])
    await assert.rejects(financeiro(consultar(db,claims,role))(),{code:'42501'});
  for(const acao of ['listar','preco','ratear']){
    await assert.rejects(financeiro(v)('1',acao,{gestor:true}),negado);
    await assert.rejects(financeiro(b)('1',acao),ausente);
  }
  await db.exec('update app_private.usuario_revenda set gerencia_custos=true where usuario_id=3 and revenda_id=1');
  await assert.rejects(financeiro(v)(),negado);
  await db.exec('update app_private.usuario_revenda set gerencia_custos=false where usuario_id=3 and revenda_id=1');
  for(const tabela of ['pedidos_veiculo','rateios_veiculo'])
    await assert.rejects(g('select * from app_private.'+tabela),{code:'42501'});
  await assert.rejects(fin('1','indevida'),invalido);
  const entrada={modalidade:'Compra',tipo:'Carro',km:123,anoModelo:'2026',anoFabricacao:'2025',
    marca:'Auriva',modelo:'Lume',versaoModelo:'Essencial 1.0',cor:'Azul',compra:5000000,venda:6000000,
    canal:'Showroom',semFipe:false,zeroKm:false,autopropelido:false,serie:'',motor:'',opcionais:'',detalhes:{}};
  const incluir=async(chave,placa,chassi)=>{
    const [r]=await g("select public.rp_estoque('1','entrar',$1::jsonb) as p",
      [JSON.stringify({...entrada,chave:id(chave),placa,chassi})]);
    return r.p.veiculos.find(c=>c.placa===placa);
  };
  const a=await incluir(600,'ABC1D23','1M8GDM9AXKP042788');
  const outro=await incluir(601,'DEF4G56','1M8GDM9A1KP042789');
  const preco={chave:id(602),id:a.id,versao:a.versao,venda:6050000,motivo:'Conferência da gestão'};
  await t.test('alterar preço requer versão, motivo e ciclo ativo da loja, sem efeito financeiro',async()=>{
    await assert.rejects(fin('1','preco',{...preco,versao:0}),{...invalido,detail:'versao'});
    await assert.rejects(fin('1','preco',{...preco,venda:-1}),{...invalido,detail:'venda'});
    await assert.rejects(fin('1','preco',{...preco,motivo:' '}),invalido);
    await assert.rejects(financeiro(b)('2','preco',preco),ausente);
    const atualizado=await fin('1','preco',preco);
    assert.equal(atualizado.precos.length,1);
    assert.equal(atualizado.precos[0].anterior,6000000);
    assert.equal(atualizado.precos[0].venda,6050000);
    assert.deepEqual(await fin('1','preco',preco),atualizado);
    await assert.rejects(fin('1','preco',{...preco,chave:id(603)}),conflito);
    await assert.rejects(fin('1','preco',{...preco,venda:6000000}),conflito);
    assert.deepEqual((await custos()).itens,[]);
  });
  const fornecedor={tipo:'Fornecedor',nome:'Oficina de teste',documento:'00000000007102',
    detalhes:{tipoFornecedor:'Preparação de veículos'}};
  const pessoa=async(acao,dados)=>g("select public.rp_pessoas('1',$1,$2::jsonb)",[acao,JSON.stringify(dados)]);
  await pessoa('salvar',fornecedor);
  const [oficina]=(await fin()).fornecedores;
  assert.deepEqual(Object.keys(oficina).sort(),['id','nome']);
  const rateio={chave:id(604),descricao:'Preparação dos veículos',categoria:'preparacao',total:10001,
    competencia:'2026-12',vencimento:'2026-12-28',fornecedor:oficina.id,
    parcelas:[{id:a.id,valor:6001,cobrado:7500,receber:true},{id:outro.id,valor:4000,cobrado:0,receber:false}]};
  const gravar=(mudancas={})=>fin('1','ratear',{...rateio,...mudancas});
  await t.test('recusas são atômicas, inclusive ciclo de outra loja, divisão e fornecedor suspenso',async()=>{
    await assert.rejects(financeiro(b)('2','ratear',{...rateio,fornecedor:null}),ausente);
    const bloquear=(versao,bloqueado)=>g("select public.rp_estoque('1','bloquear',$1::jsonb)",
      [JSON.stringify({id:outro.id,versao,bloqueado,motivo:'Teste de indisponibilidade para rateio'})]);
    await bloquear(outro.versao,true);
    await assert.rejects(gravar(),ausente);
    await assert.rejects(fin('1','preco',{...preco,chave:id(605),id:outro.id,versao:outro.versao+1}),ausente);
    await bloquear(outro.versao+1,false);
    await assert.rejects(gravar({total:10000}),invalido);
    await assert.rejects(gravar({parcelas:[]}),invalido);
    await assert.rejects(gravar({parcelas:[rateio.parcelas[0],{...rateio.parcelas[1],id:a.id}]}),invalido);
    await assert.rejects(gravar({parcelas:[rateio.parcelas[0],{...rateio.parcelas[1],receber:true}]}),invalido);
    await pessoa('situacao',{id:oficina.id,ativo:false});
    await assert.rejects(gravar(),ausente);
    assert.deepEqual((await fin()).fornecedores,[]);
    await pessoa('situacao',{id:oficina.id,ativo:true});
    assert.deepEqual((await custos()).itens,[]);
    assert.deepEqual((await fin()).lancamentos,[]);
  });
  const r=await gravar();
  const [titulo]=(await custos()).itens;
  await t.test('RP-014 · repetir não duplica uma despesa nem o recebível do primeiro veículo',async()=>{
    assert.deepEqual(await gravar(),r);
    await assert.rejects(gravar({descricao:'Alteração do mesmo pedido'}),conflito);
    assert.equal((await custos()).itens.length,1);
    assert.equal(titulo.valor,10001);
    assert.equal(r.lancamentos.length,2);
    for(const parcela of rateio.parcelas){
      const item=r.lancamentos.find(p=>p.id===parcela.id);
      assert.equal(item.custo,titulo.id);
      assert.equal(item.valor,parcela.valor);
      assert.equal(item.cobrado,parcela.cobrado);
      assert.equal(!!item.recebivel,parcela.receber);
    }
    assert.deepEqual((await financeiro(b)('2')).lancamentos,[]);
    assert.deepEqual((await financeiro(b)('2')).precos,[]);
  });
  await t.test('F1 reflete edição proporcional, baixa, estorno e exclusão lógica sem resíduos',async()=>{
    const dados={...titulo,valor:10000,motivo:'Ajuste da nota'};
    await assert.rejects(custos('editar',{...dados,veiculo:'Outro veículo'}),conflito);
    await custos('editar',dados);
    const ajustado=await fin();
    assert.equal(ajustado.lancamentos.find(p=>p.id===a.id).valor,6000);
    assert.equal(ajustado.lancamentos.find(p=>p.id===outro.id).valor,4000);
    await custos('pagar',{id:titulo.id,versao:2,pagamento:'2026-12-29'});
    assert.ok((await fin()).lancamentos.every(p=>p.pagamento==='2026-12-29'));
    await custos('estornar',{id:titulo.id,versao:3,motivo:'Correção de baixa'});
    assert.ok((await fin()).lancamentos.every(p=>p.pagamento===null));
    await custos('excluir',{id:titulo.id,versao:4,motivo:'Nota cancelada'});
    assert.deepEqual((await fin()).lancamentos,[]);
    assert.deepEqual((await gravar()).lancamentos,[]);
    assert.deepEqual((await custos()).itens,[]);
  });
  await db.exec('update app_private.usuario_revenda set gerencia_custos=false where usuario_id=4 and revenda_id=1');
  await assert.rejects(fin(),negado);
  await db.exec('update app_private.usuario_revenda set gerencia_custos=true where usuario_id=4 and revenda_id=1');
  await g('select public.rp_revogar($1)',[claims.session_id]);
  await assert.rejects(fin(),{code:'PT401'});
});
