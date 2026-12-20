import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = new URL(
  "../../supabase/migrations/20261219024055_fundacao.sql",
  import.meta.url,
);
const uuid = (id) => "00000000-0000-4000-8000-" + String(id).padStart(12, "0");
const managerA = { sub: uuid(1), session_id: uuid(11) };
const sellerA = { sub: uuid(2), session_id: uuid(12) };
const managerB = { sub: uuid(3), session_id: uuid(13) };

const authFixture = `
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
  grant usage on schema auth to anon, authenticated, service_role;
`;

async function seed(db) {
  for (const { sub, session_id } of [managerA, sellerA, managerB]) {
    await db.query("insert into auth.users values ($1)", [sub]);
    await db.query("insert into auth.sessions values ($1, $2)", [session_id, sub]);
    await db.query("insert into app_private.usuarios (auth_id) values ($1)", [sub]);
  }
  await db.query("insert into auth.sessions values ($1, $2)", [uuid(14), managerA.sub]);
  await db.exec(`
    insert into app_private.revendas (ativa) values (true), (true);
    insert into app_private.usuario_revenda (revenda_id, usuario_id, gerencia_custos)
      values (1, 1, true), (1, 2, false), (2, 3, true), (2, 1, true);
    insert into app_private.sessoes (id, usuario_id, revenda_id)
      values ('${uuid(11)}', 1, 1), ('${uuid(12)}', 2, 1),
             ('${uuid(13)}', 3, 2), ('${uuid(14)}', 1, 2);
  `);
}

// Only this test harness supplies claims. Real sessions require verified credentials.
function asRole(db, role, claims = {}) {
  assert.ok(["anon", "authenticated", "service_role"].includes(role));
  return (sql, params = []) =>
    db.transaction(async (tx) => {
      await tx.exec("set local role " + role);
      await tx.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(claims),
      ]);
      return (await tx.query(sql, params)).rows;
    });
}

async function accessChecks(db) {
  const anon = asRole(db, "anon");
  const a = asRole(db, "authenticated", managerA);
  const b = asRole(db, "authenticated", managerB);
  const seller = asRole(db, "authenticated", sellerA);
  const worker = asRole(db, "service_role");
  const list = "select revenda_id::int as loja, valor::text from app_private.custos";
  const add = "insert into app_private.custos (revenda_id, valor) values ($1, $2)";
  const edit = "update app_private.custos set valor = 9.37 where revenda_id = $1 returning valor::text";
  const remove = "delete from app_private.custos where revenda_id = $1 returning valor::text";
  const denied = { code: "42501" };
  await assert.rejects(anon(list), denied);
  await assert.rejects(worker(list), denied);
  await assert.rejects(a("select * from app_private.sessoes"), denied);
  await assert.rejects(a("update app_private.usuario_revenda set gerencia_custos = true"), denied);
  await assert.rejects(a("select * from app_private.entregas"), denied);
  await assert.rejects(a("select * from app_private.reservar(1, 1)"), denied);
  await assert.rejects(a("select app_private.enfileirar(1, $1, 'mock', '{}')", [uuid(99)]), denied);
  await assert.rejects(a("select app_private.finalizar(1, $1, $2, true)", [uuid(99), uuid(100)]), denied);
  await assert.rejects(worker("select * from app_private.entregas"), denied);
  await a(add, [1, "12.30"]);
  await b(add, [2, "17.00"]);
  await assert.rejects(a(add, [2, "1.00"]), denied);
  await assert.rejects(seller(add, [1, "1.00"]), denied);
  await assert.rejects(a(add, [1, "0.00"]), { code: "23514" });
  await assert.rejects(a("update app_private.custos set revenda_id = 2"), denied);
  assert.deepEqual(await a(list), [{ loja: 1, valor: "12.30" }]);
  assert.deepEqual(await b(list), [{ loja: 2, valor: "17.00" }]);
  assert.deepEqual(await seller(list), []);
  assert.deepEqual(await seller(edit, [1]), []);
  assert.deepEqual(await seller(remove, [1]), []);
  assert.deepEqual(await a(edit, [2]), []);
  assert.deepEqual(await a(remove, [2]), []);
  assert.deepEqual(await b(edit, [2]), [{ valor: "9.37" }]);
  assert.deepEqual(await b(remove, [2]), [{ valor: "9.37" }]);
  for (const claims of [
    {},
    { sub: managerA.sub },
    { ...managerB, session_id: managerA.session_id },
    { ...sellerA, user_metadata: { gerencia_custos: true, revenda_id: 2 } },
    { ...managerA, session_id: "invalid" },
  ]) {
    assert.deepEqual(await asRole(db, "authenticated", claims)(list), []);
  }

  const toggle = (state) =>
    db.query("update app_private.usuario_revenda set ativo = $1 where usuario_id = 1 and revenda_id = 1", [state]);
  await toggle(false);
  assert.deepEqual(await a(list), []);
  await toggle(true);
  assert.equal((await a(list)).length, 1);
  for (const [table, active] of [["usuarios", "ativo"], ["revendas", "ativa"]]) {
    await db.exec(`update app_private.${table} set ${active} = false where id = 1`);
    assert.deepEqual(await a(list), []);
    await db.exec(`update app_private.${table} set ${active} = true where id = 1`);
    assert.equal((await a(list)).length, 1);
  }
  const revoke = "select app_private.revogar_sessoes($1) as count";
  assert.deepEqual(await b(revoke, [uuid(11)]), [{ count: 0 }]);
  assert.deepEqual(await a(revoke, [uuid(11)]), [{ count: 1 }]);
  assert.deepEqual(await a(list), []);
  await assert.rejects(a(add, [1, "4.20"]), denied);
  assert.deepEqual(await a(revoke, [null]), [{ count: 0 }]);
  const otherSession = asRole(db, "authenticated", { ...managerA, session_id: uuid(14) });
  assert.equal((await otherSession("select * from app_private.sessao_atual()")).length, 1);
  assert.deepEqual(await otherSession(revoke, [null]), [{ count: 1 }]);
  assert.deepEqual(await otherSession("select * from app_private.sessao_atual()"), []);
  await db.query("delete from auth.sessions where id = $1", [uuid(13)]);
  assert.deepEqual(await b("select * from app_private.sessao_atual()"), []);
}

