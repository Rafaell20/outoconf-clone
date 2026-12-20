import {test,expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {digitoChassi} from '../../apps/painel/lib/entrada';

async function autenticar(page:Page,perfil:string){
  await page.goto('/conta');
  await page.getByLabel('E-mail',{exact:true}).fill(perfil+'@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  const [r]=await Promise.all([
    page.waitForResponse(x=>x.url().endsWith('/api/conta')&&x.request().postDataJSON()?.acao==='entrar'),
    page.getByRole('button',{name:'Entrar',exact:true}).click()
  ]);
  await expect(page.getByRole('button',{name:'Sair',exact:true})).toBeVisible();
  const headers={origin:new URL(page.url()).origin,'x-conta-versao':r.headers()['x-conta-versao'],'x-rp-loja':'1'};
  return async(modulo:string,acao:string,dados:object={})=>{
    const resp=await page.request.post('/api/'+modulo,{headers,data:{acao,dados}});
    expect(resp.status(),modulo+' '+acao).toBe(200);
    return (await resp.json()).data;
  };
}

test('F7-H01 · a ficha de estoque e o CRM preservam a origem sem gravar propostas',async({page})=>{
  const api=await autenticar(page,'gestor');
  const base='9RPTEST0000097210',placa='RPH7A91',nome='Origem RP H01';
  await api('estoque','entrar',{chave:randomUUID(),modalidade:'Compra',tipo:'Carro',placa,
    chassi:base.slice(0,8)+digitoChassi(base)+base.slice(9),marca:'Exemplo',modelo:'Rio',versaoModelo:'2.0',
    cor:'Cinza',anoModelo:'2024',anoFabricacao:'2023',km:15100,compra:4600000,venda:6000000,
    canal:'Showroom',semFipe:true,zeroKm:false,autopropelido:false,serie:'',motor:'',opcionais:'',detalhes:{}});
  const p=await api('crm','captar',{nome,telefone:'11900719191',email:'',chave:randomUUID(),origem:'Manual',veiculo:'Rio',responsavel:'3'});
  const lead=p.leads.find((l:{nome:string})=>l.nome===nome);
  await api('crm','iniciar',{id:lead.id,versao:lead.versao});
  const antes=await api('negociacoes','listar');
  await page.goto('/conta#estoque');
  await page.getByLabel('Buscar veículo',{exact:true}).fill(placa);
  await page.getByRole('button',{name:'Ficha de '+placa}).click();
  await page.getByRole('button',{name:'Iniciar saída'}).click();
  const assistente=page.getByRole('region',{name:'Negociações'});
  await expect(assistente).toContainText(placa);
  await expect(page).toHaveURL(/\/conta#negociacoes$/);
  await page.goto('/conta#crm');
  await page.getByRole('searchbox',{name:'Buscar atendimento'}).fill(nome);
  await page.getByRole('button',{name:'Abrir '+nome,exact:true}).click();
  await page.getByRole('button',{name:'Iniciar negociação'}).click();
  await expect(assistente).toContainText('Atendimento · '+nome);
  await assistente.getByRole('button',{name:'Venda',exact:true}).click();
  await expect(assistente.getByRole('combobox',{name:/Atendimento do CRM/})).toHaveValue(lead.id);
  await expect(page).toHaveURL(/\/conta#negociacoes$/);
  const depois=await api('negociacoes','listar');
  expect(depois.negociacoes).toEqual(antes.negociacoes);
});

test('F7-H01 · vendedor sem alçada não acessa negociações pelo menu nem pela URL',async({page})=>{
  await autenticar(page,'vendedor');
  await page.goto('/conta#negociacoes');
  await expect(page.getByRole('region',{name:'Pátio de veículos'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Negociações',includeHidden:true})).toHaveCount(0);
  await expect(page.getByRole('region',{name:'Negociações'})).toHaveCount(0);
});
