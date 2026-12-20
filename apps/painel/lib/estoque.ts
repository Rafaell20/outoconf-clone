export type EntradaVeiculo = {
  chave:string; modalidade:'Compra'|'Troca'|'Consignação'; tipo:'Carro'|'Moto'|'Caminhão';
  placa:string; chassi:string; km:number; anoModelo:string; anoFabricacao:string;
  marca:string; modelo:string; versaoModelo:string; cor:string; compra?:number; venda:number;
  cliente?:string; repasse?:number; comissao?:number; prazo?:string; contrato?:string;
  canal:'Showroom'|'Atacado'; semFipe:boolean; zeroKm:boolean;
  autopropelido:boolean; serie:string; motor:string; opcionais:string; detalhes: Record<string,string>;
};
export type VeiculoEstoque = Omit<EntradaVeiculo,'chave'> & {
  id:string; versao:number; tags:string[]; fotos:string[]; totalFotos?:number;
  clienteNome?:string; motivoBloqueio?:string;
  criado:string; bloqueado:boolean; origem:'Manual'|'Importação';
};
export type PainelEstoque = {
  veiculos:VeiculoEstoque[]; filtros:Record<string,string>;
  clientes?:{id:string;nome:string}[];
  gestor:boolean; exportar:boolean; verCompra:boolean;
};
export type PedirEstoque = (acao:string,dados?:Record<string,unknown>)=>Promise<PainelEstoque>;
export type PedirFinanceiro = <T>(acao:string,dados?:Record<string,unknown>)=>Promise<T>;
