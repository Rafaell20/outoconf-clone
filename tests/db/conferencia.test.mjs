import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const sha = (text) => createHash("sha256").update(text).digest("hex");
const migrations = ["20261219024055_fundacao.sql", "20261219024056_conferencia.sql"];
const denied = { code: "42501" };

async function prepare(db) {
  await db.exec(`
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
  `);
  for (const file of migrations) {
    await db.exec(await readFile(new URL("../../supabase/migrations/" + file, import.meta.url), "utf8"));
  }
  for (const n of [1, 2, 3]) {
    await db.query("insert into auth.users values ($1)", [id(n)]);
    await db.query("insert into auth.sessions values ($1, $2)", [id(n + 10), id(n)]);
    await db.query("insert into app_private.usuarios (auth_id) values ($1)", [id(n)]);
    await db.query("insert into app_private.revendas (ativa) values (true)");
  }
  await db.exec(`
    insert into app_private.usuario_revenda (revenda_id, usuario_id, gerencia_custos)
      values (1, 1, true), (2, 2, true), (1, 3, false), (2, 1, true);
    insert into app_private.sessoes (id, usuario_id, revenda_id) values
      ('${id(11)}', 1, 1), ('${id(12)}', 2, 2), ('${id(13)}', 3, 1);
  `);
}

function actor(db, n, role = "authenticated") {
  assert.ok(["authenticated", "anon", "service_role"].includes(role));
  return (sql, args = []) => db.transaction(async (tx) => {
    await tx.exec("set local role " + role);
    await tx.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({
        sub: id(n), session_id: id(n + 10),
        user_metadata: { gerencia_custos: true, revenda_id: 2 },
      }),
    ]);
    return (await tx.query(sql, args)).rows;
  });
}

const batch = async (run, digest) =>
  (await run("select conferencia.abrir_lote($1) as id", [digest]))[0].id;
const item = async (run, lot, key, fields = {}) =>
  (await run(`select conferencia.registrar_item(
    $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14
  ) as id`, [
    lot, key, fields.period, fields.category, fields.description, fields.amount,
    fields.due, fields.paid, fields.vehicle, fields.reasons ?? [], fields.page,
    fields.bank, fields.status, JSON.stringify(fields.dates ?? {}),
  ].map((value) => value ?? null)))[0].id;
const decide = async (run, row, status) =>
  (await run("select conferencia.revisar_item($1,$2) as alterado", [row, status]))[0].alterado;
const digest = sha("synthetic file A");
const key = sha("synthetic stable row");
const fields = {
  period: "2026-03", category: "preparacao", description: "Synthetic expense",
  amount: 120019, due: "2026-03-12", paid: null, vehicle: "Example A",
  reasons: ["partial_date"], page: 4, bank: "Example Bank", status: "pending",
  dates: { vencimento: "12/03", pagamento: "unknown" },
};

