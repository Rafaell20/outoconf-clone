import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {atenderOnline,configuracaoOnline} from '../../apps/painel/lib/online.server.ts';

const host='exemplo.vercel.app',origem='https://'+host;
const ambiente={
  VERCEL:'1',VERCEL_ENV:'production',RP_AMBIENTE:'homologacao-online',
  VERCEL_PROJECT_PRODUCTION_URL:host,SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',
  SUPABASE_PUBLISHABLE_KEY:'sb_publishable_'+randomUUID(),RP_SESSAO_CHAVE:randomBytes(32).toString('hex')
};
const login={acao:'entrar',email:'gestor@example.invalid',senha:'teste-ficticio'};
const painel={loja:'1',nome:'Matriz',lojas:[{id:'1',nome:'Matriz'}],gestor:true,permissoes:[],alertas:[]};
const listar={acao:'listar',dados:{}};
const consulta={p_loja:'1',p_acao:'listar',p_dados:{}};

test('F6-H05 · só habilita a homologação online na origem HTTPS e no ambiente previstos',()=>{
  assert.ok(configuracaoOnline(ambiente));
  assert.ok(configuracaoOnline({...ambiente,VERCEL_PROJECT_PRODUCTION_URL:undefined,RP_ORIGEM:origem}));
  const invalidas=[
    {VERCEL:undefined},{VERCEL_ENV:'preview'},{VERCEL_ENV:'development'},{RP_AMBIENTE:'producao'},
    {RP_DEMO:'local'},{SUPABASE_URL:'http://127.0.0.1:54321'},{SUPABASE_PUBLISHABLE_KEY:'piloto_local'},
    {RP_SESSAO_CHAVE:''},{RP_SESSAO_CHAVE:'a'.repeat(63)},{RP_SESSAO_CHAVE:'g'.repeat(64)},
    {VERCEL_PROJECT_PRODUCTION_URL:undefined},{VERCEL_PROJECT_PRODUCTION_URL:undefined,RP_ORIGEM:'http://'+host}
  ];
  for(const campos of invalidas)assert.equal(configuracaoOnline({...ambiente,...campos}),null,Object.keys(campos).join(', '));
});

