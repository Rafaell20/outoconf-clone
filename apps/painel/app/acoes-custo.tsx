import {moeda, type Custo} from '../lib/custos';

const nomes={cadastrar:'Cadastro',editar:'Edição',pagar:'Pagamento',estornar:'Estorno',excluir:'Exclusão'};
export type Operacao=keyof typeof nomes|'historico';
export type EventoCusto={acao:keyof typeof nomes;versao:number;quando:string;autor:string;motivo:string;antes:Custo|null;depois:Custo|null};

export function AcoesCusto({item,ocupado,mostrar}:{item:Custo;ocupado:boolean;mostrar:(item:Custo,acao:Operacao)=>void}){
  return <div className="acoes-custo">
    {item.pagamento?<button disabled={ocupado} onClick={()=>mostrar(item,'estornar')}>Estornar pagamento</button>:<>
      <button disabled={ocupado} onClick={()=>mostrar(item,'editar')}>Editar custo</button>
      <button disabled={ocupado} onClick={()=>mostrar(item,'excluir')}>Excluir custo</button>
    </>}
    <button disabled={ocupado} onClick={()=>mostrar(item,'historico')}>Ver histórico</button>
  </div>;
}

export function Historico({eventos,ocupado}:{eventos:EventoCusto[];ocupado:boolean}){
  if(ocupado)return <p role="status">Carregando histórico…</p>;
  return <ol className="eventos-custo">{eventos.map(e=><li key={e.versao}>
    <strong>{nomes[e.acao]} · {e.autor}</strong>
    <small>{new Date(e.quando).toLocaleString('pt-BR')}</small>
    {e.acao==='editar'&&e.antes&&e.depois&&<p>{e.antes.descricao} · {moeda(e.antes.valor)} → {e.depois.descricao} · {moeda(e.depois.valor)}</p>}
    <p>{e.motivo}</p>
  </li>)}</ol>;
}
