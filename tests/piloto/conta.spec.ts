import {expect, test, type Locator, type Page} from '@playwright/test';
import type {Horario, Painel} from '../../apps/painel/app/conta/tipos';

const senhaLocal = 'teste-local';
const email = (usuario:string) => usuario+'@example.invalid';
const campo = (page:Page,nome:string) => page.getByLabel(nome,{exact:true});
const botao = (page:Page,nome:string) => page.getByRole('button',{name:nome,exact:true});
const configuracoes = (page:Page) => page.getByRole('heading',{level:1,name:'Configurações',exact:true});
const secao = (page:Page,name:string) => page.getByRole('heading',{level:2,name,exact:true});
const link = (page:Page,name:string) => page.getByRole('link',{name,exact:true});
const preco = /R\$\s*48\.500,00/;

async function abrirMenu(page:Page){
  await expect(botao(page,'Sair')).toBeVisible();
  if(await botao(page,'Abrir menu').isVisible()) await botao(page,'Abrir menu').click();
}

async function navegar(page:Page,nome:string){
  await abrirMenu(page);
  await link(page,nome).click();
}

async function resposta(page:Page,acao:string,executar:()=>Promise<unknown>) {
  const [r] = await Promise.all([
    page.waitForResponse(r=>new URL(r.url()).pathname==='/api/conta' &&
      r.request().method()==='POST' && r.request().postDataJSON().acao===acao),
    executar()
  ]);
  return r;
}

async function painel(page:Page,acao:string,executar:()=>Promise<unknown>):Promise<Painel> {
  const r=await resposta(page,acao,executar);
  expect(r.status()).toBe(200);
  const {data}=await r.json();
  const conteudo=data.painel ?? data;
  expect(conteudo.loja).toEqual(expect.any(String));
  return conteudo;
}

async function sair(page:Page) {
  await botao(page,'Sair').click();
  await semSessao(page);
}

async function patioAtual(page:Page) {
  await expect(page.getByPlaceholder('Placa, marca ou modelo')).toBeVisible();
  await expect(page.getByText('Exemplo de permissões do piloto',{exact:true})).toHaveCount(0);
}

async function vendedor(page:Page,dados:Painel) {
  expect(dados.gestor).toBe(false);
  expect(dados.loja).toBe('1');
  expect(dados.lojas.map(l=>l.id)).toEqual(['1']);
  expect(dados.veiculo?.modelo).toBeTruthy();
  for(const chave of ['equipe','cota','horarios']) expect(dados).not.toHaveProperty(chave);
  expect(JSON.stringify(dados)).not.toMatch(/"compra"\s*:|4850000|48\.500,00/);
  await expect(secao(page,'Estoque')).toBeVisible();
  await patioAtual(page);
  await abrirMenu(page);
  await expect(link(page,'Estoque')).toBeVisible();
  await expect(link(page,'Equipe')).toHaveCount(0);
  await expect(link(page,'Lojas')).toHaveCount(0);
  await expect(link(page,'Custos')).toHaveCount(0);
  if(await page.getByRole('dialog').isVisible()) await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toContainText(preco);
  await expect(page.locator('body')).not.toContainText(dados.veiculo!.modelo);
}

async function largura(page:Page) {
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
}

async function teclado(page:Page,alvo:Locator) {
  for(let i=0;i<20 && !await alvo.evaluate(el=>el.matches(':focus-visible'));i++)
    await page.keyboard.press('Tab');
  await expect(alvo).toBeFocused();
  await expect(alvo).toBeInViewport();
  expect(await alvo.evaluate(el=>{
    const css=getComputedStyle(el);
    return el.matches(':focus-visible') && css.outlineStyle!=='none' && parseFloat(css.outlineWidth)>=2;
  })).toBe(true);
  await page.keyboard.press('Enter');
}

