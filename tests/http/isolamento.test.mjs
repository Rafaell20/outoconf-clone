import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { atender, supabase } from '../../apps/painel/lib/homologacao.server.ts';
import { autenticar, consultar, preparar } from '../apoio/base.mjs';

const origem='http://127.0.0.1:3150';
const sessao='/api/sessao', custos='/api/custos';
const dados={descricao:'Teste de isolamento privado',categoria:'operacional',valor:'987,65',
  competencia:'2026-12',vencimento:'2026-12-25',chave:randomUUID()};
const pagamento='2026-12-15';
const conta=n=>({email:'conta'+n+'@example.invalid',senha:'senha-ficticia'});

// Simula somente o transporte. As funções, os papéis e as políticas vêm das migrações.
function transporte(t,db){
  const sessoes=new Map();
  const operacoes=new Map([
    ['rp_abrir_sessao',[]],['rp_sair',[]],['rp_custos',[]],
    ['rp_pagar_custo',['p_id','p_pagamento']],
    ['rp_cadastrar_custo',['p_chave','p_descricao','p_categoria','p_valor','p_competencia','p_vencimento','p_veiculo']],
  ]);
  t.mock.method(globalThis,'fetch',async(url,{headers,body})=>{
    const path=new URL(url).pathname;
    const args=JSON.parse(body);
    if(path==='/auth/v1/token'){
      const n=[1,2,3].find(i=>conta(i).email===args.email);
      if(!n||args.password!==conta(n).senha) return Response.json({},{status:400});
      const token=randomUUID();
      sessoes.set(token,await autenticar(db,n));
      return Response.json({access_token:token,expires_in:3600});
    }
    const token=headers.get('authorization')?.slice(7);
    const claims=sessoes.get(token);
    if(!claims) return Response.json({},{status:401});
    if(path==='/auth/v1/logout'){
      sessoes.delete(token);
      await db.query('delete from auth.sessions where id=$1',[claims.session_id]);
      return new Response(null,{status:204});
    }
    const nome=path.split('/rest/v1/rpc/')[1];
    const campos=operacoes.get(nome);
    assert.ok(campos);
    const params=campos.map((_,i)=>'$'+(i+1)).join(',');
    try {
      const [r]=await consultar(db,claims)('select public.'+nome+'('+params+') as data',campos.map(k=>args[k]));
      return Response.json(r.data);
    } catch(e) {
      if(!/^PT4\d\d$/.test(e.code)) throw e;
      return Response.json({code:e.code},{status:Number(e.code.slice(2))});
    }
  });
  return supabase({url:'https://teste.example.invalid',chave:'teste-isolado',piloto:true});
}

