import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import type {PainelCRM} from '../../apps/painel/lib/crm';
import {regrasIniciais} from '../../apps/painel/lib/crm-lotes';

test('RP-019 · prévia, confirmação, processamento e reversão no CRM',async({page})=>{
  await page.goto('/conta');
  await page.getByLabel('E-mail',{exact:true}).fill('gestor@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  const [login]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/api/conta')&&r.request().postDataJSON()?.acao==='entrar'),
    page.getByRole('button',{name:'Entrar',exact:true}).click()
  ]);
  await expect(page.getByRole('button',{name:'Sair',exact:true})).toBeVisible();
  const headers={origin:new URL(page.url()).origin,'x-conta-versao':login.headers()['x-conta-versao'],'x-rp-loja':'1'};
  const grupo='Lote '+randomUUID().slice(0,8);
  for(const i of [1,2]){
    const r=await page.request.post('/api/crm',{headers,data:{acao:'captar',dados:{
      nome:grupo+' '+i,chave:randomUUID(),telefone:'11900'+String(Math.floor(Math.random()*1000000)).padStart(6,'0'),
      origem:'Manual',email:'',responsavel:'3',veiculo:'Teste de transferência'}}});
    expect(r.status()).toBe(200);
  }
  await page.goto('/conta#crm');
  await page.getByRole('button',{name:'Lotes e automações',exact:true}).click();
  const secao=page.getByRole('region',{name:'Operações em lote'});
  const clicar=async(nome:string)=>secao.getByRole('button',{name:nome,exact:true}).first().click();
  const acao=async(nome:string,comando:string)=>{
    const [res]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/crm')&&r.request().postDataJSON()?.acao===comando),clicar(nome)]);
    expect(res.status()).toBe(200);
    return (await res.json()).data as PainelCRM;
  };
  await secao.getByLabel('Buscar atendimentos').fill(grupo);
  await secao.getByLabel('Quadro de destino').selectOption('Prospecção');
  await expect(secao.getByText('2 serão processados',{exact:true})).toBeVisible();
  await clicar('Revisar lote');
  await clicar('Cancelar');
  await clicar('Revisar lote');
  await acao('Confirmar lote','lote');
  const feito=await acao('Processar lote','processarLote');
  expect(feito.leads.filter(l=>l.nome.startsWith(grupo)&&l.quadro==='Prospecção')).toHaveLength(2);
  await clicar('Reverter lote');
  const revertido=await acao('Confirmar reversão','reverter');
  expect(revertido.leads.filter(l=>l.nome.startsWith(grupo)&&l.quadro==='Vendas'&&l.responsavel==='3')).toHaveLength(2);
  await expect(secao.getByText('2 revertidos',{exact:true}).first()).toBeVisible();
  await clicar('Automações');
  await expect(secao.getByLabel('Resgatar insucessos')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('RP-020 · corrigir motivos removidos mesmo com a regra desativada',async({page})=>{
  await page.goto('/conta');
  await page.getByLabel('E-mail',{exact:true}).fill('gestor@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await expect(page.getByRole('button',{name:'Sair',exact:true})).toBeVisible();
  const obsoleto='Motivo anterior do piloto';
  const painel:PainelCRM={agora:new Date().toISOString(),leads:[],usuario:'4',gestor:true,equipe:[],
    clientes:[],veiculos:[],lotes:[],config:{motivos:[],automacao:{...regrasIniciais,motivos:[obsoleto]}}};
  await page.route('**/api/crm',route=>{
    const {acao,dados}=route.request().postDataJSON();
    if(acao==='configurarAutomacao')painel.config.automacao=dados.regras;
    return route.fulfill({json:{data:painel}});
  });
  await page.goto('/conta#crm');
  const botao=(name:string)=>page.getByRole('button',{name,exact:true});
  await botao('Lotes e automações').click();
  await botao('Automações').click();
  await expect(page.getByText(obsoleto,{exact:true})).toBeVisible();
  await expect(botao('Salvar regras')).toBeDisabled();
  await expect(botao('Executar agora')).toBeDisabled();
  await botao('Remover motivos indisponíveis').click();
  await expect(page.getByText(obsoleto,{exact:true})).toHaveCount(0);
  await page.getByLabel('Resgatar insucessos').check();
  await expect(botao('Salvar regras')).toBeDisabled();
  await page.getByLabel('Desistiu',{exact:true}).check();
  await botao('Salvar regras').click();
  await expect(botao('Executar agora')).toBeEnabled();
  expect(painel.config.automacao?.motivos).toEqual(['Desistiu']);
});
