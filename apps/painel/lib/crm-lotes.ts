import type {Lead} from './crm.ts';
import {dataAgenda} from './crm-agenda.ts';

export type Filtros={quadro:string;status:string;busca?:string;responsavel?:string;origem?:string;
  tag?:string;tipo?:string;de?:string;ate?:string};
export type Destino={tipo:'Transferir'|'Status';quadro?:string;responsavel?:string|null;pendente?:boolean;
  status?:string;motivo?:string;vendedor?:string;negociacao?:string;tipoNegociacao?:string};
export type Lote={id:string;criado:string;autor:string;estado:'Pendente'|'Processado'|'Revertido';
  filtros:Filtros;destino:Destino;total:number;processados:number;revertidos:number;
  conflitos:{numero:number;fase:string}[];processado?:string;revertido?:string;executor?:string;reversor?:string};
export type Regras={resgate:boolean;dias:number;atraso:number;motivos:string[];prospeccao:boolean;meses:number;
  aniversario:boolean;compra:boolean;financiamento:boolean;posVenda:boolean;canal:string;inatividade:number;
  minutos:number;aceite:boolean;ultima?:{quando:string;criados:number;mensagens:number}};
export const regrasIniciais:Regras={resgate:false,dias:3,atraso:0,motivos:[],prospeccao:false,meses:1,
  aniversario:false,compra:false,financiamento:false,posVenda:false,canal:'WhatsApp',inatividade:30,minutos:15,aceite:false};

function atende(l:Lead,f:Filtros){
  if(l.quadro!==f.quadro||f.status!=='Todos'&&l.status!==f.status)return false;
  if(f.responsavel&&(l.responsavel??'fila')!==f.responsavel||f.origem&&l.origem!==f.origem)return false;
  if(f.tag&&!l.tags.includes(f.tag)||f.tipo&&f.tipo!==(l.resgate_de?'Resgate':'Novo'))return false;
  if(f.de&&dataAgenda(l.criado)<f.de||f.ate&&dataAgenda(l.criado)>f.ate)return false;
  const termo=f.busca?.trim().toLowerCase();
  return !termo||[l.nome,l.telefone,l.email,l.placa].some(x=>x?.toLowerCase().includes(termo));
}

function elegivel(l:Lead,d:Destino){
  if(l.status==='Arquivado'||l.aceite==='pendente')return false;
  const final=['Sucesso','Insucesso','Descartado'].includes(l.status);
  if(d.tipo==='Transferir')return !final&&(l.quadro!==d.quadro||l.responsavel!==d.responsavel||
    d.pendente&&l.status!=='Pendente');
  if(d.status==='Arquivado')return true;
  if(final||d.status===l.status)return false;
  if(d.status==='Descartado'||d.status==='Em atendimento')return l.status==='Pendente';
  if(d.status==='Sucesso')return ['Em atendimento','Recontato','Proposta','Visita'].includes(l.status);
  return d.status==='Insucesso'||d.status==='Pendente';
}

export function previaLote(leads:Lead[],filtros:Filtros,destino:Destino){
  const filtrados=leads.filter(l=>atende(l,filtros));
  const elegiveis=filtrados.filter(l=>elegivel(l,destino)).sort((a,b)=>a.numero-b.numero);
  return {filtrados:filtrados.length,elegiveis:elegiveis.length,
    itens:elegiveis.slice(0,100).map(({id,versao})=>({id,versao}))};
}
