import {dataValida,hoje,moeda} from '../../lib/custos';
import {erroEntrada} from '../../lib/entrada';
import type {EntradaVeiculo} from '../../lib/estoque';
import {lerValor} from '../../lib/financeiro-veiculo';
import {formasPagamento,type InicioNegociacao,type PainelNegociacoes,type CriarNegociacao,type Pagamento} from '../../lib/negociacoes';

export type Painel=PainelNegociacoes;
export type Negociacao=Painel['negociacoes'][number];
export type Inicio=InicioNegociacao;
export const tipos=['Venda','Troca','Compra'] as const;
export type Tipo=typeof tipos[number];
export const formas:readonly string[]=formasPagamento;
export const estados=['Em aprovação','Aprovada','Finalizada','Cancelada','Revertida'] as const;
export const dataHora=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
const dataLocal=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'});
export const diaLocal=(quando:string)=>dataLocal.format(new Date(quando));
export const normalizar=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
export const dia=(d:string)=>d.slice(0,10).split('-').reverse().join('/');
export const numero=(n:number)=>'#'+String(n).padStart(4,'0');
export const tituloSaida=(v:Painel['veiculos'][number])=>[v.placa||'Sem placa',v.marca,v.modelo].join(' · ');
export const parcelas=(n:number)=>n===1?'1 parcela':n+' parcelas';
const reais=new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
export const emReais=(n:number)=>reais.format(n/100);
export const parcela=(valor='')=>({chave:crypto.randomUUID(),forma:'',valor,vencimento:hoje()});
const etapas=['Tipo','Cliente','Veículos','Valores','Pagamento','Entrega','Resumo'] as const;
export type Etapa=typeof etapas[number];
export const etapasDe=(tipo:Tipo)=>etapas.filter(etapa=>etapa!=='Valores'||tipo!=='Compra');

export function novo(p:Painel,inicio?:Inicio){
  const lead=p.leads.find(l=>l.id===inicio?.lead);
  const ciclo=inicio?.ciclo||lead?.ciclo||'';
  const veiculo=p.veiculos.find(v=>v.id===ciclo);
  return {
    chave:crypto.randomUUID(),tipo:'Venda' as Tipo,lead:inicio?.lead||'',cliente:lead?.cliente||'',
    ciclo,versaoEstoque:veiculo?.versao,desconto:'',servicos:'',descricaoServicos:'',
    pagamentos:[parcela()],entrega:'',observacao:'',
    entrada:{
      chave:crypto.randomUUID(),tipo:'Carro' as EntradaVeiculo['tipo'],placa:'',chassi:'',anoFabricacao:'',
      anoModelo:'',marca:'',modelo:'',versaoModelo:'',cor:'',serie:'',motor:'',opcionais:'',km:'',
      canal:'Showroom' as EntradaVeiculo['canal'],zeroKm:false,autopropelido:false,
      tracao:'',cabine:'',compra:'',venda:'',
    },
  };
}
export type Rascunho=ReturnType<typeof novo>;

export function veiculoEntrada(d:Rascunho):EntradaVeiculo|undefined{
  if(d.tipo==='Venda')return;
  const {tracao,cabine,km,compra,venda,...v}=d.entrada;
  return {...v,modalidade:d.tipo,semFipe:true,km:/^\d+$/.test(km)?Number(km):NaN,
    placa:v.placa.trim().toUpperCase().replace('-',''),chassi:v.chassi.trim().toUpperCase(),
    marca:v.marca.trim(),modelo:v.modelo.trim(),versaoModelo:v.versaoModelo.trim(),cor:v.cor.trim(),
    serie:v.autopropelido?v.serie.trim():'',motor:v.autopropelido?v.motor.trim():'',
    compra:lerValor(compra)??NaN,venda:lerValor(venda)??NaN,
    ...(d.tipo==='Troca'?{cliente:d.cliente}:{}),
    detalhes:v.tipo==='Caminhão'?{tracao:tracao.trim(),cabine:cabine.trim()}:{}};
}

