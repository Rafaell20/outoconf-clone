import {expect,test,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {digitoChassi} from '../../apps/painel/lib/entrada';
import {hoje} from '../../apps/painel/lib/custos';
import type {PainelEstoque} from '../../apps/painel/lib/estoque';
import type {PainelNegociacoes} from '../../apps/painel/lib/negociacoes';

const area=(p:Page)=>p.getByRole('region',{name:'Negociações',exact:true});
const botao=(p:Page,name:string)=>area(p).getByRole('button',{name,exact:true});
const campo=(p:Page,nome:string)=>area(p).getByLabel(nome,{exact:true});
const seletor=(p:Page,name:string)=>area(p).getByRole('combobox',{name,exact:true});
const avancar=(p:Page)=>botao(p,'Próximo').click();
const largura=(p:Page)=>expect.poll(()=>p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
const dados=(n:number)=>{
  const base='9RPTEST00'+String(80800+n).padStart(8,'0');
  return {chave:randomUUID(),tipo:'Carro',placa:'RNG7C'+n,chassi:base.slice(0,8)+digitoChassi(base)+base.slice(9),
    marca:'Marca interna',modelo:'Brisa',versaoModelo:'1.6',cor:'Prata',anoModelo:'2024',anoFabricacao:'2023',
    km:12000,venda:5200000,canal:'Showroom',semFipe:true,zeroKm:false,autopropelido:false,
    serie:'',motor:'',opcionais:'',detalhes:{}};
};
async function preparar(p:Page){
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
  async function cliente(n:number){
    let documento='0000840'+String(n).padStart(2,'0');
    for(let i=0;i<2;i++){
      const soma=[...documento].reduce((s,d,j)=>s+Number(d)*(documento.length+1-j),0);
      documento+=String((soma*10%11)%10);
    }
    const nome='Pessoa sintética H02 '+n;
    const cadastro=await api('pessoas','salvar',{tipo:'PF',nome,documento,telefone:'',email:'',nascimento:null,detalhes:{}});
    return cadastro.pessoas.find((x:{nome:string})=>x.nome===nome) as {id:string;nome:string};
  }
  return {api,cliente,patio:():Promise<PainelEstoque>=>api('estoque','listar'),
    negociar:(acao:string,dados:object={}):Promise<PainelNegociacoes>=>api('negociacoes',acao,dados)};
}
async function enviar(p:Page,acao:string,nome:string){
  const [r]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/api/negociacoes')&&r.request().postDataJSON()?.acao===acao),botao(p,nome).click()]);
  expect(r.status(),acao).toBe(200);
  return (await r.json()).data as PainelNegociacoes;
}

test('F7-H02 · consignada, margem, reversão conferida, filtros e devolução sem pagamento',async({page:p},info)=>{
  test.setTimeout(90000);
  const n=31+['desktop','tablet','celular'].indexOf(info.project.name);
  const {api,cliente,patio}=await preparar(p);
  const dono=await cliente(n),comprador=await cliente(n+10),v=dados(n);
  const estoque:PainelEstoque=await api('estoque','entrar',{...v,modalidade:'Consignação',cliente:dono.id,
    repasse:4900000,comissao:300000,contrato:'Termo inicial H02',prazo:'2035-10-01'});
  const ciclo=estoque.veiculos.find(x=>x.placa===v.placa)!.id;
  expect((await api('anuncios','listar')).veiculos).toContainEqual(expect.objectContaining({id:ciclo}));
  await p.goto('/conta#negociacoes');
  await botao(p,'Consignações').click();
  await expect(area(p)).toContainText(dono.nome);
  await expect(area(p)).toContainText('Termo inicial H02');
  await largura(p);
  await botao(p,'Vender '+v.placa).click();
  await botao(p,'Venda').click();
  await seletor(p,'Cliente').selectOption(dono.id);
  await avancar(p);
  await expect(seletor(p,'Veículo de saída')).toHaveValue(ciclo);
  await avancar(p);
  await expect(area(p).getByRole('alert')).toContainText(/proprietário/i);
  await botao(p,'Voltar').click();
  await seletor(p,'Cliente').selectOption(comprador.id);
  await avancar(p);
  await avancar(p);
  await campo(p,'Desconto').fill('3000,01');
  await avancar(p);
  await expect(area(p).getByRole('alert')).toContainText(/repasse/i);
  await campo(p,'Desconto').fill('0');
  await avancar(p);
  await seletor(p,'Forma 1').selectOption('PIX');
  await avancar(p);
  await avancar(p);
  const total=campo(p,'Composição do valor');
  await expect(total).toContainText(/Repasse.*49\.000,00/i);
  await expect(total).toContainText(/Margem antes de despesas.*3\.000,00/i);
  const criada=await enviar(p,'criar','Enviar para aprovação');
  const venda=criada.negociacoes.find(x=>x.ciclo===ciclo)!;
  await botao(p,'Aprovar').click();
  await enviar(p,'aprovar','Confirmar aprovação');
  await botao(p,'Finalizar negociação').click();
  await expect(area(p).getByRole('dialog')).toContainText(/repasse.*49\.000,00/i);
  const final=await enviar(p,'finalizar','Confirmar finalização');
  expect(final.negociacoes.find(x=>x.id===venda.id)).toMatchObject({estado:'Finalizada',total:5200000,repasse:4900000,margem:300000});
  const titulos=area(p).getByRole('list',{name:'Títulos da negociação'}).getByRole('listitem');
  const repasse=titulos.filter({hasText:'Repasse'});
  await expect(titulos).toHaveCount(2);
  await expect(repasse).toHaveCount(1);
  await expect(repasse).toContainText('Pagar');
  await expect(repasse).toContainText('49.000,00');
  await expect(repasse).toContainText('Pendente');
  await expect(titulos.filter({hasText:'Receber'})).toContainText('52.000,00');
  await largura(p);
  await p.screenshot({path:info.outputPath('venda-consignada.png'),fullPage:true});
  await botao(p,'Reverter negociação').click();
  const confirmar=botao(p,'Confirmar reversão');
  await expect(confirmar).toBeDisabled();
  await campo(p,'Motivo da reversão').fill('Condições da negociação alteradas');
  await expect(confirmar).toBeDisabled();
  await area(p).getByRole('checkbox',{name:/Conferi os estornos/}).check();
  const revertida=await enviar(p,'reverter','Confirmar reversão');
  expect(revertida.negociacoes.find(x=>x.id===venda.id)?.estado).toBe('Revertida');
  await expect(area(p)).toContainText('Condições da negociação alteradas');
  await expect(area(p)).toContainText('Repasse cancelado');
  await expect(repasse).toContainText('Cancelado');
  await expect(titulos.filter({hasText:'Pendente'})).toHaveCount(0);
  await expect(botao(p,'Reverter negociação')).toHaveCount(0);
  expect((await patio()).veiculos.some(x=>x.id===ciclo)).toBe(true);
  await botao(p,'Voltar à lista').click();
  await campo(p,'Buscar negociação').fill(v.placa);
  await seletor(p,'Filtrar situação').selectOption('Revertida');
  await seletor(p,'Filtrar por criador').selectOption(venda.historico[0].autor);
  await campo(p,'Criada até').fill('2020-01-01');
  await expect(botao(p,'Abrir negociação '+venda.numero)).toHaveCount(0);
  await campo(p,'Criada até').fill(hoje());
  await campo(p,'Criada de').fill(hoje());
  await expect(botao(p,'Abrir negociação '+venda.numero)).toBeVisible();
  await largura(p);
  await botao(p,'Consignações').click();
  await botao(p,'Devolver '+v.placa).click();
  await expect(botao(p,'Confirmar devolução')).toBeDisabled();
  await campo(p,'Referência do termo').fill('DEV-H02-'+n);
  await campo(p,'Motivo da devolução').fill('Retirada pelo proprietário');
  const devolvida=await enviar(p,'devolver','Confirmar devolução');
  expect(devolvida.devolucoes?.filter(x=>x.ciclo===ciclo)).toHaveLength(1);
  expect((await patio()).veiculos.some(x=>x.id===ciclo)).toBe(false);
  await expect(area(p)).toContainText('DEV-H02-'+n);
  await expect(area(p)).toContainText('Retirada pelo proprietário');
  await expect(botao(p,'Devolver '+v.placa)).toHaveCount(0);
  await p.goto('/conta#anuncios');
  await p.getByLabel('Buscar anúncio').fill(v.placa);
  await expect(p.getByText(/Nenhum veículo corresponde aos filtros|Cadastre um veículo no estoque para preparar/)).toBeVisible();
  await expect(p.getByRole('button',{name:'Abrir anúncio '+v.placa,exact:true})).toHaveCount(0);
  expect((await api('anuncios','listar')).veiculos).not.toContainEqual(expect.objectContaining({id:ciclo}));
  await expect(p.getByRole('button',{name:'Simular venda'})).toHaveCount(0);
  await largura(p);
});

test('F7-H02 · alteração posterior do veículo impede a reversão e conserva a compra',async({page:p},info)=>{
  const n=51+['desktop','tablet','celular'].indexOf(info.project.name);
  const {cliente,api,negociar,patio}=await preparar(p);
  const pessoa=await cliente(n),chave=randomUUID();
  const criacao=await negociar('criar',{tipo:'Compra',chave,cliente:pessoa.id,entrada:{...dados(n),modalidade:'Compra',compra:4900000},
    desconto:0,servicos:0,pagamentos:[{forma:'PIX',valor:4900000,vencimento:hoje()}]});
  const item=criacao.negociacoes.find(x=>x.chave===chave)!;
  const aprovada=await negociar('aprovar',{id:item.id,versao:item.versao});
  const fim=await negociar('finalizar',{id:item.id,versao:aprovada.negociacoes.find(x=>x.id===item.id)!.versao});
  const entrada=fim.negociacoes.find(x=>x.id===item.id)!.cicloEntrada;
  const atual=(await patio()).veiculos.find(x=>x.id===entrada)!;
  await api('estoque','ficha',{id:atual.id,versao:atual.versao,tags:['Revisão'],fotos:[],opcionais:'Alarme'});
  await p.goto('/conta#negociacoes');
  await botao(p,'Abrir negociação '+item.numero).click();
  await botao(p,'Reverter negociação').click();
  await campo(p,'Motivo da reversão').fill('Verificar dependências');
  await area(p).getByRole('checkbox',{name:/Conferi os estornos/}).check();
  await botao(p,'Confirmar reversão').click();
  await expect(area(p).getByRole('dialog').getByRole('alert')).toContainText(/veículo|dependência|estoque|alterações/i);
  await botao(p,'Voltar').click();
  expect((await negociar('listar')).negociacoes.find(x=>x.id===item.id)?.estado).toBe('Finalizada');
  expect((await patio()).veiculos.find(x=>x.id===entrada)?.opcionais).toBe('Alarme');
});