async function deliveryChecks(db) {
  const worker = asRole(db, "service_role");
  const event = uuid(101);
  const receive = (store, data = { amount: "7.90" }, destination = "mock") =>
    worker("select app_private.enfileirar($1, $2, $3, $4) as id", [
      store, event, destination, JSON.stringify(data),
    ]).then(([row]) => row.id);
  const claim = (store, limit = 1) =>
    worker("select * from app_private.reservar($1, $2)", [store, limit]);
  const finish = (job, ok, store = job.revenda_id) =>
    worker("select app_private.finalizar($1, $2, $3, $4) as changed", [
      store, job.entrega_id, job.reserva, ok,
    ]).then(([row]) => row.changed);
  // Advance only the persisted deadline, without adding a clock override to worker permissions.
  const expire = (id) => db.query(
    "update app_private.entregas set disponivel_em = now() - interval '1 second' where id = $1",
    [id],
  );
  const [first, duplicate, second] = await Promise.all([receive(1), receive(1), receive(2)]);
  assert.equal(first, duplicate);
  assert.notEqual(first, second);
  await assert.rejects(receive(1, { amount: "9.90" }), { code: "22023" });
  await assert.rejects(claim(1, 101), { code: "22023" });
  await assert.rejects(claim(1, 0), { code: "22023" });
  const claims = (await Promise.all([claim(1), claim(1)])).flat();
  assert.equal(claims.length, 1);
  const [a] = claims;
  const [b] = await claim(2);
  assert.equal(a.entrega_id, first);
  assert.equal(b.entrega_id, second);
  assert.equal(a.evento_id, event);
  assert.deepEqual(a.dados, { amount: "7.90" });
  assert.equal(a.reconciliar, false);
  assert.equal(a.tentativa, 1);
  assert.equal(await finish(a, true, 2), false);

  // The partner accepted A, then the consumer lost its response before acknowledgement.
  const deliveries = [];
  const partner = (job) => deliveries.push(job.entrega_id);
  partner(a);
  partner(b);
  assert.equal(await finish(b, true), true);
  assert.equal(await finish(b, true), false);
  await expire(first);
  assert.equal(await finish(a, true), false);
  const [retry] = await claim(1);
  assert.equal(retry.entrega_id, first);
  assert.equal(retry.tentativa, 2);
  assert.equal(retry.reconciliar, true);
  assert.notEqual(retry.reserva, a.reserva);
  if (!retry.reconciliar || !deliveries.includes(retry.entrega_id)) partner(retry);
  assert.equal(await finish(a, true), false);
  assert.equal(await finish(retry, true), true);
  assert.deepEqual(deliveries, [first, second]);
  assert.equal(await receive(1), first);
  assert.deepEqual(await claim(1), []);
  assert.deepEqual(await claim(2), []);

  const third = await receive(1, {}, "second-destination");
  assert.notEqual(first, third);
  for (let attempt = 1; attempt <= 5; attempt++) {
    const [job] = await claim(1);
    assert.equal(job.tentativa, attempt);
    assert.equal(await finish(job, false), true);
    assert.deepEqual(await claim(1), []);
    if (attempt < 5) {
      const delay = await db.query(`
        select extract(epoch from (e.disponivel_em - t.encerrada_em))::int as seconds
        from app_private.entregas e join app_private.tentativas t
          on e.revenda_id = t.revenda_id and e.id = t.entrega_id and e.tentativas = t.numero
        where e.id = $1
      `, [third]);
      assert.equal(delay.rows[0].seconds, [60, 300, 900, 3600][attempt - 1]);
      await expire(third);
    }
  }
  const { rows } = await db.query(`
    select resultado, count(*)::int as total from app_private.tentativas
    group by resultado order by resultado
  `);
  assert.deepEqual(rows, [
    { resultado: "confirmada", total: 2 },
    { resultado: "expirada", total: 1 },
    { resultado: "falha", total: 5 },
  ]);
  const halted = await db.query(
    "select disponivel_em = 'infinity'::timestamptz as parada from app_private.entregas where id = $1",
    [third],
  );
  assert.equal(halted.rows[0].parada, true);
}

