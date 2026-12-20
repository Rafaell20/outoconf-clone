import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {preparar} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {criarIdentidade} from '../apoio/identidade.mjs';
import {atenderConta} from '../../apps/painel/lib/conta.server.ts';
import {atenderCRM} from '../../apps/painel/lib/crm.server.ts';

test('F5 · CRM valida sessão, quadro, loja e documentos antes de responder',async t=>{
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
    const r=await atenderCRM(req('/api/crm',{acao,dados},auth),exec);
    const j=await r.json();
    assert.equal(r.status,status,acao+' '+(j.detail??''));
    if(status!==200){assert.ok(j.trace_id);assert.equal(j.data,undefined)}
    return status===200?j.data:j;
  }
  await chamar('listar',{},{},401);
  await chamar('listar',{},{cookie:a.cookie},403);

  await chamar('listar',{},{...a,'x-rp-loja':'2'},404);
  await chamar('configurar',{},v,403);
  await chamar('captar',{chave:randomUUID(),nome:'Exemplo',origem:'Manual'},v,422);
  const d={nome:'Cliente sintético',email:'crm@example.invalid',origem:'Manual',chave:randomUUID()};
  const gestor=(await chamar('captar',{...d,responsavel:'4'})).leads[0];
  assert.deepEqual((await chamar('listar',{},v)).leads,[]);
  await chamar('vincular',{id:gestor.id,versao:1},v,404);
  const p=await chamar('captar',{...d,chave:randomUUID(),responsavel:'3'});
  const id=p.leads[0].id;
  const vinculo={id,versao:1,documento:'00000000191',tipo:'PF'};
  await chamar('criarCliente',vinculo,v,403);
  const salvo=await chamar('criarCliente',vinculo);
  const visto=await chamar('listar',{},v);
  assert.ok(salvo.leads[0].cliente);
  assert.deepEqual(visto.leads[0].outros,[]);
  assert.equal(visto.leads.length,1);
  for(const dados of [visto,salvo]){
    assert.equal(JSON.stringify(dados).includes(vinculo.documento),false);
    assert.deepEqual(Object.keys(dados.clientes[0]).sort(),['id','nome']);
  }
  await chamar('iniciar',{id,versao:1},v,409);
  assert.equal((await conta({acao:'trocar',loja:'1',destino:'2'},a)).status,200);
  await chamar('listar',{},a,404);
  assert.deepEqual((await chamar('listar',{},{...a,'x-rp-loja':'2'})).leads,[]);
});
