import {expect,test,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {digitoChassi} from '../../apps/painel/lib/entrada';
import type {PainelNegociacoes} from '../../apps/painel/lib/negociacoes';
import type {PainelEstoque} from '../../apps/painel/lib/estoque';
import type {PainelDocumentos} from '../../apps/painel/lib/documentos';

const area=(p:Page)=>p.getByRole('region',{name:'Documentos',exact:true});
const botao=(p:Page,name:string)=>area(p).getByRole('button',{name,exact:true});
const campo=(p:Page,nome:string)=>area(p).getByLabel(nome,{exact:true});
const largura=(p:Page)=>expect.poll(()=>p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
function carro(n:number){
  const vin='9RPTEST00'+String(90500+n).padStart(8,'0');
  return {chave:randomUUID(),tipo:'Carro',placa:'DOC7H'+n,chassi:vin.slice(0,8)+digitoChassi(vin)+vin.slice(9),
    marca:'Auriva',modelo:'Lume',versaoModelo:'1.6',cor:'Prata',anoModelo:'2024',anoFabricacao:'2023',
    km:12000,venda:6000000,compra:4500000,canal:'Showroom',semFipe:true,zeroKm:false,autopropelido:false,
    serie:'',motor:'',opcionais:'',detalhes:{}};
}
async function preparar(p:Page,n:number){
  await p.goto('/conta');
  await p.getByLabel('E-mail',{exact:true}).fill('gestor@example.invalid');
  await p.getByLabel('Senha',{exact:true}).fill('teste-local');
  const [login]=await Promise.all([
    p.waitForResponse(r=>r.url().endsWith('/api/conta')&&r.request().postDataJSON()?.acao==='entrar'),
    p.getByRole('button',{name:'Entrar',exact:true}).click()
  ]);
  await expect(p.getByRole('button',{name:'Sair',exact:true})).toBeVisible();
  const headers={origin:new URL(p.url()).origin,'x-conta-versao':login.headers()['x-conta-versao'],'x-rp-loja':'1'};
  async function api(modulo:string,acao:string,dados:object={}){
    const r=await p.request.post('/api/'+modulo,{headers,data:{acao,dados}});
    expect(r.status(),modulo+' '+acao).toBe(200);
    return (await r.json()).data;
  }
  let documento='0000905'+n;
  for(let i=0;i<2;i++){
    const soma=[...documento].reduce((s,d,j)=>s+Number(d)*(documento.length+1-j),0);
    documento+=String((soma*10%11)%10);
  }
  const nome='Cliente de minutas '+n;
  const pessoas=await api('pessoas','salvar',{tipo:'PF',nome,documento,telefone:'',email:'',nascimento:null,detalhes:{}});
  const cliente=pessoas.pessoas.find((c:{nome:string})=>c.nome===nome).id;
  const saida=carro(n);
  const estoque:PainelEstoque=await api('estoque','entrar',{...saida,modalidade:'Compra'});
  const ciclo=estoque.veiculos.find(c=>c.placa===saida.placa)!;
  const chave=randomUUID();
  const painel:PainelNegociacoes=await api('negociacoes','criar',{chave,tipo:'Troca',cliente,
    ciclo:ciclo.id,versaoEstoque:ciclo.versao,desconto:0,servicos:0,
    entrada:{...carro(n+10),modalidade:'Troca',cliente,compra:2000000,venda:2800000},
    pagamentos:[{forma:'PIX',valor:1000000,vencimento:'2027-01-02'},{forma:'Boleto',valor:3000000,vencimento:'2027-02-03'}]});
  const item=painel.negociacoes.find(x=>x.chave===chave)!;
  await api('negociacoes','aprovar',{id:item.id,versao:item.versao});
  const menu=p.getByRole('button',{name:'Abrir menu'});
  if(await menu.isVisible())await menu.click();
  await p.getByRole('link',{name:'Negociações',exact:true}).click();
  await p.getByRole('button',{name:'Abrir negociação '+item.numero,exact:true}).click();
  await p.getByRole('button',{name:'Documentos e assinaturas',exact:true}).click();
  const trocar=async(loja:string,destino:string)=>{
    const r=await p.request.post('/api/conta',{headers:{...headers,'x-rp-loja':loja},data:{acao:'trocar',loja,destino}});
    expect(r.status()).toBe(200);
    expect((await r.json()).data.painel.loja).toBe(destino);
  };
  return {nome,placa:saida.placa,trocar};
}

async function acionar(p:Page,acao:string,nome:string):Promise<PainelDocumentos>{
  const [r]=await Promise.all([
    p.waitForResponse(r=>r.url().endsWith('/api/documentos')&&r.request().postDataJSON()?.acao===acao),
    botao(p,nome).click(),
  ]);
  expect(r.status(),acao).toBe(200);
  return (await r.json()).data;
}
async function baixar(p:Page,id:string,comprovante=false){
  const [arquivo,dados]=await Promise.all([
    p.waitForEvent('download'),acionar(p,'obter',comprovante?'Baixar comprovante simulado':'Baixar PDF')
  ]);
  expect(dados.documentos.map((d:{id:string})=>d.id)).toEqual([id]);
  expect(arquivo.suggestedFilename()).toMatch(/\.pdf$/i);
  const partes:Buffer[]=[];
  for await(const parte of await arquivo.createReadStream())partes.push(Buffer.from(parte));
  const pdf=Buffer.concat(partes);
  expect(pdf.subarray(0,5).toString()).toBe('%PDF-');
  expect(pdf.subarray(-32).toString()).toContain('%%EOF');
  return pdf;
}
async function enviar(p:Page,quantidade:number){
  await botao(p,'Preparar assinatura').click();
  await campo(p,'Prazo de assinatura').fill('2096-02-29');
  for(let i=1;i<=quantidade;i++){
    if(i>1)await botao(p,'Adicionar signatário').click();
    await campo(p,'Nome '+i).fill('Pessoa fictícia '+i);
    await campo(p,'E-mail '+i).fill('pessoa'+i+'@example.invalid');
    await campo(p,'Papel '+i).fill(i===1?'Comprador':'Representante');
  }
  await largura(p);
  await acionar(p,'enviar','Enviar para simulação');
}

test('F7-H03 · recusa, nova versão, duas assinaturas simuladas e integridade dos PDFs',async({page:p},info)=>{
  test.setTimeout(100000);
  const n=61+['desktop','tablet','celular'].indexOf(info.project.name);
  const {nome,placa,trocar}=await preparar(p,n);
  await botao(p,'Novo modelo').click();
  const texto='Minuta de teste · {{cliente.nome}} · {{veiculo.placa}} · {{negociacao.total}}\n{{pagamentos.tabela}}';
  await campo(p,'Nome do modelo').fill('Minuta fictícia '+n);
  await area(p).getByRole('textbox',{name:'Texto do modelo',exact:true}).fill(texto);
  await acionar(p,'publicar','Publicar modelo');
  const original=(await acionar(p,'emitir','Emitir minuta')).documentos[0];
  expect(original.estado).toBe('Rascunho');
  for(const parte of [nome,placa,'40.000,00','10.000,00','30.000,00','02/01/2027','03/02/2027'])
    expect(original.conteudo).toContain(parte);
  const primeiro=await baixar(p,original.id);
  await area(p).screenshot({path:info.outputPath('minuta.png')});
  await enviar(p,1);
  await botao(p,'Simular recusa 1').click();
  await campo(p,'Motivo da recusa').fill('Conferir a cláusula de entrega');
  await acionar(p,'evento','Confirmar recusa');
  await expect(area(p)).toContainText('Conferir a cláusula de entrega');
  await botao(p,'Editar modelo').click();
  await area(p).getByRole('textbox',{name:'Texto do modelo',exact:true}).fill(texto+'\nEntrega na loja.');
  await acionar(p,'publicar','Publicar modelo');
  const atual=(await acionar(p,'emitir','Emitir minuta')).documentos[0];
  expect(atual.id).not.toBe(original.id);
  expect(atual.versaoModelo).toBe(2);
  expect(atual.conteudo).toContain('Entrega na loja.');
  const segunda=await baixar(p,atual.id);
  expect(segunda.equals(primeiro)).toBe(false);
  await enviar(p,2);
  await expect(area(p)).toContainText('0/2');
  await acionar(p,'evento','Simular assinatura 1');
  await expect(area(p)).toContainText('1/2');
  await expect(botao(p,'Baixar comprovante simulado')).toHaveCount(0);
  const fim=await acionar(p,'evento','Simular assinatura 2');
  expect(fim.documentos[0].estado).toBe('Assinado');
  await expect(area(p)).toContainText('2/2');
  await expect(area(p)).toContainText('A simulação de assinatura foi concluída');
  await expect(botao(p,'Emitir minuta')).toBeDisabled();
  await area(p).screenshot({path:info.outputPath('envelope.png')});
  const comprovante=await baixar(p,atual.id,true);
  expect(comprovante.equals(segunda)).toBe(false);
  expect(comprovante.toString('latin1')).toContain('SIMULAÇÃO');
  if(info.project.name==='desktop'){
    await info.attach('minuta-ficticia',{body:segunda,contentType:'application/pdf'});
    await info.attach('simulacao-ficticia',{body:comprovante,contentType:'application/pdf'});
  }
  expect((await baixar(p,atual.id)).equals(segunda)).toBe(true);
  await campo(p,'Documento emitido').selectOption(original.id);
  expect((await baixar(p,original.id)).equals(primeiro)).toBe(true);
  await largura(p);

  // A tela ainda mostra a Matriz quando outra aba troca a loja da mesma sessão.
  let downloads=0;
  p.on('download',()=>{downloads++});
  await trocar('1','2');
  try{
    const [recusa,recarga]=await Promise.all([
      p.waitForResponse(r=>r.url().endsWith('/api/documentos')&&r.request().postDataJSON()?.acao==='obter'),
      p.waitForResponse(r=>r.url().endsWith('/api/conta')&&r.request().postDataJSON()?.acao==='painel'),
      botao(p,'Baixar PDF').click()
    ]);
    expect(recusa.status()).toBe(404);
    const corpo=await recusa.text();
    for(const valor of [placa,nome,original.id,original.conteudo])expect(corpo).not.toContain(valor);
    expect((await recarga.json()).data.painel.loja).toBe('2');
    await expect(area(p)).toBeHidden();
    await expect(p.locator('body')).not.toContainText(nome);
    expect(downloads).toBe(0);
  }finally{await trocar('2','1')}
});
