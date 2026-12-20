import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {digitoChassi} from '../../apps/painel/lib/entrada';
import type {VeiculoEstoque} from '../../apps/painel/lib/estoque';

test('F3-H03 · RP-013 e RP-014 · simulação, impressão, preço e rateio na ficha',async({page},info)=>{
  await page.goto('/conta');
  await page.getByLabel('E-mail',{exact:true}).fill('gestor@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  const [entrada]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/api/conta') && r.request().postDataJSON()?.acao==='entrar'),
    page.getByRole('button',{name:'Entrar',exact:true}).click()
  ]);
  const headers={origin:new URL(page.url()).origin,'x-conta-versao':entrada.headers()['x-conta-versao'],'x-rp-loja':'1'};
  async function executar(acao:string,dados:object){
    const r=await page.request.post('/api/estoque',{headers,data:{acao,dados}});
    expect(r.status(),acao).toBe(200);
    return (await r.json()).data;
  }
  const indice=['desktop','tablet','celular'].indexOf(info.project.name)+1;
  async function criar(n:number):Promise<VeiculoEstoque>{
    const placa='FVS'+indice+'A0'+n;
    const vin='9RPTEST00910000'+indice+n;
    const chassi=vin.slice(0,8)+digitoChassi(vin)+vin.slice(9);
    const p=await executar('entrar',{chave:randomUUID(),modalidade:'Compra',tipo:'Carro',placa,chassi,
      km:13500,anoModelo:'2026',anoFabricacao:'2025',marca:'Auriva',modelo:'Lume',versaoModelo:'Essencial 1.0',
      cor:'Azul',compra:5000000,venda:6000000,canal:'Showroom',semFipe:false,zeroKm:false,
      autopropelido:false,serie:'',motor:'',opcionais:'',detalhes:{}});
    return p.veiculos.find((v:VeiculoEstoque)=>v.placa===placa);
  }
  const a=await criar(1),b=await criar(2);
  await executar('fin_ratear',{chave:randomUUID(),descricao:'Preparação inicial',categoria:'preparacao',
    total:120000,competencia:'2026-12',vencimento:'2026-12-30',fornecedor:null,
    parcelas:[{id:a.id,valor:120000,cobrado:0,receber:false}]});
  await expect(page.getByRole('button',{name:'Sair',exact:true})).toBeVisible();
  const menu=page.getByRole('button',{name:'Abrir menu'});
  if(await menu.isVisible()) await menu.click();
  await page.getByRole('link',{name:'Estoque',exact:true}).click();
  await page.getByRole('button',{name:'Limpar filtros',exact:true}).click();
  await page.getByLabel('Buscar veículo',{exact:true}).fill(a.placa);
  await page.getByRole('button',{name:'Ficha de '+a.placa,exact:true}).click();
  const ficha=page.getByRole('region',{name:'Financeiro do veículo',exact:true});
  const campo=(nome:string)=>ficha.getByLabel(nome,{exact:true});
  const botao=(name:string)=>ficha.getByRole('button',{name,exact:true});
  const resultado=ficha.getByRole('region',{name:'Resultado simulado',exact:true});
  await expect(resultado).toContainText('8.800,00');
  await campo('Preço simulado').focus();
  await expect(campo('Preço simulado')).toHaveValue('60.000,00');
  await campo('Preço simulado').blur();
  await campo('Preço simulado').fill('49999,99');
  await campo('Preço simulado').blur();
  await expect(campo('Preço simulado')).toHaveValue('49.999,99');
  await expect(ficha.getByRole('alert')).toContainText(/abaixo.*R\$\s*0,01/i);
  await botao('Aplicar preço').click();
  await expect(ficha.getByText('Informe o motivo da alteração.',{exact:true})).toBeVisible();
  await expect(campo('Motivo da alteração')).toBeFocused();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await campo('Preço simulado').fill('51199,99');
  await expect(ficha.getByText(/abaixo.*R\$\s*0,01/i)).toHaveCount(0);
  await expect(resultado).toContainText(/-R\$\s*0,01/);
  await campo('Preço simulado').fill('60000,00');
  await campo('Referência de mercado').clear();
  await expect(ficha).toContainText('Referência indisponível');
  await campo('Receita extra').fill('200');
  await campo('Comissão').fill('300');
  await campo('Impostos').fill('900');
  await expect(resultado).toContainText('9.000,00');
  await expect(resultado).toContainText('14,95%');
  await botao('Lucro líquido').click();
  await expect(resultado).toContainText('7.800,00');
  await expect(resultado).toContainText('12,96%');
  await page.emulateMedia({media:'print'});
  await expect(resultado).toBeVisible();
  await expect(campo('Preço simulado')).not.toBeVisible();
  await expect(resultado.getByText('Lucro líquido estimado')).toBeVisible();
  await page.emulateMedia({media:'screen'});
  const antes=await executar('fin_listar',{});
  expect(antes.lancamentos.filter((p:{id:string})=>p.id===a.id)).toHaveLength(1);
  expect(antes.precos.filter((p:{id:string})=>p.id===a.id)).toHaveLength(0);
  await campo('Preço simulado').fill('61000,00');
  await campo('Motivo da alteração').fill('Ajuste do preço de teste');
  await botao('Aplicar preço').click();
  await expect(ficha).toContainText(/Preço atual\s+R\$\s*61\.000,00/);
  await botao('Lançar custo').click();
  await campo('Descrição do custo').fill('Lavagem compartilhada');
  await campo('Valor total (R$)').fill('100,01');
  await campo('Valor total (R$)').blur();
  await expect(campo('Custo de '+a.placa)).toHaveValue('100,01');
  await ficha.getByRole('combobox',{name:'Adicionar veículo ao rateio',exact:true}).selectOption(b.id);
  await campo('Custo de '+a.placa).fill('60,01');
  await campo('Custo de '+b.placa).fill('40');
  await campo('Cobrado de '+a.placa).fill('75');
  await campo('Gerar recebível de '+a.placa).check();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await botao('Confirmar lançamento').click();
  await expect(ficha.getByText('Lavagem compartilhada',{exact:true})).toBeVisible();
  await expect(ficha).toContainText('A receber em');
  await expect(resultado).toContainText('9.814,99');
  const depois=await executar('fin_listar',{});
  const itens=depois.lancamentos.filter((p:{id:string})=>[a.id,b.id].includes(p.id));
  expect(itens).toHaveLength(3);
  expect(itens.filter((p:{recebivel:string|null})=>p.recebivel)).toHaveLength(1);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await ficha.screenshot({path:info.outputPath('financeiro-veiculo.png')});
});
