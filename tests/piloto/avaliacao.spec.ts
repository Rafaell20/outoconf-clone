import { test, expect, type Page } from '@playwright/test';
import { consultarPlaca, digitoChassi } from '../../apps/painel/lib/entrada';

const botao = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const campo = (p: Page, name: string) => p.getByRole('region', { name: 'Avaliação do veículo', exact: true })
  .getByRole('textbox', { name, exact: true });
const largura = (p: Page) => expect.poll(() => p.evaluate(() =>
  document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
const resposta = (p: Page, acao: string) => p.waitForResponse(r =>
  r.url().endsWith('/api/preparacao') && r.request().postDataJSON()?.acao === acao && r.status() === 200);

async function entrar(page: Page) {
  await page.goto('/conta#preparacao');
  await page.getByLabel('E-mail', { exact: true }).fill('gestor@example.invalid');
  await page.getByLabel('Senha', { exact: true }).fill('teste-local');
  const [login] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/conta') && r.request().postDataJSON()?.acao === 'entrar'),
    botao(page, 'Entrar').click(),
  ]);
  await expect(botao(page, 'Nova avaliação')).toBeVisible();
  return { origin: new URL(page.url()).origin, 'x-conta-versao': login.headers()['x-conta-versao'], 'x-rp-loja': '1' };
}

