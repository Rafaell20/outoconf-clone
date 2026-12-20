import {test,expect} from '@playwright/test';
import {regrasIniciais} from '../../apps/painel/lib/crm-lotes';

test('F5 · configurar distribuição, permissões por quadro e pós-venda simulado',async({page},info)=>{
  const botao=(name:string)=>page.getByRole('button',{name,exact:true});
  const marcar=(name:string)=>page.getByRole('checkbox',{name,exact:true});
  await page.goto('/conta#crm');
  await page.getByLabel('E-mail',{exact:true}).fill('gestor@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  const [login]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/api/conta')&&r.request().postDataJSON()?.acao==='entrar'),
    botao('Entrar').click()
  ]);
  await expect(botao('Sair')).toBeVisible();
  const headers={origin:new URL(page.url()).origin,'x-conta-versao':login.headers()['x-conta-versao'],'x-rp-loja':'1'};
  const api=async(acao:string,dados:object={})=>{
    const r=await page.request.post('/api/crm',{headers,data:{acao,dados}});
    expect(r.status(),acao).toBe(200);
    return (await r.json()).data;
  };
  const original=await api('listar');
  const c=original.config;
  const salvar=async(nome:string,acao:string)=>{
    const [r]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/api/crm')&&r.request().postDataJSON()?.acao===acao),
      botao(nome).click()
    ]);
    expect(r.status(),acao).toBe(200);
    return (await r.json()).data;
  };
  let usuario='',acoes:string[]=[];
  try{
    await botao('Cadastro e filas').click();
    const distribuicao=page.getByText('Distribuição, origens e tags',{exact:true});
    await distribuicao.click();
    await page.getByRole('combobox',{name:'Distribuição',exact:true}).selectOption('Rodízio');
    await page.locator('textarea[name="origens"]').fill('Feira da loja');
    await botao('Nova tag').click();
    await page.getByLabel('Nome da tag',{exact:true}).last().fill('Visita especial');
    await page.locator('input[type=color]').last().fill('#1166cc');
    const p=await salvar('Salvar distribuição','configurar');
    expect(p.config.origens).toContain('Feira da loja');
    expect(p.config.etiquetas).toContainEqual({nome:'Visita especial',cor:'#1166cc'});
    expect(p.config.modo).toBe('Rodízio');
    await page.getByText('Permissões por quadro',{exact:true}).click();
    usuario=await page.getByRole('combobox',{name:'Vendedor',exact:true}).inputValue();
    acoes=await page.locator('[name=acoes]:checked').evaluateAll(inputs=>inputs.map(i=>(i as HTMLInputElement).value));
    await marcar('Transferir').uncheck();
    const a=await salvar('Salvar permissões','acesso');
    const restricao=a.config.acessos.find((x:{usuario:string;quadro:string})=>x.usuario===usuario&&x.quadro==='Vendas');
    expect(restricao.acoes).toEqual(acoes.filter(x=>x!=='transferir'));
    await botao('Lotes e automações').click();
    await botao('Automações').click();
    for(const nome of ['Aniversário do cliente','Aniversário da compra','Aniversário do financiamento','Simular pós-venda'])
      await marcar(nome).check();
    await expect(botao('Salvar regras')).toBeDisabled();
    await marcar('Aceito os riscos da simulação de pós-venda').check();
    const salvo=await salvar('Salvar regras','configurarAutomacao');
    expect(salvo.config.automacao).toMatchObject({aniversario:true,compra:true,financiamento:true,posVenda:true,aceite:true});
    await salvar('Executar agora','executarAutomacao');
    await expect(page.getByText(/Última execução em/)).toBeVisible();
    await page.screenshot({path:info.outputPath('automacoes.png'),fullPage:true});
  }finally{
    const {modo='Fila',minutos=0,eventos=false,origens=[],etiquetas=[]}=c;
    const disponiveis=original.equipe.filter((p:{disponivel:boolean})=>p.disponivel).map((p:{id:string})=>p.id);
    await api('configurar',{modo,minutos,eventos,origens,etiquetas,disponiveis});
    if(usuario)await api('acesso',{usuario,quadro:'Vendas',acoes});
    const regras=Object.fromEntries(Object.keys(regrasIniciais).map(k=>[k,c.automacao?.[k]??regrasIniciais[k as keyof typeof regrasIniciais]]));
    await api('configurarAutomacao',{regras});
  }
});