export function calcular(d:Rascunho,p:Painel){
  const compra=d.tipo==='Compra';
  const entrada=veiculoEntrada(d);
  const saida=compra?undefined:p.veiculos.find(v=>v.id===d.ciclo&&(!v.consignado||d.tipo==='Venda'));
  const cliente=p.clientes.find(c=>c.id===d.cliente);
  const lead=compra?undefined:p.leads.find(l=>l.id===d.lead);
  const preco=compra?(entrada?.compra||0):saida?.venda??0;
  const desconto=compra?0:lerValor(d.desconto)||0;
  const servicos=compra?0:lerValor(d.servicos)||0;
  const troca=d.tipo==='Troca'?entrada?.compra||0:0;
  const total=preco-desconto+servicos-troca;
  const pagamentos=total===0?[]:d.pagamentos.map(l=>({forma:l.forma,valor:lerValor(l.valor)||0,vencimento:l.vencimento}));
  const saldo=total-pagamentos.reduce((s,l)=>s+l.valor,0);
  return {cliente,lead,entrada,saida,preco,desconto,servicos,troca,total,pagamentos,saldo};
}
export type Calculo=ReturnType<typeof calcular>;

export function erroEtapa(etapa:Etapa,d:Rascunho,c:Calculo){
  switch(etapa){
    case 'Cliente':
      if(!c.cliente)return 'Selecione um cliente ativo da loja.';
      if(d.tipo!=='Compra'&&d.lead&&!c.lead)return 'O atendimento não está disponível. Escolha outro ou remova o vínculo.';
      if(c.lead?.cliente&&c.lead.cliente!==d.cliente)return 'O cliente deve ser o mesmo do atendimento.';
      break;
    case 'Veículos': {
      if(d.tipo!=='Compra'){
        if(!c.saida)return 'Escolha um veículo disponível para saída.';
        if(c.lead?.ciclo&&d.ciclo!==c.lead.ciclo)return 'Use o veículo do atendimento ou remova o vínculo na etapa Cliente.';
        if(c.saida.versao!==d.versaoEstoque)return 'O estoque mudou. Confira o veículo e confirme os dados atuais.';
        if(c.saida.consignado){
          if(c.saida.proprietarioId===d.cliente)return 'O comprador deve ser diferente do proprietário do consignado. Volte e selecione outro cliente.';
          if(!c.saida.repasse||c.preco<c.saida.repasse)return 'Confira o repasse e o preço de venda no estoque antes de continuar.';
        }
      }
      if(c.entrada){
        const erro=erroEntrada(c.entrada,'entrar');
        if(erro)return erro.motivo;
        if(!c.entrada.compra)return 'Informe um valor de compra maior que zero.';
        if(c.saida?.placa&&c.entrada.placa===c.saida.placa)return 'A placa de entrada deve ser diferente da placa de saída.';
      }
      break;
    }
    case 'Valores':
      if(d.desconto&&lerValor(d.desconto)===null)return 'Revise o valor do desconto.';
      if(c.desconto>c.preco)return 'O desconto não pode superar o preço de venda.';
      if(c.saida?.consignado&&c.preco-c.desconto<(c.saida.repasse??0))return 'O preço após o desconto precisa cobrir o repasse ao proprietário.';
      if(d.servicos&&lerValor(d.servicos)===null)return 'Revise o valor dos serviços.';
      if(c.servicos&&!d.descricaoServicos.trim())return 'Descreva os serviços adicionais.';
      if(c.total<0)return 'A avaliação da troca supera o valor a receber. Revise os valores.';
      if(c.total>99999999999)return 'O total ultrapassa o limite permitido. Revise os valores.';
      break;
    case 'Pagamento':
      for(const [i,l] of c.pagamentos.entries()){
        if(!formas.includes(l.forma))return 'Escolha a forma de pagamento da parcela '+(i+1)+'.';
        if(!l.valor)return 'Informe um valor positivo para a parcela '+(i+1)+'.';
        if(!dataValida(l.vencimento))return 'Confira a data de vencimento da parcela '+(i+1)+'.';
      }
      if(c.saldo!==0)return (c.saldo>0?'Falta distribuir ':'Os pagamentos excedem o total em ')+moeda(Math.abs(c.saldo))+'.';
      break;
    case 'Entrega':
      if(d.entrega&&!dataValida(d.entrega))return 'Confira a data de entrega.';
  }
  return '';
}

export function pedido(d:Rascunho,c:Calculo):CriarNegociacao{
  return {
    chave:d.chave,tipo:d.tipo,cliente:d.cliente,
    ...(c.saida?{ciclo:c.saida.id,versaoEstoque:d.versaoEstoque}:{}),
    ...(c.entrada?{entrada:c.entrada}:{}),...(c.lead?{lead:c.lead.id}:{}),
    desconto:c.desconto,servicos:c.servicos,
    ...(c.servicos?{descricaoServicos:d.descricaoServicos.trim()}:{}),
    pagamentos:c.pagamentos as Pagamento[],...(d.entrega?{entrega:d.entrega}:{}),
    ...(d.observacao.trim()?{observacao:d.observacao.trim()}:{}),
  };
}
