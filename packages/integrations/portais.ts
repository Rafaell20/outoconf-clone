import type {Parceiro} from './entregas.ts';

// Contrato em memória para validar respostas de parceiros antes de habilitar qualquer envio.
type Interesse={conta:string;externo:string;ciclo:string;contato:string};
type Estado='publicado'|'retirado';
type Portal=Parceiro & {
  disponibilidade(conta:string,ativa:boolean):void;
  estado(conta:string,ciclo:string):Estado|'ausente';
  receber(loja:string,interesse:Interesse):'na fila'|'reentrega';
  pendentes():number;
};
export function simularPortais(revenda:string,contas:string[]):Portal{
  const ativas=new Map(contas.map(c=>[c,true]));
  const aceites=new Map<string,string>();
  const anuncios=new Map<string,{versao:number;estado:Estado;preco?:number}>();
  const fila=new Map<string,string>();
  const chave=(a:string,b:string)=>JSON.stringify([a,b]);
  function conferir(loja:string,conta:string){
    if(revenda!==loja||!ativas.has(conta))throw Error('Conta fora da loja.');
    if(!ativas.get(conta))throw Error('Canal indisponível.');
  }
  return {
    disponibilidade(conta,ativa){
      if(!ativas.has(conta))throw Error('Conta fora da loja.');
      ativas.set(conta,ativa);
    },
    async consultar(loja,id){
      if(loja!==revenda)throw Error('Outra loja.');
      return aceites.has(id);
    },
    async enviar({revenda:loja,id,destino,dados}){
      conferir(loja,destino);
      const {acao,ciclo,versao,preco}=dados;
      if(!id||typeof ciclo!=='string'||!ciclo||typeof versao!=='number'||!Number.isSafeInteger(versao)||versao<=0||
        (acao!=='publicar'&&acao!=='retirar')||(acao==='publicar'&&(typeof preco!=='number'||!Number.isSafeInteger(preco)||preco<=0)))
        throw Error('Revise a oferta simulada.');
      const corpo=JSON.stringify([destino,ciclo,acao,versao,preco]);
      if(aceites.has(id)){
        if(aceites.get(id)!==corpo)throw Error('Reentrega divergente.');
        return;
      }
      const k=chave(destino,ciclo);
      const anterior=anuncios.get(k);
      const evento=acao==='retirar'?{versao,estado:'retirado' as const}:{versao,estado:'publicado' as const,preco:preco as number};
      if(anterior?.versao===versao&&(anterior.estado!==evento.estado||anterior.preco!==evento.preco))
        throw Error('Versão divergente.');
      if(!anterior||versao>anterior.versao)anuncios.set(k,evento);
      aceites.set(id,corpo);
    },
    estado(conta,ciclo){return anuncios.get(chave(conta,ciclo))?.estado??'ausente'},
    receber(loja,{conta,ciclo,externo,contato}){
      conferir(loja,conta);
      if(!externo||!contato||!anuncios.has(chave(conta,ciclo)))throw Error('Interesse sem origem conhecida.');
      const k=chave(conta,externo),conteudo=chave(contato,ciclo);
      if(fila.has(k)){
        if(fila.get(k)!==conteudo)throw Error('Reentrega divergente.');
        return 'reentrega';
      }
      fila.set(k,conteudo);
      return 'na fila';
    },
    pendentes(){return fila.size},
  };
}
