import {test, expect, type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const botao=(page:Page,name:string)=>page.getByRole('button',{name,exact:true});
const link=(page:Page,name:string)=>page.getByRole('link',{name,exact:true});
const titulo=(page:Page,name:string)=>page.getByRole('heading',{name,exact:true});
const seletor=(page:Page)=>page.getByRole('combobox',{name:'Loja ativa',exact:true});
const financeiro=['Visão geral','Custos','Vencimentos','Conferência'];

async function menu(page:Page){
  if(await botao(page,'Abrir menu').isVisible()) await botao(page,'Abrir menu').click();
}

async function abrir(page:Page,nome:string){
  await menu(page);
  await link(page,nome).click();
  await expect(titulo(page,nome)).toBeVisible();
}

async function entrar(page:Page,perfil:RegExp,usuario:string){
  await expect(titulo(page,'Entrar na conta')).toBeVisible();
  await expect(botao(page,'Entrar com Google')).toBeVisible();
  await page.getByText('Preencher com uma conta de teste',{exact:true}).click();
  await page.getByRole('button',{name:perfil}).click();
  await expect(page.getByLabel('E-mail',{exact:true})).toHaveValue(usuario+'@example.invalid');
  await expect(botao(page,'Entrar')).toBeFocused();
  const [r]=await Promise.all([
    page.waitForResponse(r=>new URL(r.url()).pathname==='/api/conta' &&
      r.request().method()==='POST' && r.request().postDataJSON().acao==='entrar'),
    page.keyboard.press('Enter')
  ]);
  expect(r.status()).toBe(200);
  expect(r.headers()['x-conta-versao']).toBeTruthy();
  const cookies=await page.context().cookies();
  expect(cookies.some(c=>c.httpOnly && c.sameSite==='Strict')).toBe(true);
  await expect(botao(page,'Sair')).toBeVisible();
}

async function sair(page:Page){
  await botao(page,'Sair').click();
  await expect(titulo(page,'Entrar na conta')).toBeVisible();
  expect((await page.request.get('/api/custos')).status()).toBe(401);
}

test('F1-H04 · vendedor usa o login comum sem acesso financeiro, inclusive por URL direta',async({page})=>{
  await page.goto('/');
  await entrar(page,/^Vendedor( da Matriz)?$/,'vendedor');
  await expect(titulo(page,'Estoque')).toBeVisible();
  await menu(page);
  await expect(link(page,'Alertas')).toBeVisible();
  for(const nome of [...financeiro,'Equipe','Lojas']) await expect(link(page,nome)).toHaveCount(0);
  if(await page.getByRole('dialog').isVisible()) await page.keyboard.press('Escape');
  const r=await page.request.get('/api/custos');
  expect(r.status()).toBe(403);
  expect(r.headers()['content-type']).toMatch(/problem\+json/);
  const erro=await r.json();
  expect(erro.trace_id).toBeTruthy();
  expect(erro).not.toHaveProperty('data');
  await page.goto('/#custos');
  await expect(titulo(page,'Estoque')).toBeVisible();
  await expect(botao(page,'Novo custo')).toHaveCount(0);
  await sair(page);
});

test('F1-H04 · login único, seletor nos dois módulos e saída compartilhada',async({page},info)=>{
  const antigas:string[]=[];
  page.on('request',r=>{if(new URL(r.url()).pathname==='/api/sessao') antigas.push(r.method())});
  await page.goto('/');
  await expect(titulo(page,'Entrar na conta')).toBeVisible();
  await page.screenshot({path:info.outputPath('login.png'),fullPage:true});
  await entrar(page,/^Gestor de duas lojas$/,'gestor');
  await expect(titulo(page,'Visão geral')).toBeVisible();
  await expect(seletor(page)).toHaveValue('1');
  await menu(page);
  for(const nome of [...financeiro,'Equipe','Sessões','Lojas','Alertas']) await expect(link(page,nome)).toBeVisible();
  await link(page,'Equipe').click();
  await expect(titulo(page,'Configurações')).toBeVisible();
  await expect(titulo(page,'Equipe')).toBeVisible();
  await expect(seletor(page)).toHaveValue('1');
  await abrir(page,'Visão geral');
  await seletor(page).selectOption('2');
  await botao(page,'Trocar loja').click();
  await expect(page.getByText('Cadastre o primeiro custo da loja')).toBeVisible();
  await page.goto('/conta');
  await expect(titulo(page,'Equipe')).toBeVisible();
  await expect(seletor(page)).toHaveValue('2');
  await seletor(page).selectOption('1');
  await botao(page,'Trocar loja').click();
  await expect(page.getByText('vendedor@example.invalid',{exact:true})).toBeVisible();
  await page.goto('/');
  await expect(titulo(page,'Visão geral')).toBeVisible();
  await expect(seletor(page)).toHaveValue('1');
  await sair(page);
  await page.goto('/conta');
  await entrar(page,/^Gestor de duas lojas$/,'gestor');
  await expect(titulo(page,'Equipe')).toBeVisible();
  await abrir(page,'Custos');
  const invalido=await page.request.get('/api/custos/1');
  expect(invalido.status()).toBe(404);
  expect(invalido.headers()['content-type']).toMatch(/problem\+json/);
  expect((await invalido.json()).trace_id).toBeTruthy();
  await abrir(page,'Equipe');
  await sair(page);
  await page.goto('/');
  await expect(titulo(page,'Entrar na conta')).toBeVisible();
  expect(antigas).toEqual([]);
});

test('F0-H05 · persistência de pagamento e isolamento após troca de perfil',async({page},info)=>{
  await page.goto('/');
  await entrar(page,/^Gestor de duas lojas$/,'gestor');
  await expect(titulo(page,'Visão geral')).toBeVisible();
  await abrir(page,'Custos');
  const descricao='Oficina '+randomUUID().slice(0,8);
  await botao(page,'Novo custo').click();
  const dialogo=page.getByRole('dialog');
  await dialogo.getByLabel('Descrição').fill(descricao);
  await dialogo.getByLabel('Valor (R$)').fill('123,45');
  await dialogo.getByLabel('Vencimento').fill('2026-12-24');
  await botao(page,'Salvar custo').click();
  const item=page.getByRole('article').filter({hasText:descricao});
  await expect(item).toContainText('123,45');
  await item.getByRole('button',{name:'Marcar como pago'}).click();
  await botao(page,'Confirmar pagamento').click();
  await expect(item).toContainText('Pago em');
  await sair(page);
  await page.goto('/');
  await entrar(page,/^Gestor da (Filial|outra loja)$/i,'gestor-b');
  await expect(titulo(page,'Visão geral')).toBeVisible();
  await abrir(page,'Custos');
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(descricao);
  await sair(page);
  await page.goto('/');
  await entrar(page,/^Gestor de duas lojas$/,'gestor');
  await expect(titulo(page,'Visão geral')).toBeVisible();
  await abrir(page,'Custos');
  await expect(item).toContainText('Pago em');
  await page.reload();
  await expect(item).toContainText('Pago em');
  await page.screenshot({path:info.outputPath('custos.png'),fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await sair(page);
});
