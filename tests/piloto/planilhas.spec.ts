import {test,expect} from '@playwright/test';

test('Exemplos locais · prévia de CPF, oficinas e estoque sem enviar arquivos',async({page})=>{
  const botao=(name:string)=>page.getByRole('button',{name,exact:true});
  await page.goto('/conta');
  await page.getByLabel('E-mail',{exact:true}).fill('gestor@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  await botao('Entrar').click();
  await expect(botao('Sair')).toBeVisible();
  await page.goto('/conta#pessoas');
  await botao('Importar planilha').click();
  await botao('Exemplo de clientes').click();
  const modal=page.getByRole('dialog');
  await expect(modal.getByText(/2 inválidas/)).toBeVisible();
  await expect(botao('Confirmar importação')).toBeDisabled();
  await botao('Exemplo de oficinas').click();
  await expect(modal.getByText(/0 inválidas/)).toBeVisible();
  await expect(modal.getByRole('listitem')).toHaveCount(2);
  if(await botao('Confirmar importação').isEnabled()){
    await botao('Confirmar importação').click();
    await expect(modal).not.toBeVisible();
    await botao('Importar planilha').click();
    await botao('Exemplo de oficinas').click();
  }
  await expect(modal.getByText(/2 duplicadas/)).toBeVisible();
  await expect(botao('Confirmar importação')).toBeDisabled();
  await botao('Cancelar').click();
  await page.goto('/conta#estoque');
  await botao('Importar estoque').click();
  await botao('Exemplo de estoque').click();
  await expect(modal.getByRole('listitem')).toHaveCount(5);
  await expect(modal.getByText(/duplicada.*para revisão/)).toBeVisible();
  await botao('Cancelar').click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
});
