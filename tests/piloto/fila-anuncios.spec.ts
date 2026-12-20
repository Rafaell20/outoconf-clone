import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {consultarPlaca,digitoChassi} from '../../apps/painel/lib/entrada';
import {edicaoInicial,type PainelAnuncios} from '../../apps/painel/lib/anuncios';
import type {PainelPreparacao} from '../../apps/painel/lib/preparacao';

test('F6-H03 · recusa de foto, reconciliação, lead e retirada por venda',async({page},info)=>{
  test.setTimeout(90000);
  page.setDefaultTimeout(9000);
  const n=['desktop','tablet','celular'].indexOf(info.project.name)+1;
  const placa='FLA'+n+'F04',base='9SRTEST000000060'+n;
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
  const jpeg=await page.evaluate(()=>{
    const tela=document.createElement('canvas');
    tela.width=1280;tela.height=960;
    const ctx=tela.getContext('2d')!;
    ctx.fillStyle='silver';ctx.fillRect(0,0,1280,960);ctx.strokeRect(10,18,70,15);
    return tela.toDataURL('image/jpeg');
  });
  const laudo={etapa:9,estado:'Risco no para-choque',pericia:'Estrutura íntegra',documentacao:'Conferida',
    fotos:[jpeg],previsoes:[],referencia:6000000};
  const id=randomUUID();
  const preparar=(acao:string,dados:object):Promise<PainelPreparacao>=>api('preparacao',acao,dados);
  const r=await preparar('salvar',{id,versao:0,veiculo,laudo});
  const s=await preparar('solicitar',{id,versao:r.atual!.versao});
  const aprovado=await preparar('aprovar',{id,versao:s.atual!.versao});
  await preparar('receber',{id,versao:aprovado.atual!.versao,fechar:true,
    recebimento:{itens:['Chave cópia','Certificado de garantia','Itens de segurança','Manual'],despachante:'',observacao:'',fotos:[]}});
  const nome='Portal de teste '+n,telefone='1199952000'+n;
  const conta={id:randomUUID(),portal:'OLX',nome,ativa:true,publicar:true,receber:true,quadro:'Vendas',showroom:true,minimo:1,contato:false};
  const painel:PainelAnuncios=await api('anuncios','conta',conta);
  const v=painel.veiculos.find(x=>x.placa===placa)!;
  await api('anuncios','salvar',{ciclo:v.id,versao:v.versao,versaoEstoque:v.versaoEstoque,km:v.km,
    edicao:{...edicaoInicial,manual:true,revisado:true,descricao:'Exemplo local',semContato:'Exemplo local'},fotos:Array(aprovado.minimo).fill(jpeg)});
  const midia=await api('estoque','midiaAnuncio',{id:v.id});
  expect(Object.keys(midia.veiculos[0]).sort()).toEqual(['fotos','id','versao']);
  await page.goto('/conta#anuncios');
  const abrir=page.getByRole('button',{name:'Abrir anúncio '+placa,exact:true});
  await page.getByLabel('Buscar anúncio').fill(placa.toLowerCase());
  await expect(abrir).toBeVisible();
  await page.screenshot({path:info.outputPath('anuncios.png')});
  await abrir.click();
  const card=page.getByRole('region',{name:'Destino '+nome,exact:true});
  const acao=(name:string)=>card.getByRole('button',{name,exact:true});
  await acao('Publicar').click();
  await card.getByLabel('Retorno simulado').selectOption('foto');
  await acao('Processar').click();
  await expect(card).toContainText('Com erro');
  await acao('Publicar').click();
  await card.getByLabel('Retorno simulado').selectOption('incerto');
  await acao('Processar').click();
  await acao('Conciliar').click();
  await expect(card).toContainText('Publicado');
  await card.getByText('Simular lead',{exact:true}).click();
  await card.getByLabel('Nome do interessado').fill('Contato portal '+n);
  await card.getByLabel('Telefone com DDD').fill(telefone);
  await acao('Enviar ao CRM').click();
  await acao('Repetir evento').click();
  await expect(acao('Repetir evento')).toBeEnabled();
  const crm=await api('crm','listar',{});
  expect(crm.leads.filter((l:{telefone:string})=>l.telefone===telefone)).toHaveLength(1);
  await page.getByRole('button',{name:'Simular venda',exact:true}).click();
  await page.getByRole('button',{name:'Confirmar retirada',exact:true}).click();
  await expect(card).toContainText('Na fila');
  await acao('Processar').click();
  await expect(card).toContainText('Não publicado');
  await expect(acao('Publicar')).toBeDisabled();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await api('anuncios','conta',{...conta,publicar:false,receber:false});
});
