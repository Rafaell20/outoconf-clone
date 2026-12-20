import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {preparar} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {criarIdentidade} from '../apoio/identidade.mjs';
import {atenderConta} from '../../apps/painel/lib/conta.server.ts';
import {atenderDocumentos} from '../../apps/painel/lib/documentos.server.ts';

test('F7-H03 · isolamento da emissão, do download e do envio por loja e perfil',async t=>{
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
  async function enviar(status,auth=gestor,acao='listar',dados={},path='/api/documentos'){
    const r=await atenderDocumentos(req(path,{acao,dados},auth),exec);
    const j=await r.json();
    assert.equal(r.status,status,acao+' '+(j.detail??''));
    if(status!==200){assert.ok(j.trace_id);assert.equal(j.data,undefined)}
    return j;
  }
  const negociacao=randomUUID(),documento=randomUUID();
  await enviar(401,{});
  await enviar(413,gestor,'publicar',{negociacao:randomUUID(),chave:randomUUID(),texto:'x'.repeat(50*1024)});
  const invalido=req('/api/documentos',{acao:'listar'},gestor);
  const resposta=await atenderDocumentos(new Request(invalido.url,{method:'POST',headers:invalido.headers,body:'{'}),exec);
  assert.equal(resposta.status,400);
  await enviar(403,{cookie:gestor.cookie});
  await enviar(403,vendedor,'listar',{negociacao});
  await enviar(403,vendedor,'obter',{negociacao,documento});
  await enviar(403,vendedor,'publicar',{negociacao,chave:randomUUID(),titulo:'T',texto:'Teste'});
  await enviar(404,{...gestor,'x-rp-loja':'2'},'listar',{negociacao});
  await enviar(404,gestor,'listar',{negociacao},'/api/documentos?loja=2');
  await enviar(422,gestor,'listar',{negociacao,loja:'2'});
  await enviar(422,gestor,'aprovar',{negociacao});
  await enviar(422,gestor,'emitir',{negociacao,conteudo:'por fora'});
  await enviar(422,gestor,'obter',[]);
  await enviar(404,gestor,'obter',{negociacao,documento});
});
