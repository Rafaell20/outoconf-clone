import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {preparar,autenticar,consultar} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {atenderOnline} from '../../apps/painel/lib/online.server.ts';
import {consultarPlaca} from '../../apps/painel/lib/entrada.ts';

test('F6-H05 · HTTP online com Auth e transporte simulados e funções PostgreSQL reais',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const host='exemplo.vercel.app',origin='https://'+host;
  const env={VERCEL:'1',VERCEL_ENV:'production',RP_AMBIENTE:'homologacao-online',VERCEL_PROJECT_PRODUCTION_URL:host,
    SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_'+randomUUID(),
    RP_SESSAO_CHAVE:randomBytes(32).toString('hex')};
  const anteriores=new Map([...Object.keys(env),'RP_SIMULAR_PUSH','RP_DEMO','RP_ORIGEM'].map(k=>[k,process.env[k]]));
  t.after(()=>{for(const [k,v] of anteriores)if(v===undefined)delete process.env[k];else process.env[k]=v});
  for(const k of ['RP_SIMULAR_PUSH','RP_DEMO','RP_ORIGEM'])delete process.env[k];
  Object.assign(process.env,env);
  const contas=new Map([['gestor',4],['vendedor',3],['filial',2]]);
  const autenticos=new Map(),chamadas=new Set(),falhas=[];
  let recusas=0,saidas=0,total=0;
  const operacoes=new Map([['rp_entrar_conta',[]],['rp_sessoes',[]],['rp_sair',[]],['rp_revogar',['p_id']],
    ['rp_conta',['p_acao','p_dados']],
    ...['custos_conta','estoque','financeiro_veiculo','pessoas','preparacao','crm','anuncios']
      .map(n=>['rp_'+n,['p_loja','p_acao','p_dados']])]);
  t.mock.method(console,'info',()=>{});
  t.mock.method(globalThis,'fetch',async(input,init)=>{
    const req=new Request(input,init);
    const url=new URL(req.url);
    if(url.origin!==env.SUPABASE_URL||req.method!=='POST'||req.headers.get('apikey')!==env.SUPABASE_PUBLISHABLE_KEY){
      falhas.push('destino ou método inválido');
      throw Error('Destino não previsto no teste');
    }
    const args=await req.json();
    if(url.pathname==='/auth/v1/token'&&url.search==='?grant_type=password'){
      const n=contas.get(args.email.split('@')[0]);
      if(!n||!args.email.endsWith('@example.invalid')||args.password!=='teste-ficticio')return Response.json({},{status:400});
      const chave=randomUUID();
      autenticos.set('Bearer '+chave,await autenticar(db,n));
      return Response.json({access_token:chave,expires_in:3600,user:{email_confirmed_at:'2025-01-01T00:00:00Z'}});
    }
    const claims=autenticos.get(req.headers.get('authorization'));
    if(!claims)return Response.json({},{status:401});
    // O token continua legível na simulação para exercitar a revogação feita no próprio banco.
    if(url.pathname==='/auth/v1/logout'&&url.search==='?scope=local'){saidas++;return new Response(null,{status:204})}
    const fn=url.pathname.split('/').at(-1);
    const campos=operacoes.get(fn);
    if(!campos||url.pathname!=='/rest/v1/rpc/'+fn||Object.keys(args).sort().join(',')!==[...campos].sort().join(',')){
      falhas.push('assinatura de RPC não prevista');
      throw Error('RPC inválida');
    }
    chamadas.add(fn);
    const parametros=campos.map((k,i)=>k+' => $'+(i+1)+(k==='p_dados'?'::jsonb':k==='p_id'?'::uuid':'::text'));
    const valores=campos.map(k=>k==='p_dados'?JSON.stringify(args[k]):args[k]);
    try{
      const [resultado]=await consultar(db,claims)('select public.'+fn+'('+parametros.join(',')+') as dados',valores);
      return Response.json(resultado.dados);
    }catch(e){
      if(!/^PT4\d\d$/.test(e.code??'')){
        falhas.push(fn+' código SQL '+(e.code??'desconhecido'));
        return Response.json({code:'interna'},{status:500});
      }
      recusas++;
      return Response.json({code:e.code,details:e.detail,message:'Mensagem interna de teste'},{status:Number(e.code.slice(2))});
    }
  });
  async function pedir(s,rota,body=null,esperado=200,loja=s?.loja){
    const headers={host,origin,'content-type':'application/json'};
    if(s)Object.assign(headers,{cookie:s.cookie,'x-conta-versao':s.versao});
    if(loja)headers['x-rp-loja']=loja;
    const r=await atenderOnline(new Request(origin+'/api/'+rota,{method:body?'POST':'GET',headers,
      body:body?JSON.stringify(body):undefined}));
    total++;
    const texto=await r.text();
    assert.ok(!texto.includes('Mensagem interna de teste'));
    assert.equal(r.status,esperado,rota+' '+(body?.acao??'GET')+' '+falhas.join(','));
    const json=JSON.parse(texto);
    if(esperado>=400){
      assert.match(r.headers.get('content-type'),/problem\+json/);
      assert.ok(json.trace_id&&!json.data);
    }
    return {data:json.data,headers:r.headers,campo:json.errors?.[0]?.campo};
  }
  async function entrar(perfil,loja='1'){
    const {data,headers}=await pedir(null,'conta',{acao:'entrar',email:perfil+'@example.invalid',senha:'teste-ficticio'});
    assert.equal(data.painel.loja,loja);
    assert.equal(data.painel.gestor,perfil!=='vendedor');
    const cookie=headers.get('set-cookie').split(';')[0],versao=headers.get('x-conta-versao');
    assert.ok(cookie.startsWith('__Host-rp_conta=')&&versao);
    return {cookie,versao,loja};
  }
  const modulo=(s,rota,acao='listar',dados={},esperado=200,loja=s.loja)=>pedir(s,rota,{acao,dados},esperado,loja);
  const trocar=async(s,destino)=>{
    const {data}=await pedir(s,'conta',{acao:'trocar',loja:s.loja,destino});
    assert.equal(data.painel.loja,destino);
    s.loja=destino;
  };
  const sair=async s=>{
    const r=await pedir(s,'conta',{acao:'sair'});
    assert.match(r.headers.get('set-cookie'),/Max-Age=0/);
    await pedir(s,'conta',{acao:'painel'},401);
    await modulo(s,'estoque','listar',{},401);
  };
  const g=await entrar('gestor'),v=await entrar('vendedor'),f=await entrar('filial','2');
  await t.test('URL interna do Next, Host público, HTTPS e origem em requisição autenticada',async()=>{
    const base='http://127.0.0.1:3191/api/';
    const headers={cookie:g.cookie,'x-conta-versao':g.versao,'x-rp-loja':'1',host,'x-forwarded-proto':'https'};
    const r=await atenderOnline(new Request(base+'custos',{headers}));
    total++;
    assert.equal(r.status,200);
    assert.equal((await r.json()).data.loja,'1');
    for(const [dados,status] of [[{},200],[{host:'outra.example.invalid','x-forwarded-host':host},403],
      [{origin:'https://outra.example.invalid'},403],[{'x-forwarded-proto':'http'},403]]){
      const res=await atenderOnline(new Request(base+'conta',{method:'POST',body:JSON.stringify({acao:'painel'}),
        headers:{...headers,origin,'content-type':'application/json',...dados}}));
      total++;
      assert.equal(res.status,status);
      if(res.ok)assert.equal((await res.json()).data.painel.loja,'1');
    }
  });
  const veiculo={...consultarPlaca('RPT1A23'),modalidade:'Compra',canal:'Showroom',semFipe:false,
    zeroKm:false,autopropelido:false,serie:'',motor:'',detalhes:{},opcionais:'',compra:5000000,venda:6000000};
  const custo={chave:randomUUID(),descricao:'Despesa fictícia',valor:'125,99',categoria:'operacional',
    competencia:'2026-12',vencimento:'2026-12-30',veiculo:''};
  const modulos=['estoque','preparacao','pessoas','crm','anuncios'];
  await t.test('Cadastro, entrada no pátio, financeiro, CRM, anúncios e preparação na Matriz',async()=>{
    const {data:p}=await modulo(g,'pessoas','salvar',{tipo:'PF',nome:'Teste sintético',documento:'97000001410',
      email:'',telefone:'',nascimento:null,detalhes:{}});
    assert.equal(p.pessoas.length,1);
    const {data:e}=await modulo(g,'estoque','entrar',{...veiculo,chave:randomUUID()});
    assert.equal(e.veiculos[0].compra,veiculo.compra);
    await modulo(g,'estoque','fin_listar');
    assert.equal((await modulo(g,'preparacao')).data.clientes.length,1);
    assert.equal((await modulo(g,'anuncios')).data.veiculos.length,1);
    const {data:c}=await modulo(g,'crm','captar',{nome:'Teste sintético',telefone:'11900001111',
      email:'',origem:'Manual',veiculo:'Lume',chave:randomUUID(),responsavel:'3'});
    assert.equal(c.leads.length,1);
    assert.equal((await pedir(g,'custos',custo,201)).data.valor,12599);
    await pedir(g,'custos',custo);
    assert.equal((await pedir(g,'custos')).data.itens.length,1);
  });
  for(const [campo,outro] of [['placa',{chassi:'1M8GDM9AXKP042788'}],['chassi',{placa:'PRD1A42'}]]){
    await t.test('Avaliação com duplicidade por '+campo+' preserva o campo da RPC',async()=>{
      const laudo={etapa:1,estado:'Em bom estado',pericia:'',documentacao:'',fotos:[],previsoes:[]};
      const r=await modulo(g,'preparacao','salvar',{id:randomUUID(),versao:0,veiculo:{...veiculo,...outro},laudo},409);
      assert.equal(r.campo,campo);
    });
  }
  await t.test('Vendedor vê somente estoque permitido e atendimento próprio',async()=>{
    const {data:p}=await modulo(v,'estoque');
    assert.equal(p.gestor,false);
    assert.equal(p.veiculos.length,1);
    assert.ok(!Object.hasOwn(p.veiculos[0],'compra'));
    assert.equal((await modulo(v,'crm')).data.leads.length,1);
    await pedir(v,'custos',null,403);
    await modulo(v,'estoque','fin_listar',{},403);
    for(const rota of ['pessoas','preparacao','anuncios'])await modulo(v,rota,'listar',{},403);
    await pedir(v,'conta',{acao:'trocar',loja:'1',destino:'2'},404);
  });
  await t.test('Troca entre lojas, aba antiga, leitura isolada e retorno',async()=>{
    await pedir(f,'conta',{acao:'trocar',loja:'2',destino:'1'},404);
    await trocar(g,'2');
    for(const rota of modulos)await modulo(g,rota,'listar',{},404,'1');
    await pedir(g,'custos',null,404,'1');
    await pedir(g,'custos',custo,404,'1');
    for(const perfil of [f,g]){
      assert.equal((await pedir(perfil,'custos')).data.itens.length,0);
      assert.equal((await modulo(perfil,'pessoas')).data.pessoas.length,0);
      assert.equal((await modulo(perfil,'estoque')).data.veiculos.length,0);
      assert.equal((await modulo(perfil,'anuncios')).data.veiculos.length,0);
      assert.equal((await modulo(perfil,'crm')).data.leads.length,0);
    }
    await pedir(f,'custos',{...custo,valor:'43,00'},201);
    assert.equal((await pedir(g,'custos')).data.itens[0].valor,4300);
    await trocar(g,'1');
    assert.equal((await pedir(g,'custos')).data.itens[0].valor,12599);
  });
  await t.test('Revogar sessão de outra janela invalida a próxima chamada com cookie preservado',async()=>{
    const outra=await entrar('gestor');
    const {data}=await pedir(g,'conta',{acao:'sessoes'});
    assert.equal(data.sessoes.length,2);
    const alvo=data.sessoes.find(x=>!x.atual);
    await pedir(v,'conta',{acao:'revogar',id:alvo.id},404);
    const r=await pedir(g,'conta',{acao:'revogar',id:alvo.id});
    assert.equal(r.data.sessoes.length,1);
    await pedir(outra,'custos',null,401);
    await pedir(outra,'conta',{acao:'painel'},401);
    for(const rota of modulos)await modulo(outra,rota,'listar',{},401);
    await pedir(g,'conta',{acao:'painel'});
  });
  await t.test('Saída invalida o cookie em todos os perfis',async()=>{
    for(const perfil of [g,v,f])await sair(perfil);
    assert.equal(saidas,3);
    assert.deepEqual(falhas,[]);
    assert.equal(chamadas.size,operacoes.size);
  });
  t.diagnostic(total+' chamadas à API, '+chamadas.size+' RPC distintas, '+recusas+' recusas do banco.');
});