test('F4-H01 · QA-AVL-01/02 e QA-PRC-03 · retomar laudo, corrigir perícia e aprovar uma compra', async ({ page }, info) => {
  test.setTimeout(90000);
  const numero = 1 + ['desktop', 'tablet', 'celular'].indexOf(info.project.name);
  const placa = 'RAV4B0' + numero;
  const base = '9RPTEST000000980' + numero;
  const chassi = base.slice(0, 8) + digitoChassi(base) + base.slice(9);
  const headers = await entrar(page);
  await botao(page, 'Nova avaliação').click();
  const ficha = page.getByRole('region', { name: 'Avaliação do veículo', exact: true });
  const etapa = (n: number) => expect(ficha.getByText('Etapa ' + n + ' de 9', { exact: true })).toBeVisible();
  async function avancar(n: number) {
    await botao(page, 'Salvar e avançar').click();
    await etapa(n);
  }
  await etapa(1);
  await campo(page, 'Placa').fill('RPT1A23');
  await botao(page, 'Buscar placa').click();
  await expect(campo(page, 'Modelo')).toHaveValue('Lume');
  await campo(page, 'Placa').fill(placa);
  await campo(page, 'Chassi').fill(chassi);
  await largura(page);
  await avancar(2);
  await avancar(3);
  await campo(page, 'Estado geral e avarias').fill('Risco no para-choque');
  await avancar(4);
  await avancar(5);
  const imagem = await page.evaluate(() => {
    const tela = document.createElement('canvas');
    tela.width = 200; tela.height = 130;
    const ctx = tela.getContext('2d')!;
    ctx.fillStyle = '#34512f'; ctx.fillRect(0, 0, 200, 130);
    ctx.fillStyle = '#fff'; ctx.fillRect(10, 65, 70, 2);
    return tela.toDataURL('image/jpeg').split(',')[1];
  });
  await ficha.getByLabel('Adicionar fotos', { exact: true }).setInputFiles({
    name: 'avaria.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(imagem, 'base64'),
  });
  await expect(ficha.getByAltText('Foto 1')).toBeVisible();
  await avancar(6);
  await botao(page, 'Adicionar serviço').click();
  await campo(page, 'Serviço 1').fill('Pintura');
  await campo(page, 'Valor previsto 1').fill('1000');
  const [salvar] = await Promise.all([resposta(page, 'salvar'), botao(page, 'Salvar rascunho').click()]);
  const salvo = (await salvar.json()).data.atual;
  expect(salvo.laudo.etapa).toBe(6);
  expect(salvo.laudo.fotos).toHaveLength(1);
  expect(salvo.laudo.previsoes).toEqual([{ descricao: 'Pintura', valor: 100000 }]);
  await expect(ficha.getByText('Rascunho salvo.', { exact: true })).toBeVisible();
  await page.reload();
  await botao(page, 'Abrir ' + placa).click();
  await etapa(6);
  await expect(campo(page, 'Serviço 1')).toHaveValue('Pintura');
  await expect(campo(page, 'Valor previsto 1')).toHaveValue('1.000,00');
  await avancar(7);
  await campo(page, 'Documentação e débitos').fill('Documentação conferida');
  await avancar(8);
  const dinheiro = campo(page, 'Referência de venda');
  await dinheiro.pressSequentially('30000');
  await expect(dinheiro).toHaveValue('30.000');
  await dinheiro.pressSequentially(',50');
  await expect(dinheiro).toHaveValue('30.000,50');
  await dinheiro.evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 2));
  await page.keyboard.insertText('4');
  await expect(dinheiro).toHaveValue('4.000,50');
  expect(await dinheiro.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(1);
  await dinheiro.selectText();
  await page.keyboard.insertText('R$ 30000,99');
  await expect(dinheiro).toHaveValue('30.000,99');
  await campo(page, 'Referência de venda').fill('60000');
  await expect(ficha.getByText(/Teto de compra\s*R\$\s*50\.000,00/)).toBeVisible();
  await botao(page, 'Etapa 6 · Serviços necessários').click();
  await campo(page, 'Valor previsto 1').fill('1200');
  await botao(page, 'Etapa 8 · Proposta de compra').click();
  await expect(ficha.getByText(/Teto de compra\s*R\$\s*49\.800,00/)).toBeVisible();
  await expect(campo(page, 'Valor de compra')).toHaveValue('');
  await botao(page, 'Etapa 6 · Serviços necessários').click();
  await campo(page, 'Valor previsto 1').fill('1000');
  await botao(page, 'Etapa 8 · Proposta de compra').click();
  await campo(page, 'Valor de compra').fill('50000');
  await campo(page, 'Valor de venda').fill('60000');
  await largura(page);
  await avancar(9);
  await botao(page, 'Solicitar aprovação').click();
  await expect(ficha.getByRole('alert')).toContainText(/perícia/i);
  await botao(page, 'Etapa 4 · Perícia e vistoria').click();
  await campo(page, 'Resultado da perícia').fill('Estrutura íntegra');
  await botao(page, 'Etapa 9 · Aprovação').click();
  await expect(ficha.getByText('Risco no para-choque', { exact: true })).toBeVisible();
  await expect(ficha.getByAltText('Foto de avaliação 1')).toBeVisible();
  await botao(page, 'Solicitar aprovação').click();
  await expect(botao(page, 'Aprovar avaliação')).toBeEnabled();
  await expect(ficha.getByText(/mesmo gestor/)).toBeVisible();
  await largura(page);
  await page.screenshot({ path: info.outputPath('aprovacao.png'), fullPage: true });
  await botao(page, 'Devolver para revisão').click();
  await botao(page, 'Confirmar devolução').click();
  await expect(campo(page, 'Motivo da devolução')).toBeFocused();
  await expect(ficha.getByRole('alert')).toContainText('Informe o motivo');
  await campo(page, 'Motivo da devolução').fill('Conferir o reparo');
  await expect(ficha.getByRole('alert')).toHaveCount(0);
  await botao(page, 'Confirmar devolução').click();
  await expect(ficha.getByText('Conferir o reparo', { exact: true })).toBeVisible();
  await botao(page, 'Solicitar aprovação').click();
  const [aprovacao] = await Promise.all([resposta(page, 'aprovar'), botao(page, 'Aprovar avaliação').click()]);
  const atual = (await aprovacao.json()).data.atual;
  expect(atual.ciclo).toBeTruthy();
  expect(atual.realizado).toBe(0);
  expect(atual.laudo.previsoes).toEqual(salvo.laudo.previsoes);
  expect(atual.laudo.fotos[0] === salvo.laudo.fotos[0]).toBe(true);
  expect(atual.historico.at(-1)).toMatchObject({ autor: expect.any(String), quando: expect.any(String) });
  await expect(page.getByText('Avaliação aprovada', { exact: true }).first()).toBeVisible();
  const estoque = async (acao: string) => {
    const r = await page.request.post('/api/estoque', { headers, data: { acao, dados: {} } });
    expect(r.status()).toBe(200);
    return (await r.json()).data;
  };
  const itens = (await estoque('listar')).veiculos.filter((v: { placa:string }) => v.placa === placa);
  expect(itens.map((v: {id: string}) => v.id)).toEqual([atual.ciclo]);
  expect((await estoque('fin_listar')).lancamentos.some((l: {id: string}) => l.id === atual.ciclo)).toBe(false);
});