function simular(t,restricoes={}){
  const conta=()=>process.env.RP_AMBIENTE==='producao'?{...painel,producaoRestrita:true,...restricoes}:painel;
  const anteriores=new Map([...Object.keys(ambiente),'RP_DEMO','RP_ORIGEM','RP_ACESSOS'].map(k=>[k,process.env[k]]));
  t.after(()=>{
    for(const [k,v] of anteriores)if(v===undefined)delete process.env[k];else process.env[k]=v;
  });
  delete process.env.RP_DEMO;
  delete process.env.RP_ORIGEM;
  delete process.env.RP_ACESSOS;
  Object.assign(process.env,ambiente);
  const jwt=[randomUUID(),randomUUID(),randomUUID()].join('.'),refresh=randomUUID();
  const auth={access_token:jwt,user:{email:login.email,email_confirmed_at:'2025-01-02T10:00:00Z'}};
  const chamadas=[];
  t.mock.method(globalThis,'fetch',async(input,init)=>{
    const req=new Request(input,init);
    const url=new URL(req.url);
    const rota=url.pathname+url.search;
    const args=req.body?await req.json():{};
    chamadas.push({rota,args,metodo:req.method,destino:url.origin,chave:req.headers.get('apikey'),
      auth:req.headers.get('authorization')});
    switch(rota){
      case '/auth/v1/token?grant_type=password':
        return Response.json({expires_in:3600,refresh_token:refresh,...auth});
      case '/rest/v1/rpc/rp_entrar_conta':return Response.json('1');
      case '/rest/v1/rpc/rp_conta':return Response.json(conta());
      case '/rest/v1/rpc/rp_custos_conta':return Response.json({itens:[],loja:'1'});
      case '/rest/v1/rpc/rp_preparacao':
        return Response.json({code:'PT409',details:'chassi',message:'conteudo interno'},{status:409});
      case '/rest/v1/rpc/rp_pessoas':return Response.json({pessoas:[],contatos:[]});
      case '/rest/v1/rpc/rp_crm':return Response.json({leads:[],equipe:[]});
      case '/rest/v1/rpc/rp_estoque':
        if(args.p_loja!=='1')return Response.json({code:'PT404'},{status:404});
        return Response.json({veiculos:[],gestor:true});
      case '/rest/v1/rpc/rp_sair':return Response.json(1);
      case '/auth/v1/logout?scope=local':return new Response(null,{status:204});
      default:throw Error('Destino fora do contrato');
    }
  });
  async function enviar(modulo,corpo,extras={},status=200,base=origem){
    const headers=new Headers({host:new URL(base).host,origin:base,'content-type':'application/json'});
    for(const [k,v] of Object.entries(extras))if(v===undefined)headers.delete(k);else headers.set(k,v);
    const req=new Request(base+'/api/'+modulo,{headers,method:corpo?'POST':'GET',
      body:corpo?JSON.stringify(corpo):undefined});
    const r=await atenderOnline(req);
    assert.equal(r.status,status,modulo+' '+(corpo?.acao??'GET'));
    assert.match(r.headers.get('cache-control'),/no-store/);
    const texto=await r.text();
    const resposta=texto+JSON.stringify([...r.headers]);
    for(const sigilo of [jwt,auth.access_token,refresh,login.senha,ambiente.RP_SESSAO_CHAVE,'access_token','refresh_token'])
      assert.ok(!resposta.includes(sigilo),'A resposta deve preservar as credenciais.');
    const json=JSON.parse(texto);
    if(status>=400){
      assert.match(r.headers.get('content-type'),/problem\+json/);
      assert.ok(json.trace_id);
      assert.equal(json.data,undefined);
    }
    return {data:json.data,headers:r.headers,problema:status>=400?json:undefined};
  }
  async function entrar(email=login.email){
    const {data,headers}=await enviar('conta',{...login,email});
    assert.deepEqual(data.painel,conta());
    const cookie=headers.get('set-cookie');
    assert.match(cookie,/^__Host-rp_conta=[^;]+;/);
    for(const item of ['Secure','HttpOnly','SameSite=Strict','Path=/'])assert.ok(cookie.split(/;\s*/).includes(item),item);
    assert.doesNotMatch(cookie,/;\s*Domain=/i);
    const versao=headers.get('x-conta-versao');
    assert.ok(versao&&versao!==cookie.split(';')[0].split('=')[1]);
    return {cookie:cookie.split(';')[0],'x-conta-versao':versao,'x-rp-loja':'1'};
  }
  return {chamadas,enviar,entrar,jwt,auth};
}

test('F6-H05 · Auth sem confirmação válida de e-mail encerra a sessão antes de abrir a conta',async t=>{
  const {chamadas,enviar,jwt,auth}=simular(t);
  for(const user of [undefined,{}, {email_confirmed_at:null},{email_confirmed_at:'data inválida'}]){
    auth.user=user;
    const antes=chamadas.length;
    const {headers}=await enviar('conta',login,{},403);
    assert.equal(headers.get('set-cookie'),null);
    assert.equal(headers.get('x-conta-versao'),null);
    assert.deepEqual(chamadas.slice(antes).map(c=>c.rota),
      ['/auth/v1/token?grant_type=password','/auth/v1/logout?scope=local']);
    assert.equal(chamadas.at(-1).auth,'Bearer '+jwt);
  }
});

