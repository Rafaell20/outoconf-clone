import {expect,test,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {digitoChassi} from '../../apps/painel/lib/entrada';
import type {PainelEstoque} from '../../apps/painel/lib/estoque';
import type {PainelNegociacoes} from '../../apps/painel/lib/negociacoes';

const area=(p:Page)=>p.getByRole('region',{name:'Negociações',exact:true});
const botao=(p:Page,name:string)=>area(p).getByRole('button',{name,exact:true});
const campo=(p:Page,name:string)=>area(p).getByLabel(name,{exact:true});
const seletor=(p:Page,name:string)=>area(p).getByRole('combobox',{name,exact:true});
const avancar=(p:Page)=>botao(p,'Próximo').click();
const largura=(p:Page)=>expect.poll(()=>p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
function chassi(n:number){
  const base='9RPTEST00'+String(78000+n).padStart(8,'0');
  return base.slice(0,8)+digitoChassi(base)+base.slice(9);
}
async function preparar(p:Page,n:number){
  await p.goto('/conta');
  await p.getByLabel('E-mail',{exact:true}).fill('gestor@example.invalid');
  await p.getByLabel('Senha',{exact:true}).fill('teste-local');
  const [login]=await Promise.all([
    p.waitForResponse(r=>r.url().endsWith('/api/conta')&&r.request().postDataJSON()?.acao==='entrar'),
    p.getByRole('button',{name:'Entrar',exact:true}).click(),
  ]);
  await expect(p.getByRole('button',{name:'Sair',exact:true})).toBeVisible();
  const headers={origin:new URL(p.url()).origin,'x-conta-versao':login.headers()['x-conta-versao'],'x-rp-loja':'1'};
  async function api(modulo:string,acao:string,dados:object={}){
    const r=await p.request.post('/api/'+modulo,{headers,data:{acao,dados}});
    expect(r.status(),modulo+' '+acao).toBe(200);
    return (await r.json()).data;
  }
  async function pessoa(numero:number){
    let documento='0000780'+String(numero).padStart(2,'0');
    for(let i=0;i<2;i++){
      const soma=[...documento].reduce((s,d,j)=>s+Number(d)*(documento.length+1-j),0);
      documento+=String((soma*10%11)%10);
    }
    const nome='Cliente sintético de negociação '+numero;
    const pessoas=await api('pessoas','salvar',{tipo:'PF',nome,documento,telefone:'',email:'',nascimento:null,detalhes:{}});
    return pessoas.pessoas.find((c:{nome:string})=>c.nome===nome) as {id:string;nome:string};
  }
  const {nome,id:cliente}=await pessoa(n);
  const placa='RNG7A'+n;
  const estoque:PainelEstoque=await api('estoque','entrar',{chave:randomUUID(),modalidade:'Compra',
    tipo:'Carro',placa,chassi:chassi(n),marca:'Marca interna',modelo:'Serra',versaoModelo:'1.6',
    cor:'Azul',anoModelo:'2024',anoFabricacao:'2023',km:15100,compra:4600000,venda:6000000,
    canal:'Showroom',semFipe:true,zeroKm:false,autopropelido:false,serie:'',motor:'',opcionais:'',detalhes:{}});
  const ciclo=estoque.veiculos.find(v=>v.placa===placa)!.id;
  const menu=p.getByRole('button',{name:'Abrir menu'});
  if(await menu.isVisible())await menu.click();
  await p.getByRole('link',{name:'Negociações',exact:true}).click();
  await expect(botao(p,'Nova negociação')).toBeEnabled();
  return {nome,cliente,ciclo,placa,pessoa,api,patio:():Promise<PainelEstoque>=>api('estoque','listar')};
}
async function iniciar(p:Page,tipo:string,cliente:string,ciclo?:string){
  await botao(p,'Nova negociação').click();
  await botao(p,tipo).click();
  await seletor(p,'Cliente').selectOption(cliente);
  await avancar(p);
  if(ciclo)await seletor(p,'Veículo de saída').selectOption(ciclo);
}
async function entrada(p:Page,n:number,compra=false){
  for(const [nome,valor] of [['Placa','RNG7B'+n],['Chassi',chassi(n+50)],['Marca','Marca interna'],
    ['Modelo','Vale'],['Versão','1.0'],['Cor','Prata'],['Ano de fabricação','2021'],['Ano modelo','2022'],
    ['Quilometragem','23000'],[compra?'Valor de compra':'Avaliação da troca','20000'],['Preço de revenda','27000']]){
    await campo(p,nome).fill(valor);
  }
}
async function resposta(p:Page,acao:string,nome:string):Promise<PainelNegociacoes>{
  const [r]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/api/negociacoes')&&r.request().postDataJSON()?.acao===acao),botao(p,nome).click()]);
  expect(r.status(),acao).toBe(200);
  return (await r.json()).data;
}

test('F7-H01 · QA-NEG-04 · troca, duas parcelas, aprovação e movimentação vinculada',async({page:p},info)=>{
  test.setTimeout(90000);
  const n=11+['desktop','tablet','celular'].indexOf(info.project.name);
  const {cliente,ciclo,placa,patio}=await preparar(p,n);
  await largura(p);
  await iniciar(p,'Troca',cliente,ciclo);
  await entrada(p,n);
  await campo(p,'Chassi').fill('CURTO');
  await avancar(p);
  await expect(area(p).getByRole('alert')).toContainText(/chassi/i);
  await campo(p,'Chassi').fill(chassi(n+50));
  const [atualizacao]=await Promise.all([
    p.waitForResponse(r=>r.url().endsWith('/api/negociacoes')&&r.request().postDataJSON()?.acao==='listar'),
    p.getByRole('button',{name:'Atualizar dados',exact:true}).click(),
  ]);
  expect(atualizacao.status()).toBe(200);
  await expect(campo(p,'Chassi')).toHaveValue(chassi(n+50));
  await expect(seletor(p,'Veículo de saída')).toHaveValue(ciclo);
  await largura(p);
  await avancar(p);
  await expect(area(p)).toContainText(/R\$\s*40\.000,00/);
  await avancar(p);
  await seletor(p,'Forma 1').selectOption('PIX');
  const primeira=campo(p,'Valor 1');
  await primeira.click();
  await expect(primeira).toHaveValue('40.000,00');
  await expect.poll(()=>primeira.evaluate(el=>[(el as HTMLInputElement).selectionStart,(el as HTMLInputElement).selectionEnd]))
    .toEqual([0,'40.000,00'.length]);
  await p.keyboard.type('10000');
  await botao(p,'Adicionar parcela').click();
  await expect(primeira).toHaveValue('10.000,00');
  await seletor(p,'Forma 2').selectOption('Duplicata');
  await campo(p,'Valor 2').fill('29999,99');
  await campo(p,'Vencimento 2').fill('2032-09-01');
  await expect(campo(p,'Valor 2')).toHaveValue('29.999,99');
  await avancar(p);
  await expect(area(p).getByRole('alert')).toContainText(/0,01/);
  await campo(p,'Valor 2').fill('30000');
  await avancar(p);
  await campo(p,'Observação').fill('Entregar com a segunda chave');
  await avancar(p);
  await largura(p);
  const etapas=area(p).getByRole('list',{name:'Etapas da negociação'});
  await expect(etapas.locator('[aria-current="step"]')).toContainText('Resumo');
  expect(await etapas.evaluate(el=>el.getBoundingClientRect().height)).toBeLessThanOrEqual(56);
  const total=campo(p,'Composição do valor');
  await expect(total).toContainText(/40\.000,00/);
  expect((await total.boundingBox())!.y).toBeLessThan((await botao(p,'Enviar para aprovação').boundingBox())!.y);
  await p.screenshot({path:info.outputPath('resumo-troca.png'),fullPage:true});
  const enviado=await resposta(p,'criar','Enviar para aprovação');
  const pedido=enviado.negociacoes.find(item=>item.ciclo===ciclo)!;
  expect(pedido).toMatchObject({estado:'Em aprovação',total:4000000,cliente,entrada:{compra:2000000,cliente}});
  expect(pedido.pagamentos.map(x=>x.valor)).toEqual([1000000,3000000]);
  expect((await patio()).veiculos.some(v=>v.placa==='RNG7B'+n)).toBe(false);
  await botao(p,'Aprovar').click();
  await resposta(p,'aprovar','Confirmar aprovação');
  await botao(p,'Finalizar negociação').click();
  await expect(area(p).getByRole('dialog')).toContainText(/sem movimentar o caixa/i);
  await botao(p,'Voltar').click();
  expect((await patio()).veiculos.some(v=>v.id===ciclo)).toBe(true);
  await botao(p,'Finalizar negociação').click();
  const fim=await resposta(p,'finalizar','Confirmar finalização');
  const final=fim.negociacoes.find(item=>item.id===pedido.id)!;
  expect(final.estado).toBe('Finalizada');
  expect(final.historico.map(h=>h.estado)).toEqual(expect.arrayContaining(['Em aprovação','Aprovada','Finalizada']));
  const estoque=(await patio()).veiculos;
  expect(estoque.filter(v=>v.placa==='RNG7B'+n).map(v=>v.id)).toEqual([final.cicloEntrada]);
  expect(estoque.some(v=>v.id===ciclo)).toBe(false);
  await expect(botao(p,'Cancelar negociação')).toHaveCount(0);
  await botao(p,'Voltar à lista').click();
  await campo(p,'Buscar negociação').fill(placa);
  await expect(area(p).getByRole('list',{name:'Lista de negociações'}).getByRole('listitem')).toHaveCount(1);
  await botao(p,'Abrir negociação '+pedido.numero).click();
  await expect(area(p).getByRole('heading',{name:'Histórico'})).toBeVisible();
  await expect(area(p).getByRole('heading',{name:'Títulos da negociação'})).toBeVisible();
  const titulos=area(p).getByRole('list',{name:'Títulos da negociação'}).getByRole('listitem');
  await expect(titulos).toHaveCount(2);
  await expect(titulos.nth(0)).toContainText(/10\.000,00/);
  await expect(titulos.nth(1)).toContainText(/30\.000,00/);
  await expect(titulos.nth(1)).toContainText('01/09/2032');
  await expect(titulos.nth(1)).toContainText('Duplicata');
  for(const i of [0,1]){
    await expect(titulos.nth(i)).toContainText('Receber');
    await expect(titulos.nth(i)).toContainText('Pendente');
  }
  await expect(area(p)).toContainText('Vencimentos');
  await expect(area(p)).toContainText(/despesas/i);
  await expect(area(p)).toContainText('Entregar com a segunda chave');
  await largura(p);
  await p.screenshot({path:info.outputPath('historico-troca.png'),fullPage:true});
});

test('F7-H01 · o resumo avisa sobre outra proposta do mesmo veículo sem impedir o envio',async({page:p},info)=>{
  test.setTimeout(90000);
  const n=31+['desktop','tablet','celular'].indexOf(info.project.name);
  const {cliente,ciclo,api,pessoa,patio}=await preparar(p,n);
  const outro=await pessoa(n+50);
  const v=(await patio()).veiculos.find(x=>x.id===ciclo)!;
  const chave=randomUUID();
  const criacao:PainelNegociacoes=await api('negociacoes','criar',{chave,tipo:'Venda',ciclo,versaoEstoque:v.versao,
    cliente:outro.id,desconto:0,servicos:0,pagamentos:[{forma:'PIX',valor:v.venda,vencimento:'2032-09-01'}]});
  const anterior=criacao.negociacoes.find(x=>x.chave===chave)!;
  await p.reload();
  await iniciar(p,'Venda',cliente,ciclo);
  await avancar(p);
  await avancar(p);
  await seletor(p,'Forma 1').selectOption('PIX');
  await campo(p,'Valor 1').fill('10000');
  await botao(p,'Adicionar parcela').click();
  await expect(campo(p,'Valor 2')).toHaveValue('50.000,00');
  await seletor(p,'Forma 2').selectOption('TED');
  await campo(p,'Valor 2').fill('20000');
  await botao(p,'Adicionar parcela').click();
  await expect(campo(p,'Valor 3')).toHaveValue('30.000,00');
  await seletor(p,'Forma 3').selectOption('Boleto');
  await campo(p,'Valor 3').fill('29999,99');
  await area(p).getByRole('group',{name:'Parcela 3'}).getByRole('button',{name:'Completar saldo'}).click();
  await expect(campo(p,'Valor 3')).toHaveValue('30.000,00');
  await expect(area(p)).toContainText('Total distribuído');
  await avancar(p);
  await avancar(p);
  const aviso=area(p).getByRole('status').filter({hasText:'Já existe proposta para este veículo.'});
  await expect(aviso).toContainText('#'+String(anterior.numero).padStart(4,'0'));
  await expect(aviso).toContainText('Em aprovação');
  await largura(p);
  const criadas=await resposta(p,'criar','Enviar para aprovação');
  expect(criadas.negociacoes.filter(x=>x.ciclo===ciclo&&x.estado==='Em aprovação')).toHaveLength(2);
  expect(criadas.negociacoes.find(x=>x.ciclo===ciclo&&x.cliente===cliente)?.pagamentos.map(p=>p.valor))
    .toEqual([1000000,2000000,3000000]);
  expect((await patio()).veiculos.some(x=>x.id===ciclo)).toBe(true);
});

test('F7-H01 · serviços na venda, motivo do cancelamento e compra sem saída',async({page:p},info)=>{
  test.setTimeout(90000);
  const n=21+['desktop','tablet','celular'].indexOf(info.project.name);
  const {cliente,ciclo,patio}=await preparar(p,n);
  await iniciar(p,'Venda',cliente,ciclo);
  await avancar(p);
  await campo(p,'Desconto').fill('500');
  await campo(p,'Serviços adicionais').fill('250');
  await avancar(p);
  await expect(area(p).getByRole('alert')).toContainText(/serviços/i);
  await campo(p,'Descrição dos serviços').fill('Transferência');
  await avancar(p);
  await seletor(p,'Forma 1').selectOption('Dinheiro');
  await campo(p,'Valor 1').fill('59750');
  await avancar(p);
  await avancar(p);
  const venda=await resposta(p,'criar','Enviar para aprovação');
  expect(venda.negociacoes.find(item=>item.ciclo===ciclo)?.total).toBe(5975000);
  await botao(p,'Cancelar negociação').click();
  await campo(p,'Motivo do cancelamento').fill('Cliente desistiu');
  await resposta(p,'cancelar','Confirmar cancelamento');
  await expect(area(p)).toContainText('Cliente desistiu');
  expect((await patio()).veiculos.some(v=>v.id===ciclo)).toBe(true);
  await botao(p,'Voltar à lista').click();
  await iniciar(p,'Compra',cliente);
  await expect(seletor(p,'Veículo de saída')).toHaveCount(0);
  await entrada(p,n,true);
  await avancar(p);
  await seletor(p,'Forma 1').selectOption('TED');
  await campo(p,'Valor 1').fill('20000');
  await avancar(p);
  await avancar(p);
  await expect(area(p)).toContainText('A pagar');
  const compra=await resposta(p,'criar','Enviar para aprovação');
  const item=compra.negociacoes.find(x=>x.entrada?.placa==='RNG7B'+n);
  expect(item).toMatchObject({tipo:'Compra',total:2000000,cliente,entrada:{modalidade:'Compra'}});
  expect(item?.entrada?.cliente).toBeFalsy();
  await largura(p);
});
