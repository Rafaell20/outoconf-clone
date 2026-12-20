import type {Veiculo,Oferta} from './anuncios.ts';

export function resumoOfertas(veiculos:Veiculo[]){
  const lista=veiculos.flatMap(v=>v.ofertas.map(o=>({ciclo:v.id,o})));
  const erros=lista.filter(({o})=>o.estado==='Com erro');
  return {erros:erros.length,veiculos:new Set(erros.map(x=>x.ciclo)).size,contas:new Set(erros.map(x=>x.o.conta)).size,
    publicadas:lista.filter(x=>x.o.estado==='Publicado').length,fila:lista.filter(x=>x.o.pendente).length,
    desatualizadas:lista.filter(x=>x.o.estado==='Desatualizado').length,
    semAnuncio:veiculos.filter(v=>!v.ofertas.some(o=>o.ativa)).length,
    inativas:lista.filter(x=>x.o.estado==='Não publicado').length};
}
export function corresponde(o:Oferta,conta:string,estado:string){
  return (!conta||o.conta===conta)&&(!estado||estado===o.estado||(estado==='Na fila'&&o.pendente));
}
export function selecionados(veiculos:Veiculo[],busca:string,conta:string,estado:string){
  const termo=busca.trim().toLocaleLowerCase('pt-BR');
  return veiculos.filter(v=>[v.placa,v.modelo,v.marca,v.versaoModelo].join(' ').toLocaleLowerCase('pt-BR').includes(termo)
    &&(estado==='Sem anúncio'?!v.ofertas.some(o=>o.ativa&&(!conta||o.conta===conta)):
      v.ofertas.some(o=>corresponde(o,conta,estado))));
}
