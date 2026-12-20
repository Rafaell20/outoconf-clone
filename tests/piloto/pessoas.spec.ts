import { expect, test, type Page } from '@playwright/test';
import * as XLSX from 'xlsx';

const botao = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const campo = (page: Page, nome: string) => page.getByLabel(nome, { exact: true });
const largura = (page: Page) => expect.poll(() => page.evaluate(() =>
  document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

async function abrir(page: Page) {
  await page.goto('/conta');
  await campo(page, 'E-mail').fill('gestor@example.invalid');
  await campo(page, 'Senha').fill('teste-local');
  await botao(page, 'Entrar').click();
  await expect(botao(page, 'Sair')).toBeVisible();
  if (await botao(page, 'Abrir menu').isVisible()) await botao(page, 'Abrir menu').click();
  await page.getByRole('link', { name: 'Pessoas', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pessoas', level: 2 })).toBeVisible();
  await expect(botao(page, 'Novo cadastro')).toBeEnabled();
}

// Sequências de teste geradas a partir de bases sintéticas, sem dados de clientes.
function documento(base: string) {
  let digitos = base;
  for (let n = 0; n < 2; n++) {
    const soma = [...digitos].reduce((s, d, i) =>
      s + Number(d) * (base.length === 9 ? digitos.length + 1 - i : (digitos.length - i - 1) % 8 + 2), 0);
    digitos += String((soma * 10 % 11) % 10);
  }
  return digitos;
}
const numero = (projeto: string) => String(['desktop', 'tablet', 'celular'].indexOf(projeto) + 1);
function lote(invalido: boolean, projeto: string) {
  const pasta = XLSX.utils.book_new();
  const folha = XLSX.utils.aoa_to_sheet([
    ['Tipo', 'Nome', 'Documento', 'E-mail', 'Telefone', 'Nascimento', 'Tipo de fornecedor', 'Tabela'],
    ...['01', '02', '03'].map((mes, i) => ['PF', 'Exemplo piloto ' + mes + ' ' + projeto,
      i === 2 && invalido ? '999' : documento('000041' + numero(projeto) + mes), 'exemplo' + mes + projeto + '@example.invalid',
      '', '1990-' + mes + '-10', '', '']),
  ]);
  XLSX.utils.book_append_sheet(pasta, folha, 'Pessoas');
  return { name: 'pessoas.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: XLSX.write(pasta, { type: 'buffer', bookType: 'xlsx' }) as Buffer };
}

test('F2-H02 · cadastro condicional e navegação por teclado nas três larguras', async ({ page }, info) => {
  await abrir(page);
  await largura(page);
  await botao(page, 'Novo cadastro').focus();
  await page.keyboard.press('Enter');
  await expect(campo(page, 'CPF')).toBeVisible();
  await expect(campo(page,'Nome completo')).toBeVisible();
  await expect(page.getByRole('combobox',{name:'Sexo',exact:true})).toBeVisible();
  await page.getByRole('combobox', { name: 'Tipo de cadastro', exact: true }).selectOption('PJ');
  await expect(campo(page, 'CNPJ')).toBeVisible();
  await expect(campo(page,'Razão social')).toBeVisible();
  await expect(campo(page, 'Nome do responsável')).toBeVisible();
  await page.getByRole('combobox', { name: 'Tipo de cadastro', exact: true }).selectOption('Fornecedor');
  await page.getByRole('combobox', { name: 'Tipo de fornecedor', exact: true }).selectOption('Operadora de cartão');
  await expect(campo(page, 'Taxas por parcela')).toHaveAttribute('required', '');
  await largura(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await botao(page, 'Importar planilha').click();
  await expect(page.getByText(/Selecione uma planilha para conferir/)).toBeVisible();
  await campo(page, 'Planilha XLSX').setInputFiles(lote(true, info.project.name));
  await expect(page.getByText('Inválida', { exact: true })).toBeVisible();
  await expect(botao(page, 'Confirmar importação')).toBeDisabled();
  await expect(page.getByText('pessoas.xlsx', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('previa.png'), fullPage: true });
  await largura(page);
  await botao(page, 'Cancelar').click();
});

test('F2-H03 · RP-008, RP-069 e RP-066 · corrigir, confirmar, repetir e separar interesses', async ({ page }, info) => {
  const projeto = info.project.name;
  await abrir(page);
  await botao(page, 'Importar planilha').click();
  const arquivo = campo(page, 'Planilha XLSX');
  await arquivo.setInputFiles(lote(true, projeto));
  await expect(page.getByText('Inválida', { exact: true })).toBeVisible();
  await expect(botao(page, 'Confirmar importação')).toBeDisabled();
  await arquivo.setInputFiles(lote(false, projeto));
  await expect(page.getByText('Aceita', { exact: true })).toHaveCount(3);
  await botao(page, 'Confirmar importação').click();
  await expect(page.getByText('3 cadastros importados.', { exact: true })).toBeVisible();
  await botao(page, 'Importar planilha').click();
  await arquivo.setInputFiles(lote(false, projeto));
  await expect(page.getByText('Duplicada', { exact: true })).toHaveCount(3);
  await expect(botao(page, 'Confirmar importação')).toBeDisabled();
  await botao(page, 'Cancelar').click();
  await campo(page, 'Buscar pessoas').fill(projeto);
  await page.getByRole('combobox', { name: 'Mês de nascimento', exact: true }).selectOption('02');
  await expect(page.getByText('Exemplo piloto 02 ' + projeto, { exact: true })).toBeVisible();
  await expect(page.getByText('Exemplo piloto 01 ' + projeto, { exact: true })).toHaveCount(0);
  await largura(page);
  await page.screenshot({ path: info.outputPath('pessoas.png'), fullPage: true });
  const modelos:string[]=[];
  for (const origem of ['Avaliação','Proposta de compra']) {
    await botao(page, 'Clientes').click();
    await campo(page, 'Buscar pessoas').fill(projeto);
    await botao(page, 'Novo interesse de Exemplo piloto 02 ' + projeto).click();
    const canal=page.getByRole('combobox', { name: 'Origem do contato', exact: true });
    await expect(canal).toHaveValue('');
    await canal.selectOption(origem);
    await page.getByRole('combobox',{name:'Fonte do veículo'}).selectOption('catalogo');
    const opcoes=page.getByRole('combobox',{name:'Veículo de interesse'});
    await opcoes.selectOption({index:modelos.length+1});
    const veiculo=await opcoes.locator('option:checked').innerText();
    modelos.push(veiculo);
    await botao(page, 'Registrar interesse').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await campo(page, 'Buscar pessoas').fill(projeto);
    await expect(page.getByText(veiculo, { exact: true })).toBeVisible();
    await largura(page);
  }
  await page.getByRole('combobox', { name: 'Filtrar origem', exact: true }).selectOption('Avaliação');
  await expect(page.getByText(modelos[0], { exact: true })).toBeVisible();
  await expect(page.getByText(modelos[1], { exact: true })).toHaveCount(0);
});

test('F2 · CPF, correção, foco, ficha e reativação',async({page},info)=>{
  await abrir(page);
  const cpf=documento('00004900'+numero(info.project.name));
  const nome='Cadastro PF '+info.project.name;
  const dialogo=page.getByRole('dialog');
  for(let tentativa=0;tentativa<2;tentativa++){
    await botao(page,'Novo cadastro').click();
    await campo(page,'CPF').fill(cpf);
    await expect(campo(page,'CPF')).toHaveValue(/^\d{3}\.\d{3}\.\d{3}-\d{2}$/);
    await campo(page,'Nome completo').fill(nome);
    await campo(page,'Telefone').fill('11900000000');
    await expect(campo(page,'Telefone')).toHaveValue('(11) 90000-0000');
    await expect(botao(page,'Salvar cadastro')).toBeInViewport();
    await botao(page,'Salvar cadastro').click();
    if(!tentativa) await expect(dialogo).toHaveCount(0);
  }
  await expect(dialogo.getByRole('alert')).toBeFocused();
  await campo(page,'CPF').clear();
  await expect(dialogo.getByRole('alert')).toHaveCount(0);
  await botao(page,'Cancelar').click();
  await botao(page,'Ficha de '+nome).click();
  await expect(dialogo).toContainText('***.***.');
  await expect(dialogo).not.toContainText(cpf);
  await botao(page,'Editar cadastro').click();
  await campo(page,'Nome completo').fill(nome+' atualizado');
  await botao(page,'Salvar alterações').click();
  await botao(page,'Ficha de '+nome+' atualizado').click();
  await botao(page,'Inativar cliente').click();
  await botao(page,'Manter ativo').click();
  await botao(page,'Inativar cliente').click();
  await botao(page,'Confirmar inativação').click();
  await expect(botao(page,'Reativar cliente')).toBeVisible();
  await botao(page,'Reativar cliente').click();
  await expect(botao(page,'Inativar cliente')).toBeVisible();
  await largura(page);
});

test('F2-H02 · RP-009 · tabelas específicas e suspensão individual', async ({ page }, info) => {
  const projeto = info.project.name;
  const nome = (i: string) => 'Fornecedor piloto ' + i + ' ' + projeto;
  await abrir(page);
  await botao(page, 'Fornecedores').click();
  for (const [i, tipo, rotulo] of [['1', 'Financeiras', 'Tabela de retorno'], ['2', 'Operadora de cartão', 'Taxas por parcela']]) {
    await botao(page, 'Novo cadastro').click();
    await campo(page, 'Nome ou razão social').fill(nome(i));
    await campo(page, 'CPF ou CNPJ').fill(documento('0000002' + numero(projeto) + '000' + i));
    await page.getByRole('combobox', { name: 'Tipo de fornecedor', exact: true }).selectOption(tipo);
    await campo(page, rotulo).fill('Tabela exemplo ' + i);
    await botao(page, 'Salvar cadastro').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await campo(page, 'Buscar pessoas').fill(projeto);
    await expect(page.getByText(nome(i), { exact: true })).toBeVisible();
    await largura(page);
  }
  await botao(page, 'Suspender ' + nome('1')).click();
  await expect(botao(page, 'Reativar ' + nome('1'))).toBeVisible();
  await page.getByRole('combobox', { name: 'Situação do fornecedor', exact: true }).selectOption('suspenso');
  await expect(page.getByText(nome('2'), { exact: true })).toHaveCount(0);
  await botao(page, 'Reativar ' + nome('1')).click();
  await expect(botao(page, 'Reativar ' + nome('1'))).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Situação do fornecedor', exact: true }).selectOption('');
  await botao(page, 'Ficha de ' + nome('1')).click();
  await expect(page.getByText('Tabela exemplo 1', { exact: true })).toBeVisible();
});

test('F2 · outra aba da mesma sessão respeita troca de loja e saída do Financeiro', async ({ page, context }) => {
  await abrir(page);
  const outra = await context.newPage();
  await outra.goto('/');
  await expect(outra.getByRole('heading', { name: 'Visão geral', exact: true })).toBeVisible();
  const seletor = (aba: Page) => aba.getByRole('combobox', { name: 'Loja ativa', exact: true });
  await seletor(outra).selectOption('2');
  await botao(outra, 'Trocar loja').click();
  await expect(outra.getByRole('heading', { name: 'Visão geral', exact: true })).toBeVisible();
  await expect.poll(async () => (await (await outra.request.get('/api/custos')).json()).data.loja).toBe('2');
  await page.reload();
  await expect(seletor(page)).toHaveValue('2');
  await expect(botao(page, 'Novo cadastro')).toBeEnabled();
  await botao(outra, 'Sair').click();
  await expect(botao(outra, 'Entrar')).toBeVisible();
  await page.reload();
  await expect(botao(page, 'Entrar')).toBeVisible();
  await expect(botao(page, 'Novo cadastro')).toHaveCount(0);
});
