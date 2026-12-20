export type Modelo={
  id:string;grupo:string;versao:number;titulo:string;texto:string;quando:string;autor:string;
};
export type Signatario={nome:string;email:string;papel:string;assinadoEm?:string};
export type Documento={
  id:string;modelo:string;grupo:string;versaoModelo:number;versao:number;titulo:string;
  conteudo:string;numero:number;tipo:string;loja:string;cliente:string;placa:string;
  total:number;quando:string;autor:string;
  estado:'Rascunho'|'Pendente'|'Cancelado'|'Recusado'|'Assinado';
  signatarios:Signatario[];prazo?:string;motivo?:string;concluidoEm?:string;
};
export type PainelDocumentos={simulacao:boolean;modelos:Modelo[];documentos:Documento[]};
export type PedirDocumentos=(acao:string,dados:Record<string,unknown>)=>Promise<PainelDocumentos>;
