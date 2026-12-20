import { expect, test, type Page } from '@playwright/test';
import { digitoChassi } from '../../apps/painel/lib/entrada';
import type { VeiculoEstoque } from '../../apps/painel/lib/estoque';

const patio = (p: Page) => p.getByRole('region', { name: 'Pátio de veículos', exact: true });
const botao = (p: Page, name: string) => patio(p).getByRole('button', { name, exact: true });
const campo = (p: Page, nome: string) => patio(p).getByLabel(nome, { exact: true });
const seletor = (p: Page, name: string) => patio(p).getByRole('combobox', { name, exact: true });
const texto = (p: Page, name: string) => patio(p).getByRole('textbox', { name, exact: true });
const retorno = (p: Page, acao: string) => p.waitForResponse(r => r.url().endsWith('/api/estoque') &&
  r.request().postDataJSON()?.acao === acao && r.status() === 200);
const largura = (p: Page) => expect.poll(() => p.evaluate(() =>
  document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

async function abrir(p: Page, usuario = 'gestor', cliente?: number) {
  await p.goto('/conta');
  await p.getByLabel('E-mail', { exact: true }).fill(usuario + '@example.invalid');
  await p.getByLabel('Senha', { exact: true }).fill('teste-local');
  const [login] = await Promise.all([
    p.waitForResponse(r => r.url().endsWith('/api/conta') && r.request().postDataJSON()?.acao === 'entrar'),
    p.getByRole('button', { name: 'Entrar', exact: true }).click(),
  ]);
  await expect(p.getByRole('button', { name: 'Sair', exact: true })).toBeVisible();
  let id = '';
  if (cliente) {
    let documento = '0000830' + String(cliente).padStart(2, '0');
    for (let i = 0; i < 2; i++) {
      const soma = [...documento].reduce((s, d, j) => s + Number(d) * (documento.length + 1 - j), 0);
      documento += String((soma * 10 % 11) % 10);
    }
    const nome = 'Cliente sintético do pátio ' + cliente;
    const cadastro = await p.request.post('/api/pessoas', {
      headers: { origin: new URL(p.url()).origin, 'x-conta-versao': login.headers()['x-conta-versao'], 'x-rp-loja': '1' },
      data: { acao: 'salvar', dados: { tipo: 'PF', nome, documento, telefone: '', email: '', nascimento: null, detalhes: {} } },
    });
    expect(cadastro.status()).toBe(200);
    id = (await cadastro.json()).data.pessoas.find((p: { nome: string }) => p.nome === nome).id;
  }
  const menu = p.getByRole('button', { name: 'Abrir menu' });
  if (await menu.isVisible()) await menu.click();
  await p.getByRole('link', { name: 'Estoque', exact: true }).click();
  await expect(campo(p, 'Buscar veículo')).toBeVisible();
  await botao(p, 'Limpar filtros').click();
  return id;
}

function chassi(numero: number) {
  const base = '9RPTEST00' + String(numero).padStart(8, '0');
  return base.slice(0, 8) + digitoChassi(base) + base.slice(9);
}

test('F3-H01 · RP-010 · modalidade, consulta, cascata e cancelamento', async ({ page }) => {
  await abrir(page);
  let entradas = 0;
  page.on('request', r => {
    if (r.url().endsWith('/api/estoque') && r.postDataJSON()?.acao === 'entrar') entradas++;
  });
  await botao(page, 'Nova entrada').click();
  await expect(campo(page, 'Placa')).toHaveCount(0);
  await botao(page, 'Compra').click();
  await campo(page, 'Placa').fill('RPT');
  await botao(page, 'Buscar placa').click();
  await expect(patio(page).getByRole('alert')).toContainText('ABC1D23');
  await campo(page, 'Placa').fill('RPZ9Z99');
  await botao(page, 'Buscar placa').click();
  await expect(patio(page).getByText(/Sem correspondência/)).toBeVisible();
  await expect(patio(page).getByRole('alert')).toHaveCount(0);
  await campo(page, 'Placa').fill('RPT1A23');
  await botao(page, 'Buscar placa').click();
  await expect(campo(page, 'Chassi')).toHaveValue('9RPTEST0600000001');
  await texto(page, 'Valor de compra').fill('50000,01');
  await texto(page, 'Valor de venda').fill('50000');
  await texto(page, 'Valor de venda').blur();
  await expect(texto(page, 'Valor de compra')).toHaveValue('50.000,01');
  await expect(texto(page, 'Valor de venda')).toHaveValue('50.000,00');
  await expect(patio(page).getByRole('alert')).toContainText(/abaixo.*R\$\s*0,01/i);
  await page.screenshot({path:test.info().outputPath('entrada.png'),fullPage:true});
  await expect(seletor(page, 'Modelo')).toHaveValue('Lume');
  await seletor(page, 'Marca').selectOption('Trevano');
  await expect(seletor(page, 'Modelo')).toHaveValue('');
  await expect(seletor(page, 'Versão')).toHaveValue('');
  await seletor(page, 'Tipo').selectOption('Caminhão');
  await campo(page, 'Sem FIPE').check();
  await campo(page, 'Autopropelido').check();
  for (const nome of ['Tração', 'Cabine', 'Número de série', 'Motor']) await expect(campo(page, nome)).toBeVisible();
  await largura(page);
  await botao(page, 'Cancelar entrada').click();
  await expect(botao(page, 'Nova entrada')).toBeVisible();
  expect(entradas).toBe(0);
});

async function prepararMoto(p: Page, placa: string, vin: string, cliente: string, troca = false) {
  await botao(p, 'Nova entrada').click();
  await botao(p, troca ? 'Troca' : 'Consignação').click();
  await expect(texto(p, 'Valor de compra')).toHaveCount(0);
  await seletor(p, troca ? 'Cliente da troca' : 'Proprietário').selectOption(cliente);
  if (!troca) {
    await texto(p, 'Comissão acordada').fill('1100');
    await campo(p, 'Prazo da consignação').fill('2035-10-01');
  }
  await seletor(p, 'Tipo').selectOption('Moto');
  await campo(p, 'Sem FIPE').check();
  for (const [nome, valor] of [
    ['Placa', placa], ['Chassi', vin], ['Marca', 'Nivori'], ['Modelo', 'Brisa'],
    ['Ano modelo', '2025'], ['Ano de fabricação', '2025'], ['Versão', 'Urbana 160'],
    ['Cor principal', 'Azul'], ['Quilometragem', '1750'], [troca ? 'Valor de avaliação' : 'Valor de repasse', '11500,82'],
    ['Valor de venda', '16900,00'], ['Opcionais', 'Partida elétrica'],
  ]) await campo(p, nome).fill(valor);
}

test('F3-H01/H02 · troca, filtro e confirmação de bloqueio por motivo', async ({ page }, info) => {
  const n = ['desktop', 'tablet', 'celular'].indexOf(info.project.name) + 1;
  const placa = 'RPE2A0' + n;
  const cliente = await abrir(page, 'gestor', n + 10);
  await prepararMoto(page, placa, chassi(8200 + n), cliente, true);
  await largura(page);
  const [salva] = await Promise.all([retorno(page, 'entrar'), botao(page, 'Confirmar entrada').click()]);
  expect(salva.request().postDataJSON().dados).toMatchObject({ modalidade: 'Troca', compra: 1150082, cliente });
  await campo(page, 'Buscar veículo').fill(placa);
  await seletor(page, 'Negociação').selectOption('Próprio');
  await expect(patio(page).getByRole('article')).toHaveCount(0);
  await seletor(page, 'Negociação').selectOption('Troca');
  await expect(patio(page).getByRole('article').getByText('Troca', { exact: true })).toBeVisible();
  await botao(page, 'Ficha de ' + placa).click();
  let pedidos = 0;
  page.on('request', r => {
    if (r.url().endsWith('/api/estoque') && r.postDataJSON()?.acao === 'bloquear') pedidos++;
  });
  await botao(page, 'Bloquear veículo').click();
  await botao(page, 'Cancelar').click();
  for (const bloquear of [true, false]) {
    const acao = bloquear ? 'bloqueio' : 'desbloqueio';
    await botao(page, bloquear ? 'Bloquear veículo' : 'Desbloquear veículo').click();
    await botao(page, 'Confirmar ' + acao).click();
    await expect(patio(page).getByRole('dialog').getByRole('alert')).toContainText('motivo');
    await largura(page);
    const motivo = 'Teste sintético de ' + acao;
    await texto(page, 'Motivo do ' + acao).fill(motivo);
    const [resposta] = await Promise.all([retorno(page, 'bloquear'), botao(page, 'Confirmar ' + acao).click()]);
    expect(resposta.request().postDataJSON().dados).toMatchObject({ bloqueado: bloquear, motivo });
    await expect(patio(page).getByRole('dialog')).toHaveCount(0);
    await expect(patio(page).getByText(bloquear ? 'Veículo bloqueado.' : 'Veículo desbloqueado.', { exact: true })).toBeVisible();
    await expect(botao(page, 'Lançar custo')).toBeEnabled({ enabled: !bloquear });
  }
  expect(pedidos).toBe(2);
});

test('F3-H01/H02 · QA-EST-01/02/03 · moto consignada, duplicação, capa e filtro salvo', async ({ page }, info) => {
  const n = ['desktop', 'tablet', 'celular'].indexOf(info.project.name) + 1;
  const placa = 'RPE1A0' + n;
  const tag = 'Pátio ' + info.project.name;
  const cliente = await abrir(page, 'gestor', n);
  await prepararMoto(page, placa, chassi(8100 + n), cliente);
  await largura(page);
  const [salva] = await Promise.all([retorno(page, 'entrar'), botao(page, 'Confirmar entrada').click()]);
  const entrada = salva.request().postDataJSON().dados;
  expect(entrada).toMatchObject({ cliente, repasse: 1150082, comissao: 110000, prazo: '2035-10-01' });
  expect(entrada).not.toHaveProperty('compra');
  await expect(botao(page, 'Ficha de ' + placa)).toBeVisible();
  await prepararMoto(page, placa, chassi(8100 + n), cliente);
  await botao(page, 'Buscar placa').click();
  await expect(patio(page).getByRole('alert')).toContainText('Placa já cadastrada');
  await campo(page, 'Placa').fill('RPE3A0' + n);
  await botao(page, 'Confirmar entrada').click();
  await expect(patio(page).getByRole('alert')).toContainText('Chassi já cadastrado');
  await botao(page, 'Cancelar entrada').click();
  await campo(page, 'Buscar veículo').fill(placa);
  await seletor(page, 'Filtrar tipo').selectOption('Moto');
  await seletor(page, 'Negociação').selectOption('Consignado');
  await expect(patio(page).getByRole('article')).toHaveCount(1);
  await botao(page, 'Ficha de ' + placa).click();
  await patio(page).getByText('Ficha técnica e origem', { exact: true }).click();
  await expect(patio(page).getByText('Cliente sintético do pátio ' + n, { exact: true })).toBeVisible();
  await expect(patio(page).getByText('01/10/2035', { exact: true })).toBeVisible();
  await expect(patio(page).getByText(/R\$\s*1\.100,00/)).toBeVisible();
  await expect(patio(page).getByText(/simulação usa o repasse/i)).toBeVisible();
  await expect(texto(page, 'Opcionais')).toHaveValue('Partida elétrica');
  await texto(page, 'Tags').fill(tag);
  const imagens = await page.evaluate(() => ['red', 'blue', 'green'].map(cor => {
    const canvas = document.createElement('canvas');
    canvas.width = 120; canvas.height = 90;
    const c = canvas.getContext('2d')!;
    c.fillStyle = cor; c.fillRect(0, 0, 120, 90);
    return canvas.toDataURL('image/jpeg').split(',')[1];
  }));
  const foto = (i: number) => ({ name: 'foto' + i + '.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(imagens[i], 'base64') });
  await campo(page, 'Adicionar fotos').setInputFiles([foto(0), { ...foto(0), name: 'falha.jpg', buffer: Buffer.from('invalida') }, foto(1)]);
  await expect(patio(page).getByText(/falha\.jpg/)).toBeVisible();
  const segunda = await patio(page).getByAltText('Foto 2').getAttribute('src');
  await botao(page, 'Definir capa da foto 2').click();
  await campo(page, 'Adicionar fotos').setInputFiles(foto(2));
  await expect(patio(page).getByAltText('Foto 3')).toBeVisible();
  await largura(page);
  await botao(page, 'Salvar ficha').click();
  await expect(patio(page).getByText('Ficha salva.', { exact: true })).toBeVisible();
  await botao(page, 'Excluir todas as fotos').click();
  await expect(patio(page).getByAltText('Foto 1')).toHaveCount(0);
  await botao(page, 'Descartar alterações').click();
  await expect(patio(page).getByAltText('Foto 1')).toHaveAttribute('src', segunda!);
  await botao(page, 'Voltar ao pátio').click();
  await botao(page, 'Limpar filtros').click();
  await botao(page, 'Filtros').click();
  await seletor(page, 'Tag').selectOption(tag);
  await botao(page, 'Aplicar filtros').click();
  await botao(page, 'Salvar filtros').click();
  await expect(patio(page).getByText('Filtros salvos.', { exact: true })).toBeVisible();
  const [respostaLista, respostaCapas] = await Promise.all([retorno(page, 'listar'), retorno(page, 'capas'), page.reload()]);
  const lista: VeiculoEstoque[] = (await respostaLista.json()).data.veiculos;
  const item = lista.find(v => v.placa === placa)!;
  expect(item.totalFotos).toBe(3);
  expect(lista.every(v => !v.fotos.length)).toBe(true);
  expect(respostaCapas.request().postDataJSON().dados.ids).toEqual([item.id]);
  const capas: VeiculoEstoque[] = (await respostaCapas.json()).data.veiculos;
  expect(capas.map(v => v.id)).toEqual([item.id]);
  expect(capas[0].fotos.length).toBe(1);
  expect(capas[0].fotos[0] === segunda).toBe(true);
  await expect(botao(page, 'Remover filtro Tag')).toBeVisible();
  await expect(botao(page, 'Ficha de ' + placa)).toBeVisible();
  await expect(patio(page).getByText('3 fotos', { exact: true })).toBeVisible();
  await expect(patio(page).getByAltText('Capa de ' + placa)).toHaveAttribute('src', segunda!);
  const [respostaMidia] = await Promise.all([retorno(page, 'midia'), botao(page, 'Ficha de ' + placa).click()]);
  const galeria: VeiculoEstoque[] = (await respostaMidia.json()).data.veiculos;
  expect(galeria.map(v => v.id)).toEqual([item.id]);
  expect(galeria[0].fotos.length).toBe(3);
  await expect(patio(page).getByAltText('Foto 1')).toHaveAttribute('src', segunda!);
  await expect(patio(page).getByAltText('Foto 3')).toBeVisible();
  await texto(page, 'Preço simulado').fill('17000,00');
  await texto(page, 'Motivo da alteração').fill('Conferir galeria após atualização');
  await expect(texto(page, 'Preço simulado')).toHaveValue('17.000,00');
  await botao(page, 'Aplicar preço').click();
  await expect(patio(page).getByText(/Preço atual\s+R\$\s*17\.000,00/)).toBeVisible();
  await expect(patio(page).getByAltText('Foto 1')).toHaveAttribute('src', segunda!);
  await expect(patio(page).getByAltText('Foto 3')).toBeVisible();
  await expect(botao(page, 'Salvar ficha')).toBeDisabled();
  await botao(page, 'Voltar ao pátio').click();
  await botao(page, 'Filtros').click();
  await expect(seletor(page, 'Tag')).toHaveValue(tag);
  await patio(page).getByText('Renomear tag', { exact: true }).click();
  const nova = 'Revisado ' + info.project.name;
  await campo(page, 'Novo nome da tag').fill(nova);
  await botao(page, 'Confirmar novo nome').click();
  await expect(patio(page).getByRole('article').getByText(nova, { exact: true })).toBeVisible();
  await expect(botao(page, 'Remover filtro Tag')).toContainText(nova);
  await page.reload();
  await expect(botao(page, 'Remover filtro Tag')).toContainText(nova);
  await largura(page);
  await botao(page, 'Limpar filtros').click();
  await botao(page, 'Salvar filtros').click();
  await expect(patio(page).getByText('Filtros salvos.', { exact: true })).toBeVisible();
});

test('F3-H02 · RP-011 e RP-051 · paginação e ficha sem preço de compra em lista controlada', async ({ page }) => {
  const veiculos: VeiculoEstoque[] = Array.from({ length: 27 }, (_, i) => ({
    id: String(i + 1), versao: 1, origem: 'Manual', modalidade: 'Compra', tipo: 'Carro',
    criado: '2026-12-01T10:00:00Z', canal: 'Showroom', marca: 'Auriva', modelo: 'Lume', versaoModelo: 'Essencial 1.0',
    chassi: chassi(5000 + i), anoFabricacao: '2025', anoModelo: '2026', km: 1500, venda: 7_765_000,
    placa: 'RPX1A' + String(i).padStart(2, '0'), cor: 'Azul', tags: i < 25 ? ['Pátio'] : [],
    fotos: [], bloqueado: false, detalhes: {}, opcionais: '', serie: '', motor: '',
    zeroKm: false, autopropelido: false, semFipe: false,
  }));
  let chamadasCapas = 0, chamadasMidia = 0;
  await page.route('**/api/estoque', route => {
    const { acao, dados } = route.request().postDataJSON();
    if (acao === 'capas') chamadasCapas++;
    const detalhes = veiculos.filter(v => v.id === dados.id);
    if (acao === 'midia' && ++chamadasMidia === 1) detalhes[0] = { ...detalhes[0], totalFotos: 1 };
    return route.fulfill({ json: { data: {
      veiculos: acao === 'midia' ? detalhes : veiculos,
      filtros: {}, gestor: false, exportar: false, verCompra: false,
    } } });
  });
  await abrir(page, 'vendedor');
  await expect(botao(page, 'Nova entrada')).toHaveCount(0);
  await botao(page, 'Filtros').click();
  await seletor(page, 'Tag').selectOption('Pátio');
  await botao(page, 'Aplicar filtros').click();
  await expect(patio(page).getByRole('article')).toHaveCount(24);
  await botao(page, 'Próxima página').click();
  await expect(patio(page).getByRole('article')).toHaveCount(1);
  await patio(page).getByRole('button', { name: /^Ficha de RPX/ }).click();
  await expect(patio(page).getByRole('alert')).toContainText('Galeria incompleta');
  await expect(patio(page).getByRole('region', { name: 'Fotos do veículo' })).toHaveCount(0);
  await botao(page, 'Tentar novamente').click();
  await expect(patio(page).getByText(/R\$\s*•••/)).toBeVisible();
  await botao(page, 'Voltar ao pátio').click();
  await expect(patio(page).getByRole('article')).toHaveCount(1);
  await botao(page, 'Limpar filtros').click();
  await expect(patio(page).getByText('27 veículos', { exact: true })).toBeVisible();
  await page.screenshot({path:test.info().outputPath('patio.png')});
  await campo(page, 'Buscar veículo').fill('sem correspondência');
  await expect(patio(page).getByRole('article')).toHaveCount(0);
  expect(chamadasCapas).toBe(0);
  await largura(page);
});
