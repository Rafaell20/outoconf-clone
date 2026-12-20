import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {preparar} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {criarIdentidade} from '../apoio/identidade.mjs';
import {atenderConta} from '../../apps/painel/lib/conta.server.ts';
import {atenderPreparacao} from '../../apps/painel/lib/preparacao.server.ts';
import {atenderEstoque} from '../../apps/painel/lib/estoque.server.ts';
import {consultarPlaca} from '../../apps/painel/lib/entrada.ts';

test('F4 · preparação exige gestor, vínculo e origem',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const exec=criarIdentidade(db);
  const origin='http://127.0.0.1:3150';
  const req=(path,body,auth={})=>new Request(origin+path,{method:'POST',
    headers:{origin,'content-type':'application/json',...auth},body:JSON.stringify(body)});
  const conta=(body,auth)=>atenderConta(req('/api/conta',body,auth),exec);
  async function entrar(perfil){
    const r=await conta({acao:'entrar',email:perfil+'@example.invalid',senha:'teste-local'});
    assert.equal(r.status,200);
    return {cookie:r.headers.get('set-cookie').split(';')[0],'x-conta-versao':r.headers.get('x-conta-versao'),'x-rp-loja':'1'};
  }
  const a=await entrar('gestor'),v=await entrar('vendedor');
  async function chamar(acao,dados={},auth=a,status=200){
    const r=await atenderPreparacao(req('/api/preparacao',{acao,dados},auth),exec);
    const j=await r.json();
    assert.equal(r.status,status,acao+' '+(j.detail??''));
    if(status!==200){assert.ok(j.trace_id);assert.equal(j.data,undefined)}
    return status===200?j.data:j;
  }
  await chamar('listar',{},{},401);
  await chamar('listar',{},{cookie:a.cookie},403);

  await chamar('listar',{},v,403);
  await chamar('listar',{},{...a,'x-rp-loja':'2'},404);
  await chamar('inválida',{},a,422);
  const p=await chamar('listar');
  assert.deepEqual(p.resumos,[]);
  const d={id:randomUUID(),versao:0,veiculo:{...consultarPlaca('RPT1A23'),modalidade:'Compra',canal:'Showroom',
    serie:'',motor:'',opcionais:'',detalhes:{},zeroKm:false,autopropelido:false,compra:0,venda:0},
    laudo:{etapa:1,fotos:[],previsoes:[]}};
  const estoque={...d.veiculo,chave:randomUUID(),placa:'PRD1A42',chassi:'1M8GDM9AXKP042788',compra:100,venda:120};
  const entrada=await atenderEstoque(req('/api/estoque',{acao:'entrar',dados:estoque},a),exec);
  assert.equal(entrada.status,200);
  const conferir=async(status,campo,valor,esperado,base=d)=>{
    const falha=await chamar('salvar',{...base,veiculo:{...base.veiculo,[campo]:valor}},a,status);
    assert.equal(falha.code,status===409?'conflito':'validacao');
    assert.deepEqual(falha.errors,[{campo,motivo:falha.detail}]);
    assert.match(falha.detail,esperado);
    assert.ok(!falha.detail.includes(estoque.chassi));
    if(status===422)assert.doesNotMatch(falha.detail,/estoque|duplicad/i);
  };
  for(const [campo,incorreto] of [['placa','ABC'],['chassi','1M8GDM9A0KP042788']]){
    await t.test('Identificação em '+campo+' · inválido e duplicado têm respostas distintas',async()=>{
      await conferir(422,campo,incorreto,new RegExp(campo+' inválid','i'));
      await conferir(409,campo,estoque[campo],new RegExp(campo+' já (está|consta) no estoque','i'));
      assert.deepEqual((await chamar('listar')).resumos,[]);
    });
  }
  const r=await chamar('salvar',d);
  assert.equal(r.atual.id,d.id);
  await chamar('abrir',{id:d.id},v,403);
  await chamar('consultar',{id:d.id,versao:1,tipo:'Histórico',protocolo:randomUUID()},a,422);
  await t.test('RP-017 · não confundir vínculo de consulta com duplicidade de estoque',async()=>{
    const p=await chamar('consultar',{id:d.id,versao:1,tipo:'Histórico',protocolo:randomUUID(),ativo:true,autorizado:true});
    const base={...d,versao:p.atual.versao};
    await conferir(409,'placa','PRD3C42',/placa.*consulta/i,base);
    await conferir(409,'chassi','1M8GDM9A1KP042789',/chassi.*consulta/i,base);
    const leitura=(await chamar('abrir',{id:d.id})).atual;
    assert.equal(leitura.versao,p.atual.versao);
    assert.equal(leitura.veiculo.chassi,d.veiculo.chassi);
    assert.equal(leitura.veiculo.placa,d.veiculo.placa);
    assert.equal(leitura.consultas.length,1);
    assert.equal((await db.query('select count(*)::int n from app_private.custos')).rows[0].n,1);
  });
  const res=await conta({acao:'trocar',loja:'1',destino:'2'},a);
  assert.equal(res.status,200);
  await chamar('abrir',{id:d.id},a,404);
  await chamar('abrir',{id:d.id},{...a,'x-rp-loja':'2'},404);
});
