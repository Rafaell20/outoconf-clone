import {simularPortais} from './portais.ts';
import {portais,type Portal} from '../../apps/painel/lib/anuncios.ts';

type Publicacao={conta:string;id:string;ciclo:string;versao:number;preco:number};
type Interesse={conta:string;externo:string;ciclo:string;contato:string};
type Operacao='publicar'|'atualizar'|'preco'|'destacar'|'retirar';
type Resultado='ok'|'foto'|'incerto';
type ResultadoOferta={estado:'publicado'|'retirado'|'ausente';destaque:boolean;versao:number;preco?:number};
export interface AdaptadorAnuncio{
  autenticar(conta:string,ativa:boolean):boolean;
  mapearMarcaModeloVersao(marca:string,modelo:string,versao:string):string;
  publicar(p:Publicacao):Promise<void>;
  atualizar(p:Publicacao):Promise<void>;
  atualizarPreco(p:Publicacao):Promise<void>;
  remover(p:Publicacao):Promise<void>;
  destacar(p:Publicacao):Promise<void>;
  status(conta:string,ciclo:string):ResultadoOferta;
  receberWebhook(i:Interesse):'na fila'|'reentrega';
  mapearErro(codigo:string):string;
}

export function simularRetorno(resultado:unknown):Resultado{
  if(resultado===undefined||resultado==='ok')return 'ok';
  if(resultado==='foto'||resultado==='incerto')return resultado;
  throw Error('Retorno desconhecido.');
}

// Um adaptador por portal e revenda. O simulador de contrato nunca chama um servidor externo.
export function adaptadorPortal(portal:Portal,loja:string,contas:string[]):AdaptadorAnuncio{
  if(portal==='Site'||!portais.some(p=>p===portal)||!loja||!contas.length)throw Error('Destino indisponível.');
  const canal=simularPortais(loja,contas);
  const ofertas=new Map<string,ResultadoOferta>();
  const pedidos=new Map<string,string>();
  const chave=(conta:string,ciclo:string)=>JSON.stringify([conta,ciclo]);
  const status=(conta:string,ciclo:string)=>({estado:canal.estado(conta,ciclo),destaque:false,versao:0,...ofertas.get(chave(conta,ciclo))});
  async function enviar(tipo:Operacao,p:Publicacao){
    const corpo=JSON.stringify([tipo,p.conta,p.ciclo,p.versao,p.preco]);
    if(pedidos.has(p.id)){
      if(pedidos.get(p.id)!==corpo)throw Error('Identificador usado por outra operação.');
      return;
    }
    const anterior=status(p.conta,p.ciclo);
    if(p.versao===anterior.versao)throw Error('Versão já usada.');
    if(!['publicar','retirar'].includes(tipo)&&anterior.estado!=='publicado')throw Error('Publique o veículo antes de alterar.');
    const retirar=tipo==='retirar';
    await canal.enviar({revenda:loja,destino:p.conta,id:p.id,dados:{ciclo:p.ciclo,versao:p.versao,
      acao:retirar?'retirar':'publicar',preco:p.preco}});
    pedidos.set(p.id,corpo);
    if(p.versao>status(p.conta,p.ciclo).versao)ofertas.set(chave(p.conta,p.ciclo),{
      versao:p.versao,estado:canal.estado(p.conta,p.ciclo),preco:p.preco,destaque:!retirar&&(tipo==='destacar'||anterior.destaque)
    });
  }
  return {
    autenticar(conta,ativa){if(!contas.includes(conta))throw Error('Conta ausente.');canal.disponibilidade(conta,ativa);return ativa;},
    mapearMarcaModeloVersao(marca,modelo,versao){
      if(!marca.trim()||!modelo.trim()||(portal==='Mobiauto'&&!versao.trim()))throw Error('Confira a versão no portal.');
      return [portal,marca.trim(),modelo.trim(),versao.trim()].filter(Boolean).join(' · ');
    },
    publicar:p=>enviar('publicar',p),atualizar:p=>enviar('atualizar',p),atualizarPreco:p=>enviar('preco',p),
    destacar:p=>enviar('destacar',p),remover:p=>enviar('retirar',p),status,
    receberWebhook(i){
      if(status(i.conta,i.ciclo).estado!=='publicado')throw Error('Anúncio inativo.');
      return canal.receber(loja,i);
    },
    mapearErro(codigo){
      if(codigo==='foto')return 'Revise a foto recusada por '+portal+'.';
      if(codigo==='incerto')return 'Confira a resposta de '+portal+' antes de repetir.';
      return 'Confira a conexão com '+portal+'.';
    }
  };
}
