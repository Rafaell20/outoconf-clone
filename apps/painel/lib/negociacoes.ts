import type {EntradaVeiculo} from './estoque.ts';

export const formasPagamento=['PIX','Dinheiro','TED','Boleto','Cartão de crédito','Cartão de débito',
  'Cheque','Duplicata','Nota promissória'] as const;
export type TipoNegociacao='Compra'|'Venda'|'Troca';
export type EstadoNegociacao='Em aprovação'|'Aprovada'|'Cancelada'|'Finalizada';
export type Pagamento={forma:typeof formasPagamento[number];valor:number;vencimento:string};
export type CriarNegociacao={
  chave:string;tipo:TipoNegociacao;cliente:string;ciclo?:string;versaoEstoque?:number;
  entrada?:EntradaVeiculo;lead?:string;desconto:number;servicos:number;descricaoServicos?:string;
  pagamentos:Pagamento[];entrega?:string;observacao?:string;
};
export type Negociacao=CriarNegociacao&{
  id:string;numero:number;versao:number;estado:EstadoNegociacao;clienteNome:string;
  placa?:string;modelo?:string;preco:number;total:number;cicloEntrada?:string;
  historico:{estado:EstadoNegociacao;autor:string;quando:string;motivo?:string}[];
};
export type PainelNegociacoes={
  clientes:{id:string;nome:string}[];
  veiculos:{id:string;placa:string;modelo:string;marca:string;venda:number;versao:number}[];
  leads:{id:string;nome:string;cliente?:string;ciclo?:string}[];
  negociacoes:Negociacao[];
};
export type InicioNegociacao={ciclo?:string;lead?:string};
export type PedirNegociacoes=(acao:string,dados?:Record<string,unknown>)=>Promise<PainelNegociacoes>;
