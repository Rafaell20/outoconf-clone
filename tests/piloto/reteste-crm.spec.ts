import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

test('F5 · editar e transferir, descartar, mover e fechar com motivo entre perfis',async({page},info)=>{
  const n=1+['desktop','tablet','celular'].indexOf(info.project.name);
  const nome='Reteste transferência '+info.project.name;
  const outro='Reteste descarte '+info.project.name;
  const botao=(name:string)=>page.getByRole('button',{name,exact:true});
  const ficha=page.getByRole('dialog');
  const selecionar=(name:string)=>ficha.getByRole('combobox',{name,exact:true});
  const agenda=ficha.getByRole('region',{name:'Agenda e propostas'});
  const busca=page.getByRole('searchbox',{name:'Buscar atendimento'});
  async function entrar(usuario:string){
    await page.goto('/conta');
    await page.getByLabel('E-mail',{exact:true}).fill(usuario+'@example.invalid');
    await page.getByLabel('Senha',{exact:true}).fill('teste-local');
    const [login]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/api/conta')&&r.request().postDataJSON()?.acao==='entrar'),
      botao('Entrar').click()
    ]);
    await expect(botao('Sair')).toBeVisible();
    return login.headers()['x-conta-versao'];
  }
  async function trocar(usuario:string){
    await botao('Sair').click();
    await expect(botao('Entrar')).toBeVisible();
    await entrar(usuario);
    await page.goto('/conta#crm');
  }
  const versao=await entrar('gestor');
  const headers={origin:new URL(page.url()).origin,'x-conta-versao':versao,'x-rp-loja':'1'};
  for(const [i,cliente] of [nome,outro].entries()){
    const dados={chave:randomUUID(),nome:cliente,telefone:'11900876'+i+'0'+n,email:'',
      origem:'Manual',veiculo:'Lume',responsavel:'4'};
    const r=await page.request.post('/api/crm',{headers,data:{acao:'captar',dados}});
    expect(r.status()).toBe(200);
  }
  await page.goto('/conta#crm');
  await busca.fill(outro);
  await botao('Abrir '+outro).click();
  await botao('Descartar atendimento').click();
  await expect(botao('Confirmar descarte')).toBeDisabled();
  await selecionar('Motivo do descarte').selectOption('Duplicado');
  await botao('Confirmar descarte').click();
  await expect(agenda).toContainText('Descartado');
  await expect(agenda).toContainText('Duplicado');
  await botao('Fechar ficha').click();
  await busca.fill(nome);
  await botao('Abrir '+nome).click();
  await botao('Editar atendimento').click();
  await ficha.getByLabel('Veículo de interesse',{exact:true}).fill('Modelo revisado');
  await botao('Salvar alterações').click();
  await expect(ficha).toContainText('Modelo revisado');
  await botao('Transferir').click();
  await selecionar('Responsável').selectOption('3');
  await botao('Confirmar transferência').click();
  await expect(botao('Confirmar transferência')).toHaveCount(0);
  await botao('Fechar ficha').click();
  await trocar('vendedor');
  await busca.fill(outro);
  await expect(botao('Abrir '+outro)).toHaveCount(0);
  await busca.fill(nome);
  await expect(botao('Abrir '+nome)).toBeVisible();
  if(info.project.name==='desktop'){
    await page.setViewportSize({width:1500,height:1400});
    await botao('Quadro').click();
    const destino=page.getByRole('region',{name:'Em atendimento',exact:true});
    const cartao=page.getByRole('article',{name:nome,exact:true});
    await cartao.dragTo(destino,{sourcePosition:{x:12,y:12},targetPosition:{x:50,y:22},steps:14});
    await expect(destino.getByRole('article',{name:nome,exact:true})).toBeVisible();
  }
  await botao('Abrir '+nome).click();
  await expect(ficha).toContainText('Modelo revisado');
  if(info.project.name!=='desktop'){
    await botao('Iniciar atendimento').click();
    await expect(botao('Iniciar atendimento')).toHaveCount(0);
  }
  await botao('Finalizar atendimento').click();
  await selecionar('Desfecho').selectOption('Insucesso');
  await expect(botao('Confirmar desfecho')).toBeDisabled();
  await selecionar('Motivo do insucesso').selectOption('Não respondeu');
  await ficha.getByLabel('Observação final').fill('Reteste com contato sintético');
  await botao('Confirmar desfecho').click();
  await expect(agenda).toContainText('Perdido');
  await expect(agenda).toContainText('Não respondeu');
  await expect(agenda).toContainText('Reteste com contato sintético');
  await botao('Fechar ficha').click();
  await trocar('gestor-b');
  await busca.fill(nome);
  await expect(botao('Abrir '+nome)).toHaveCount(0);
  await botao('Sair').click();
  await expect(botao('Entrar')).toBeVisible();
});
