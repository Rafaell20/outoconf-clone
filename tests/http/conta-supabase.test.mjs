import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { atenderConta } from '../../apps/painel/lib/conta.server.ts';
import { identidadeSupabase } from '../../apps/painel/lib/conta-supabase.server.ts';

const origem='http://127.0.0.1:3150';
const credenciais={email:'gestor@example.invalid',senha:'teste-local'};
const painel={loja:'1',nome:'Matriz',lojas:[{id:'1',nome:'Matriz'}],gestor:true,permissoes:[],alertas:[]};

test('F1-H01 · falha dupla na saída expira o cookie remoto e avisa sobre a revogação',async()=>{
  const token=randomUUID();
  const banco={validarSessao(){},async entrar(){return {token,segundos:60}},
    async rpc(_,fn){
      if(fn==='rp_entrar_conta')return '1';
      if(fn==='rp_conta')return painel;
      throw Error('offline');
    },
    async sair(){throw Error('offline')}};
  const pedir=(body,headers={})=>atenderConta(new Request(origem+'/api/conta',{method:'POST',
    headers:{origin:origem,'content-type':'application/json',...headers},body:JSON.stringify(body)
  }),identidadeSupabase(banco),true);
  const r=await pedir({acao:'entrar',...credenciais});
  const saida=await pedir({acao:'sair'},{cookie:r.headers.get('set-cookie').split(';')[0],
    'x-conta-versao':r.headers.get('x-conta-versao')});
  assert.equal(saida.status,503);
  assert.match(saida.headers.get('set-cookie'),/rp_conta_remota=;.*Max-Age=0/);
  assert.match((await saida.json()).detail,/revogação/i);
});

function simular(falhaNaAbertura=false) {
  const token=randomUUID();
  const chamadas=[];
  let validacoes=0;
  const banco={
    validarSessao(id) {
      validacoes++;
      assert.equal(id,token);
    },
    async entrar(email,senha) {
      assert.deepEqual({email,senha},credenciais);
      chamadas.push(['entrar']);
      return {token,segundos:3600};
    },
    async rpc(id,fn,args={}) {
      assert.equal(id,token);
      chamadas.push([fn,args]);
      if(fn==='rp_entrar_conta'){
        if(falhaNaAbertura) throw Response.json({detail:'jwt-simulado.interno.teste'},{status:403});
        return '1';
      }
      if(fn==='rp_conta') return painel;
      if(fn==='rp_sair') return 1;
      throw Error('RPC inesperada');
    },
    async sair(id) {
      assert.equal(id,token);
      chamadas.push(['logout']);
    }
  };
  const identidade=identidadeSupabase(banco);
  async function enviar(acao,dados={},sessao={},status=200) {
    const req=new Request(origem+'/api/conta',{method:'POST',
      headers:{origin:origem,'content-type':'application/json',...sessao},
      body:JSON.stringify({acao,...dados})});
    const r=await atenderConta(req,identidade);
    assert.equal(r.status,status,acao);
    assert.match(r.headers.get('cache-control'),/no-store/);
    const corpo=await r.text();
    assert.doesNotMatch(corpo+JSON.stringify([...r.headers]),/jwt-simulado|access_token|refresh_token|teste-local/);
    assert.ok(!corpo.includes(token));
    const json=JSON.parse(corpo);
    if(status!==200){
      assert.match(r.headers.get('content-type'),/problem\+json/);
      assert.ok(json.trace_id);
      assert.equal(json.data,undefined);
      assert.equal(r.headers.get('set-cookie'),null);
      assert.equal(r.headers.get('x-conta-versao'),null);
    }
    return {headers:r.headers,data:json.data};
  }
  return {token,chamadas,enviar,validacoes:()=>validacoes};
}

test('F1-H01 · Supabase mantém a credencial no servidor e separa dados de acesso das ações de loja',async()=>{
  const {token,chamadas,enviar}=simular();
  const entrada=await enviar('entrar',credenciais);
  assert.deepEqual(entrada.data.painel,painel);
  assert.deepEqual(chamadas,[['entrar'],['rp_entrar_conta',{}],['rp_conta',{p_acao:'painel',p_dados:{}}]]);
  const cookie=entrada.headers.get('set-cookie');
  assert.equal(cookie.split(';')[0],'rp_piloto='+token);
  assert.match(cookie,/HttpOnly/);
  assert.match(cookie,/SameSite=Strict/);
  assert.match(cookie,/Path=\/api(?:;|$)/);
  const versao=entrada.headers.get('x-conta-versao');
  assert.ok(versao && versao!==token);
  const sessao={cookie:cookie.split(';')[0],'x-conta-versao':versao};
  const total=chamadas.length;
  await enviar('ler',{loja:'1'},{cookie:sessao.cookie},401);
  await enviar('ler',{loja:'1'},{...sessao,'x-conta-versao':'antiga'},401);
  for(const acao of ['todas','push']) await enviar(acao,{loja:'1',senha:credenciais.senha},sessao,403);
  assert.equal(chamadas.length,total);
  await enviar('ler',{loja:'1',...credenciais},sessao);
  assert.deepEqual(chamadas.at(-1),['rp_conta',{p_acao:'ler',p_dados:{loja:'1'}}]);
  const convite={loja:'1',nome:'Pessoa de teste',email:'convite@example.invalid',perfil:'Vendedor'};
  await enviar('convidar',{...convite,senha:credenciais.senha},sessao);
  assert.deepEqual(chamadas.at(-1),['rp_conta',{p_acao:'convidar',p_dados:convite}]);
  const saida=await enviar('sair',{loja:'1'},sessao);
  assert.match(saida.headers.get('set-cookie'),/rp_piloto=;.*Max-Age=0/);
  assert.equal(chamadas.at(-1)[0],'logout');
});

test('F1-H01 · Supabase recusa os fluxos simulados sem consultar o banco',async()=>{
  const {chamadas,enviar,validacoes}=simular();
  for(const acao of ['google','recuperar','confirmar','redefinir'])
    await enviar(acao,credenciais,{},403);
  assert.deepEqual(chamadas,[]);
  assert.equal(validacoes(),0);
});

test('F1-H01 · Supabase encerra Auth sem emitir cookie se a conta for recusada',async()=>{
  const {chamadas,enviar}=simular(true);
  await enviar('entrar',credenciais,{},403);
  assert.deepEqual(chamadas,[['entrar'],['rp_entrar_conta',{}],['logout']]);
});