async function obrigatorio(input:Locator) {
  await expect.poll(()=>input.evaluate(el=>
    (el instanceof HTMLInputElement && el.validity.valueMissing) || el.getAttribute('aria-invalid')==='true'
  )).toBe(true);
}

async function semSessao(page:Page) {
  await expect(botao(page,'Entrar')).toBeVisible();
  await expect(botao(page,'Sair')).toHaveCount(0);
  await expect(page.getByText('Sessões',{exact:true})).toHaveCount(0);
}

async function preencher(page:Page,usuario:string,senha=senhaLocal) {
  await campo(page,'E-mail').fill(email(usuario));
  await campo(page,'Senha').fill(senha);
}

async function entrar(page:Page,usuario:string,senha=senhaLocal) {
  await page.goto('/conta');
  await preencher(page,usuario,senha);
  const dados=await painel(page,'entrar',()=>botao(page,'Entrar').click());
  await expect(botao(page,'Sair')).toBeVisible();
  return dados;
}

test('F1-H01 · QA-ADM-05 · acesso obrigatório e senha reversível por teclado',async({page},info)=>{
  await page.goto('/conta');
  await semSessao(page);
  await largura(page);
  const login=campo(page,'E-mail');
  const senha=campo(page,'Senha');
  await expect(senha).toHaveAttribute('type','password');
  await senha.fill(senhaLocal);
  await botao(page,'Entrar').click();
  await obrigatorio(login);
  await semSessao(page);
  await login.fill(email('vendedor'));
  await senha.clear();
  await botao(page,'Entrar').click();
  await obrigatorio(senha);
  await semSessao(page);
  await senha.fill(senhaLocal);
  await teclado(page,botao(page,'Mostrar senha'));
  await expect(senha).toHaveAttribute('type','text');
  await expect(senha).toHaveValue(senhaLocal);
  await teclado(page,botao(page,'Ocultar senha'));
  await expect(senha).toHaveAttribute('type','password');
  await expect(senha).toHaveValue(senhaLocal);
  const dados=await painel(page,'entrar',()=>teclado(page,botao(page,'Entrar')));
  await vendedor(page,dados);
  await largura(page);
  await page.screenshot({path:info.outputPath('conta-vendedor.png'),fullPage:true});
  await sair(page);
  await page.reload();
  await semSessao(page);
});

test('F1-H01 · QA-ADM-06 · cancelar Google mantém a entrada sem sessão',async({page})=>{
  await page.goto('/conta');
  await botao(page,'Entrar com Google').click();
  await expect(botao(page,'Confirmar como vendedor')).toBeVisible();
  await botao(page,'Cancelar').click();
  await expect(botao(page,'Confirmar como vendedor')).toHaveCount(0);
  await semSessao(page);
  await page.reload();
  await semSessao(page);
  await botao(page,'Entrar com Google').click();
  const dados=await painel(page,'google',()=>botao(page,'Confirmar como vendedor').click());
  await vendedor(page,dados);
  await largura(page);
  await sair(page);
});

test('F1-H01 · RP-003 e QA-ADM-03 · desafio obrigatório e sessão desta janela',async({page})=>{
  await page.goto('/conta');
  await preencher(page,'mfa');
  await botao(page,'Entrar').click();
  const codigo=page.getByTestId('codigo-local');
  await expect(codigo).toBeVisible();
  await expect(configuracoes(page)).toHaveCount(0);
  await expect(botao(page,'Sair')).toHaveCount(0);
  await largura(page);
  const valor=(await codigo.innerText()).trim();
  expect(valor).toMatch(/^\d+$/);
  await campo(page,'Código de verificação').fill(valor);
  await botao(page,'Confirmar código').click();
  await expect(codigo).toHaveCount(0);
  await expect(configuracoes(page)).toBeVisible();
  await navegar(page,'Sessões');
  await expect(page.getByRole('heading',{name:'Sessões',exact:true})).toBeVisible();
  const atual=page.getByRole('listitem').filter({hasText:'Nesta janela'});
  await expect(atual).toBeVisible();
  for(const campo of [/Dispositivo/i,/\bIP\b/i,/Última atividade/i]) await expect(atual).toContainText(campo);
  await expect(page.getByRole('button',{name:/push|notificação de teste/i})).toHaveCount(0);
  await largura(page);
  await sair(page);
  await page.reload();
  await semSessao(page);
});