async function restoreChecks(source) {
  const producer = asRole(source, "service_role");
  const resume = "select * from app_private.reservar(1, 10)";
  const enqueue = "select app_private.enfileirar(1, $1, 'mock', '{}') as id";
  const event = uuid(201);
  const [{ id }] = await producer(enqueue, [event]);
  const [accepted] = await producer(resume);
  assert.equal(accepted.entrega_id, id);
  const backup = await source.dumpDataDir("none");
  const restored = new PGlite({ loadDataDir: backup });
  try {
    assert.deepEqual(await snapshot(restored), await snapshot(source));
    const revoked = asRole(restored, "authenticated", managerA);
    assert.deepEqual(await revoked("select * from app_private.custos"), []);
    const consumer = asRole(restored, "service_role");
    assert.deepEqual(await consumer(enqueue, [event]), [{ id }]);
    assert.deepEqual(await consumer(resume), []);
    await restored.query(
      "update app_private.entregas set disponivel_em = now() - interval '1 second' where id = $1",
      [id],
    );
    const [next] = await consumer(resume);
    assert.equal(next.entrega_id, accepted.entrega_id);
    assert.equal(next.reconciliar, true);
    assert.notEqual(next.reserva, accepted.reserva);
    const result = await consumer("select app_private.finalizar(1, $1, $2, true) as ok", [
      id, next.reserva,
    ]);
    assert.deepEqual(result, [{ ok: true }]);
    assert.deepEqual(await consumer(resume), []);
  } finally {
    await restored.close();
  }
}

async function snapshot(db) {
  const schema = await db.query(`
    select table_name, column_name, data_type, is_nullable
    from information_schema.columns where table_schema = 'app_private'
    order by table_name, ordinal_position
  `);
  const tables = await db.query(`
    select relname, relrowsecurity from pg_class
    where relnamespace = 'app_private'::regnamespace and relkind = 'r' order by relname
  `);
  assert.equal(tables.rows.length, 7);
  const counts = {};
  for (const { relname, relrowsecurity } of tables.rows) {
    assert.equal(relrowsecurity, true, relname);
    assert.match(relname, /^[a-z_]+$/);
    const result = await db.query("select count(*)::int as total from app_private." + relname);
    counts[relname] = result.rows[0].total;
  }
  return { schema: schema.rows, counts };
}

test("database foundation rebuilds twice with isolated access and resumable deliveries", async (t) => {
  const sql = await readFile(migration, "utf8");
  let baseline;
  for (const pass of [1, 2]) {
    const db = new PGlite();
    try {
      await db.exec(authFixture);
      await db.exec(sql);
      await seed(db);
      await t.test("revocable sessions and scoped costs #" + pass, () => accessChecks(db));
      await t.test("delivery, duplicate, crash and bounded retry #" + pass, () => deliveryChecks(db));
      const before = await snapshot(db);
      await assert.rejects(db.transaction(async (tx) => {
        await tx.exec("alter table app_private.custos add column incomplete text");
        await tx.exec("alter table app_private.custos add column incompatible text not null");
      }), { code: "23502" });
      assert.deepEqual(await snapshot(db), before);
      if (baseline) assert.deepEqual(before, baseline);
      baseline = before;
      if (pass === 2) {
        await t.test("restore a private database with an interrupted lease", () => restoreChecks(db));
      }
    } finally {
      await db.close();
    }
  }
});
