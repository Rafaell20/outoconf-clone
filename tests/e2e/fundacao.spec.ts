import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";

const custos = "/api/custos?loja=A";

function origem(baseURL: string | undefined) {
  if (!baseURL) throw new Error("Configure baseURL para testar a demonstração.");
  return { Origin: new URL(baseURL).origin };
}

async function verificarLargura(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const raiz = document.documentElement;
        return raiz.scrollWidth - raiz.clientWidth;
      }),
    )
    .toBeLessThanOrEqual(1);
}

async function navegarPorTab(page: Page, controle: Locator) {
  await expect(controle).toBeVisible();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    if (await controle.evaluate((elemento) => elemento.matches(":focus"))) break;
  }
  await expect(controle).toBeFocused();
  await expect(controle).toBeInViewport();
}

test("RP-001 · login inicia escuro e mantém o tema escolhido pelo teclado", async ({
  page,
}) => {
  await page.goto("/");
  const tema = page.getByRole("button", { name: "Alternar tema", exact: true });
  const raiz = page.locator("html");
  await expect(raiz).toHaveAttribute("data-theme", "dark");
  await verificarLargura(page);
  await navegarPorTab(page, tema);
  await page.keyboard.press("Enter");
  await expect(raiz).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(tema).toBeVisible();
  await expect(raiz).toHaveAttribute("data-theme", "light");
  await verificarLargura(page);
});

test("F0-H02 · cadastrar custo, recarregar, confirmar pagamento e sair", async ({
  page,
}) => {
  await page.goto("/");
  const entrar = page.getByRole("button", { name: "Entrar na demonstração" });
  const novo = page.getByRole("button", { name: "Novo custo" });
  const titulo = page.getByRole("heading", { name: "Custos", level: 1, exact: true });
  const linhas = page
    .getByRole("row")
    .or(page.getByRole("listitem"))
    .or(page.getByRole("article"));
  await entrar.click();
  await expect(titulo).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect(linhas.filter({ hasText: /R\$/ }).first()).toBeVisible();
  await verificarLargura(page);

  await novo.click();
  const dialogo = page.getByRole("dialog");
  await expect(dialogo).toBeVisible();
  await verificarLargura(page);
  await page.keyboard.press("Escape");
  await expect(dialogo).toBeHidden();
  await expect(novo).toBeFocused();
  await page.keyboard.press("Enter");

  const descricao = "Teste RP " + randomUUID().slice(0, 8);
  await dialogo.getByLabel("Descrição").fill(descricao);
  await dialogo.getByLabel("Valor (R$)").fill("123,45");
  const vencimento = dialogo.getByLabel("Vencimento");
  await expect(vencimento).toHaveAttribute("type", "date");
  await vencimento.fill("2031-12-15");
  await expect(dialogo.getByLabel("Categoria")).toHaveValue(/^operacional$/i);
  await dialogo.getByRole("button", { name: "Salvar custo" }).click();
  await expect(dialogo).toBeHidden();

  const linha = linhas.filter({ hasText: descricao }).first();
  await expect(linha.getByText(/^pendente$/i)).toBeVisible();
  await page.reload();
  await expect(titulo).toBeVisible();
  await expect(linha.getByText(/^pendente$/i)).toBeVisible();
  await expect(linha).toContainText(/R\$\s*123,45/);
  await verificarLargura(page);
  await linha.getByRole("button", { name: "Marcar como pago" }).click();
  await page.getByRole("button", { name: "Confirmar pagamento" }).click();
  await expect(linha.getByText(/^pago$/i)).toBeVisible();
  await page.reload();
  await expect(linha.getByText(/^pago$/i)).toBeVisible();
  await page.getByRole("button", { name: "Sair", exact: true }).click();
  await expect(entrar).toBeVisible();
  await expect(titulo).toBeHidden();
  await expect(page.getByRole("article")).toHaveCount(0);
  const aposSaida = await page.request.get(custos);
  expect(aposSaida.status()).toBe(401);
});