async function redefinir(page:Page,nova:string) {
  await page.goto('/conta');
  await botao(page,'Esqueci minha senha').click();
  await campo(page,'E-mail').fill(email('recuperar'));
  await botao(page,'Enviar link').click();
  const link=page.getByRole('link',{name:'Abrir link de teste',exact:true});
  await expect(link).toBeVisible();
  const url=await link.evaluate(el=>(el as HTMLAnchorElement).href);
  expect(new URL(url).origin).toBe(new URL(page.url()).origin);
  await link.click();
  await campo(page,'Nova senha').fill(nova);
  const r=await resposta(page,'redefinir',()=>botao(page,'Salvar senha').click());
  expect(r.ok()).toBe(true);
  await semSessao(page);
}

async function recusarSenha(page:Page,senha:string) {
  await page.goto('/conta');
  await preencher(page,'recuperar',senha);
  const r=await resposta(page,'entrar',()=>botao(page,'Entrar').click());
  expect(r.status()).toBe(401);
  await semSessao(page);
  await largura(page);
}

test('F1-H01 · QA-ADM-04 · senha inválida e recuperação por link local',async({page},info)=>{
  await recusarSenha(page,'senha-invalida');
  if(info.project.name!=='desktop') return;
  const temporaria='Acesso-teste-2026!';
  try {
    await redefinir(page,temporaria);
    await recusarSenha(page,senhaLocal);
    await entrar(page,'recuperar',temporaria);
    await sair(page);
  } finally {
    await redefinir(page,senhaLocal);
  }
  await entrar(page,'recuperar');
  await sair(page);
});

async function trocar(page:Page,destino:string) {
  const seletor=page.getByRole('combobox',{name:'Loja ativa',exact:true});
  await seletor.selectOption(destino);
  const dados=await painel(page,'trocar',()=>botao(page,'Trocar loja').click());
  expect(dados.loja).toBe(destino);
  await expect(seletor).toHaveValue(destino);
  if(new URL(page.url()).hash==='#estoque')await expect(secao(page,'Estoque')).toBeVisible();
  else await expect(configuracoes(page)).toBeVisible();
  return dados;
}

async function alertas(page:Page,dados:Painel) {
  await navegar(page,'Alertas');
  const lista=page.getByRole('region',{name:'Alertas',exact:true});
  expect(new Set(dados.alertas.map(a=>a.id)).size).toBe(dados.alertas.length);
  await expect(lista.getByRole('listitem')).toHaveCount(dados.alertas.length);
  for(const a of dados.alertas) await expect(lista.getByText(a.texto,{exact:true})).toBeVisible();
  const pendentes=dados.alertas.filter(a=>!a.lido).length;
  await expect(lista.getByRole('status')).toHaveText(pendentes===1?'1 alerta não lido':pendentes+' alertas não lidos');
  if(pendentes) await expect(botao(page,'Marcar como lidos')).toBeEnabled();
  await largura(page);
}

