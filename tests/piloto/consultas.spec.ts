import {readFile} from 'node:fs/promises';
import {test,expect} from '@playwright/test';
import {consultarPlaca,digitoChassi} from '../../apps/painel/lib/entrada';

test('F4 · RP-017 · avaliar em estoque e conciliar consulta antes de baixar PDF',async({page},info)=>{
  const n=1+['desktop','tablet','celular'].indexOf(info.project.name);
  const placa='RCP3D0'+n,base='9RPTEST000000790'+n;
  const botao=(name:string)=>page.getByRole('button',{name,exact:true});
  await page.goto('/conta#preparacao');
  await page.getByLabel('E-mail',{exact:true}).fill('gestor@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  const [login]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/conta')&&r.request().postDataJSON()?.acao==='entrar'),
    botao('Entrar').click()]);
  const headers={origin:new URL(page.url()).origin,'x-conta-versao':login.headers()['x-conta-versao'],'x-rp-loja':'1'};
  const entrada={...consultarPlaca('RPT1A23'),placa,chassi:base.slice(0,8)+digitoChassi(base)+base.slice(9),
    chave:crypto.randomUUID(),modalidade:'Compra',canal:'Showroom',zeroKm:false,autopropelido:false,
    serie:'',motor:'',detalhes:{},opcionais:'',compra:5000000,venda:6000000};
  const r=await page.request.post('/api/estoque',{headers,data:{acao:'entrar',dados:entrada}});
  expect(r.status()).toBe(200);
  const id=(await r.json()).data.veiculos.find((v:{placa:string})=>v.placa===placa).id;
  await page.reload();
  await botao('Nova avaliação').click();
  await page.getByRole('textbox',{name:'Placa',exact:true}).fill(placa);
  const aviso=page.getByRole('region',{name:'Avaliação do veículo'}).getByRole('alert');
  await botao('Buscar placa').click();
  await expect(aviso).toContainText('Avaliar em estoque');
  await botao('Salvar rascunho').click();
  await expect(aviso).toContainText('Avaliar em estoque');
  await botao('Voltar à lista').click();
  await page.getByLabel('Veículo em estoque',{exact:true}).selectOption(id);
  await botao('Avaliar em estoque').click();
  await page.getByText('Consulta veicular',{exact:true}).click();
  await expect(botao('Consultar placa')).toBeDisabled();
  await expect(botao('Consultar placa')).toHaveAccessibleDescription(/Ative o simulador/);
  await page.getByLabel('Ativar simulador').check();
  await expect(botao('Consultar placa')).toHaveAccessibleDescription(/Autorize a despesa/);
  await page.getByLabel('Simular resposta incerta').check();
  await page.getByLabel(/Autorizar despesa/).check();
  await botao('Consultar placa').click();
  await expect(botao('Conciliar consulta')).toBeVisible();
  await botao('Conciliar consulta').click();
  for(let i=0;i<2;i++){
    const [download]=await Promise.all([page.waitForEvent('download'),botao('Baixar PDF').click()]);
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
    expect(await download.failure()).toBeNull();
    const pdf=await readFile(await download.path());
    expect(pdf.subarray(0,5).toString()).toBe('%PDF-');
    expect(pdf.subarray(-100).toString()).toContain('%%EOF');
  }
  const fin=await page.request.post('/api/estoque',{headers,data:{acao:'fin_listar',dados:{}}});
  const partes=(await fin.json()).data.lancamentos.filter((p:{id:string})=>p.id===id);
  expect(partes.map((p:{valor:number})=>p.valor)).toEqual([1200]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
