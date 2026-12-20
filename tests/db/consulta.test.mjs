import test from 'node:test';
import assert from 'node:assert/strict';
import {autenticar,consultar,preparar,id} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {consultarPlaca} from '../../apps/painel/lib/entrada.ts';

const veiculo={...consultarPlaca('RPT1A23'),modalidade:'Compra',canal:'Showroom',zeroKm:false,
  autopropelido:false,serie:'',motor:'',detalhes:{},opcionais:'',compra:5000000,venda:6000000};
const laudo={etapa:9,estado:'Bom',fotos:[],pericia:'Conferida',documentacao:'Conferida',
  previsoes:[],referencia:6000000};
const invalido={code:'PT422'},conflito={code:'PT409'},negado={code:'PT403'};
const consulta={autorizado:true,ativo:true,tipo:'Histórico',resultado:'Concluída',protocolo:id(902)};

test('F4-H01 · autorização, consulta antes da compra e reconciliação independente do título',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const claims=await autenticar(db,4),g=consultar(db,claims);
  const b=consultar(db,await autenticar(db,2)),v=consultar(db,await autenticar(db,3));
  for(const q of [g,b,v])await q('select public.rp_entrar_conta()');
  const api=async(acao,dados,q=g,loja='1')=>(await q('select public.rp_preparacao($1,$2,$3::jsonb) as p',
    [loja,acao,JSON.stringify(dados)]))[0].p;
  const alvo=id(499),outro=id(500);
  let atual;
  const executar=async(acao,d={})=>{
    const p=await api(acao,{id:alvo,versao:atual?.versao??0,...d});
    atual=p.atual;
  };
  const custos=async()=>(await db.query('select id,chave,valor::int from app_private.custos where revenda_id=1')).rows;
  await t.test('permissão de gestão financeira e perfil Revenda são necessários em conjunto',async()=>{
    await db.exec('update app_private.usuario_revenda set gerencia_custos=(usuario_id=3) where revenda_id=1 and usuario_id in(3,4)');
    for(const q of [g,v])await assert.rejects(api('listar',{},q),negado);
    await db.exec('update app_private.usuario_revenda set gerencia_custos=(usuario_id=4) where revenda_id=1 and usuario_id in(3,4)');
    await assert.rejects(g("select app_private.consultar_avaliacao(1,4,$1,'consultar','{}')",[alvo]),{code:'42501'});
  });

  // Uma chave antiga não pode converter uma avaliação nova em uma passagem encerrada.
  await g("select public.rp_estoque('1','entrar',$1::jsonb)",[JSON.stringify({...veiculo,chave:alvo})]);
  await db.query('update app_private.ciclos_estoque set encerrado_em=now() where revenda_id=1 and chave=$1',[alvo]);
  await executar('salvar',{veiculo,laudo});
  await api('salvar',{id:outro,versao:0,veiculo,laudo});
  await api('salvar',{id:outro,versao:0,veiculo,laudo},b,'2');
  await t.test('RP-017 · exigir ativação e autorização expressas sem efeitos na recusa',async()=>{
    for(const ajuste of [{ativo:undefined},{autorizado:false},{autorizado:'true'},{ativo:1},
      {incerta:true,resultado:'Concluída'},{resultado:'Incerta'}])
      await assert.rejects(executar('consultar',{...consulta,...ajuste}),invalido);
    assert.deepEqual(await custos(),[]);
    assert.equal((await api('abrir',{id:alvo})).atual.versao,1);
    await executar('consultar',consulta);
    assert.ok(!('pedido' in atual.consultas[0]));
    await assert.rejects(executar('consultar',consulta),conflito);
    await assert.rejects(executar('salvar',{veiculo:{...veiculo,placa:'TST1A23'},laudo}),conflito);
    assert.equal((await custos()).length,1);
    const semDetalhes=await api('listar',{});
    assert.equal(semDetalhes.atual,null);
    assert.doesNotMatch(JSON.stringify(semDetalhes.resumos),/protocolo|consultas|historico|pericia/);
  });

  await t.test('aprovação após devolução usa um novo ciclo e vincula a despesa original uma única vez',async()=>{
    const [titulo]=await custos();
    assert.equal(titulo.valor,12);
    assert.notEqual(titulo.chave,consulta.protocolo);
    await executar('solicitar');
    await assert.rejects(executar('devolver',{motivo:' '}),invalido);
    await executar('devolver',{motivo:'Revisar pintura'});
    assert.equal(atual.historico.at(-1).motivo,'Revisar pintura');
    await executar('salvar',{veiculo,laudo:{...laudo,estado:'Pintura verificada'}});
    await executar('solicitar');
    await executar('aprovar');
    assert.ok(atual?.ciclo);
    assert.deepEqual(atual.historico.map(h=>h.acao),['salvar','consultar','solicitar','devolver','salvar','solicitar','aprovar']);
    assert.ok(atual.historico.every(h=>h.autor==='Gestor de teste'&&h.quando));
    const {rows}=await db.query('select chave from app_private.ciclos_estoque where revenda_id=1 and encerrado_em is null');
    assert.equal(rows.length,1);
    assert.notEqual(rows[0].chave,alvo);
    assert.deepEqual(await custos(),[titulo]);
    const [{p}]=await g("select public.rp_financeiro_veiculo('1','listar','{}') as p");
    assert.equal(p.lancamentos.length,1);
    assert.equal(p.lancamentos[0].id,atual.ciclo);
    assert.equal(p.lancamentos[0].custo,titulo.id);
    assert.equal(p.lancamentos[0].valor,1200);
  });

  await t.test('incerteza acompanha a placa na mesma loja e não permite cobrança duplicada',async()=>{
    const protocolo=id(811);
    await g("select public.rp_custos_conta('1','cadastrar',$1::jsonb)",[JSON.stringify({chave:protocolo,
      competencia:'2026-12',vencimento:'2026-12-31',descricao:'Custo anterior',categoria:'operacional',valor:999,veiculo:''})]);
    await executar('consultar',{...consulta,protocolo,incerta:true,resultado:'Incerta'});
    const repeticao={...consulta,id:outro,versao:1,protocolo:id(812)};
    await assert.rejects(api('consultar',repeticao),conflito);
    const filial=await api('consultar',{...repeticao,protocolo},b,'2');
    assert.equal(filial.atual.consultas.length,1);
    assert.equal((await custos()).length,2);
    await assert.rejects(executar('conciliar',{protocolo:id(812)}),conflito);
    await executar('conciliar',{protocolo});
    assert.equal(atual.consultas.at(-1).resultado,'Concluída');
    await assert.rejects(executar('conciliar',{protocolo}),conflito);
    assert.equal((await custos()).filter(c=>c.valor===12).length,2);
    assert.equal((await api('consultar',repeticao)).atual.consultas.length,1);
  });

  await t.test('aprovar um ciclo existente conserva identificação, bloqueio, preço e histórico',async()=>{
    const estoque=async(acao,d)=>(await g("select public.rp_estoque('1',$1,$2::jsonb) as p",
      [acao,JSON.stringify(d)]))[0].p.veiculos;
    const [item]=await estoque('entrar',{...veiculo,chave:id(735),placa:'TST1234',chassi:'1M8GDM9AXKP042788'});
    const ficha=id(736);
    const rascunho={id:ficha,versao:0,ciclo:item.id,laudo};
    const p=await api('salvar',rascunho);
    assert.equal(p.atual.veiculo.chassi,item.chassi);
    assert.equal(p.atual.veiculo.venda,item.venda);
    const estado={id:item.id,versao:item.versao,motivo:'Vistoria',bloqueado:true};
    await estoque('bloquear',estado);
    await assert.rejects(api('solicitar',{id:ficha,versao:1}),{...conflito,detail:'bloqueado'});
    await estoque('bloquear',{...estado,versao:2,bloqueado:false});
    await api('solicitar',{id:ficha,versao:1});
    const {atual:aprovada}=await api('aprovar',{id:ficha,versao:2});
    assert.equal(aprovada.ciclo,item.id);
    assert.equal(aprovada.venda,item.venda);
    assert.deepEqual(aprovada.historico.map(h=>h.acao),['salvar','solicitar','aprovar']);
    assert.equal((await estoque('listar',{})).length,2);
  });

  await t.test('o vínculo da consulta usa chave própria e a ficha reflete o preço vigente do estoque',async()=>{
    const novo=id(818);
    const carro={...veiculo,placa:'TST3210',chassi:'1M8GDM9A1KP042789'};
    await api('salvar',{id:novo,versao:0,veiculo:carro,laudo});
    const r=await api('consultar',{...consulta,id:novo,versao:1,protocolo:id(819)});
    assert.ok(!('pedido' in r.atual.consultas[0]));
    // Forçar uma coincidência de chaves sem depender da geração aleatória.
    const [x]=(await db.query("select consultas->0->>'pedido' as chave from app_private.avaliacoes where revenda_id=1 and id=$1",[novo])).rows;
    const preco={id:atual.ciclo,chave:x.chave,versao:1,venda:6010000,motivo:'Revisão do preço'};
    await g("select public.rp_financeiro_veiculo('1','preco',$1::jsonb)",[JSON.stringify(preco)]);
    const {atual:ficha}=await api('abrir',{id:alvo});
    assert.equal(ficha.venda,preco.venda);
    assert.equal(ficha.veiculo.venda,ficha.venda);
    await api('solicitar',{id:novo,versao:2});
    const p=await api('aprovar',{id:novo,versao:3});
    assert.equal(p.atual.status,'Aprovada');
    const {rows}=await db.query('select p.chave from app_private.pedidos_veiculo p '+
      'join app_private.rateios_veiculo r using(revenda_id,custo) where p.revenda_id=1 and r.ciclo=$1',[p.atual.ciclo]);
    assert.equal(rows.length,1);
    assert.notEqual(rows[0].chave,x.chave);
  });
  await g('select public.rp_revogar($1)',[claims.session_id]);
  await assert.rejects(api('abrir',{id:alvo}),{code:'PT401'});
});