test('F0-H03 · RP-002 por método com lojas distintas e rastreio do servidor',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  const banco=transporte(t,db);
  const logs=[];
  const rastros=new Set();
  t.mock.method(console,'info',linha=>logs.push(JSON.parse(linha)));

  async function requisicao(method,path,status,acesso={},dados,campos=[]){
    const headers={'content-type':'application/json',origin:origem,...acesso};
    const inicio=logs.length;
    const resposta=await atender(new Request(origem+path,{method,headers,body:JSON.stringify(dados)}),banco);
    const json=await resposta.json();
    assert.equal(resposta.status,status,method+' '+path);
    assert.match(resposta.headers.get('cache-control'),/no-store/);
    if(status<400) return {data:json.data,headers:resposta.headers};
    assert.match(resposta.headers.get('content-type'),/^application\/problem\+json/);
    assert.equal(json.status,status);
    for(const campo of ['type','title','detail','code','trace_id']) assert.ok(json[campo]?.trim(),campo);
    assert.ok(!rastros.has(json.trace_id),'cada resposta possui rastreio próprio');
    rastros.add(json.trace_id);
    assert.deepEqual(logs.slice(inicio),[{trace_id:json.trace_id,status,code:json.code}]);
    assert.doesNotMatch(JSON.stringify([json,logs.at(-1)]),/@example\.invalid|senha-ficticia|isolamento privado|987,65|98765|rp_sessao/);
    if(status===422){
      assert.ok(Array.isArray(json.errors),method+' '+path+' deve identificar os campos inválidos');
      for(const campo of campos) assert.ok(json.errors.some(e=>e.campo===campo && e.motivo?.trim()),campo);
    }
  }
  async function entrar(n){
    const r=await requisicao('POST',sessao,200,{},conta(n));
    assert.equal(r.data.loja,String(n));
    return {cookie:r.headers.get('set-cookie').split(';')[0],'x-demo-versao':r.headers.get('x-demo-versao')};
  }

  await t.test('POST sessão · credencial inválida, vendedor sem permissão e origem externa',async()=>{
    await requisicao('POST',sessao,401,{},{...conta(1),senha:'invalida'});
    await requisicao('POST',sessao,403,{},conta(3));
    await requisicao('POST',sessao,403,{origin:'https://externo.invalid'},conta(1));
  });
  await t.test('POST sessão · validação por campo antes do login',async()=>{
    await requisicao('POST',sessao,422,{},{email:'',senha:''},['email','senha']);
  });
  const a=await entrar(1), b=await entrar(2);
  const baixa={id:randomUUID(),pagamento};
  await t.test('GET, POST e PATCH custos · ausência de sessão ou permissão removida após entrada',async()=>{
    await db.exec('update app_private.usuario_revenda set gerencia_custos=false where revenda_id=1 and usuario_id=1');
    try {
      for(const [metodo,corpo] of [['GET'],['POST',dados],['PATCH',baixa]]){
        await requisicao(metodo,custos,401,{},corpo);
        await requisicao(metodo,custos,403,a,corpo);
      }
    } finally {
      await db.exec('update app_private.usuario_revenda set gerencia_custos=true where revenda_id=1 and usuario_id=1');
    }
  });
  await t.test('GET, POST e PATCH custos · loja informada na URL não muda o escopo',async()=>{
    for(const [metodo,corpo] of [['GET'],['POST',dados],['PATCH',baixa]])
      await requisicao(metodo,custos+'?loja=2',404,a,corpo);
  });
  await t.test('POST custos · recusar campos inválidos e impedir gravação parcial',async()=>{
    await requisicao('POST',custos,422,a,{...dados,descricao:'',valor:'0'},['descricao','valor']);
    assert.deepEqual((await requisicao('GET',custos,200,a)).data,{loja:'1',itens:[]});
  });
  const inserido=(await requisicao('POST',custos,201,a,{...dados,revenda_id:2})).data;
  await t.test('GET e POST custos · isolamento positivo e chave de repetição por loja',async()=>{
    assert.equal(inserido.valor,98765);
    assert.deepEqual((await requisicao('GET',custos,200,a)).data,{loja:'1',itens:[inserido]});
    assert.deepEqual((await requisicao('GET',custos,200,b)).data,{loja:'2',itens:[]});
    assert.deepEqual((await requisicao('POST',custos,200,a,dados)).data,inserido);
    await requisicao('POST',custos,409,a,{...dados,descricao:'Outra despesa'});
    const outro=(await requisicao('POST',custos,201,b,dados)).data;
    assert.notEqual(outro.id,inserido.id);
  });
  await t.test('PATCH custos · pagamento inválido identifica o campo',async()=>{
    await requisicao('PATCH',custos,422,a,{id:inserido.id,pagamento:'2026-02-30'},['pagamento']);
  });
  await t.test('PATCH custos · outra loja não vê nem paga o registro',async()=>{
    const corpo={id:inserido.id,pagamento};
    await requisicao('PATCH',custos,404,b,corpo);
    assert.equal((await requisicao('GET',custos,200,a)).data.itens[0].pagamento,null);
    assert.deepEqual((await requisicao('PATCH',custos,200,a,corpo)).data,{...inserido,pagamento});
    assert.equal((await requisicao('GET',custos,200,b)).data.itens[0].pagamento,null);
  });
  await t.test('DELETE sessão · bloquear troca de versão e origem externa e encerrar só a sessão correta',async()=>{
    await requisicao('DELETE',sessao,401);
    await requisicao('DELETE',sessao,401,{...a,'x-demo-versao':b['x-demo-versao']});
    await requisicao('DELETE',sessao,403,{...a,origin:'https://externo.invalid'});
    await requisicao('GET',custos,200,a);
    const fim=await requisicao('DELETE',sessao,200,a);
    assert.match(fim.headers.get('set-cookie'),/Max-Age=0/);
    await requisicao('GET',custos,401,a);
    await requisicao('GET',custos,200,b);
    await requisicao('DELETE',sessao,200,b);
  });
  await t.test('Sessão encerrada · recusar cookie e versão antigos antes de validar campos ou chamar o provedor',async sub=>{
    const anterior=await entrar(1);
    await requisicao('DELETE',sessao,200,anterior);
    const chamadas=globalThis.fetch.mock.callCount();
    for(const [metodo,path,corpo] of [
      ['GET',custos],
      ['POST',custos,{valor:'inválido'}],
      ['PATCH',custos,{id:inserido.id,pagamento:'2026-02-30'}],
      ['DELETE',sessao,{}],
    ]){
      await sub.test(metodo+' '+path,async()=>{
        await requisicao(metodo,path,401,anterior,corpo);
        assert.equal(globalThis.fetch.mock.callCount(),chamadas,'nenhuma chamada externa após a saída');
      });
    }
  });
});
