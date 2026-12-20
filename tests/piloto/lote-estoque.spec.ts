import {test,expect,type Page} from '@playwright/test';
import * as XLSX from 'xlsx';
import {readFile} from 'node:fs/promises';
import {cabecalho} from '../../apps/painel/lib/lote-estoque';
import {digitoChassi} from '../../apps/painel/lib/entrada';

const botao=(page:Page,name:string)=>page.getByRole('button',{name,exact:true});
async function entrar(page:Page,usuario:string){
  await page.goto('/conta#estoque');
  await page.getByLabel('E-mail',{exact:true}).fill(usuario+'@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  await botao(page,'Entrar').click();
  await expect(botao(page,'Limpar filtros')).toBeVisible();
  await botao(page,'Limpar filtros').click();
}
test('RP-050 · prévia, lote misto, repetição e exportação por perfil',async({page},info)=>{
  const i=1+['desktop','tablet','celular'].indexOf(info.project.name);
  const placa='LTX5B0'+i,base='9RPTEST000000730'+i;
  const chassi=base.slice(0,8)+digitoChassi(base)+base.slice(9);
  const dados=['Compra',placa,chassi,'Carro','Marca','Exemplo '+i,'LX','2025','2026','Azul',55,45000,55000,'Showroom'];
  const livro=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro,XLSX.utils.aoa_to_sheet([cabecalho,dados,dados,dados.map((x,j)=>j===4?'Outra':x)]),'Entrada');
  const arquivo={name:'entrada.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer:XLSX.write(livro,{type:'buffer',bookType:'xlsx'}) as Buffer};
  await entrar(page,'gestor');
  async function previa(){
    await botao(page,'Importar estoque').click();
    await page.getByLabel('Arquivo de estoque',{exact:true}).setInputFiles(arquivo);
  }
  await previa();
  await expect(page.getByText('1 aceita · 1 duplicada · 1 para revisão',{exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('importacao.png')});
  await botao(page,'Importar 1 veículo').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await previa();
  await expect(page.getByText('0 aceitas · 2 duplicadas · 1 para revisão',{exact:true})).toBeVisible();
  await page.keyboard.press('Escape');
  for(const perfil of ['gestor','vendedor']){
    if(perfil==='vendedor'){
      await botao(page,'Sair').click();
      await expect(botao(page,'Entrar')).toBeVisible();
      await entrar(page,perfil);
    }
    await page.getByLabel('Buscar veículo',{exact:true}).fill(placa);
    await expect(botao(page,'Ficha de '+placa)).toBeVisible();
    await botao(page,'Exportar estoque').click();
    const modal=page.getByRole('dialog');
    await expect(modal.getByRole('checkbox',{name:'Compra',exact:true})).toHaveCount(perfil==='gestor'?1:0);
    const baixa=page.waitForEvent('download');
    await botao(page,'Baixar XLSX').click();
    const conteudo=await readFile(await (await baixa).path());
    const f=XLSX.read(conteudo,{type:'buffer'}).Sheets.Estoque;
    const linhas=XLSX.utils.sheet_to_json<Record<string,unknown>>(f);
    expect(linhas).toHaveLength(1);
    expect(linhas[0].Placa).toBe(placa);
    expect(linhas[0].Venda).toBe(55000);
    if(perfil==='gestor')expect(linhas[0].Compra).toBe(45000);
    else expect(linhas[0]).not.toHaveProperty('Compra');
    expect(Object.values(f).some(c=>c.f||c.F)).toBe(false);
  }
});

test('RP-050 · consignação histórica sem condições informadas continua legível',async({page},info)=>{
  const i=1+['desktop','tablet','celular'].indexOf(info.project.name);
  const placa='LTC5B0'+i,base='9RPTEST000000780'+i;
  const chassi=base.slice(0,8)+digitoChassi(base)+base.slice(9);
  const dados=['Consignação',placa,chassi,'Carro','Marca','Histórico '+i,'LX','2025','2026','Azul',55,45000,55000,'Showroom'];
  const livro=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro,XLSX.utils.aoa_to_sheet([cabecalho,dados]),'Entrada');
  await entrar(page,'gestor');
  await botao(page,'Importar estoque').click();
  await page.getByLabel('Arquivo de estoque',{exact:true}).setInputFiles({name:'historico.xlsx',
    mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer:XLSX.write(livro,{type:'buffer',bookType:'xlsx'}) as Buffer});
  await botao(page,'Importar 1 veículo').click();
  await page.getByLabel('Buscar veículo',{exact:true}).fill(placa);
  await botao(page,'Ficha de '+placa).click();
  await expect(page.getByText('Consignado',{exact:true})).toBeVisible();
  await expect(page.getByRole('region',{name:'Financeiro do veículo'})).toContainText(/Repasse\s*R\$\s*45\.000,00/);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
});

test('RP-012 · resposta de exportação atrasada após troca de loja não baixa a planilha anterior',async({page,context},info)=>{
  await entrar(page,'gestor');
  const i=['desktop','tablet','celular'].indexOf(info.project.name)+1;
  const placa='LAT7C0'+i,base='9RPTEST000000870'+i;
  const chassi=base.slice(0,8)+digitoChassi(base)+base.slice(9);
  const origem=new URL(page.url()).origin;
  const sessao=await page.request.post('/api/conta',{headers:{origin:origem},data:{acao:'painel'}});
  const r=await page.request.post('/api/estoque',{headers:{origin:origem,'x-conta-versao':sessao.headers()['x-conta-versao'],'x-rp-loja':'1'},
    data:{acao:'entrar',dados:{chave:crypto.randomUUID(),modalidade:'Compra',tipo:'Carro',placa,chassi,
      km:2000,anoModelo:'2026',anoFabricacao:'2025',marca:'Auriva',modelo:'Lume',versaoModelo:'Essencial 1.0',
      cor:'Branco',compra:5000000,venda:6000000,canal:'Showroom',semFipe:false,zeroKm:false,
      autopropelido:false,serie:'',motor:'',opcionais:'',detalhes:{}}}});
  expect(r.status()).toBe(200);
  await page.reload();
  await botao(page,'Exportar estoque').click();
  const outra=await context.newPage();
  await outra.goto('/conta#estoque');
  const downloads:string[]=[];
  page.on('download',d=>downloads.push(d.suggestedFilename()));
  let continuar!:()=>void,retido!:()=>void;
  const bloqueio=new Promise<void>(resolve=>continuar=resolve);
  const espera=new Promise<void>(resolve=>retido=resolve);
  await page.route('**/api/estoque',async route=>{
    if(route.request().postDataJSON().acao!=='exportar')return route.continue();
    const resposta=await route.fetch();
    retido();
    await bloqueio;
    await route.fulfill({response:resposta}).catch(()=>{});
  });
  await botao(page,'Baixar XLSX').click();
  await espera;
  try{
    await outra.getByRole('combobox',{name:'Loja ativa'}).selectOption('2');
    await botao(outra,'Trocar loja').click();
    await expect(outra.getByText('Pátio vazio',{exact:true})).toBeVisible();
    await page.bringToFront();
    await expect(page.getByRole('combobox',{name:'Loja ativa'})).toHaveValue('2');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }finally{continuar()}
  await page.unrouteAll({behavior:'wait'});
  await expect(page.getByText('Pátio vazio',{exact:true})).toBeVisible();
  expect(downloads).toEqual([]);
});
