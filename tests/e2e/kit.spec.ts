import { expect, test, type Locator, type Page } from '@playwright/test';

function luminancia(rgb: string) {
  const canais = rgb.match(/\d+/g);
  if (canais?.length !== 3) throw new Error('Cor opaca RGB esperada para medir o contraste, recebida '+rgb);
  const [r,g,b] = canais.map(c => {
    const v = Number(c) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126*r + 0.7152*g + 0.0722*b;
}

function contraste(a:string,b:string) {
  const x = luminancia(a), y = luminancia(b);
  return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);
}

async function teclado(page:Page, alvo:Locator) {
  await expect(alvo).toBeVisible();
  for (let i=0; i<24; i++) {
    await page.keyboard.press('Tab');
    if (await alvo.evaluate(el=>el.matches(':focus-visible'))) break;
  }
  await expect(alvo).toBeFocused();
  await expect(alvo).toBeInViewport();
  const foco = await alvo.evaluate(el => {
    const css = getComputedStyle(el);
    return el.matches(':focus-visible') && css.outlineStyle!=='none' && parseFloat(css.outlineWidth)>=2;
  });
  expect(foco).toBe(true);
}

async function primario(botao:Locator) {
  const cores = await botao.evaluate(el=>{
    const css = getComputedStyle(el);
    let pai = el.parentElement;
    while (pai && getComputedStyle(pai).backgroundColor==='rgba(0, 0, 0, 0)') pai=pai.parentElement;
    return {texto:css.color, fundo:css.backgroundColor, foco:css.outlineColor,
      entorno:getComputedStyle(pai ?? document.body).backgroundColor};
  });
  expect(cores.texto).toBe('rgb(18, 18, 18)');
  expect(cores.fundo).toBe('rgb(52, 205, 52)');
  expect(contraste(cores.texto,cores.fundo)).toBeGreaterThanOrEqual(4.5);
  expect(contraste(cores.foco,cores.entorno)).toBeGreaterThanOrEqual(3);
}

async function largura(page:Page) {
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
}

test('F0-H02 · placa, indicador e preço por teclado nos dois temas', async ({page},info)=>{
  const requisicoes:string[]=[];
  page.on('request',r=>{
    if (new URL(r.url()).pathname.startsWith('/api/') || !['GET','HEAD'].includes(r.method()))
      requisicoes.push(r.method()+' '+new URL(r.url()).pathname);
  });
  await page.goto('/kit');
  await expect(page.getByRole('heading',{level:1,name:'Kit visual',exact:true})).toBeVisible();
  const cartao=page.getByRole('region',{name:'Cartão do veículo',exact:true});
  const indicador=page.getByRole('region',{name:'Indicador',exact:true});
  const alternar=page.getByRole('button',{name:'Alternar tema'});
  const mostrar=cartao.getByRole('button',{name:'Mostrar preço'});
  const preco=/R\$\s*78\.900,00/;
  for(const tema of ['dark','light']){
    if(tema==='light'){
      await teclado(page,alternar);
      await page.keyboard.press('Enter');
    }
    await expect(page.locator('html')).toHaveAttribute('data-theme',tema);
    await expect(cartao).toContainText('ABC1D23');
    await expect(indicador).toBeVisible();
    await expect(indicador).toContainText(/\d/);
    await expect(cartao).not.toContainText(preco);
    await teclado(page,mostrar);
    await primario(mostrar);
    await page.keyboard.press('Enter');
    await expect(cartao.getByRole('button',{name:'Ocultar preço'})).toBeFocused();
    await expect(cartao).toContainText(preco);
    await largura(page);
    await page.screenshot({path:info.outputPath('kit-'+tema+'.png'),fullPage:true});
    await page.keyboard.press('Space');
    await expect(mostrar).toBeVisible();
    await expect(cartao).not.toContainText(preco);
    const campo=page.getByLabel('Quilometragem',{exact:true});
    await teclado(page,campo);
    await campo.fill('abc');
    await page.keyboard.press('Enter');
    await expect(campo).toHaveAttribute('aria-invalid','true');
    await expect(page.getByText(/Use de um a sete dígitos/)).toBeVisible();
    await campo.fill('18250');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Quilometragem válida.')).toBeVisible();
  }
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await expect(mostrar).toBeVisible();
  await expect(cartao).not.toContainText(preco);
  expect(requisicoes).toEqual([]);
  await page.getByRole('link',{name:'Voltar ao painel'}).click();
  await expect(page.getByRole('button',{name:'Entrar na demonstração'})).toBeVisible();
});

test('F0-H02 · kit com cores forçadas, larguras intermediárias e espaço de tela equivalente a 200%', async ({page},info)=>{
  await page.emulateMedia({forcedColors:'active'});
  await page.goto('/kit');
  const cores=await page.getByRole('main').evaluate(el=>({
    fundo:getComputedStyle(el).backgroundColor,
    titulo:getComputedStyle(el.querySelector('h1')!).color,
    texto:getComputedStyle(el.querySelector('p')!).color
  }));
  expect(contraste(cores.titulo,cores.fundo)).toBeGreaterThanOrEqual(4.5);
  expect(contraste(cores.texto,cores.fundo)).toBeGreaterThanOrEqual(4.5);
  // No celular o Chromium pode informar Canvas no estilo calculado e pintar o fundo do tema.
  const fundos=await page.locator('.selos-auto').evaluate(el=>
    ['--tint','--sky'].map(token=>getComputedStyle(el).getPropertyValue(token).trim()));
  expect.soft(fundos).toEqual(['Canvas','Canvas']);
  for(const elemento of [page.getByText('Próprio',{exact:true}), page.getByText('Showroom',{exact:true}), page.locator('.logo i')]){
    const amostra=await elemento.evaluate(el=>{
      let base:Element|null=el;
      while(base && /^rgba\(.+, 0\)$/.test(getComputedStyle(base).backgroundColor)) base=base.parentElement;
      return {rotulo:el.textContent, texto:getComputedStyle(el).color, fundo:getComputedStyle(base ?? document.body).backgroundColor};
    });
    expect.soft(contraste(amostra.texto,amostra.fundo),amostra.rotulo ?? '').toBeGreaterThanOrEqual(4.5);
  }
  const mostrar=page.getByRole('button',{name:'Mostrar preço'});
  await teclado(page,mostrar);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button',{name:'Ocultar preço'})).toBeFocused();
  await largura(page);
  await page.screenshot({path:info.outputPath('kit-contraste.png'),fullPage:true});
  if(info.project.name==='desktop'){
    // 720 × 450 é a área útil de 1440 × 900 a 200%. Não simula a escala física do monitor.
    for(const width of [1024,1023,720]){
      await page.setViewportSize({width,height:width===720?450:900});
      await largura(page);
      await expect(page.getByRole('region',{name:'Cartão do veículo'})).toContainText('ABC1D23');
    }
  }
});

test('RP-001 · contraste do acesso e menu preto com o indicador nos dois temas', async ({page})=>{
  await page.goto('/');
  const entrar=page.getByRole('button',{name:'Entrar na demonstração'});
  const tema=page.getByRole('button',{name:'Alternar tema'});
  for(const cor of ['dark','light']){
    if(cor==='light') await tema.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme',cor);
    await expect(entrar).toBeEnabled();
    await teclado(page,entrar);
    await primario(entrar);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('region',{name:'Resumo por competência'})).toBeVisible();
    const abrir=page.getByRole('button',{name:'Abrir menu'});
    if(await abrir.isVisible()) await abrir.click();
    const menu=page.getByRole('navigation',{name:'Principal'});
    await expect(menu).toBeVisible();
    const fundo=await menu.evaluate(el=>getComputedStyle(el.parentElement!).backgroundColor);
    expect(fundo).toBe('rgb(10, 10, 10)');
    if(await page.getByRole('dialog',{name:'Menu principal'}).isVisible()) await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'Sair',exact:true}).click();
    await expect(entrar).toBeVisible();
  }
});
