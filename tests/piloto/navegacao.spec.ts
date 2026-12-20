import { test,expect,type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { exportar } from '../../apps/painel/lib/conferencia';

async function entrar(page:Page,conta='gestor'){
  await page.getByLabel('E-mail',{exact:true}).fill(conta+'@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  await page.getByRole('button',{name:'Entrar',exact:true}).click();
}
async function abrir(page:Page,nome:string){
  const botao=page.getByRole('button',{name:'Abrir menu'});
  if(await botao.isVisible()) await botao.click();
  await page.getByRole('link',{name:nome,exact:true}).click();
  await expect(page.getByRole('heading',{level:1,name:nome,exact:true})).toBeVisible();
}
async function largura(page:Page){
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
}

test('F0-H06 · navegar pelo resumo e quitar um vencimento da loja',async({page},info)=>{
  await page.goto('/');
  await entrar(page);
  const resumo=page.getByRole('heading',{name:'Visão geral',level:1});
  await expect(resumo).toBeVisible();
  await largura(page);
  const descricao='Serviço '+randomUUID().slice(0,6);
  await page.getByRole('button',{name:'Novo custo',exact:true}).click();
  const dialogo=page.getByRole('dialog');
  await dialogo.getByLabel('Descrição').fill(descricao);
  await dialogo.getByLabel('Valor (R$)').fill('57,80');
  await dialogo.getByLabel('Vencimento').fill('2020-01-01');
  await dialogo.getByLabel('Categoria').selectOption('sistemas');
  await dialogo.getByRole('button',{name:'Salvar custo'}).click();
  await expect(dialogo).not.toBeVisible();
  const categorias=page.getByRole('region',{name:'Custos por categoria'});
  await expect(categorias).toContainText('Sistemas e plataformas');
  await page.screenshot({path:info.outputPath('resumo.png'),fullPage:true});
  await categorias.getByRole('button',{name:/Sistemas e plataformas/}).click();
  const item=page.getByRole('article').filter({hasText:descricao});
  await expect(item).toContainText('57,80');
  await expect(page.getByLabel('Filtrar categoria')).toHaveValue('sistemas');
  await largura(page);
  await page.goBack();
  await expect(resumo).toBeVisible();
  await page.getByRole('button',{name:/^Vencido/}).click();
  await expect(page.getByLabel('Situação')).toHaveValue('vencido');
  await expect(item).toBeVisible();
  await abrir(page,'Vencimentos');
  await page.getByRole('button',{name:/^Vencidos/}).click();
  await expect(item).toBeVisible();
  await item.getByRole('button',{name:'Marcar como pago'}).click();
  await dialogo.getByRole('button',{name:'Confirmar pagamento'}).click();
  await expect(item).toHaveCount(0);
  await largura(page);
  await abrir(page,'Conferência');
  await expect(page.getByRole('button',{name:'Baixar modelo vazio'})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading',{name:'Conferência',exact:true})).toBeVisible();
  await abrir(page,'Visão geral');
  await page.getByRole('button',{name:'Mês anterior'}).click();
  await page.getByRole('button',{name:'Próximo mês'}).click();
  await page.getByRole('button',{name:'Alternar tema'}).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await largura(page);
  await page.screenshot({path:info.outputPath('claro.png'),fullPage:true});
  await page.getByRole('button',{name:'Sair',exact:true}).click();
  await entrar(page,'gestor-b');
  await expect(resumo).toBeVisible();
  await expect(page.getByText('Cadastre o primeiro custo da loja')).toBeVisible();
  await expect(page.getByText(descricao)).toHaveCount(0);
  await page.screenshot({path:info.outputPath('vazio.png'),fullPage:true});
  await largura(page);
});

test('F0-H06 · menu por teclado, preferência e tamanhos intermediários',async({page},info)=>{
  await page.goto('/');
  await entrar(page);
  if(info.project.name!=='desktop'){
    const menu=page.getByRole('button',{name:'Abrir menu'});
    await menu.focus();
    await page.keyboard.press('Enter');
    const custos=page.getByRole('link',{name:'Custos',exact:true});
    await custos.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading',{level:1,name:'Custos'})).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await largura(page);
    return;
  }
  const recolher=page.getByRole('button',{name:'Recolher menu'});
  await recolher.click();
  await page.reload();
  await expect(page.getByRole('button',{name:'Expandir menu'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Custos',exact:true})).toBeVisible();
  for (const width of [1024,1023,720,320]){
    await page.setViewportSize({width,height:800});
    await largura(page);
    if (width<1024){
      const menu=page.getByRole('button',{name:'Abrir menu'});
      await menu.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(menu).toBeFocused();
    }
  }
});

test('F0-H06 · preservar conferência ao navegar e avisar sobre correções na saída',async({page})=>{
  await page.goto('/');
  await entrar(page,'gestor-b');
  await expect(page.getByRole('heading',{name:'Visão geral',level:1})).toBeVisible();
  await page.getByRole('button',{name:'Mês anterior'}).click();
  const mes=await page.getByLabel('Competência do resumo').inputValue();
  await page.getByRole('button',{name:/^Custo integral/}).click();
  await expect(page.getByLabel('Competência',{exact:true})).toHaveValue(mes);
  await abrir(page,'Conferência');
  const arquivo=exportar([{id:'teste',pagina:1,mes,grupo:'Aluguel',descricao:'Exemplo',
    vencimento:'',situacao:'',pagamento:'',centavos:120,banco:'',veiculo:'',alertas:'',revisao:'Pendente'}]);
  const gravacoes:string[]=[];
  page.on('request',r=>{
    if(r.method()==='GET') return;
    if(new URL(r.url()).pathname==='/api/conta' && r.postDataJSON().acao==='painel') return;
    gravacoes.push(r.url());
  });
  const escolher=page.getByText('Escolher planilha',{exact:true});
  await expect(escolher).toBeVisible();
  const [seletor]=await Promise.all([page.waitForEvent('filechooser'),escolher.click()]);
  await seletor.setFiles({name:'exemplo.xlsx',
    mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(arquivo)});
  await page.getByRole('button',{name:'Editar'}).click();
  await page.getByRole('dialog').getByLabel('Descrição').fill('Revisão local');
  await page.getByRole('button',{name:'Salvar revisão'}).click();
  await abrir(page,'Visão geral');
  await expect(page.getByText('Cadastre o primeiro custo da loja')).toBeVisible();
  let aviso='';
  page.once('dialog',async caixa=>{aviso=caixa.message();await caixa.dismiss()});
  await page.getByRole('button',{name:'Sair'}).click();
  await expect.poll(()=>aviso).toContain('conferência');
  await abrir(page,'Conferência');
  await expect(page.getByText('Revisão local',{exact:true})).toBeVisible();
  expect(gravacoes).toEqual([]);
});
