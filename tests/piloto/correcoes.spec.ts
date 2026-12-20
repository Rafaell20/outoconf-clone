import {test,expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';

async function largura(page:Page){
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
}

test('F1-H05 · J-07 · editar, pagar, estornar e excluir com motivo e histórico',async({page,browser,baseURL},info)=>{
  const nome='Serviço '+randomUUID().slice(0,8);
  const item=page.getByRole('article').filter({hasText:nome});
  const acao=(name:string)=>item.getByRole('button',{name,exact:true});
  const dialogo=page.getByRole('dialog');
  const confirmar=(name:string)=>dialogo.getByRole('button',{name,exact:true});
  const motivo=dialogo.getByLabel(/Motivo/i);
  const escritas:{versao:boolean;loja:string}[]=[];
  page.on('request',r=>{
    if(new URL(r.url()).pathname.startsWith('/api/custos') && !['GET','HEAD'].includes(r.method()))
      escritas.push({versao:!!r.headers()['x-conta-versao'],loja:r.headers()['x-rp-loja']});
  });
  await page.goto('/');
  await page.getByLabel('E-mail',{exact:true}).fill('gestor@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Visão geral',level:1})).toBeVisible();
  const menu=page.getByRole('button',{name:'Abrir menu'});
  if(await menu.isVisible()) await menu.click();
  await page.getByRole('link',{name:'Custos',exact:true}).click();
  await page.getByRole('button',{name:'Novo custo',exact:true}).click();
  await dialogo.getByLabel('Descrição').fill(nome);
  await dialogo.getByLabel('Valor (R$)').fill('125,30');
  await dialogo.getByLabel('Vencimento').fill('2026-12-28');
  await confirmar('Salvar custo').click();
  await expect(item).toContainText('125,30');

  async function corrigir(botao:string,confirmacao:string,razao:string,editar=false){
    const antes=escritas.length;
    await acao(botao).click();
    await expect(motivo).toBeVisible();
    await largura(page);
    if(editar){
      await dialogo.getByLabel('Descrição').fill(nome+' ajustado');
      await dialogo.getByLabel('Valor (R$)').fill('136,70');
    }
    const confirmarAcao=confirmar(confirmacao);
    await expect(confirmarAcao).toBeVisible();
    if(await confirmarAcao.isEnabled()) await confirmarAcao.click();
    await expect(dialogo).toBeVisible();
    expect(escritas).toHaveLength(antes);
    await motivo.fill(razao);
    await confirmarAcao.click();
    await expect(dialogo).not.toBeVisible();
    expect(escritas).toHaveLength(antes+1);
  }

  await acao('Excluir custo').click();
  await motivo.fill('Cancelamento de teste');
  await confirmar('Cancelar').click();
  await expect(item).toContainText('125,30');
  expect(escritas).toHaveLength(1);
  const ajuste='Correção do valor da nota';
  await corrigir('Editar custo','Confirmar edição',ajuste,true);
  await page.reload();
  await expect(item).toContainText(nome+' ajustado');
  await expect(item).toContainText('136,70');
  await acao('Marcar como pago').click();
  await confirmar('Confirmar pagamento').click();
  await expect(item).toContainText('Pago em');
  await expect(acao('Excluir custo').and(page.locator(':enabled'))).toHaveCount(0);
  await expect(acao('Editar custo').and(page.locator(':enabled'))).toHaveCount(0);
  const estorno='Baixa confirmada em duplicidade';
  await corrigir('Estornar pagamento','Confirmar estorno',estorno);
  await page.reload();
  await expect(acao('Marcar como pago')).toBeVisible();
  await expect(item).not.toContainText('Pago em');
  const [historico]=await Promise.all([
    page.waitForResponse(r=>{
      const url=new URL(r.url());
      return r.request().method()==='GET' && url.pathname==='/api/custos' && url.searchParams.has('historico');
    }),
    acao('Ver histórico').click()
  ]);
  expect(historico.status()).toBe(200);
  const urlHistorico=new URL(historico.url());
  expect(urlHistorico.searchParams.get('historico')).toMatch(/^[\da-f-]{36}$/i);
  await expect(dialogo).toContainText(ajuste);
  await expect(dialogo).toContainText(estorno);
  await expect(dialogo).not.toContainText('Cancelamento de teste');
  await largura(page);
  await page.screenshot({path:info.outputPath('historico.png'),fullPage:true});
  await page.keyboard.press('Escape');
  await expect(dialogo).not.toBeVisible();
  const contexto=await browser.newContext({baseURL,locale:'pt-BR'});
  try {
    const filial=await contexto.newPage();
    await filial.goto('/conta');
    await filial.getByLabel('E-mail',{exact:true}).fill('gestor-b@example.invalid');
    await filial.getByLabel('Senha',{exact:true}).fill('teste-local');
    const [entrada]=await Promise.all([
      filial.waitForResponse(r=>new URL(r.url()).pathname==='/api/conta' &&
        r.request().method()==='POST' && r.request().postDataJSON().acao==='entrar'),
      filial.getByRole('button',{name:'Entrar',exact:true}).click()
    ]);
    expect(entrada.status()).toBe(200);
    const versao=entrada.headers()['x-conta-versao'];
    expect(versao).toBeTruthy();
    const alheio=await filial.request.get(urlHistorico.toString(),{
      headers:{'x-conta-versao':versao,'x-rp-loja':'2'}
    });
    expect(alheio.status()).toBe(404);
    expect(alheio.headers()['content-type']).toMatch(/problem\+json/);
    const corpo=await alheio.text();
    expect(corpo).not.toContain(nome);
    expect(corpo).not.toContain(estorno);
  } finally {
    await contexto.close();
  }
  const exclusao='Lançamento duplicado';
  await corrigir('Excluir custo','Confirmar exclusão',exclusao);
  await expect(item).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading',{level:1,name:'Custos'})).toBeVisible();
  await expect(item).toHaveCount(0);
  const ativos=await page.request.get('/api/custos');
  expect(ativos.status()).toBe(200);
  expect(await ativos.text()).not.toContain(nome);
  const excluido=await page.request.get(urlHistorico.toString());
  expect(excluido.status()).toBe(200);
  const eventos=await excluido.text();
  for(const razao of [ajuste,estorno,exclusao]) expect(eventos).toContain(razao);
  expect(eventos).not.toContain('Cancelamento de teste');
  expect(escritas).toEqual(Array(5).fill({versao:true,loja:'1'}));
  await largura(page);
});
