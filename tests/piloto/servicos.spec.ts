import {test,expect,type Locator} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {consultarPlaca,digitoChassi} from '../../apps/painel/lib/entrada';
import type {PainelPreparacao} from '../../apps/painel/lib/preparacao';

function documento(base:string){
  let d=base;
  for(let i=0;i<2;i++){
    const soma=[...d].reduce((s,x,j)=>s+Number(x)*(d.length+1-j),0);
    d+=(soma*10%11)%10;
  }
  return d;
}
const botao=(raiz:Locator,name:string)=>raiz.getByRole('button',{name,exact:true});
const campo=(raiz:Locator,nome:string)=>raiz.getByLabel(nome,{exact:true});
const selecionar=(raiz:Locator,name:string)=>raiz.getByRole('combobox',{name,exact:true});

test('F4-H02 · RP-052, RP-016 e QA-PRE · recebimento, duas ordens e custo sem duplicação',async({page},info)=>{
  test.setTimeout(90000);
  page.setDefaultTimeout(9000);
  const n=['desktop','tablet','celular'].indexOf(info.project.name)+1;
  const placa='SRV'+n+'F04',base='9SRTEST000000040'+n;
  const veiculo={...consultarPlaca('RPT1A23'),placa,chassi:base.slice(0,8)+digitoChassi(base)+base.slice(9),
    modalidade:'Compra',canal:'Showroom',semFipe:false,zeroKm:false,autopropelido:false,serie:'',motor:'',
    detalhes:{},opcionais:'',compra:5000000,venda:6000000};
  await page.goto('/conta');
  await page.getByLabel('E-mail',{exact:true}).fill('gestor@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  const [login]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/api/conta')&&r.request().postDataJSON()?.acao==='entrar'),
    page.getByRole('button',{name:'Entrar',exact:true}).click()
  ]);
  await expect(page.getByRole('button',{name:'Sair',exact:true})).toBeVisible();
  const headers={origin:new URL(page.url()).origin,'x-conta-versao':login.headers()['x-conta-versao'],'x-rp-loja':'1'};
  const api=async(modulo:string,acao:string,dados:object)=>{
    const r=await page.request.post('/api/'+modulo,{headers,data:{acao,dados}});
    const json=await r.json();
    expect(r.status(),acao+' '+(json.detail??'')).toBe(200);
    return json.data;
  };
  const pessoa=async(i:number)=>{
    const nome=(i?'Oficina':'Cliente')+' serviços '+n+'-'+i;
    const r=await api('pessoas','salvar',{nome,tipo:i?'Fornecedor':'PF',documento:documento('0006140'+n+i),
      email:'',telefone:'',nascimento:null,detalhes:i?{tipoFornecedor:'Preparação de veículos'}:{}});
    return r.pessoas.find((p:{nome:string})=>p.nome===nome).id as string;
  };
  const cliente=await pessoa(0),oficinas=[await pessoa(1),await pessoa(2)];
  const jpeg=await page.evaluate(()=>{
    const tela=document.createElement('canvas');
    tela.width=96;tela.height=64;
    const ctx=tela.getContext('2d')!;
    ctx.fillStyle='silver';ctx.fillRect(0,0,96,64);ctx.strokeRect(10,18,70,15);
    return tela.toDataURL('image/jpeg');
  });
  const arquivo={name:'vistoria.jpg',mimeType:'image/jpeg',buffer:Buffer.from(jpeg.split(',')[1],'base64')};
  const laudo={cliente,etapa:9,estado:'Risco no para-choque',pericia:'Estrutura íntegra',documentacao:'Conferida',
    fotos:[jpeg],previsoes:[{descricao:'Pintura',valor:100000}],referencia:6000000};
  const id=randomUUID();
  const preparar=(acao:string,dados:object):Promise<PainelPreparacao>=>api('preparacao',acao,dados);
  const r=await preparar('salvar',{id,versao:0,veiculo,laudo});
  const s=await preparar('solicitar',{id,versao:r.atual!.versao});
  const aprovado=await preparar('aprovar',{id,versao:s.atual!.versao});
  const abrir=async()=>{
    await page.goto('/conta#preparacao');
    await expect(page.getByRole('button',{name:'Abrir '+placa,exact:true})).toBeVisible();
    await page.screenshot({path:info.outputPath('avaliacoes.png'),fullPage:true});
    await page.getByRole('button',{name:'Abrir '+placa,exact:true}).click();
  };
  await abrir();
  const recebimento=page.getByRole('region',{name:'Recebimento',exact:true});
  const ordens=page.getByRole('region',{name:'Ordens de serviço',exact:true});
  const relatorio=page.getByRole('region',{name:'Relatório de preparação',exact:true});
  const largura=()=>expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  const enviar=async(raiz:Locator,nome:string,acao:string)=>{
    const [resposta]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/api/preparacao')&&r.request().postDataJSON()?.acao===acao),
      botao(raiz,nome).click()
    ]);
    expect(resposta.status(),acao).toBe(200);
    await resposta.finished();
    return resposta.request().postDataJSON().dados;
  };
  for(const item of ['Chave cópia','Certificado de garantia','Itens de segurança'])await campo(recebimento,item).check();
  await campo(recebimento,'Despachante').fill('Teste local');
  await recebimento.getByRole('textbox',{name:'Observações do recebimento',exact:true}).fill('Falta o manual');
  await campo(recebimento,'Adicionar fotos').setInputFiles(arquivo);
  await expect(recebimento.getByRole('img',{name:'Foto 1'})).toBeVisible();
  await expect(botao(recebimento,'Fechar recebimento')).toBeDisabled();
  await enviar(recebimento,'Salvar parcial','receber');
  await expect(recebimento.getByRole('status')).toContainText('Recebimento parcial salvo.');
  await page.reload();
  await page.getByRole('button',{name:'Abrir '+placa,exact:true}).click();
  await expect(campo(recebimento,'Despachante')).toHaveValue('Teste local');
  await expect(campo(recebimento,'Manual')).not.toBeChecked();
  await campo(recebimento,'Manual').check();
  await enviar(recebimento,'Fechar recebimento','receber');
  await expect(recebimento.getByRole('status')).toContainText('Recebimento fechado.');
  await enviar(recebimento,'Reabrir recebimento','reabrir');
  await expect(recebimento.getByRole('status')).toContainText('Recebimento reaberto.');
  await campo(recebimento,'Manual').uncheck();
  await enviar(recebimento,'Salvar parcial','receber');
  await expect(botao(recebimento,'Fechar recebimento')).toBeDisabled();
  await campo(recebimento,'Manual').check();
  await recebimento.getByRole('textbox',{name:'Observações do recebimento',exact:true}).fill('Completo');
  await enviar(recebimento,'Fechar recebimento','receber');
  for(const [i,descricao] of ['Pintura da porta','Polimento'].entries()){
    await botao(ordens,'Nova ordem').click();
    await campo(ordens,'Serviço').fill(descricao);
    await selecionar(ordens,'Fornecedor').selectOption(oficinas[i]);
    await campo(ordens,'Responsável').fill('Equipe '+(i+1));
    await campo(ordens,'Prazo').fill(i?'2090-01-02':'2020-01-01');
    if(!i) await expect(ordens.getByRole('alert')).toContainText('prazo já passou');
    await campo(ordens,'Descrição do item 1').fill(descricao);
    await campo(ordens,'Valor do item 1').fill(i?'449,75':'700');
    if(!i){
      await botao(ordens,'Adicionar item').click();
      await campo(ordens,'Descrição do item 2').fill('Acabamento');
      await campo(ordens,'Valor do item 2').fill('50,25');
    }
    await largura();
    await enviar(ordens,'Criar ordem','ordem');
  }
  const primeira=ordens.getByRole('article',{name:/Pintura da porta/});
  const segunda=ordens.getByRole('article',{name:/Polimento/});
  await expect(primeira.getByText('Em atraso',{exact:true})).toBeVisible();
  await expect(segunda.getByText('Em atraso',{exact:true})).toHaveCount(0);
  const busca=campo(ordens,'Buscar ordem');
  for(const termo of [placa,'Auriva','Lume']){
    await busca.fill(termo);
    await expect(primeira).toBeVisible();
    await expect(segunda).toBeVisible();
  }
  await botao(ordens,'Lista').focus();
  await page.keyboard.press('Enter');
  await expect(botao(ordens,'Lista')).toHaveAttribute('aria-pressed','true');
  const numero=await primeira.getByText(/^OS \d+$/).innerText();
  await busca.fill(numero);
  await expect(primeira).toBeVisible();
  await busca.fill('polimento');
  await expect(primeira).toHaveCount(0);
  await expect(segunda).toBeVisible();
  await busca.clear();
  await botao(ordens,'Quadro').click();
  await enviar(primeira,'Iniciar serviço','iniciar');
  await botao(primeira,'Vistoriar').click();
  const vistoria=ordens.getByRole('form',{name:'Vistoria',exact:true});
  await campo(vistoria,'Parecer').fill('Rever pintura');
  await expect(botao(vistoria,'Reprovar vistoria')).toBeDisabled();
  await campo(vistoria,'Adicionar fotos').setInputFiles(arquivo);
  await enviar(vistoria,'Reprovar vistoria','vistoriar');
  await expect(primeira).toContainText('Reprovada');
  await expect(botao(primeira,'Finalizar ordem')).toBeDisabled();
  await expect(botao(primeira,'Finalizar ordem')).toHaveCSS('border-style','dashed');
  await largura();
  await ordens.screenshot({path:info.outputPath('quadro.png')});
  for(const ordem of [primeira,segunda]){
    if(ordem===segunda)await enviar(ordem,'Iniciar serviço','iniciar');
    await botao(ordem,'Vistoriar').click();
    const aprovar=botao(vistoria,'Aprovar vistoria');
    const parecer=vistoria.getByRole('textbox',{name:'Parecer',exact:true});
    await expect(aprovar).toBeDisabled();
    await parecer.fill('Conferido');
    await expect(aprovar).toBeDisabled();
    await parecer.clear();
    await campo(vistoria,'Adicionar fotos').setInputFiles(arquivo);
    await expect(vistoria.getByRole('img',{name:'Foto 1'})).toBeVisible();
    await expect(aprovar).toBeDisabled();
    await parecer.fill('Conferido');
    await enviar(vistoria,'Aprovar vistoria','vistoriar');
    const dados=await enviar(ordem,'Finalizar ordem','finalizar');
    await expect(ordem.getByText('Em atraso',{exact:true})).toHaveCount(0);
    if(ordem===primeira){
      await primeira.getByText('Vistorias (2)',{exact:true}).click();
      await expect(primeira.getByRole('img',{name:'Foto 1 da vistoria 1'})).toBeVisible();
      await expect(primeira.getByRole('img',{name:'Foto 1 da vistoria 2'})).toBeVisible();
      await expect(primeira.getByText('Rever pintura',{exact:true})).toBeVisible();
      await expect(primeira.getByText('Conferido',{exact:true})).toBeVisible();
      await primeira.getByText('Vistorias (2)',{exact:true}).click();
      const repetida=await preparar('finalizar',dados);
      expect(repetida.atual?.abertas).toBe(1);
      expect(repetida.atual?.ordens.find(o=>o.id===dados.ordem)?.vistorias).toHaveLength(2);
      await expect(relatorio).toContainText('750,25');
    }
  }
  await expect(relatorio).toContainText('1.200,00');
  await expect(relatorio).toContainText(/200,00 acima do previsto/);
  await expect(relatorio).toContainText('Nenhuma ordem pendente');
  const ficha=await api('estoque','fin_listar',{});
  const custos=ficha.lancamentos.filter((l:{id:string})=>l.id===aprovado.atual!.ciclo);
  expect(custos.map((l:{valor:number})=>l.valor).sort()).toEqual([44975,75025]);
  await largura();
  const fotoPatio=async(fotos:string[])=>{
    const lista=await api('estoque','listar',{});
    const v=lista.veiculos.find((x:{placa:string})=>x.placa===placa);
    await api('estoque','ficha',{id:v.id,versao:v.versao,opcionais:'',tags:[],fotos});
  };
  await fotoPatio([jpeg]);
  await page.getByRole('button',{name:'Voltar à lista',exact:true}).click();
  const minimo=page.getByRole('combobox',{name:'Mínimo de fotos no pátio'});
  const configurar=page.getByRole('button',{name:'Salvar mínimo',exact:true});
  if(await minimo.inputValue()==='2'){
    await minimo.selectOption('3');
    await configurar.click();
    await expect(page.getByText('Mínimo salvo. O pátio exige 3 fotos.',{exact:true})).toBeVisible();
  }
  await minimo.selectOption('2');
  await configurar.click();
  await expect(page.getByText('Mínimo salvo. O pátio exige 2 fotos.',{exact:true})).toBeVisible();
  const cartao=page.getByRole('article').filter({hasText:placa});
  await expect(cartao).toContainText('Fotos · Anúncios');
  await fotoPatio([jpeg,jpeg]);
  await page.reload();
  await expect(cartao).toContainText('Elegível para publicação');
  await expect(cartao).toContainText('Pendências · Anúncios');
  await expect(cartao).not.toContainText('Fotos');
  await preparar('configurar',{minimo:aprovado.minimo});
  await page.goto('/conta#pessoas');
  await page.getByRole('button',{name:'Ficha de Cliente serviços '+n+'-0',exact:true}).click();
  const fichaPessoa=page.getByRole('dialog');
  await expect(fichaPessoa).toContainText('Avaliação');
  await expect(fichaPessoa).toContainText(placa);
});