test('F6-H05 · Auth, login, cookie protegido entre requisições, contexto das RPC e saída',async t=>{
  const {chamadas,enviar,entrar,jwt}=simular(t);
  const sessao=await entrar();
  assert.deepEqual(chamadas.map(c=>c.rota),['/auth/v1/token?grant_type=password','/rest/v1/rpc/rp_entrar_conta','/rest/v1/rpc/rp_conta']);
  assert.deepEqual(chamadas[0].args,{email:login.email,password:login.senha});
  assert.deepEqual(chamadas[2].args,{p_acao:'painel',p_dados:{}});
  const recarga=await enviar('conta',{acao:'painel'},{cookie:sessao.cookie});
  assert.equal(recarga.headers.get('x-conta-versao'),sessao['x-conta-versao']);
  assert.deepEqual(recarga.data.painel,painel);
  const custos=await enviar('custos',null,sessao);
  assert.deepEqual(custos.data,{itens:[],loja:'1'});
  assert.equal(chamadas.at(-1).rota,'/rest/v1/rpc/rp_custos_conta');
  assert.deepEqual(chamadas.at(-1).args,consulta);
  const estoque=await enviar('estoque',listar,sessao);
  assert.deepEqual(estoque.data,{veiculos:[],gestor:true});
  assert.equal(chamadas.at(-1).rota,'/rest/v1/rpc/rp_estoque');
  assert.deepEqual(chamadas.at(-1).args,consulta);
  for(const [modulo,payload] of [['pessoas',{pessoas:[],contatos:[]}],['crm',{leads:[],equipe:[]}]]){
    const resultado=await enviar(modulo,listar,sessao);
    assert.deepEqual(resultado.data,payload);
    assert.equal(chamadas.at(-1).rota,'/rest/v1/rpc/rp_'+modulo);
    assert.deepEqual(chamadas.at(-1).args,consulta);
  }
  const duplicado=await enviar('preparacao',{acao:'salvar',dados:{versao:0}},sessao,409);
  assert.equal(duplicado.problema.errors[0].campo,'chassi');
  assert.match(duplicado.problema.detail,/chassi já está no estoque/);
  assert.doesNotMatch(JSON.stringify(duplicado.problema),/conteudo interno/);
  const saida=await enviar('conta',{acao:'sair'},sessao);
  assert.match(saida.headers.get('set-cookie'),/^__Host-rp_conta=;.*Max-Age=0/i);
  assert.deepEqual(chamadas.slice(-2).map(c=>c.rota).sort(),['/auth/v1/logout?scope=local','/rest/v1/rpc/rp_sair']);
  for(const [i,c] of chamadas.entries()){
    assert.equal(c.destino,ambiente.SUPABASE_URL);
    assert.equal(c.metodo,'POST');
    assert.equal(c.chave,ambiente.SUPABASE_PUBLISHABLE_KEY);
    if(i)assert.equal(c.auth,'Bearer '+jwt);
  }
});

test('F6-H05 · cookie exclusivo da origem e da chave, separado das contas locais',async t=>{
  const {chamadas,enviar,entrar}=simular(t);
  const {cookie}=await entrar();
  const antes=chamadas.length;
  for(const nome of ['rp_piloto','rp_conta_remota']){
    await enviar('custos',null,{cookie:cookie.replace('__Host-rp_conta',nome)},401);
    await enviar('conta',{acao:'painel'},{cookie:nome+'='+randomUUID()},401);
  }
  process.env.RP_SESSAO_CHAVE=randomBytes(32).toString('hex');
  await enviar('custos',null,{cookie},401);
  process.env.RP_SESSAO_CHAVE=ambiente.RP_SESSAO_CHAVE;
  process.env.VERCEL_PROJECT_PRODUCTION_URL='outra.vercel.app';
  assert.ok(configuracaoOnline());
  await enviar('custos',null,{cookie},401,'https://outra.vercel.app');
  assert.equal(chamadas.length,antes);
});

test('F6-H05 · sem configuração, origem não autorizada e sessão ausente não alcançam o Supabase',async t=>{
  const {chamadas,enviar}=simular(t);
  delete process.env.RP_SESSAO_CHAVE;
  await enviar('conta',login,{},404);
  process.env.RP_SESSAO_CHAVE=ambiente.RP_SESSAO_CHAVE;
  await enviar('conta',login,{host:'outra.example.invalid'},403);
  await enviar('conta',login,{origin:'https://outra.example.invalid'},403);
  await enviar('conta',login,{origin:undefined},403);
  await enviar('custos',null,{},401);
  await enviar('estoque',listar,{},401);
  assert.equal(chamadas.length,0);
});

