import { readFile, readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

export const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

export async function preparar(diretorio) {
  const db = new PGlite(diretorio);
  // Só o banco em memória dos testes habilita o serviço fictício de assinaturas.
  await db.exec("set rp.piloto_documentos = 'ativo'");
  await db.exec(`
    create table if not exists versoes_teste (arquivo text primary key);
  `);
  // O piloto anterior à publicação já aplicou estes mesmos arquivos.
  // Alinhar apenas os identificadores conhecidos, sem repetir o DDL em dados existentes.
  const anteriores=[
    ['20261218220000_fundacao.sql','20261219024055_fundacao.sql'],
    ['20261218221500_conferencia.sql','20261219024056_conferencia.sql'],
    ['20261219012526_painel_homologacao.sql','20261219024057_painel_homologacao.sql'],
    ['20261219030001_conta.sql','20261219025035_conta.sql'],
    ['20261219030002_equipe.sql','20261219025036_equipe.sql'],
    ['20261219030003_lojas.sql','20261219025038_lojas.sql'],
  ];
  if(diretorio)await db.transaction(async tx=>{
    for(const [antes,depois] of anteriores){
      await tx.query('update versoes_teste set arquivo=$2 where arquivo=$1',[antes,depois]);
    }
  });
  const versoes = (await db.query('select arquivo from versoes_teste')).rows.map(x => x.arquivo);
  if (!versoes.length) await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create table auth.sessions (id uuid primary key, user_id uuid references auth.users);
    create function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select (auth.jwt()->>'sub')::uuid;
    $$;
    grant usage on schema auth to authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  `);
  const pasta = new URL('../../supabase/migrations/', import.meta.url);
  await db.exec('create table if not exists auth.mfa_factors(user_id uuid references auth.users,status text)');
  for (const arquivo of (await readdir(pasta)).filter(f => f.endsWith('.sql')).sort()) {
    if (versoes.includes(arquivo)) continue;
    await db.transaction(async tx => {
      await tx.exec(await readFile(new URL(arquivo, pasta), 'utf8'));
      await tx.query('insert into versoes_teste values ($1)', [arquivo]);
    });
  }
  if (!versoes.length) await db.transaction(async tx => {
    await tx.exec('insert into app_private.revendas(ativa) values (true),(true)');
    for (const n of [1, 2, 3, 4]) {
      await tx.query('insert into auth.users values ($1)', [id(n)]);
      await tx.query('insert into app_private.usuarios(auth_id) values ($1)', [id(n)]);
    }
    await tx.exec(`
      insert into app_private.usuario_revenda(revenda_id,usuario_id,gerencia_custos)
      values (1,1,true),(2,2,true),(1,3,false),(1,4,true),(2,4,true);
    `);
  });
  return db;
}

export async function autenticar(db, n) {
  const claims = { sub:id(n), session_id:randomUUID() };
  await db.query('insert into auth.sessions values ($1,$2)', [claims.session_id, claims.sub]);
  return claims;
}

export function consultar(db, claims, role='authenticated') {
  if (!['anon','authenticated','service_role'].includes(role)) throw Error('Papel desconhecido');
  return (sql, params=[]) => db.transaction(async tx => {
    await tx.exec('set local role ' + role);
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    return (await tx.query(sql, params)).rows;
  });
}
