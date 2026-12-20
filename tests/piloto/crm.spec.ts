import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const botao = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const seletor = (p: Page, name: string) => p.getByRole('combobox', { name, exact: true });
const largura = (p: Page) => expect.poll(() => p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

async function entrar(page: Page, usuario = 'gestor') {
  await page.goto('/conta');
  await page.getByLabel('E-mail', { exact: true }).fill(usuario + '@example.invalid');
  await page.getByLabel('Senha', { exact: true }).fill('teste-local');
  const [login] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/conta') && r.request().postDataJSON()?.acao === 'entrar'),
    botao(page, 'Entrar').click(),
  ]);
  await expect(botao(page, 'Sair')).toBeVisible();
  const headers = { origin: new URL(page.url()).origin, 'x-conta-versao': login.headers()['x-conta-versao'], 'x-rp-loja': '1' };
  return async (acao: string, dados: object = {}, modulo = 'crm') => {
    const r = await page.request.post('/api/' + modulo, { headers, data: { acao, dados } });
    expect(r.status(), acao).toBe(200);
    return (await r.json()).data;
  };
}

test('F5-H02 · RP-056 e QA-CRM-03 · filtros, ficha e movimento por teclado com falha', async ({ page }, info) => {
  const api = await entrar(page);
  const nome = 'Oportunidade sintética ' + info.project.name;
  const telefone = '1190076500' + (['desktop', 'tablet', 'celular'].indexOf(info.project.name) + 1);
  const p = await api('captar', { nome, telefone, email: '', chave: randomUUID(), origem: 'Manual', veiculo: 'Lume', responsavel: '3' });
  const lead = p.leads.find((l: { nome: string }) => l.nome === nome);
  await api('iniciar', { id: lead.id, versao: lead.versao });
  await page.goto('/conta#crm');
  await seletor(page, 'Buscar por').selectOption('Telefone');
  const busca = page.getByRole('searchbox', { name: 'Buscar atendimento' });
  await busca.fill(telefone);
  await botao(page, 'Filtros').click();
  await seletor(page, 'Origem').selectOption('Manual');
  await seletor(page, 'Responsável').selectOption('3');
  const cartao = page.getByRole('article', { name: nome, exact: true });
  await expect(cartao).toBeVisible();
  await largura(page);
  await botao(page, 'Abrir ' + nome).click();
  const ficha = page.getByRole('dialog', { name: nome, exact: true });
  await expect(ficha).toBeVisible();
  await ficha.getByRole('textbox', { name: 'Nova observação' }).fill('Retorno combinado para amanhã');
  await botao(page, 'Salvar observação').click();
  await expect(ficha.getByText('Retorno combinado para amanhã', { exact: true })).toBeVisible();
  await expect.poll(() => ficha.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(ficha.getByRole('textbox', { name: 'Nova observação' })).toBeFocused();
  await expect(botao(page, 'Fechar ficha')).toBeEnabled();
  await page.keyboard.press('Escape');
  // A ficha é modal. A lista só pode receber foco quando o navegador terminar de fechá-la.
  await expect(ficha).toBeHidden();
  await expect(busca).toHaveValue(telefone);
  await expect(seletor(page, 'Responsável')).toHaveValue('3');
  const mover = botao(page, 'Mover ' + nome);
  await expect(mover).toBeEnabled();
  await mover.focus();
  await expect(mover).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(mover).toHaveAttribute('aria-expanded', 'true');
  const proposta = botao(page, 'Mover para Proposta');
  await expect(proposta).toBeEnabled();
  await proposta.focus();
  await expect(proposta).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(cartao.getByText('Proposta', { exact: true })).toBeVisible();
  const atualizado = (await api('listar')).leads.find((l: { id: string }) => l.id === lead.id);
  expect(atualizado.status).toBe('Proposta');
  expect(atualizado.historico.at(-1)).toMatchObject({ autor: expect.any(String), quando: expect.any(String) });
  await page.route('**/api/crm', route => route.request().postDataJSON()?.acao === 'mover'
    ? route.fulfill({ status: 409, json: { detail: 'Conflito de teste. Confira a versão.' } }) : route.continue());
  await botao(page, 'Mover ' + nome).click();
  await botao(page, 'Mover para Em atendimento').click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Conflito de teste');
  await expect(cartao).toHaveCount(1);
  await expect(cartao.getByText('Proposta', { exact: true })).toBeVisible();
  await botao(page, 'Limpar filtros').click();
  await expect(busca).toHaveValue('');
  await largura(page);
});

test('F5-H02 · QA-CRM-01 · homônimos, tags e consolidação com histórico', async ({ page }, info) => {
  const api = await entrar(page);
  const numero = ['desktop', 'tablet', 'celular'].indexOf(info.project.name) + 1;
  const homonimo = 'Cliente sintético CRM ' + info.project.name;
  const ids: string[] = [];
  for (const n of [1, 2]) {
    let documento = '000093' + numero + '0' + n;
    for (let j = 0; j < 2; j++) {
      const soma = [...documento].reduce((s, d, i) => s + Number(d) * (documento.length + 1 - i), 0);
      documento += String((soma * 10 % 11) % 10);
    }
    const cadastro = await api('salvar', {
      tipo: 'PF', nome: homonimo, documento, telefone: '', email: '', nascimento: null, detalhes: {},
    }, 'pessoas');
    ids.push(cadastro.pessoas.find((p: { documento: string }) => p.documento === documento).id);
  }
  const nome = 'Vínculo sintético ' + info.project.name;
  const dados = { telefone: '1190076600' + numero, origem: 'Manual', veiculo: 'Lume', responsavel: '3' };
  const outra = await api('captar', { ...dados, nome: 'Interesse extra ' + nome, chave: randomUUID() });
  const extra = outra.leads.find((l: { nome: string }) => l.nome === 'Interesse extra ' + nome);
  await api('nota', { id: extra.id, versao: extra.versao, nota: 'Origem da oportunidade anterior' });
  await api('captar', { ...dados, nome, chave: randomUUID() });
  await page.goto('/conta#crm');
  await page.getByRole('searchbox', { name: 'Buscar atendimento' }).fill(nome);
  await botao(page, 'Abrir ' + nome).click();
  const ficha = page.getByRole('dialog', { name: nome, exact: true });
  await botao(page, 'Vincular cliente').click();
  const escolha = seletor(page, 'Cliente');
  for (const id of ids) {
    await expect(escolha.locator('option[value="' + id + '"]')).toHaveText(homonimo + ' · ' + id.slice(-6));
  }
  await escolha.selectOption(ids[1]);
  await botao(page, 'Confirmar vínculo').click();
  await expect(ficha.getByText(homonimo + ' · ' + ids[1].slice(-6), { exact: true })).toBeVisible();
  await botao(page, 'Editar atendimento').click();
  await ficha.getByRole('textbox', { name: 'Tags', exact: true }).fill('Retorno, Preferencial');
  await botao(page, 'Salvar alterações').click();
  await expect(ficha.getByText('Preferencial', { exact: true })).toBeVisible();
  await botao(page, 'Consolidar atendimento').click();
  await seletor(page, 'Outro atendimento').selectOption(extra.id);
  await botao(page, 'Confirmar consolidação').click();
  await expect(ficha.getByText('Origem da oportunidade anterior', { exact: true })).toBeVisible();
  await expect(botao(page, 'Consolidar atendimento')).toHaveCount(0);
  const salvos = (await api('listar')).leads;
  expect(salvos.find((l: { nome: string }) => l.nome === nome)).toMatchObject({ cliente: ids[1], tags: expect.arrayContaining(['Retorno', 'Preferencial']) });
  expect(salvos.find((l: { id: string }) => l.id === extra.id).status).toBe('Arquivado');
  await botao(page, 'Fechar ficha').click();
  await expect(page.getByRole('heading', {name:'1 atendimento',exact:true})).toBeVisible();
  await expect(botao(page, 'Abrir ' + nome)).toBeVisible();
  await expect(botao(page, 'Abrir Interesse extra ' + nome)).toHaveCount(0);
  const fases = page.getByRole('navigation',{name:'Status dos atendimentos'});
  await fases.getByRole('button',{name:/^Arquivados/}).click();
  await expect(botao(page, 'Abrir ' + nome)).toHaveCount(0);
  await botao(page, 'Abrir Interesse extra ' + nome).click();
  await expect(page.getByRole('dialog')).toContainText('Arquivado');
  await botao(page, 'Fechar ficha').click();
  await fases.getByRole('button',{name:/^Todos/}).click();
  await expect(botao(page, 'Abrir ' + nome)).toBeVisible();
  await expect(page.getByRole('searchbox',{name:'Buscar atendimento'})).toHaveValue(nome);
  await largura(page);
});

test('F5-H02 · RP-018, RP-057 e RP-058 · quadro, espera e ações da projeção', async ({ page }, info) => {
  await entrar(page);
  const agora = '2026-12-19T13:00:00Z';
  const leads = ['Pendente', 'Pendente', 'Em atendimento', 'Recontato'].map((status, i) => ({
    id: randomUUID(), numero: i + 1, nome: 'Exemplo ' + i, criado: i === 0 ? '2026-12-19T12:58:00Z' : '2026-12-19T12:52:00Z',
    origem: 'Manual', atualizado: agora, responsavel: '3', status, versao: 1, tags: [], outros: [], notas: [], historico: [],
    quadro: 'Vendas', veiculo: '', placa: '', mensagem: '', email: '', telefone: '', acoes_permitidas: i ? ['vincular'] : ['iniciar'],
  }));
  let escritas = 0;
  await page.route('**/api/crm', route => {
    const { acao, dados } = route.request().postDataJSON();
    if (acao !== 'listar') escritas++;
    if (acao === 'iniciar' && dados.id === leads[0].id && dados.versao === leads[0].versao) {
      leads[0].status = 'Em atendimento';
      leads[0].versao++;
    }
    return route.fulfill({ json: { data: {
      agora, leads, usuario: '3', gestor: false, equipe: [{id:'3', nome:'Vendedor sintético', disponivel:true}],
      clientes: [{id:randomUUID(), nome:'Cliente sintético'}], veiculos: [], lotes: [], config: {},
    } } });
  });
  await page.goto('/conta#crm');
  await expect(page.getByText('5 min', { exact: true })).toBeVisible();
  await expect(page.getByText('2 pendentes', { exact: true })).toBeVisible();
  await expect(botao(page, 'Lotes e automações')).toHaveCount(0);
  await botao(page, 'Abrir Exemplo 1').click();
  await expect(botao(page, 'Vincular cliente')).toBeVisible();
  for (const acao of ['Transferir', 'Desvincular cliente', 'Iniciar atendimento']) await expect(botao(page, acao)).toHaveCount(0);
  await botao(page, 'Fechar ficha').click();
  await page.setViewportSize({ width: 1023, height: 780 });
  await botao(page, 'Quadro').click();
  await expect(botao(page, 'Voltar para a lista')).toBeVisible();
  await largura(page);
  await page.setViewportSize({ width: 1024, height: 780 });
  const grupo = page.getByRole('region', { name: 'Em atendimento', exact: true });
  await expect(grupo.getByRole('article')).toHaveCount(2);
  await largura(page);
  const cartao=page.getByRole('article',{name:'Exemplo 0',exact:true});
  expect(await cartao.locator('h3').evaluate(el=>el.clientWidth)).toBeGreaterThan(130);
  await page.screenshot({path:info.outputPath('quadro-crm.png'), fullPage: true});
  // O gesto real precisa começar e terminar em colunas visíveis, sem rolar o quadro no meio.
  await page.setViewportSize({ width: 1500, height: 1400 });
  const origem = page.getByRole('article', { name: 'Exemplo 0', exact: true });
  const destino = page.getByRole('region', { name: 'Visitas', exact: true });
  const arrastar = { sourcePosition: { x: 12, y: 12 }, targetPosition: { x: 50, y: 22 }, steps: 14 };
  await origem.dragTo(destino, arrastar);
  await expect(page.getByRole('main').getByRole('alert')).toContainText('movimento');
  await expect(origem).toHaveCount(1);
  await expect(grupo.getByRole('article')).toHaveCount(2);
  expect(escritas).toBe(0);
  await origem.dragTo(grupo, arrastar);
  await expect(grupo.getByRole('article')).toHaveCount(3);
  await expect(grupo.getByRole('article', { name: 'Exemplo 0' })).toHaveCount(1);
  expect(escritas).toBe(1);
  await largura(page);
});
