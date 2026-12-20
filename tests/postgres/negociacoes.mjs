// Executar apenas no cluster descartável do ensaio sob test-results/pg-negociacoes-<id>.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,readdir,realpath} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {basename,dirname,resolve} from 'node:path';
import {setTimeout as esperar} from 'node:timers/promises';

const require=createRequire(import.meta.url);
const host='127.0.0.1';

test('QA-NEG-03 · fechamento simultâneo da mesma saída em duas conexões PostgreSQL',{timeout:60000},async t=>{
  const port=Number(process.env.RP_PG_TESTE_PORTA),password=process.env.RP_PG_TESTE_SENHA;
  assert.ok(Number.isInteger(port)&&port>1024&&port<65536&&password&&process.env.RP_PG_TESTE_DADOS,
    'Defina porta, senha e diretório de um cluster de teste descartável.');
  const dados=await realpath(process.env.RP_PG_TESTE_DADOS);
  assert.equal(dirname(dados),await realpath(new URL('../../test-results',import.meta.url)));
  assert.match(basename(dados),/^pg-negociacoes-[a-zA-Z0-9]+$/);
  assert.equal(require('pg/package.json').version,'8.23.1');
  const {Client}=require('pg');
  const clientes=[];
  t.after(async()=>{await Promise.allSettled(clientes.map(c=>c.end()))});
  async function conectar(){
    const c=new Client({host,port,user:'postgres',database:'postgres',password,ssl:false,
      connectionTimeoutMillis:4000,statement_timeout:10000});
    await c.connect();
    clientes.push(c);
    assert.equal(resolve((await c.query('show data_directory')).rows[0].data_directory),dados);
    return c;
  }
  const db=await conectar();
  assert.equal((await db.query('show listen_addresses')).rows[0].listen_addresses,host);
  assert.equal((await db.query("select datname from pg_database where not datistemplate and datname<>'postgres'")).rowCount,0);
  await db.query(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create table auth.mfa_factors(user_id uuid references auth.users,status text);
    create table auth.sessions(id uuid primary key,user_id uuid references auth.users);
    create function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('request.jwt.claims', true),'')::jsonb
    $$;
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema auth to authenticated;`);
  const migracoes=new URL('../../supabase/migrations/',import.meta.url);
  for(const arquivo of (await readdir(migracoes)).filter(f=>f.endsWith('.sql')).sort()){
    await db.query('begin');
    await db.query(await readFile(new URL(arquivo,migracoes),'utf8'));
    await db.query('commit');
  }
  await db.query(`
    insert into app_private.revendas(ativa,nome_conta) values(true,'Matriz de teste');
    insert into auth.users values(gen_random_uuid()),(gen_random_uuid());
    insert into app_private.usuarios(auth_id) select id from auth.users;
    insert into app_private.usuario_revenda(revenda_id,usuario_id,gerencia_custos) values(1,1,true),(1,2,true);
    insert into app_private.equipe(revenda_id,usuario_id,nome,email,perfil) values
      (1,1,'Gestão A','a@example.invalid','Revenda'),(1,2,'Gestão B','b@example.invalid','Revenda');
    insert into auth.sessions select gen_random_uuid(),id from auth.users;`);
  const a=await conectar(),b=await conectar();
  assert.equal(new Set([a,b,db].map(c=>c.processID)).size,3);
  for(const [i,c] of [a,b].entries()){
    const claims=(await db.query(`select u.auth_id as sub,s.id as session_id from app_private.usuarios u
      join auth.sessions s on s.user_id=u.auth_id where u.id=$1`,[i+1])).rows[0];
    await c.query('set role authenticated');
    await c.query("select set_config('request.jwt.claims',$1,false)",[claims]);
    await c.query('select public.rp_entrar_conta()');
  }
  const veiculo={chave:randomUUID(),modalidade:'Compra',tipo:'Carro',placa:'TST1A23',chassi:'1M8GDM9AXKP042788',
    km:123,anoModelo:'2026',anoFabricacao:'2025',marca:'Auriva',modelo:'Lume',versaoModelo:'Essencial',
    cor:'Azul',compra:5000000,venda:6000000,canal:'Showroom',semFipe:false,zeroKm:false,
    autopropelido:false,serie:'',motor:'',opcionais:'',detalhes:{}};
  const item=(await a.query("select public.rp_estoque('1','entrar',$1) as p",[veiculo])).rows[0].p.veiculos[0];
  async function enviar(c,acao,dados){
    return (await c.query("select public.rp_negociacoes('1',$1,$2) as p",[acao,dados])).rows[0].p.negociacoes;
  }
  async function prepararVenda(c,documento){
    const nome='Cliente '+(c===a?'A':'B');
    const cliente=(await c.query("select public.rp_pessoas('1','salvar',$1) as p",
      [{nome,tipo:'PF',documento,detalhes:{}}])).rows[0].p.pessoas.find(p=>p.nome===nome).id;
    const chave=randomUUID();
    const n=(await enviar(c,'criar',{chave,tipo:'Venda',cliente,ciclo:item.id,versaoEstoque:item.versao,
      desconto:0,servicos:0,pagamentos:[{forma:'PIX',valor:item.venda,vencimento:'2027-02-15'}]})).find(x=>x.chave===chave);
    const aprovada=(await enviar(c,'aprovar',{id:n.id,versao:n.versao})).find(x=>x.id===n.id);
    assert.equal(aprovada.estado,'Aprovada');
    return {id:n.id,versao:aprovada.versao};
  }
  const vendaA=await prepararVenda(a,'97000001410'),vendaB=await prepararVenda(b,'00000000191');
  await a.query('begin');
  const resultado=await enviar(a,'finalizar',vendaA);
  const segunda=enviar(b,'finalizar',vendaB).then(()=>null,e=>e.code);
  let bloqueada=false;
  const inicio=performance.now();
  try{
    while(!bloqueada&&performance.now()-inicio<4000){
      bloqueada=(await db.query('select $1::int=any(pg_blocking_pids($2)) as espera',
        [a.processID,b.processID])).rows[0].espera;
      if(!bloqueada)await esperar(20);
    }
  }finally{await a.query('commit')}
  assert.equal(await segunda,'PT409');
  assert.equal(bloqueada,true);
  assert.deepEqual(await enviar(a,'finalizar',vendaA),resultado);
  assert.deepEqual((await db.query(`
    select (select count(*)::int from app_private.ciclos_estoque where encerrado_em is not null) as baixas,
      (select count(*)::int from app_private.negociacoes where estado='Finalizada') as vendas,
      (select count(*)::int from app_private.negociacao_historico where estado='Finalizada') as conclusoes,
      (select array_agg(negociacao) from app_private.negociacao_titulos) as titulos`)).rows[0],
    {baixas:1,vendas:1,conclusoes:1,titulos:[vendaA.id]});
});
