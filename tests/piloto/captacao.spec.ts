import {test,expect} from '@playwright/test';

test('F5-H01 · captação manual, prévia do modelo e reentrega da planilha',async({page},info)=>{
  const botao=(name:string)=>page.getByRole('button',{name,exact:true});
  await page.goto('/conta#crm');
  await page.getByLabel('E-mail',{exact:true}).fill('gestor@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  await botao('Entrar').click();
  await expect(botao('Sair')).toBeVisible();
  await page.goto('/conta#crm');
  await botao('Cadastro e filas').click();
  const nome='Manual teste '+info.project.name;
  const sufixo=['desktop','tablet','celular'].indexOf(info.project.name)+1;
  const email='duplicidade-'+sufixo+'@example.invalid';
  const telefone='1190051200'+sufixo;
  await page.getByLabel('Nome do contato').fill(nome);
  await page.getByLabel('Telefone',{exact:true}).fill(telefone);
  await page.getByLabel('E-mail',{exact:true}).fill(email);
  await botao('Salvar atendimento').click();
  await expect(page.getByText('Atendimento registrado.',{exact:true})).toBeVisible();
  let gravacoes=0;
  page.on('request',r=>{if(r.url().endsWith('/api/crm')&&r.postDataJSON()?.acao==='captar')gravacoes++;});
  const contato=page.getByLabel('Telefone',{exact:true});
  const novoNome='Novo interesse '+info.project.name;
  await page.getByLabel('Nome do contato').fill(novoNome);
  await contato.fill('+55 (11) 90051-200'+sufixo);
  await expect(botao('Salvar atendimento')).toBeDisabled();
  await botao('Abrir atendimento existente').click();
  const ficha=page.getByRole('dialog',{name:nome,exact:true});
  await expect(ficha.getByText('(11) 90051-200'+sufixo,{exact:true})).toBeVisible();
  await botao('Fechar ficha').click();
  await expect(page.getByLabel('Nome do contato')).toHaveValue(novoNome);
  await contato.fill('');
  await expect(botao('Abrir atendimento existente')).toHaveCount(0);
  await page.getByLabel('E-mail',{exact:true}).fill(email.toUpperCase());
  await expect(botao('Abrir atendimento existente')).toBeVisible();
  expect(gravacoes).toBe(0);
  await page.getByRole('checkbox',{name:'Registrar novo interesse'}).check();
  await botao('Salvar atendimento').click();
  await expect(page.getByLabel('Nome do contato')).toHaveValue('');
  expect(gravacoes).toBe(1);
  await page.getByText('Importar atendimentos',{exact:true}).click();
  const [download]=await Promise.all([page.waitForEvent('download'),botao('Baixar exemplo').click()]);
  expect(download.suggestedFilename()).toBe('Leads-exemplo-F5.xlsx');
  const caminho=info.outputPath('Leads-exemplo-F5.xlsx');
  await download.saveAs(caminho);
  const [previa]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/crm')
    &&r.request().postDataJSON()?.acao==='preverImportacao'),page.getByLabel('Planilha de atendimentos').setInputFiles(caminho)]);
  const contagem=(await previa.json()).data.importacao;
  expect(contagem.novos+contagem.repetidos).toBe(2);
  await expect(page.getByText('2 atendimentos na prévia')).toBeVisible();
  const importar=async()=>{
    const [r]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/crm')
      &&r.request().postDataJSON()?.acao==='importar'),botao('Confirmar importação').click()]);
    expect(r.status()).toBe(200);
    return (await r.json()).data;
  };
  const primeira=await importar();
  expect(primeira.importacao).toEqual(contagem);
  await botao('Carregar exemplo').click();
  await expect(page.getByText('2 atendimentos na prévia')).toBeVisible();
  await expect(page.getByText('Nenhum novo atendimento. 2 já recebidos.',{exact:true})).toBeVisible();
  await expect(botao('Confirmar importação')).toBeEnabled();
  const segunda=await importar();
  expect(segunda.leads.length).toBe(primeira.leads.length);
  expect(segunda.importacao).toEqual({novos:0,repetidos:2});
  await expect(page.getByText('Importação concluída. Nenhum novo atendimento. 2 já recebidos.',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await botao('Atendimentos').click();
  await page.getByRole('searchbox',{name:'Buscar atendimento'}).fill(nome);
  await expect(botao('Abrir '+nome)).toBeVisible();
  await page.getByRole('searchbox',{name:'Buscar atendimento'}).fill(novoNome);
  await expect(botao('Abrir '+novoNome)).toHaveCount(1);
});

test('F5-H01 · entrega simulada repetida e fila do vendedor pela sessão real',async({page},info)=>{
  const botao=(name:string)=>page.getByRole('button',{name,exact:true});
  async function entrar(usuario:string){
    await page.goto('/conta');
    await page.getByLabel('E-mail',{exact:true}).fill(usuario+'@example.invalid');
    await page.getByLabel('Senha',{exact:true}).fill('teste-local');
    await botao('Entrar').click();
    await expect(botao('Sair')).toBeVisible();
    await page.goto('/conta#crm');
    await expect(botao('Cadastro e filas')).toBeVisible();
  }
  await entrar('gestor');
  await botao('Cadastro e filas').click();
  await page.getByText('Simular integração de leads',{exact:true}).click();
  const nome='Origem de exemplo '+info.project.name;
  await page.getByLabel('Entrega em JSON').fill(JSON.stringify({id:'amostra-'+info.project.name,nome,email:'teste@example.invalid'}));
  for(let i=0;i<2;i++){
    await botao('Conferir entrega').click();
    await botao('Confirmar entrega').click();
    await expect(botao('Confirmar entrega')).toHaveCount(0);
  }
  await botao('Sair').click();
  await expect(botao('Entrar')).toBeVisible();
  await entrar('vendedor');
  await expect(botao('Lotes e automações')).toHaveCount(0);
  const busca=page.getByRole('searchbox',{name:'Buscar atendimento'});
  await busca.fill(nome);
  await expect(botao('Abrir '+nome)).toHaveCount(1);
  await page.screenshot({path:info.outputPath('lista-crm.png'),fullPage:true});
  await botao('Abrir '+nome).click();
  const ficha=page.getByRole('dialog',{name:nome});
  await expect(ficha.getByRole('button',{name:/Assumir/})).toBeVisible();
  await ficha.getByRole('button',{name:/Assumir/}).click();
  await expect(botao('Iniciar atendimento')).toBeVisible();
  await expect(botao('Criar cliente')).toHaveCount(0);
});
