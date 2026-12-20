import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import * as XLSX from "xlsx";

const colunas = [
  "Origem", "Página", "Competência", "Categoria", "Descrição", "Vencimento",
  "Situação", "Pagamento", "Valor (R$)", "Banco", "Veículo", "Alertas", "Revisão",
];
const primeiro = "Conferência sintética Alfa";
const segundo = "Conferência sintética Beta";
type Variante = "válida" | "origem duplicada" | "arquivo sem cabeçalho" | "célula com fórmula";

function planilha(variante: Variante) {
  const linhas = [
    ["RP-001", 1, "2026-12", "Operação fixa", primeiro, "12/12/2026",
      "Pendente", "", 123.45, "Banco Teste A", "Veículo Alfa", "", "Pendente"],
    [variante === "origem duplicada" ? "RP-001" : "RP-002", 1, "2026-12",
      "Operação fixa", segundo, "23/12/2026", "Pendente", "", null,
      "Banco Teste B", "Veículo Beta", "", "Pendente"],
  ];
  const aba = XLSX.utils.aoa_to_sheet(
    variante === "arquivo sem cabeçalho" ? linhas : [colunas, ...linhas],
  );
  if (variante === "célula com fórmula") {
    // Mesmo com um valor numérico em cache, a fórmula precisa ser rejeitada.
    aba.I2 = { t: "n", f: "100+23.45", v: 123.45 };
  }
  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, aba, "Lancamentos");
  return {
    name: "custos-sinteticos.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: XLSX.write(livro, { type: "buffer", bookType: "xlsx" }),
  };
}

async function semRolagemHorizontal(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const raiz = document.documentElement;
    return raiz.scrollWidth - raiz.clientWidth;
  })).toBeLessThanOrEqual(1);
}

async function abrirEImportar(page: Page, variante: Variante) {
  await page.goto("/conferencia");
  await expect(page.getByRole("heading", { level: 1, name: "Conferência de custos" })).toBeVisible();
  const seletor = page.getByLabel("Escolher planilha", { exact: true });
  await expect(seletor).toHaveAttribute("type", "file");
  await semRolagemHorizontal(page);

  const envios: string[] = [];
  page.context().on("request", (requisicao) => {
    if (["POST", "PUT", "PATCH"].includes(requisicao.method())) {
      envios.push(requisicao.method() + " " + new URL(requisicao.url()).pathname);
    }
  });
  await seletor.setInputFiles(planilha(variante));
  return envios;
}

test("Conferência local · revisar o valor ausente, baixar o XLSX e limpar os dados", async ({ page }) => {
  const envios = await abrirEImportar(page, "válida");
  const alfa = page.getByRole("article").filter({ hasText: primeiro });
  const beta = page.getByRole("article").filter({ hasText: segundo });
  await expect(alfa).toBeVisible();
  await expect(alfa).toContainText("123,45");
  await expect(beta).toBeVisible();
  await semRolagemHorizontal(page);

  await beta.getByRole("button", { name: "Editar", exact: true }).click();
  const valor = page.getByLabel("Valor (R$)", { exact: true });
  await expect(valor).toBeVisible();
  await valor.fill("678,90");
  await semRolagemHorizontal(page);
  await page.getByRole("button", { name: "Salvar revisão" }).click();
  await expect(beta).toContainText("678,90");
  await expect(alfa).toContainText("123,45");

  const aguardando = page.waitForEvent("download");
  await page.getByRole("button", { name: "Baixar conferência" }).click();
  const download = await aguardando;
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/i);
  const livro = XLSX.read(await readFile(await download.path()), { type: "buffer" });
  const linhas = livro.SheetNames.flatMap((nome) =>
    XLSX.utils.sheet_to_json<unknown[]>(livro.Sheets[nome], { header: 1, raw: true }),
  );
  for (const [descricao, quantia] of [[primeiro, 123.45], [segundo, 678.90]] as const) {
    const linha = linhas.find((campos) => campos.includes(descricao));
    expect(linha, descricao).toBeDefined();
    expect(linha?.some((campo) =>
      campo === quantia || String(campo).replace(/^R\$\s*/, "") === quantia.toFixed(2).replace(".", ","),
    )).toBe(true);
  }

  await page.getByRole("button", { name: "Limpar dados" }).click();
  await expect(alfa).toHaveCount(0);
  await expect(beta).toHaveCount(0);
  await semRolagemHorizontal(page);
  expect(envios).toEqual([]);
});

for (const variante of ["origem duplicada", "arquivo sem cabeçalho", "célula com fórmula"] as const) {
  test("Conferência local · rejeitar " + variante, async ({ page }) => {
    const envios = await abrirEImportar(page, variante);
    const alerta = page.getByRole("alert").filter({ hasText: /\S/ });
    await expect(alerta).toBeVisible();
    await expect(page.getByRole("article").filter({ hasText: primeiro })).toHaveCount(0);
    await expect(page.getByRole("article").filter({ hasText: segundo })).toHaveCount(0);
    await semRolagemHorizontal(page);
    expect(envios).toEqual([]);
  });
}
