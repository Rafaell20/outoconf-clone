import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {preparar} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {criarIdentidade} from '../apoio/identidade.mjs';
import {atenderConta} from '../../apps/painel/lib/conta.server.ts';
import {atenderAnuncios} from '../../apps/painel/lib/anuncios.server.ts';

test('F6 · contas exigem perfil de gestor e sessão da revenda atual',async t=>{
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
    const r=await atenderAnuncios(req('/api/anuncios',{acao,dados},auth),exec);
    const j=await r.json();
    assert.equal(r.status,status,acao+' '+(j.detail??''));
    if(status!==200){assert.ok(j.trace_id);assert.equal(j.data,undefined)}
    return status===200?j.data:j;
  }
  await chamar('listar',{},{},401);
  await chamar('listar',{},{cookie:a.cookie},403);

  await chamar('listar',{},{...a,'x-rp-loja':'2'},404);
  await chamar('configurar',{},v,403);
  await chamar('listar',{},v,403);
  await chamar('processar',{resultado:'externo'},a,422);
  const p=await chamar('listar');
  assert.deepEqual(p.veiculos,[]);
  assert.equal(p.contas.length,1);
  const contaTeste={id:randomUUID(),portal:'OLX',nome:'Exemplo local',ativa:true,publicar:true,
    receber:true,quadro:'Vendas',showroom:true,minimo:1,contato:false};
  await chamar('conta',contaTeste);
  assert.equal((await chamar('listar')).contas.length,2);
  assert.equal((await conta({acao:'trocar',loja:'1',destino:'2'},a)).status,200);
  await chamar('listar',{},a,404);
  const filial={...a,'x-rp-loja':'2'};
  assert.equal((await chamar('listar',{},filial)).contas.length,1);
  await chamar('conexao',{conta:contaTeste.id,ativa:false},filial,404);
});