test("cost history stays in private staging, scoped to a live membership", async (t) => {
  const db = new PGlite();
  try {
    await prepare(db);
    const a = actor(db, 1);
    const b = actor(db, 2);
    const seller = actor(db, 3);
    const [first, repeated, other] = await Promise.all([
      batch(a, digest), batch(a, digest.toUpperCase()), batch(b, digest),
    ]);
    assert.equal(first, repeated);
    assert.notEqual(first, other);
    const [x, y, z] = await Promise.all([
      item(a, first, key, fields), item(a, first, key, fields), item(b, other, key, fields),
    ]);
    assert.equal(x, y);
    assert.notEqual(x, z);

    await t.test("an active store is mandatory even for another authorized membership", async () => {
      for (const table of ["lotes", "itens", "ocorrencias"]) {
        const list = "select revenda_id::int as loja from conferencia." + table;
        assert.deepEqual(await a(list), [{ loja: 1 }]);
        assert.deepEqual(await b(list), [{ loja: 2 }]);
        assert.deepEqual(await seller(list), []);
        for (const role of ["anon", "service_role"]) {
          await assert.rejects(actor(db, 1, role)(list), denied);
        }
        await assert.rejects(a("delete from conferencia." + table), denied);
        await assert.rejects(a("insert into conferencia." + table + " default values"), denied);
      }
      await assert.rejects(a("update conferencia.itens set estado='ignorado'"), denied);
      await assert.rejects(batch(seller, digest), denied);
      await assert.rejects(item(seller, first, key, fields), denied);
      await assert.rejects(decide(seller, x, "ignorado"), denied);
      await assert.rejects(item(a, other, key, fields), denied);
      assert.equal(await decide(a, z, "revisado"), false);
      assert.deepEqual(await b("select estado from conferencia.itens"), [{ estado: "em_revisao" }]);
    });

    await t.test("a second file preserves the first decision and keeps page provenance", async () => {
      assert.equal(await decide(a, x, "revisado"), true);
      const [review] = await a("select * from conferencia.itens where id=$1", [x]);
      assert.equal(review.estado, "revisado");
      assert.equal(Number(review.revisado_por), 1);
      assert.ok(review.revisado_em);
      assert.equal(Number(review.valor_centavos), fields.amount);
      assert.deepEqual(review.datas_origem, fields.dates);
      assert.deepEqual(review.motivos, fields.reasons);
      assert.equal(await decide(a, x, "ignorado"), false);
      const next = await batch(a, sha("synthetic file B"));
      assert.equal(await item(a, next, key, { ...fields, page: 9 }), x);
      assert.equal(await item(a, next, key, { ...fields, page: 9 }), x);
      assert.deepEqual(await a("select * from conferencia.itens where id=$1", [x]), [review]);
      assert.deepEqual(await a(`
        select pagina_origem from conferencia.ocorrencias
        where item_id=$1 order by pagina_origem
      `, [x]), [{ pagina_origem: 4 }, { pagina_origem: 9 }]);
      await assert.rejects(item(a, first, key, { ...fields, amount: 888 }), { code: "22023" });
      assert.deepEqual(await a("select * from conferencia.itens where id=$1", [x]), [review]);
    });

    await t.test("unresolved fields are nullable and never invent a payment", async () => {
      const partial = await item(a, first, "partial-1", {
        reasons: ["missing_date", "missing_amount"], dates: { data: "03/??" },
      });
      const [row] = await a("select * from conferencia.itens where id=$1", [partial]);
      assert.equal(row.valor_centavos, null);
      assert.equal(row.pagamento, null);
      assert.equal(row.vencimento, null);
      assert.equal(row.estado, "em_revisao");
      assert.equal(row.revisado_em, null);
      assert.equal(await decide(a, partial, "ignorado"), true);
      assert.equal(await item(a, first, "partial-1", {
        reasons: ["missing_date", "missing_amount"], dates: { data: "03/??" },
      }), partial);
      assert.deepEqual(await a("select estado from conferencia.itens where id=$1", [partial]),
        [{ estado: "ignorado" }]);
      await item(a, first, "paid-1", { ...fields, paid: "2026-03-10", status: "paid" });
      const { rows } = await db.query(`
        select (select count(*)::int from app_private.custos) as costs,
               (select count(*)::int from app_private.entregas) as deliveries
      `);
      assert.deepEqual(rows, [{ costs: 0, deliveries: 0 }]);
    });

    await t.test("invalid source fields and unsupported decisions are rejected", async () => {
      await assert.rejects(batch(a, "g".repeat(64)), { code: "23514" });
      await assert.rejects(batch(a, digest.slice(1)), { code: "23514" });
      await assert.rejects(item(a, first, "  ", fields), { code: "23514" });
      for (const bad of [
        { page: 0 }, { period: "2026-00" }, { dates: [] }, { dates: { data: [] } },
        { dates: { arquivo: "unrelated" } }, { reasons: [null] }, { reasons: [""] },
      ]) {
        await assert.rejects(item(a, first, "invalid", { ...fields, ...bad }), { code: "23514" });
      }
      await assert.rejects(decide(b, z, "pago"), { code: "22023" });
      assert.deepEqual(await b("select estado from conferencia.itens"), [{ estado: "em_revisao" }]);
    });

    await t.test("access is rechecked after permission changes and session revocation", async () => {
      await db.exec("update app_private.usuario_revenda set gerencia_custos=false where revenda_id=1");
      assert.deepEqual(await a("select * from conferencia.lotes"), []);
      await assert.rejects(batch(a, digest), denied);
      await db.exec("update app_private.usuario_revenda set gerencia_custos=true where revenda_id=1 and usuario_id=1");
      assert.equal((await a("select * from conferencia.lotes")).length, 2);
      await a("select app_private.revogar_sessoes(null)");
      assert.deepEqual(await a("select * from conferencia.itens"), []);
      await assert.rejects(item(a, first, key, fields), denied);
      await assert.rejects(decide(a, x, "ignorado"), denied);
    });
  } finally {
    await db.close();
  }
});
