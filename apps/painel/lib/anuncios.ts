import type {VeiculoEstoque} from './estoque.ts';

export type PedirMidia=(acao:'midiaAnuncio',dados:{id:string})=>Promise<{
  veiculos:Pick<VeiculoEstoque,'id'|'versao'|'fotos'>[]
}>;
export const portais=['Webmotors','OLX','Mobiauto','Na Pista'] as const;
export type Portal=typeof portais[number]|'Site';
export type Conta={id:string;portal:Portal;nome:string;ativa:boolean;publicar:boolean;receber:boolean;
  quadro:string;showroom:boolean;minimo:number;contato:boolean};
export type Config={automatico:boolean;pausada:boolean;intervalo:number;modelo:string;telefone:string};
export type RegraConta={conta:string;preco:number|null;versao:string;plano:string;destaque:boolean;opcionais:string};
export type Edicao={acessorios:string[];tags:string[];site:'Alta'|'Normal'|'Não publicar';garantia:string;
  precoSite:number|null;promocao:number|null;personalizar:boolean;precoPortais:number|null;
  descricao:string;semContato:string;manual:boolean;revisado:boolean;regras:RegraConta[]};
export const edicaoInicial:Edicao={acessorios:[],tags:[],site:'Normal',garantia:'',precoSite:null,promocao:null,
  personalizar:false,precoPortais:null,descricao:'',semContato:'',manual:false,revisado:false,regras:[]};
export type Registro={quando:string;evento:string;versao:number};
export type Oferta={conta:string;estado:'Não publicado'|'Publicado'|'Na fila'|'Desatualizado'|'Com erro';
  versao:number;externo:string|null;ativa:boolean;pendente:boolean;incerta:boolean;acao:string;erro:string;
  preco:number;precoPublicado:number|null;descricao:string;destaque:boolean;logs:Registro[]};
export type Veiculo={id:string;placa:string;marca:string;modelo:string;versaoModelo:string;anoModelo:string;
  cor:string;canal:string;km:number;venda:number;opcionais:string;totalFotos:number;bloqueado:boolean;
  vendido:boolean;apto:boolean;pendencias:string[];versao:number;versaoEstoque:number;edicao:Edicao;ofertas:Oferta[]};
export type PainelAnuncios={loja:string;agora:string;config:Config;contas:Conta[];veiculos:Veiculo[]};
export type PedirAnuncios=(acao:string,dados?:Record<string,unknown>)=>Promise<PainelAnuncios>;
export type Operar=(acao:string,dados?:Record<string,unknown>)=>Promise<boolean>;
export type PropsAnuncios={painel:PainelAnuncios;operar:Operar;ocupado:boolean};
