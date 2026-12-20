import type {Lead} from './crm.ts';

export const motivosInsucesso=[
  'Desistiu','Está pensando','Apenas pesquisando','Não gostou da avaliação','Não respondeu',
  'Não veio até a loja','Negociou em outra loja','Crédito não aprovado','Dados incorretos','Outro',
  'Proposta incompatível com mercado','Sem veículo de interesse em estoque','Veículo de interesse vendido'
];
export const tiposProposta=['Venda','Troca','Consignação','Compra','Financiamento'];
export const pagamentos=['À vista','Financiado','Carta de crédito'];

export function vigente(l:Lead){
  return !!l.agenda&&!l.agenda.encerrada&&!l.agenda.confirmada&&['Recontato','Agendado'].includes(l.status);
}
export function lembretes(leads:Lead[],agora:string){
  const limite=Date.parse(agora);
  return leads.filter(l=>vigente(l)&&Date.parse(l.agenda!.quando)<=limite);
}
const fuso='America/Sao_Paulo';
const calendario=new Intl.DateTimeFormat('sv-SE',{timeZone:fuso});
const horario=new Intl.DateTimeFormat('pt-BR',{timeZone:fuso,hour:'2-digit',minute:'2-digit'});
export const dataAgenda=(iso:string)=>calendario.format(new Date(iso));
export const horaAgenda=(iso:string)=>horario.format(new Date(iso));
export const diaBR=(data:string)=>data.split('-').reverse().join('/');
export const instante=(iso:string)=>diaBR(dataAgenda(iso))+' · '+horaAgenda(iso);
export function deslocar(dia:string,quantidade:number){
  const d=new Date(dia+'T12:00Z');
  d.setUTCDate(d.getUTCDate()+quantidade);
  return d.toISOString().slice(0,10);
}
export function intervaloAgenda(dia:string,semana:boolean){
  const posicao=(new Date(dia+'T12:00Z').getUTCDay()+6)%7;
  const inicio=semana?deslocar(dia,-posicao):dia;
  return Array.from({length:semana?7:1},(_,i)=>deslocar(inicio,i));
}
