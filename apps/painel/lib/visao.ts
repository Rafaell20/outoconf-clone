import { resumo, type Categoria, type Custo } from './custos.ts';

export function deslocarMes(mes:string, deslocamento:number) {
  const [ano,numero]=mes.split('-').map(Number);
  return new Date(Date.UTC(ano,numero-1+deslocamento,1)).toISOString().slice(0,7);
}

export function comparacao(atual:number, anterior:number) {
  if (!anterior) return null;
  const percentual=(atual-anterior)*100/anterior;
  return percentual.toLocaleString('pt-BR',{maximumFractionDigits:1,signDisplay:'exceptZero'})+'%';
}

export const vencido = (item:Custo, hoje:string) => !item.pagamento && item.vencimento<hoje;
export const dataBR = (iso:string) => iso.split('-').reverse().join('/');
export const nomeMes = (mes:string) => new Date(mes+'-01T12:00:00Z')
  .toLocaleDateString('pt-BR',{month:'long',year:'numeric',timeZone:'America/Sao_Paulo'});

export function pendencias(itens:Custo[], hoje:string) {
  return itens.filter(i=>!i.pagamento)
    .sort((a,b)=>a.vencimento.localeCompare(b.vencimento) || a.descricao.localeCompare(b.descricao,'pt-BR'))
    .map(item=>({item,prazo:item.vencimento<hoje?'vencido':item.vencimento===hoje?'hoje':'futuro'} as const));
}

export function visaoMensal(itens:Custo[], mes:string, hoje:string) {
  const atuais=itens.filter(i=>i.competencia===mes);
  const porCategoria=new Map<Categoria,number>();
  const meses=new Map<string,number>();
  for(const i of itens) meses.set(i.competencia,(meses.get(i.competencia)??0)+i.valor);
  for(const i of atuais) porCategoria.set(i.categoria,(porCategoria.get(i.categoria)??0)+i.valor);
  const serie=Array.from({length:6},(_,i)=>{
    const id=deslocarMes(mes,i-5);
    return {mes:id,valor:meses.get(id)??0};
  });
  const grupos=Array.from(porCategoria,([categoria,valor])=>({categoria,valor})).sort((a,b)=>b.valor-a.valor);
  const atrasados=atuais.filter(i=>vencido(i,hoje));
  const pagos=atuais.filter(i=>i.pagamento).length;
  return {...resumo(atuais),vencido:atrasados.reduce((s,i)=>s+i.valor,0),grupos,serie,
    qtd:atuais.length,pagos,abertos:atuais.length-pagos,atrasados:atrasados.length};
}
