import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {iniciarPiloto} from '../apoio/piloto.mjs';
import {configuracao} from '../../apps/painel/lib/homologacao.server.ts';
import {atenderConta,identidadeLocal} from '../../apps/painel/lib/conta.server.ts';
import {atenderCustos} from '../../apps/painel/lib/custos-conta.server.ts';

test('F1-H04/05 · mesma sessão de acesso, loja e histórico financeiro',async t=>{
  const env={...process.env};
  const parar=await iniciarPiloto(true);
  t.after(async()=>{
    await parar();
    for(const k of ['RP_AMBIENTE','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY']){
      if(env[k]===undefined)delete process.env[k];
      else process.env[k]=env[k];
    }
  });
  const {RP_AMBIENTE,SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY}=process.env;
  const executar=identidadeLocal(configuracao({RP_AMBIENTE,SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY}));
  const origin='http://127.0.0.1:3150';
  async function pedir(path,method,body,acesso={},status=200){
    const req=new Request(origin+path,{method,headers:{origin,'content-type':'application/json',
      'user-agent':'Mozilla/5.0 (Windows NT 10.0) Chrome/125.0','x-forwarded-for':'192.0.2.99',
      'x-rp-ip':'127.0.0.1',...acesso},body:JSON.stringify(body)});
    const r=await (path==='/api/conta'?atenderConta:atenderCustos)(req,executar);
    const json=await r.json();
    assert.equal(r.status,status,path+' '+method+' '+JSON.stringify(json).slice(0,100));
    if(status>=400){
      assert.match(r.headers.get('content-type'),/problem\+json/);
      assert.ok(json.trace_id);
      assert.equal(json.data,undefined);
      return json;
    }
    const cookie=r.headers.get('set-cookie');
    if(cookie)assert.match(cookie,/HttpOnly; SameSite=Strict; Path=\/api;/);
    return {data:json.data,auth:cookie?{cookie:cookie.split(';')[0],'x-conta-versao':r.headers.get('x-conta-versao'),'x-rp-loja':'1'}:null};
  }
  const conta=(acao,d={},s,status)=>pedir('/api/conta','POST',{acao,...d},s,status);
  const custos=(s,status)=>pedir('/api/custos','GET',undefined,s,status);
  const senha='teste-local';
  const email='gestor@example.invalid';
  const {auth}=await conta('entrar',{email,senha});
  const {data}=await conta('sessoes',{},auth);
  assert.equal(data.sessoes.length,1);
  assert.equal(data.sessoes[0].ip,'127.0.0.1');
  assert.match(data.sessoes[0].dispositivo,/Chrome/);
  assert.ok(Date.parse(data.sessoes[0].ultima_atividade));
  await conta('push',{},auth,403);
  const item={descricao:'Peça de teste',categoria:'operacional',valor:'13,49',chave:randomUUID(),
    competencia:'2026-12',vencimento:'2026-12-21'};
  await custos({},401);
  assert.equal((await pedir('/api/custos','POST',item,{cookie:auth.cookie},403)).code,'csrf_invalido');
  const {data:c}=await pedir('/api/custos','POST',item,auth,201);
  assert.equal(c.valor,1349);
  const alterar=(acao,versao,campos={},status=200)=>pedir('/api/custos','PATCH',{acao,id:c.id,versao,...campos},auth,status);
  await alterar('editar',1,{...item},422);
  await alterar('editar',1,{...item,valor:'17,65',motivo:'Correção'});
  await alterar('pagar',2,{pagamento:'2026-12-22'});
  await alterar('excluir',3,{motivo:'Sem estornar'},409);
  await alterar('estornar',3,{motivo:'Baixa incorreta'});
  await alterar('excluir',4,{motivo:'Duplicado'});
  assert.deepEqual((await custos(auth)).data.itens,[]);
  const hist=await pedir('/api/custos?historico='+c.id,'GET',undefined,auth);
  assert.deepEqual(hist.data.historico.map(h=>h.acao),['excluir','estornar','pagar','editar','cadastrar']);
  const {auth:v}=await conta('entrar',{email:'vendedor@example.invalid',senha});
  await custos(v,403);
  await conta('trocar',{loja:'1',destino:'2'},auth);
  await pedir('/api/custos','POST',{...item,chave:randomUUID()},auth,404);
  const filial={...auth,'x-rp-loja':'2'};
  await pedir('/api/custos?historico='+c.id,'GET',undefined,filial,404);
  assert.deepEqual((await custos(filial)).data.itens,[]);
  await conta('todas',{senha},auth);
  await custos(auth,401);
  const {auth:outra}=await conta('entrar',{email,senha});
  const {data:link}=await conta('recuperar',{email});
  await conta('redefinir',{...link,senha:'senha-ficticia-nova'});
  await conta('painel',{},outra,401);
  await custos(outra,401);
  await pedir('/api/custos','POST',{},outra,401);
  await pedir('/api/custos','PATCH',{},{...outra,'x-rp-loja':'invalida'},401);
});
