// Ensaio optativo em cluster PostgreSQL nativo, vazio e descartável.
// Nunca aceita destino remoto ou lê configuração de conexão da aplicação.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile, readdir, mkdtemp, mkdir, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { consumirLote } from '../../packages/integrations/entregas.ts';

const require=createRequire(import.meta.url);
const consulta='select app_private.enfileirar($1,$2,$3,$4) as id';
const id=()=>randomUUID().replaceAll('-','');
const tempo=inicio=>Math.round(performance.now()-inicio);

test('INF-07 e INF-08 · duas conexões, confirmação perdida, cópia e retorno',{timeout:60000},async t=>{
  const port=Number(process.env.RP_PG_TESTE_PORTA);
  assert.ok(Number.isInteger(port)&&port>1024&&port<65536 && process.env.RP_PG_TESTE_SENHA,
    'Defina porta e senha de um cluster local de testes descartável.');
  assert.equal(require('pg/package.json').version,'8.23.1');
  const {Client}=require('pg');
  const clientes=new Set();
  t.after(async()=>{await Promise.allSettled([...clientes].map(c=>c.end()))});
  async function conectar(database){
    const c=new Client({host:'127.0.0.1',port,database,user:'postgres',ssl:false,
      password:process.env.RP_PG_TESTE_SENHA,connectionTimeoutMillis:4000,statement_timeout:8000});
    await c.connect();
    clientes.add(c);
    return c;
  }
  async function fechar(c){await c.end();clientes.delete(c)}
  const origem='rp_teste_'+id(), copia='rp_copia_'+id();
  const admin=await conectar('postgres');
  const ocupado=await admin.query("select datname from pg_database where not datistemplate and datname<>'postgres'");
  assert.equal(ocupado.rowCount,0,'O ensaio requer um cluster sem outras bases.');
  assert.equal((await admin.query('show listen_addresses')).rows[0].listen_addresses,'127.0.0.1');
  await admin.query('create database '+origem+' template template0');
  await fechar(admin);
  const db=await conectar(origem);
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
  const pasta=new URL('../../supabase/migrations/',import.meta.url);
  for(const file of (await readdir(pasta)).filter(f=>f.endsWith('.sql')).sort()){
    await db.query('begin');
    await db.query(await readFile(new URL(file,pasta),'utf8'));
    await db.query('commit');
  }
  await db.query(`
    insert into app_private.revendas (ativa) values(true),(true);
    insert into auth.users values (gen_random_uuid());
    insert into app_private.usuarios(auth_id) select id from auth.users;
    insert into app_private.usuario_revenda(revenda_id,usuario_id,gerencia_custos) values(1,1,true);
    insert into auth.sessions select gen_random_uuid(),id from auth.users;
    insert into app_private.sessoes(id,usuario_id,revenda_id,revogada_em)
      select id,1,1,now() from auth.sessions;`);
  const a=await conectar(origem),b=await conectar(origem);
  assert.equal(new Set([a.processID,b.processID,db.processID]).size,3);
  await Promise.all([a,b].map(c=>c.query('set role service_role')));
  const inicio=performance.now();
  const evento=randomUUID();
  const inserir=(c,loja)=>c.query(consulta,[loja,evento,'simulado',{teste:true}]).then(r=>r.rows[0].id);
  // Assegurar bloqueio real na chave única antes do commit do primeiro produtor.
  await a.query('begin');
  const um=await inserir(a,'1');
  const outro=inserir(b,'1');
  let bloqueada=false;
  try{
    while(!bloqueada && tempo(inicio)<4000){
      bloqueada=(await db.query('select $1::int=any(pg_blocking_pids($2)) as espera',
          [a.processID,b.processID])).rows[0].espera;
      if(!bloqueada)await new Promise(resolve=>setTimeout(resolve,20));
    }
  }finally{await a.query('commit')}
  assert.equal(await outro,um);
  assert.equal(bloqueada,true);
  const dois=await inserir(b,'2');
  assert.notEqual(um,dois);
  await a.query('begin');
  const reservar='select * from app_private.reservar($1,10)';
  const papel=(await a.query(reservar,['1'])).rows[0];
  assert.equal(papel.entrega_id,um);
  assert.equal((await b.query(reservar,['1'])).rowCount,0);
  await a.query('commit');
  const efeitos=[];
  const parceiro={
    async consultar(revenda,id){return efeitos.some(e=>e.revenda===revenda&&e.id===id)},
    async enviar({revenda,id}){efeitos.push({revenda,id})}
  };
  await parceiro.enviar({revenda:'1',id:um});
  await fechar(a); // Encerramento depois do aceite e antes da confirmação.
  assert.equal((await consumirLote(b,parceiro,'2',10)).confirmadas,1);
  await fechar(b);
  const duracao=tempo(inicio);
  assert.ok(duracao<30000);
  await db.query('begin');
  await db.query('alter table app_private.entregas add column incompleta text');
  await assert.rejects(db.query('alter table app_private.entregas add column incompativel text not null'),{code:'23502'});
  await db.query('rollback');
  assert.equal((await db.query("select 1 from information_schema.columns where table_schema='app_private' and table_name='entregas' and column_name='incompleta'")).rowCount,0);
  const raiz=await mkdtemp(join(tmpdir(),'rp-f0-arquivos-'));
  const arquivo=join(raiz,'sentinela.txt');
  await writeFile(arquivo,'arquivo sintético '+evento);
  const dados=async c=>(await c.query(`
    select (select count(*) from app_private.usuario_revenda) as vinculos,
           (select count(*) from app_private.sessoes where revogada_em is not null) as revogadas,
           (select jsonb_agg(to_jsonb(e) order by revenda_id) from app_private.entregas e) as entregas,
           (select jsonb_agg(to_jsonb(t) order by revenda_id) from app_private.tentativas t) as tentativas`)).rows[0];
  const antes=await dados(db);
  assert.equal(antes.revogadas,'1');
  assert.equal(antes.vinculos,'1');
  assert.equal(antes.entregas.length,2);
  await fechar(db);
  const inicioCopia=performance.now();
  const controle=await conectar('postgres');
  await controle.query('create database '+copia+' template '+origem);
  await fechar(controle);
  await mkdir(join(raiz,'copia'));
  const recuperado=join(raiz,'copia','sentinela.txt');
  await copyFile(arquivo,recuperado);
  assert.deepEqual(await readFile(recuperado),await readFile(arquivo));
  const recuperada=await conectar(copia);
  assert.deepEqual(await dados(recuperada),antes);
  const duracaoCopia=tempo(inicioCopia);
  // Antecipar só o prazo da cópia. O produtor não recebe acesso a essa operação.
  await recuperada.query("update app_private.entregas set disponivel_em=now()-interval '1 second' where revenda_id=1 and id=$1",[um]);
  const retomada=performance.now();
  const consumidor=await conectar(copia);
  await consumidor.query('set role service_role');
  assert.deepEqual(await consumirLote(consumidor,parceiro,'1',10),
    {reservadas:1,confirmadas:1,falhas:0,reconciliadas:1});
  for(const loja of ['1','2'])assert.equal((await consumirLote(consumidor,parceiro,loja,10)).reservadas,0);
  assert.deepEqual(efeitos,[{revenda:'1',id:um},{revenda:'2',id:dois}]);
  const historico=await recuperada.query('select resultado from app_private.tentativas order by revenda_id,numero');
  assert.deepEqual(historico.rows.map(r=>r.resultado),['expirada','confirmada','confirmada']);
  const original=await conectar(origem);
  assert.deepEqual(await dados(original),antes);
  const duracaoRetomada=tempo(retomada);
  assert.ok(duracaoRetomada+duracao<30000);
  t.diagnostic(JSON.stringify({conexoes:3,lote:10,submissoes:3,efeitos:efeitos.length,
    entregaMs:duracao,copiaLocalMs:duracaoCopia,retomadaMs:duracaoRetomada,perda:0}));
});
