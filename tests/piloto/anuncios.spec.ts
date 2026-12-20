import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {consultarPlaca,digitoChassi} from '../../apps/painel/lib/entrada';
import type {Conta,PainelAnuncios} from '../../apps/painel/lib/anuncios';

test('F6-H01/02 · contas isoladas, capa, preço por conta e descrição revisada',async({page},info)=>{
  test.setTimeout(90000);
  const n=1+['desktop','tablet','celular'].indexOf(info.project.name);
  const nome='Showroom F6 '+info.project.name;
  const placa='RAN4E0'+n,vin='9RPTEST000000883'+n;
  const botao=(name:string)=>page.getByRole('button',{name,exact:true});
  const largura=()=>expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await page.goto('/conta');
  await page.getByLabel('E-mail',{exact:true}).fill('gestor@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  const [login]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/api/conta')&&r.request().postDataJSON()?.acao==='entrar'),
    botao('Entrar').click(),
  ]);
  await expect(botao('Sair')).toBeVisible();
  const headers={origin:new URL(page.url()).origin,'x-conta-versao':login.headers()['x-conta-versao'],'x-rp-loja':'1'};
  async function api(acao:string,dados:object={},modulo='anuncios'){
    const r=await page.request.post('/api/'+modulo,{headers,data:{acao,dados}});
    expect(r.status(),acao).toBe(200);
    return (await r.json()).data;
  }
  async function esperar(acao:string,botao:string):Promise<PainelAnuncios>{
    const [r]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/api/anuncios')&&r.request().postDataJSON()?.acao===acao),
      page.getByRole('button',{name:botao,exact:true}).click(),
    ]);
    expect(r.status(),acao).toBe(200);
    return (await r.json()).data;
  }
  await api('entrar',{...consultarPlaca('RPT1A23'),chave:randomUUID(),placa,modalidade:'Compra',canal:'Showroom',
    chassi:vin.slice(0,8)+digitoChassi(vin)+vin.slice(9),compra:4500000,venda:6000000,serie:'',motor:'',
    zeroKm:false,autopropelido:false,detalhes:{},opcionais:'Ar-condicionado'},'estoque');
  const original:PainelAnuncios=await api('listar');
  const contas:Conta[]=[];
  await page.goto('/conta#anuncios');
  await botao('Conexões').click();
  const conexoes=page.getByRole('region',{name:'Contas de portal',exact:true});
  try{
    for(const sufixo of [' A',' B']){
      await botao('Nova conta').click();
      const portal=conexoes.getByRole('combobox',{name:'Portal',exact:true});
      await expect(portal.locator('option')).toHaveText(['Webmotors','OLX','Mobiauto','Na Pista']);
      await portal.selectOption('Webmotors');
      await conexoes.getByLabel('Nome da conta',{exact:true}).fill(nome+sufixo);
      await botao('Continuar').click();
      await conexoes.getByLabel('Autorizar conexão simulada').check();
      await botao('Continuar').click();
      await conexoes.getByLabel('Permitir publicação').check();
      await conexoes.getByLabel('Permitir contato na descrição').setChecked(sufixo===' B');
      await botao('Continuar').click();
      await conexoes.getByLabel('Receber leads').check();
      await conexoes.getByRole('combobox',{name:'Quadro de destino'}).selectOption('Prospecção');
      const p=await esperar('conta','Salvar conta');
      const c=p.contas.find(c=>c.nome===nome+sufixo)!;
      expect(c).toMatchObject({ativa:true,publicar:true,receber:true,quadro:'Prospecção',contato:sufixo===' B'});
      contas.push(c);
    }
    const expirado=await esperar('conexao','Simular expiração de '+nome+' A');
    expect(expirado.contas.find(c=>c.id===contas[0].id)?.ativa).toBe(false);
    expect(expirado.contas.find(c=>c.id===contas[1].id)?.ativa).toBe(true);
    await largura();
    const ligado=await esperar('conexao','Reconectar '+nome+' A');
    expect(ligado.contas.find(c=>c.id===contas[0].id)?.ativa).toBe(true);
    await conexoes.getByText('Sincronização e modelo',{exact:true}).click();
    await conexoes.getByLabel('Pausar fila').check();
    await conexoes.getByLabel('Telefone da loja').fill('11900000001');
    await conexoes.getByLabel('Modelo de descrição').fill('{marca} {modelo} {garantia} {telefone}');
    await esperar('configurar','Salvar configuração');
    await botao('Visão geral').click();
    await botao('Abrir anúncio '+placa).click();
    const editor=page.getByRole('region',{name:'Editor do anúncio',exact:true});
    const aba=(name:string)=>editor.getByRole('tab',{name,exact:true});
    const campo=(name:string)=>editor.getByLabel(name,{exact:true});
    await expect(editor.getByRole('tab')).toHaveCount(7);
    const fotos=await page.evaluate(()=>{
      const tela=document.createElement('canvas');
      return ['orange','red','blue'].map((cor,i)=>{
        tela.width=i?1280:240;tela.height=i?960:160;
        const ctx=tela.getContext('2d')!;
        ctx.fillStyle=cor;ctx.fillRect(0,0,tela.width,tela.height);
        return tela.toDataURL('image/jpeg').split(',')[1];
      });
    });
    await campo('Adicionar fotos').setInputFiles(fotos.map((base64,i)=>({
      name:'teste'+i+'.jpg',mimeType:'image/jpeg',buffer:Buffer.from(base64,'base64')})));
    await expect(editor.getByRole('alert')).toContainText('4:3');
    const capa=await editor.getByAltText('Foto 2',{exact:true}).getAttribute('src');
    await botao('Definir capa da foto 2').click();
    await expect(editor.getByAltText('Foto 1',{exact:true})).toHaveAttribute('src',capa!);
    await campo('Quilometragem').fill('15400');
    await aba('Fotos').focus();
    await page.keyboard.press('ArrowRight');
    await expect(aba('Acessórios')).toBeFocused();
    await expect(editor.getByRole('checkbox')).toHaveCount(109);
    await campo('Câmera de ré').check();
    await aba('Tags do anúncio').click();
    await expect(editor.getByRole('checkbox')).toHaveCount(16);
    await campo('Baixa KM').check();
    await aba('Site').click();
    await campo('Valor do site').fill('60000');
    await campo('Garantia').fill('90 dias');
    await aba('Descrição').click();
    await campo('Personalizar preços dos portais').check();
    await campo('Preço geral dos portais').fill('61000');
    await botao('Aplicar modelo').click();
    const texto=editor.getByRole('textbox',{name:'Descrição com contato',exact:true});
    const restrito=editor.getByRole('textbox',{name:'Descrição sem contato',exact:true});
    await expect(texto).toHaveValue(/Lume.*90 dias.*11900000001/);
    await expect(restrito).not.toHaveValue(/11900000001|[{}]/);
    await restrito.fill('Lume 11900000001');
    await expect(botao('Salvar anúncio')).toBeDisabled();
    await restrito.fill('Lume em excelente estado.');
    await texto.fill('Lume em excelente estado. 11900000001');
    await botao('Aplicar modelo').click();
    await botao('Manter edição manual').click();
    await expect(texto).toHaveValue('Lume em excelente estado. 11900000001');
    await campo('Revisei as duas descrições').check();
    await aba('Integrações').click();
    const primeira=editor.getByRole('group',{name:nome+' A',exact:true});
    await primeira.getByLabel('Preço da conta',{exact:true}).fill('62000');
    await expect(primeira).toContainText('62.000,00');
    await expect(primeira).not.toContainText('11900000001');
    await expect(editor.getByRole('group',{name:nome+' B',exact:true})).toContainText('61.000,00');
    await largura();
    const p=await esperar('salvar','Salvar anúncio');
    const atual=p.veiculos.find(v=>v.placa===placa)!;
    expect(atual).toMatchObject({km:15400,totalFotos:2,edicao:{manual:true,revisado:true,precoSite:6000000,
      precoPortais:6100000,acessorios:['Câmera de ré'],tags:['Baixa KM']}});
    expect(atual.edicao.regras.find(r=>r.conta===contas[0].id)?.preco).toBe(6200000);
    const galeria=await api('midia',{id:atual.id},'estoque');
    expect(galeria.veiculos.find((v:{id:string})=>v.id===atual.id).fotos[0]===capa).toBe(true);
    await aba('Descrição').click();
    await campo('Personalizar preços dos portais').uncheck();
    await aba('Integrações').click();
    await expect(primeira).toContainText('60.000,00');
    await aba('Descrição').click();
    await campo('Personalizar preços dos portais').check();
    await aba('Integrações').click();
    await expect(primeira).toContainText('62.000,00');
    await aba('Cabide').click();
    await expect(editor.getByRole('region',{name:'Etiqueta de vitrine'})).toContainText('60.000,00');
    await expect(botao('Imprimir etiqueta')).toBeVisible();
    await largura();
    await editor.screenshot({path:info.outputPath('editor.png')});
  }finally{
    await api('configurar',original.config);
    for(const c of contas)await api('conta',{...c,publicar:false,receber:false});
  }
});