test('F1-H03 · QA-ADM-01, RP-005, RP-046 e RP-068 · estoque e alertas isolados na troca de loja',async({page},info)=>{
  const matriz=await entrar(page,'gestor');
  expect(matriz.loja).toBe('1');
  expect(matriz.lojas.map(l=>l.id).sort()).toEqual(['1','2']);
  await expect(secao(page,'Equipe')).toBeVisible();
  await expect(botao(page,'Convidar vendedor')).toBeVisible();
  await largura(page);
  await page.screenshot({path:info.outputPath('equipe.png'),fullPage:true});
  await navegar(page,'Estoque');
  await patioAtual(page);
  expect(matriz.veiculo?.compra).toBe(4850000);
  await alertas(page,matriz);
  expect(matriz.alertas.some(a=>!a.lido)).toBe(true);
  const filial=await trocar(page,'2');
  await expect(page.locator('body')).not.toContainText(email('vendedor'));
  await alertas(page,filial);
  for(const a of matriz.alertas) await expect(page.locator('body')).not.toContainText(a.texto);
  await navegar(page,'Estoque');
  await patioAtual(page);
  await expect(secao(page,'Estoque')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(matriz.veiculo!.modelo);
  await expect(page.locator('body')).not.toContainText(preco);
  if(filial.veiculo) await expect(page.locator('body')).not.toContainText(filial.veiculo.modelo);
  const volta=await trocar(page,'1');
  expect(volta.alertas).toEqual(matriz.alertas);
  await sair(page);
  const outro=await entrar(page,'gestor-b');
  expect(outro.lojas.map(l=>l.id)).toEqual(['2']);
  await expect(botao(page,'Trocar loja')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(email('vendedor'));
  await sair(page);
});

const dias=['Segunda-feira','Terça-feira'];
const abertura=(page:Page,dia:string)=>campo(page,'Abertura de '+dia.toLowerCase());
const fechamento=(page:Page,dia:string)=>campo(page,'Fechamento de '+dia.toLowerCase());
const aberta=(page:Page,dia:string)=>page.getByRole('checkbox',{name:dia+' aberta',exact:true});

async function editar(page:Page,dia:string,horario:Horario) {
  await aberta(page,dia).setChecked(!!horario);
  if(horario){
    await abertura(page,dia).fill(horario.abre);
    await fechamento(page,dia).fill(horario.fecha);
  }
}

async function conferir(page:Page,dia:string,horario:Horario) {
  await expect(aberta(page,dia)).toBeChecked({checked:!!horario});
  if(horario){
    await expect(abertura(page,dia)).toHaveValue(horario.abre);
    await expect(fechamento(page,dia)).toHaveValue(horario.fecha);
  } else await expect(abertura(page,dia)).toHaveCount(0);
}

test('F1-H03 · RP-007 · validar, copiar e descartar horários, persistir apenas na matriz',async({page},info)=>{
  const matriz=await entrar(page,'gestor');
  const original=matriz.horarios!;
  expect(original).toHaveLength(7);
  const filial=await trocar(page,'2');
  await trocar(page,'1');
  await navegar(page,'Lojas');
  await expect(page.getByText(/site, em contratos e na NF-e/)).toBeVisible();
  const salvar=botao(page,'Salvar alterações');
  await editar(page,dias[0],{abre:'09:00',fecha:'08:00'});
  await expect(fechamento(page,dias[0])).toHaveAttribute('aria-invalid','true');
  await expect(salvar).toBeDisabled();
  await largura(page);
  const horario={abre:'09:00',fecha:'18:00'};
  const copiar=async()=>{
    await editar(page,dias[0],horario);
    await botao(page,'Copiar para terça-feira').click();
    await conferir(page,dias[1],horario);
  };
  await copiar();
  await botao(page,'Descartar').click();
  for(const [i,dia] of dias.entries()) await conferir(page,dia,original[i]);
  await expect(salvar).toBeDisabled();
  if(info.project.name==='desktop'){
    try {
      await copiar();
      const atualizado=await painel(page,'salvar',()=>salvar.click());
      expect(atualizado.horarios).toEqual([horario,horario,...original.slice(2)]);
      await page.reload();
      await navegar(page,'Lojas');
      for(const dia of dias) await conferir(page,dia,horario);
      expect((await trocar(page,'2')).horarios).toEqual(filial.horarios);
    } finally {
      await page.reload();
      if(await page.getByRole('combobox',{name:'Loja ativa'}).inputValue()!=='1') await trocar(page,'1');
      await navegar(page,'Lojas');
      for(const [i,dia] of dias.entries()) await editar(page,dia,original[i]);
      if(await salvar.isEnabled()){
        const restaurado=await painel(page,'salvar',()=>salvar.click());
        expect(restaurado.horarios).toEqual(original);
      }
    }
  }
  await sair(page);
});

async function permissao(page:Page,permitir:boolean) {
  await botao(page,'Permissões de Vendedor de teste').click();
  const compra=page.getByRole('checkbox',{name:'Ver valor de compra',exact:true});
  await expect(compra).toBeChecked({checked:!permitir});
  const contador=page.getByRole('dialog').getByRole('status');
  const inicial=Number.parseInt(await contador.innerText(),10);
  await compra.setChecked(permitir);
  await expect(contador).toHaveText((inicial+(permitir?1:-1))+' de 7 selecionadas');
  const dados=await painel(page,'permissoes',()=>botao(page,'Salvar permissões').click());
  const membro=dados.equipe?.find(m=>m.email===email('vendedor'));
  expect(membro?.permissoes.includes('viewValorCompra')).toBe(permitir);
}

test('F1-H02 · RP-004 e QA-ADM-03 · preço de compra sob permissão em contextos separados',async({page,browser,baseURL},info)=>{
  const dados=await entrar(page,'gestor');
  const membro=dados.equipe?.find(m=>m.email===email('vendedor'));
  expect(membro?.perfil).toBe('Vendedor');
  expect(membro?.permissoes).not.toContain('viewValorCompra');
  const acesso=botao(page,'Permissões de Vendedor de teste');
  await expect(acesso).toBeVisible();
  if(info.project.name!=='desktop'){
    await acesso.click();
    const selecionar=page.getByRole('checkbox',{name:'Selecionar todas de Estoque',exact:true});
    await selecionar.check();
    await page.getByRole('checkbox',{name:'Ver valor de compra',exact:true}).uncheck();
    await expect(selecionar).toHaveJSProperty('indeterminate',true);
    await expect(page.getByText('Estoque · 4 de 5 selecionadas',{exact:true})).toBeVisible();
    await largura(page);
    await botao(page,'Cancelar').click();
    await sair(page);
    return;
  }
  const contexto=await browser.newContext({baseURL,locale:'pt-BR'});
  try {
    const outra=await contexto.newPage();
    await vendedor(outra,await entrar(outra,'vendedor'));
    await sair(outra);
    await permissao(page,true);
    try {
      const liberado=await entrar(outra,'vendedor');
      await patioAtual(outra);
      expect(liberado.veiculo?.compra).toBe(4850000);
    } finally {
      await permissao(page,false);
    }
    const atual=await resposta(outra,'painel',()=>outra.reload());
    if(atual.ok()){
      const {data}=await atual.json();
      await vendedor(outra,data.painel ?? data);
      await sair(outra);
    } else {
      expect(atual.status()).toBe(401);
      await semSessao(outra);
    }
    await vendedor(outra,await entrar(outra,'vendedor'));
    await sair(outra);
  } finally {
    await contexto.close();
  }
  await sair(page);
});

test('F1-H02 · RP-006 e QA-ADM-03 · suspender, revogar a sessão e reativar o vendedor',async({page,browser,baseURL},info)=>{
  const dados=await entrar(page,'gestor');
  const gestor=dados.equipe!.find(m=>m.nome==='Gestor de teste')!;
  const alvo=dados.equipe!.find(m=>m.email===email('vendedor'))!;
  expect(gestor.status).toBe('Ativo');
  expect(alvo.status).toBe('Ativo');
  const suspender=botao(page,'Suspender Vendedor de teste');
  const reativar=botao(page,'Reativar Vendedor de teste');
  await suspender.click();
  const transferencia=page.getByRole('combobox',{name:'Transferir para',exact:true});
  await expect(transferencia.getByRole('option',{name:alvo.nome,exact:true})).toHaveCount(0);
  await transferencia.selectOption(gestor.id);
  await expect(transferencia).toHaveValue(gestor.id);
  await largura(page);
  if(info.project.name!=='desktop'){
    await botao(page,'Cancelar').click();
    await expect(suspender).toBeVisible();
    await sair(page);
    return;
  }
  const contexto=await browser.newContext({baseURL,locale:'pt-BR'});
  try {
    const outra=await contexto.newPage();
    const inicial=await entrar(outra,'vendedor');
    await vendedor(outra,inicial);
    const suspenso=await painel(page,'suspender',()=>botao(page,'Confirmar suspensão').click());
    try {
      expect(suspenso.equipe!.find(m=>m.id===alvo.id)?.status).toBe('Suspenso');
      await expect(reativar).toBeEnabled();
      const revogada=await resposta(outra,'painel',()=>outra.reload());
      expect(revogada.status()).toBe(401);
      await semSessao(outra);
      await expect(configuracoes(outra)).toHaveCount(0);
      await expect(outra.locator('body')).not.toContainText(inicial.veiculo!.modelo);
    } finally {
      const ativo=await painel(page,'reativar',()=>reativar.click());
      expect(ativo.equipe!.find(m=>m.id===alvo.id)?.status).toBe('Ativo');
      await expect(suspender).toBeVisible();
    }
    const anterior=await resposta(outra,'painel',()=>outra.reload());
    expect(anterior.status()).toBe(401);
    await semSessao(outra);
    await vendedor(outra,await entrar(outra,'vendedor'));
    await expect(botao(outra,'Exportar estoque')).toBeVisible();
    await expect(botao(outra,'Nova entrada')).toHaveCount(0);
    await sair(outra);
  } finally {
    await contexto.close();
  }
  await sair(page);
});

// Última alteração do desktop na base temporária. Não há envio nem aceite externo.
test('F1-H02 · RP-006 · convite de vendedor fica pendente na loja ativa',async({page},info)=>{
  const inicial=await entrar(page,'gestor');
  expect(inicial.cota).toBe(2);
  await expect(secao(page,'Equipe')).toBeVisible();
  if(info.project.name==='desktop'){
    await botao(page,'Convidar vendedor').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const convidado=email('convite-teste');
    await campo(page,'Nome do vendedor').fill('Convite de teste');
    await campo(page,'E-mail do vendedor').fill(convidado);
    const atualizado=await painel(page,'convidar',()=>botao(page,'Criar convite').click());
    expect(atualizado.loja).toBe('1');
    const membros=atualizado.equipe!.filter(m=>m.email===convidado);
    expect(membros).toHaveLength(1);
    expect(membros[0].perfil).toBe('Vendedor');
    expect(membros[0].status).toMatch(/pendente|convidado/i);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.reload();
    await expect(page.getByText(convidado,{exact:true})).toBeVisible();
    await expect(botao(page,'Convidar vendedor')).toBeDisabled();
    await expect(page.getByText(/Cota de vendedores atingida/)).toBeVisible();
    await trocar(page,'2');
    await expect(page.locator('body')).not.toContainText(convidado);
  }
  await largura(page);
  await sair(page);
});

test('As páginas dinâmicas não ficam em cache e outra versão sinaliza atualização',async({page})=>{
  const r=await page.goto('/conta');
  expect(r?.headers()['cache-control']).toContain('no-store');
  await entrar(page,'gestor');
  await page.route('**/api/conta',async route=>{
    const resposta=await route.fetch();
    await route.fulfill({response:resposta,headers:{...resposta.headers(),'x-rp-build':'proxima-versao'}});
  });
  await botao(page,'Atualizar dados').click();
  await expect(botao(page,'Recarregar versão')).toBeVisible();
});