test('F6-H05 · versão, loja, origem e validade da sessão protegem os módulos',async t=>{
  const {chamadas,enviar,entrar}=simular(t);
  const sessao=await entrar();
  await enviar('estoque',listar,{...sessao,'x-conta-versao':undefined},403);
  await enviar('estoque',listar,{...sessao,'x-conta-versao':'antiga'},403);
  await enviar('custos',null,{...sessao,'x-conta-versao':'antiga'},403);
  await enviar('estoque',listar,{...sessao,origin:'https://outra.example.invalid'},403);
  await enviar('estoque',listar,{...sessao,'x-rp-loja':undefined},404);
  assert.ok(!chamadas.some(c=>/rp_(estoque|custos_conta)$/.test(c.rota)));
  await enviar('estoque',listar,{...sessao,'x-rp-loja':'2'},404);
  const antes=chamadas.length;
  const i=sessao.cookie.indexOf('=')+2;
  const cookie=sessao.cookie.slice(0,i)+(sessao.cookie[i]==='a'?'b':'a')+sessao.cookie.slice(i+1);
  await enviar('custos',null,{cookie},401);
  const futuro=Date.now()+7200000;
  t.mock.method(Date,'now',()=>futuro);
  await enviar('custos',null,{cookie:sessao.cookie},401);
  assert.equal(chamadas.length,antes);
});

const segundo='outra.pessoa@example.invalid',terceiro='terceira.pessoa@example.invalid';
const producao={RP_AMBIENTE:'producao',RP_ACESSOS:'  '+login.email.toUpperCase()+' , '+segundo+' '};

test('F6-H06 · produção restrita exige dois e-mails individuais distintos após normalização',()=>{
  assert.equal(configuracaoOnline(ambiente)?.producao,false);
  const env={...ambiente,...producao};
  assert.equal(configuracaoOnline(env)?.producao,true);
  for(const RP_ACESSOS of [undefined,'',login.email,login.email+',',login.email+', '+login.email.toUpperCase(),
    login.email+','+segundo+','+terceiro,login.email+',sem-endereco',login.email+',*@example.invalid']){
    assert.equal(configuracaoOnline({...env,RP_ACESSOS}),null);
  }
  for(const invalido of [{VERCEL_ENV:'preview'},{VERCEL:'0'},{RP_DEMO:'local'},{RP_SIMULAR_PUSH:'1'}])
    assert.equal(configuracaoOnline({...env,...invalido}),null);
});

test('F6-H06 · endereço fora da lista é barrado antes do Auth e divergência de identidade recebe o mesmo 403',async t=>{
  const {auth,enviar,chamadas}=simular(t);
  Object.assign(process.env,producao);
  const recusar=async email=>{
    const {problema,headers}=await enviar('conta',{...login,email},{},403);
    assert.equal(headers.get('set-cookie'),null);
    assert.equal(headers.get('x-conta-versao'),null);
    assert.ok(!JSON.stringify(problema).includes('@example.invalid'));
    const {trace_id,...publico}=problema;
    return publico;
  };
  const fora=await recusar(terceiro);
  assert.equal(chamadas.length,0);
  for(const email of [segundo,terceiro,undefined]){
    auth.user.email=email;
    const antes=chamadas.length;
    assert.deepEqual(await recusar(login.email),fora);
    assert.deepEqual(chamadas.slice(antes).map(c=>c.rota),
      ['/auth/v1/token?grant_type=password','/auth/v1/logout?scope=local']);
  }
  auth.user={email:login.email,email_confirmed_at:null};
  await recusar(login.email);
  assert.ok(!chamadas.some(c=>c.rota.startsWith('/rest/')));
});

