import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {preparar} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {criarIdentidade} from '../apoio/identidade.mjs';
import {atenderConta} from '../../apps/painel/lib/conta.server.ts';
import {atenderNegociacoes} from '../../apps/painel/lib/negociacoes.server.ts';

test('F7-H01 · somente gestão autorizada pode negociar na loja da sessão',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const exec=criarIdentidade(db);
  const origin='http://127.0.0.1:3150';
  const req=(path,body,auth)=>new Request(origin+path,{method:'POST',
    headers:{origin,'content-type':'application/json',...auth},body:JSON.stringify(body)});
  async function entrar(perfil){
    const r=await atenderConta(req('/api/conta',{acao:'entrar',email:perfil+'@example.invalid',senha:'teste-local'}),exec);
    assert.equal(r.status,200);
    return {cookie:r.headers.get('set-cookie').split(';')[0],'x-conta-versao':r.headers.get('x-conta-versao'),'x-rp-loja':'1'};
  }
  const gestor=await entrar('gestor'),vendedor=await entrar('vendedor');
  async function enviar(status,auth=gestor,acao='listar',dados={},path='/api/negociacoes'){
    const r=await atenderNegociacoes(req(path,{acao,dados},auth),exec);
    const j=await r.json();
    assert.equal(r.status,status,acao+' '+(j.detail??''));
    if(status!==200){assert.ok(j.trace_id);assert.equal(j.data,undefined)}
    return j;
  }
  await enviar(401,{});
  await enviar(403,{cookie:gestor.cookie});
  await enviar(403,vendedor);
  await enviar(403,vendedor,'finalizar',{id:randomUUID(),versao:1});
  await enviar(404,{...gestor,'x-rp-loja':'2'});
  await enviar(404,gestor,'listar',{},'/api/negociacoes?loja=2');
  await enviar(422,gestor,'listar',{loja:'2'});
  await enviar(422,gestor,'excluir');
  await enviar(422,gestor,'finalizar',{id:randomUUID(),versao:1,total:1});
  await enviar(422,gestor,'criar',[]);
  await enviar(404,gestor,'aprovar',{id:randomUUID(),versao:1});
  await enviar(403,vendedor,'devolver',{ciclo:randomUUID(),versaoEstoque:1,motivo:'Retirada',termo:'Termo 7'});
  await enviar(403,vendedor,'reverter',{id:randomUUID(),versao:3,motivo:'Acordo cancelado'});
  await enviar(422,gestor,'reverter',{id:randomUUID(),versao:3,motivo:'Teste',liquidado:false});
  await enviar(422,gestor,'devolver',{ciclo:randomUUID(),versaoEstoque:1,motivo:'Teste',termo:'7',repasse:0});
  const {data}=await enviar(200);
  assert.deepEqual(data.devolucoes,[]);
  assert.deepEqual(data.negociacoes,[]);
  assert.deepEqual(data.veiculos,[]);
});