test('F4-H01 · avaliar veículo em estoque preserva identidade, preços e ciclo', async ({ page }, info) => {
  const numero = 1 + ['desktop', 'tablet', 'celular'].indexOf(info.project.name);
  const placa = 'RAV5B0' + numero;
  const base = '9RPTEST000000981' + numero;
  const chassi = base.slice(0, 8) + digitoChassi(base) + base.slice(9);
  const headers = await entrar(page);
  const api = async (modulo: string, acao: string, dados: object = {}) => {
    const r = await page.request.post('/api/' + modulo, { headers, data: { acao, dados } });
    expect(r.status(), acao).toBe(200);
    return (await r.json()).data;
  };
  const entrada = await api('estoque', 'entrar', {
    ...consultarPlaca('RPT1A23'), chave: crypto.randomUUID(), placa, chassi, modalidade: 'Compra', canal: 'Showroom',
    compra: 3000000, venda: 4100000, zeroKm: false, autopropelido: false, serie: '', motor: '', opcionais: '', detalhes: {},
  });
  const ciclo = entrada.veiculos.find((v: { placa: string }) => v.placa === placa).id;
  let documento = '00009241' + numero;
  for (let i = 0; i < 2; i++) {
    const soma = [...documento].reduce((s, d, j) => s + Number(d) * (documento.length + 1 - j), 0);
    documento += String((soma * 10 % 11) % 10);
  }
  const nome = 'Cliente de avaliação ' + numero;
  const pessoas = await api('pessoas', 'salvar', { tipo: 'PF', nome, documento, detalhes: {}, email: '', telefone: '', nascimento: null });
  const cliente = pessoas.pessoas.find((c: {nome: string}) => c.nome === nome).id;
  await api('preparacao', 'salvar', { id: crypto.randomUUID(), versao: 0, ciclo,
    laudo: { etapa: 1, cliente, fotos: [], previsoes: [], estado: 'Em bom estado', pericia: 'Concluída', documentacao: 'Sem débitos' } });
  await page.reload();
  await botao(page, 'Nova avaliação').click();
  await campo(page, 'Placa').fill(placa);
  await botao(page, 'Buscar placa').click();
  await expect(page.getByRole('region', { name: 'Avaliação do veículo' }).getByRole('alert')).toContainText('Abra a avaliação');
  await expect(campo(page, 'Placa')).toHaveAttribute('aria-invalid', 'true');
  await campo(page, 'Placa').fill('ABC');
  await botao(page, 'Salvar e avançar').click();
  await expect(campo(page, 'Placa')).toBeFocused();
  await expect(campo(page, 'Placa')).toHaveAccessibleDescription(/Placa inválida.*ABC1D23/);
  await campo(page, 'Placa').fill('RPT1A23');
  await botao(page, 'Buscar placa').click();
  await campo(page, 'Placa').fill('RAV6B0' + numero);
  await campo(page, 'Chassi').fill('1M8GDM9A0KP042788');
  await botao(page, 'Salvar rascunho').click();
  await expect(campo(page, 'Chassi')).toBeFocused();
  await expect(campo(page, 'Chassi')).toHaveAccessibleDescription(/Chassi inválido.*dígito/);
  await campo(page, 'Chassi').fill(chassi);
  await expect(campo(page, 'Chassi')).not.toHaveAccessibleDescription(/chassi (inválido|já está)/i);
  const [duplicado] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/preparacao') && r.request().postDataJSON()?.acao === 'salvar'),
    botao(page, 'Salvar rascunho').click(),
  ]);
  expect(duplicado.status()).toBe(409);
  expect((await duplicado.json()).errors[0].campo).toBe('chassi');
  await expect(campo(page, 'Chassi')).toBeFocused();
  await expect(campo(page, 'Chassi')).toHaveAccessibleDescription(/chassi já está no estoque/i);
  await expect(campo(page, 'Placa')).toHaveValue('RAV6B0' + numero);
  await expect(campo(page, 'Modelo')).toHaveValue('Lume');
  await largura(page);
  const outro = '9RPTEST000000982' + numero;
  await campo(page, 'Chassi').fill(outro.slice(0, 8) + digitoChassi(outro) + outro.slice(9));
  await expect(campo(page, 'Chassi')).not.toHaveAccessibleDescription(/chassi (inválido|já está)/i);
  await botao(page, 'Salvar rascunho').click();
  await expect(page.getByText('Rascunho salvo.', { exact: true })).toBeVisible();
  await botao(page, 'Voltar à lista').click();
  await botao(page, 'Abrir ' + placa).click();
  await expect(page.getByText('Os dados de entrada e os preços são os registrados no estoque.')).toBeVisible();
  await expect(campo(page, 'Chassi')).toHaveCount(0);
  const [salvar] = await Promise.all([resposta(page, 'salvar'), botao(page, 'Etapa 8 · Proposta de compra').click()]);
  expect(salvar.request().postDataJSON().dados).not.toHaveProperty('veiculo');
  for (const nome of ['Valor de compra', 'Valor de venda']) await expect(campo(page, nome)).not.toBeEditable();
  await campo(page, 'Referência de venda').fill('44000');
  await botao(page, 'Salvar e avançar').click();
  await expect(botao(page, 'Solicitar aprovação')).toBeEnabled();
  await api('pessoas', 'situacao', { id: cliente, ativo: false });
  await page.reload();
  await botao(page, 'Abrir ' + placa).click();
  await botao(page, 'Desvincular cliente inativo').click();
  await expect(botao(page, 'Solicitar aprovação')).toBeDisabled();
  await expect(page.getByText(/Salve o rascunho para confirmar/)).toBeVisible();
  await botao(page, 'Salvar rascunho').click();
  await botao(page, 'Solicitar aprovação').click();
  const [resultado] = await Promise.all([resposta(page, 'aprovar'), botao(page, 'Aprovar avaliação').click()]);
  expect((await resultado.json()).data.atual.ciclo).toBe(ciclo);
  const lista = (await api('estoque', 'listar')).veiculos.filter((v: { placa: string }) => v.placa === placa);
  expect(lista).toHaveLength(1);
  expect(lista[0]).toMatchObject({ id: ciclo, chassi, compra: 3000000, venda: 4100000 });
  await largura(page);
});