test('F6-H06 · cada gestor autorizado pode consultar custos e estoque com sua própria sessão',async t=>{
  const {auth,entrar,enviar,chamadas,jwt}=simular(t);
  Object.assign(process.env,producao);
  const sessoes=[];
  for(const email of [login.email,segundo]){
    auth.user.email=email;
    if(email===segundo)auth.access_token=randomUUID();
    const sessao=await entrar(email);
    sessoes.push(sessao);
    const custos=await enviar('custos',null,sessao);
    assert.deepEqual(custos.data,{loja:'1',itens:[]});
    assert.equal(chamadas.at(-1).rota,'/rest/v1/rpc/rp_custos_conta');
    assert.equal(chamadas.at(-1).auth,'Bearer '+auth.access_token);
    assert.deepEqual(chamadas.at(-1).args,consulta);
    const estoque=await enviar('estoque',listar,sessao);
    assert.equal(estoque.data.gestor,true);
    assert.equal(chamadas.at(-1).rota,'/rest/v1/rpc/rp_estoque');
    assert.equal(chamadas.at(-1).auth,'Bearer '+auth.access_token);
    assert.deepEqual(chamadas.at(-1).args,consulta);
  }
  assert.notEqual(sessoes[0].cookie,sessoes[1].cookie);
  assert.notEqual(sessoes[0]['x-conta-versao'],sessoes[1]['x-conta-versao']);
  await enviar('estoque',listar,sessoes[0]);
  assert.equal(chamadas.at(-1).auth,'Bearer '+jwt);
  assert.deepEqual(chamadas.filter(c=>c.rota.startsWith('/auth/v1/token')).map(c=>c.args.email),[login.email,segundo]);
});

test('F6-H06 · alternar o ambiente ou alterar a lista invalida cookies anteriores',async t=>{
  const {entrar,enviar,chamadas}=simular(t);
  const homologacao=await entrar();
  Object.assign(process.env,producao);
  const invalidar=async sessao=>{
    const antes=chamadas.length;
    await enviar('conta',{acao:'painel'},{cookie:sessao.cookie},401);
    await enviar('estoque',listar,sessao,401);
    assert.equal(chamadas.length,antes);
  };
  await invalidar(homologacao);
  const restrita=await entrar();
  process.env.RP_ACESSOS=login.email+','+terceiro;
  await invalidar(restrita);
  process.env.RP_AMBIENTE=ambiente.RP_AMBIENTE;
  delete process.env.RP_ACESSOS;
  await invalidar(restrita);
});

test('F6-H06 · convite, consulta, conciliação e publicação ficam bloqueados antes das mutações',async t=>{
  const {entrar,enviar,chamadas}=simular(t);
  Object.assign(process.env,producao);
  const sessao=await entrar();
  const antes=chamadas.length;
  const id=randomUUID();
  for(const [modulo,corpo] of [
    ['conta',{acao:'convidar',loja:'1',perfil:'Vendedor',nome:'Contato fictício',email:terceiro}],
    ['preparacao',{acao:'consultar',dados:{id,versao:1,autorizado:true,ativo:true}}],
    ['preparacao',{acao:'conciliar',dados:{id,versao:1,protocolo:randomUUID()}}],
    ['anuncios',{acao:'publicar',dados:{conta:randomUUID(),ciclo:id,versao:1}}]
  ])await enviar(modulo,corpo,sessao,403);
  for(const c of chamadas.slice(antes)){
    assert.equal(c.rota,'/rest/v1/rpc/rp_conta');
    assert.equal(c.args.p_acao,'painel');
  }
  await enviar('conta',{acao:'sair'},sessao);
  assert.equal(chamadas.at(-1).rota,'/auth/v1/logout?scope=local');
});

test('F6-H06 · uma conta comum ou loja sem restrição não abre sessão em produção',async t=>{
  const restricoes={gestor:false};
  const {enviar,chamadas}=simular(t,restricoes);
  Object.assign(process.env,producao);
  for(const dados of [{gestor:false},{gestor:true,producaoRestrita:false},{gestor:true,producaoRestrita:undefined}]){
    Object.assign(restricoes,dados);
    const {headers}=await enviar('conta',login,{},403);
    assert.equal(headers.get('set-cookie'),null);
    assert.equal(chamadas.at(-1).rota,'/auth/v1/logout?scope=local');
  }
});

test('F6-H06 · ao mudar a proteção da loja, a sessão anterior deixa de servir o painel',async t=>{
  const restricoes={producaoRestrita:true};
  const {enviar,entrar}=simular(t,restricoes);
  Object.assign(process.env,producao);
  const sessao=await entrar();
  restricoes.producaoRestrita=false;
  await enviar('conta',{acao:'painel'},sessao,401);
  await enviar('custos',null,sessao,401);
});
