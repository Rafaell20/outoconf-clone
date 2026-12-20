import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { exportar, modelo } from "../../apps/painel/lib/conferencia.ts";
import { importarConferencia } from "../../apps/painel/lib/importar.server.ts";

const hash = (bytes) => createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
const uuid = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const base = {
  id: "row-1", pagina: 3, mes: "2024-02", grupo: "Serviços", descricao: "Custo sintético",
  vencimento: "29/02/2024", pagamento: "28/02/2024", situacao: "Pago",
  centavos: 47503, banco: "Banco Simulado", veiculo: "Modelo teste",
  alertas: "", revisao: "Revisado",
};
const incomplete = {
  ...base, id: "row-2", pagina: 4, mes: "fev", vencimento: "30/02/2024", pagamento: "03/??",
  centavos: null, banco: "", veiculo: "", alertas: "Verificar origem", revisao: "Ignorado",
};
const namespace = "fixture-A";

// Verified authentication is provided by the caller, never by workbook cells.
function client(db, n) {
  return {
    transaction: (work) => db.transaction(async (tx) => {
      await tx.exec("set local role authenticated");
      await tx.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: uuid(n), session_id: uuid(10 + n) }),
      ]);
      return work(tx);
    }),
  };
}

async function prepare(db) {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key, user_id uuid references auth.users);
    create function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select (auth.jwt()->>'sub')::uuid;
    $$;
    grant usage on schema auth to authenticated;
  `);
  for (const name of ["20261219024055_fundacao.sql", "20261219024056_conferencia.sql"]) {
    await db.exec(await readFile(new URL("../../supabase/migrations/" + name, import.meta.url), "utf8"));
  }
  await db.exec("insert into app_private.revendas(ativa) values (true),(true)");
  for (const n of [1, 2, 3]) {
    const store = n === 3 ? 1 : n;
    await db.query("insert into auth.users values ($1)", [uuid(n)]);
    await db.query("insert into auth.sessions values ($1,$2)", [uuid(10 + n), uuid(n)]);
    await db.query("insert into app_private.usuarios(auth_id) values ($1)", [uuid(n)]);
    await db.query("insert into app_private.usuario_revenda(revenda_id, usuario_id, gerencia_custos) values ($1,$2,$3)",
      [store, n, n !== 3]);
    await db.query("insert into app_private.sessoes(id, usuario_id, revenda_id) values ($1,$2,$3)",
      [uuid(10 + n), n, store]);
  }
}

test("offline XLSX staging uses authenticated transactions and never posts expenses", async (t) => {
  const db = new PGlite();
  try {
    await prepare(db);
    const a = client(db, 1);
    const b = client(db, 2);
    const seller = client(db, 3);
    const read = (query, params = []) => a.transaction(async (tx) => (await tx.query(query, params)).rows);
    const counts = () => read(`select
      (select count(*)::int from conferencia.lotes) as lots,
      (select count(*)::int from conferencia.itens) as items,
      (select count(*)::int from conferencia.ocorrencias) as links`);
    const bytes = exportar([base, incomplete]);

    await t.test("stages exact cents, dates and flags, ignoring all spreadsheet decisions", async () => {
      const result = await importarConferencia(a, bytes, namespace);
      assert.equal(result.arquivoSha256, hash(bytes));
      assert.equal(result.candidatos, 2);
      assert.deepEqual(await read("select id, arquivo_sha256 from conferencia.lotes"),
        [{ id: result.loteId, arquivo_sha256: hash(bytes) }]);
      const [valid, partial] = await read(`
        select chave_origem, estado, revisado_por, pagina_origem, valor_centavos::text, competencia,
          vencimento::text, pagamento::text, datas_origem, banco, veiculo, motivos, situacao_origem
        from conferencia.itens order by pagina_origem
      `);
      assert.deepEqual(valid, {
        chave_origem: "fixture-A:row-1", estado: "em_revisao", revisado_por: null, pagina_origem: 3,
        valor_centavos: "47503", competencia: "2024-02", vencimento: "2024-02-29", pagamento: "2024-02-28",
        datas_origem: {}, banco: base.banco, veiculo: base.veiculo, motivos: [], situacao_origem: "Pago",
      });
      assert.equal(partial.estado, "em_revisao");
      assert.equal(partial.revisado_por, null);
      for (const key of ["valor_centavos", "competencia", "vencimento", "pagamento", "banco", "veiculo"]) {
        assert.equal(partial[key], null);
      }
      assert.deepEqual(partial.datas_origem, {competencia: "fev", vencimento: "30/02/2024", pagamento: "03/??"});
      assert.ok(partial.motivos.includes(incomplete.alertas));
      assert.ok(partial.motivos.length > 1);
    });

    await t.test("replays preserve human decisions, while each store has its own batch", async () => {
      await read("select conferencia.revisar_item(id, 'ignorado') from conferencia.itens where pagina_origem=3");
      const replay = await importarConferencia(a, bytes, namespace);
      assert.deepEqual(await counts(), [{ lots: 1, items: 2, links: 2 }]);
      const next = await importarConferencia(a, exportar([{ ...base, pagina: 7 }]), namespace);
      assert.notEqual(replay.loteId, next.loteId);
      assert.deepEqual(await counts(), [{ lots: 2, items: 2, links: 3 }]);
      assert.deepEqual(await read("select estado from conferencia.itens where pagina_origem=3"), [{ estado: "ignorado" }]);
      const other = await importarConferencia(b, bytes, namespace);
      assert.notEqual(other.loteId, replay.loteId);
      await assert.rejects(importarConferencia(seller, bytes, namespace), { code: "42501" });
      assert.deepEqual(await counts(), [{ lots: 2, items: 2, links: 3 }]);
    });

    await t.test("failure after a valid segment rolls back the new batch and all prior inserts", async () => {
      const before = await counts();
      const rows = Array.from({ length: 120 }, (_, i) => ({ ...base, id: "new-" + i }));
      rows.push({ ...base, centavos: 99999 }, { ...base, id: "last" });
      await assert.rejects(importarConferencia(a, exportar(rows), namespace), {code: "22023"});
      assert.deepEqual(await counts(), before);
      assert.deepEqual(await read("select valor_centavos::text, estado from conferencia.itens where pagina_origem=3"),
        [{ valor_centavos: "47503", estado: "ignorado" }]);
    });

    await t.test("rejects invalid input before writing and handles opaque source identifiers", async () => {
      const before = await counts();
      await assert.rejects(importarConferencia(a, modelo(), namespace), /vazia|sem lançamentos/i);
      for (const invalid of ["", "a:b", " ", "a".repeat(65)]) {
        await assert.rejects(importarConferencia(a, bytes, invalid), /fonte/i);
      }
      assert.deepEqual(await counts(), before);
      const odd = { ...base, id: "á / :".repeat(28), alertas: "a".repeat(410) };
      const custom = exportar([odd]);
      await importarConferencia(a, custom, "secondary");
      await importarConferencia(a, custom, "secondary");
      const [row] = await read("select chave_origem, motivos from conferencia.itens where chave_origem like 'secondary:%'");
      assert.match(row.chave_origem, /^secondary:sha256:[a-f0-9]{64}$/);
      assert.equal(row.motivos.join(""), odd.alertas);
      assert.deepEqual(await counts(), [{ lots: 3, items: 3, links: 4 }]);
    });

    const { rows } = await db.query(`select
      (select count(*)::int from app_private.custos) as costs,
      (select count(*)::int from app_private.entregas) as deliveries`);
    assert.deepEqual(rows, [{ costs: 0, deliveries: 0 }]);
  } finally {
    await db.close();
  }
});
