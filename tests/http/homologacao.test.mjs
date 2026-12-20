import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { atender, configuracao, supabase } from '../../apps/painel/lib/homologacao.server.ts';

const origem = 'http://127.0.0.1:3150';
const sessao = '/api/sessao', custos = '/api/custos';
const token = 'token-teste.'+randomUUID();
const conta = {email:'gestor@example.invalid',senha:'teste-local'};
const custo = {descricao:'Exemplo',valor:'5.432,10',vencimento:'2026-12-10',competencia:'2026-12',
  categoria:'operacional',chave:randomUUID()};
function enviar(banco, path, method='GET', body, cookie='', versao='', origin=origem) {
  return atender(new Request(origem+path,{method,headers:{origin,cookie,'content-type':'application/json',
    ...(versao ? {'x-demo-versao':versao} : {})},body:body && JSON.stringify(body)}),banco);
}

test('F0-H05 · homologação só com configuração explícita e chave publicável', () => {
  const env = {RP_AMBIENTE:'homologacao',SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',
    SUPABASE_PUBLISHABLE_KEY:'sb_publishable_teste'};
  assert.ok(configuracao(env));
  for (const invalido of [{RP_DEMO:'local'},{VERCEL_ENV:'production'},{SUPABASE_URL:'http://outro.invalid'},
    {SUPABASE_PUBLISHABLE_KEY:'admin'},{RP_AMBIENTE:''}]) {
    assert.equal(configuracao({...env,...invalido}),null);
  }
});

test('F0-H05 · autenticar, isolar versão, normalizar centavos, encerrar sessão', async () => {
  const chamadas = [];
  const banco = {
    validarSessao(jwt){assert.equal(jwt,token)},
    async entrar(email,senha) {
      assert.deepEqual({email,senha},conta);
      return {token,segundos:120};
    },
    async rpc(jwt,fn,args) {
      assert.equal(jwt,token);
      chamadas.push([fn,args]);
      if (fn==='rp_abrir_sessao') return '1';
      if (fn==='rp_custos') return {loja:'1',itens:[]};
      if (fn==='rp_cadastrar_custo') return {criado:true,item:{valor:args.p_valor}};
      if (fn==='rp_sair') return 1;
      throw Error('Operação inesperada');
    },
    async sair(jwt) { assert.equal(jwt,token); chamadas.push(['logout']); }
  };
  assert.equal((await enviar(banco,custos)).status,401);
  assert.equal((await enviar(banco,sessao,'POST',conta,'','','https://outro.invalid')).status,403);
  const login = await enviar(banco,sessao,'POST',conta);
  assert.equal(login.status,200);
  assert.doesNotMatch(await login.text(),/token-teste|teste-local/);
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie,/HttpOnly.*SameSite=Strict.*Max-Age=120/);
  const lista = await enviar(banco,custos,'GET',null,cookie);
  assert.deepEqual(await lista.json(),{data:{loja:'1',itens:[]}});
  const v = lista.headers.get('x-demo-versao');
  assert.ok(v && v!==token);
  assert.equal((await enviar(banco,custos+'?loja=2','GET',null,cookie)).status,404);
  for (const velha of ['','invalida']) {
    assert.equal((await enviar(banco,custos,'POST',custo,cookie,velha)).status,401);
    assert.equal((await enviar(banco,sessao,'DELETE',null,cookie,velha)).status,401);
  }
  const invalido = await enviar(banco,custos,'POST',{...custo,valor:0},cookie,v);
  assert.equal(invalido.status,422);
  assert.match(invalido.headers.get('content-type'),/problem\+json/);
  assert.ok((await invalido.json()).trace_id);
  const criado = await enviar(banco,custos,'POST',{...custo,revenda_id:'2'},cookie,v);
  assert.equal(criado.status,201);
  assert.deepEqual(await criado.json(),{data:{valor:543210}});
  assert.equal(chamadas.at(-1)[1].revenda_id,undefined);
  const saiu = await enviar(banco,sessao,'DELETE',null,cookie,v);
  assert.match(saiu.headers.get('set-cookie'),/Max-Age=0/);
  assert.deepEqual(chamadas.map(c=>c[0]),['rp_abrir_sessao','rp_custos','rp_cadastrar_custo','rp_sair','logout']);
});

test('F0-H05 · falha de rede não vaza credenciais nem inicializa demo', async () => {
  const banco = { async entrar(){throw Error(token)} };
  const r = await enviar(banco,sessao,'POST',conta);
  assert.equal(r.status,503);
  assert.doesNotMatch(await r.text(),/token-teste|teste-local/);
  assert.equal((await enviar(banco,'/api/demo','POST',conta)).status,404);
});

test('F0-H05 · o JWT permanece no servidor e a saída invalida o cookie', async t => {
  const banco = supabase({url:'https://abcdefghijklmnopqrst.supabase.co',chave:'sb_publishable_teste',piloto:false});
  const chamadas = [];
  t.mock.method(globalThis,'fetch',async (url,opcoes)=>{
    const path = new URL(url).pathname;
    chamadas.push(path);
    assert.equal(opcoes.headers.get('apikey'),'sb_publishable_teste');
    if (path==='/auth/v1/token') return Response.json({access_token:token,expires_in:3600});
    assert.equal(opcoes.headers.get('authorization'),'Bearer '+token);
    if (path==='/rest/v1/rpc/rp_abrir_sessao') return Response.json('1');
    if (path==='/rest/v1/rpc/rp_sair') return Response.json(1);
    if (path==='/auth/v1/logout') return new Response(null,{status:204});
    throw Error('Chamada inesperada');
  });
  const entrada = await enviar(banco,sessao,'POST',conta);
  const cookie = entrada.headers.get('set-cookie');
  assert.doesNotMatch(cookie,/token-teste/);
  const saida = await enviar(banco,sessao,'DELETE',null,cookie,entrada.headers.get('x-demo-versao'));
  assert.equal(saida.status,200);
  assert.equal((await enviar(banco,custos,'GET',null,cookie)).status,401);
  assert.equal(chamadas.length,4);
});