test("Custos · separar cálculo gerencial, filtros e validação por veículo", async ({page}, info) => {
  await page.goto("/");
  await expect(page.getByRole("button", {name:"Entrar na demonstração"})).toBeEnabled();
  await page.screenshot({path:info.outputPath("acesso.png"), fullPage:true});
  await page.getByRole("button",{name:"Entrar na demonstração"}).click();
  await expect(page.getByRole("article")).toHaveCount(6);
  const resumo = page.getByRole("region",{name:"Resumo por competência"});
  await expect(resumo).toContainText("7.625,46");
  await expect(resumo).toContainText("6.659,99");
  await page.screenshot({path:info.outputPath("custos.png"), fullPage:true});
  await page.getByRole("button",{name:"Alternar tema"}).click();
  await verificarLargura(page);
  await page.screenshot({path:info.outputPath("claro.png"), fullPage:true});
  await page.getByText("Como calculamos o total gerencial").click();
  await expect(page.locator("details")).toContainText("625,41");
  await page.getByLabel("Situação").selectOption("pendente");
  await expect(page.getByRole("article")).toHaveCount(3);
  await page.getByLabel("Buscar lançamentos").fill("inexistente");
  await page.getByRole("button",{name:"Limpar filtros"}).click();
  await expect(page.getByRole("article")).toHaveCount(6);
  await page.getByRole("button",{name:"Novo custo"}).click();
  await page.getByRole("dialog").getByLabel("Categoria").selectOption("garantia");
  await expect(page.getByRole("dialog").getByLabel("Veículo")).toHaveAttribute("required","");
});

test("Sessão · expiração durante cadastro permite uma nova tentativa", async ({page,context}) => {
  await page.goto("/");
  const entrar=page.getByRole("button",{name:"Entrar na demonstração"});
  await entrar.click();
  await page.getByRole("button",{name:"Novo custo"}).click();
  await page.getByLabel("Descrição",{exact:true}).fill("Sem sessão");
  await page.getByLabel("Vencimento",{exact:true}).fill("2028-12-15");
  await page.getByLabel("Valor (R$)").fill("60,00");
  await context.clearCookies();
  await page.getByRole("button",{name:"Salvar custo"}).click();
  await expect(entrar).toBeVisible();
  await entrar.click();
  await page.getByRole("button",{name:"Novo custo"}).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByLabel("Descrição",{exact:true})).toHaveValue("");
});

test("Sessão · sair em uma aba fecha o painel na outra", async ({page,context})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Entrar na demonstração"}).click();
  await expect(page.getByRole("article")).toHaveCount(6);
  const outra=await context.newPage();
  await outra.goto("/");
  await outra.getByRole("button",{name:"Sair",exact:true}).click();
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Entrar na demonstração"})).toBeVisible();
});

test("RP-002 · sem sessão, custos devolve 401", async ({ request }) => {
  const resposta = await request.get(custos);
  expect(resposta.status()).toBe(401);
});

for (const [perfil, loja, esperado] of [
  ["vendedor", "A", 403],
  ["gestor", "B", 404],
  ["gestor", "A", 200],
] as const) {
  test(`RP-002 · ${perfil} de ${loja} consulta custos de A e recebe ${esperado}`, async ({
    request,
    baseURL,
  }) => {
    const headers = origem(baseURL);
    const sessao = await request.post("/api/demo", {
      headers,
      data: { perfil, loja },
    });
    expect(sessao.status()).toBe(200);
    const resposta = await request.get(custos);
    expect(resposta.status()).toBe(esperado);
    const saida = await request.delete("/api/demo", { headers });
    expect(saida.ok()).toBeTruthy();
    const aposSaida = await request.get(custos);
    expect(aposSaida.status()).toBe(401);
  });
}

test("F0-H03 · custo inválido devolve 422, rastreio e erros de validação", async ({
  request,
  baseURL,
}) => {
  const headers = origem(baseURL);
  const sessao = await request.post("/api/demo", {
    headers,
    data: { perfil: "gestor", loja: "A" },
  });
  expect(sessao.status()).toBe(200);
  const resposta = await request.post(custos, { headers, data: {} });
  expect(resposta.status()).toBe(422);
  const problema = await resposta.json();
  expect(problema.trace_id).toEqual(expect.stringMatching(/\S/));
  expect(problema.errors).toEqual(expect.any(Array));
  expect(problema.errors.length).toBeGreaterThan(0);
  const saida = await request.delete("/api/demo", { headers });
  expect(saida.ok()).toBeTruthy();
});
