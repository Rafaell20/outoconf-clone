import { useState } from 'react';
import { categorias, moeda, type Categoria, type Custo } from '../lib/custos';
import { comparacao, dataBR, deslocarMes, nomeMes, pendencias, visaoMensal } from '../lib/visao';
import { Icone, PerfilVeiculo } from './icones';

type Acoes = {acoesExtras?:(item:Custo)=>React.ReactNode; itens:Custo[]; dia:string; ocupado:boolean; mostrar:(item:Custo|null)=>void};
import {useProducao} from './producao';

type VisaoProps = Acoes & {
  mes:string; mudarMes:(mes:string)=>void;
  detalhar:(mes:string,situacao?:string,categoria?:Categoria)=>void;
};

function quantidade(n:number) {return n===1?'1 lançamento':n+' lançamentos'}

export function Visao({itens,dia,ocupado,mes,mudarMes,mostrar,detalhar}:VisaoProps){
  const producao=useProducao();
  const v=visaoMensal(itens,mes,dia);
  const comparativo=comparacao(v.integral,v.serie[4].valor);
  const maior=Math.max(...v.serie.map(x=>x.valor));
  const agenda=pendencias(itens,dia).slice(0,4);
  const mesAtual=dia.slice(0,7);
  const meses=[...new Set([mesAtual,...itens.map(i=>i.competencia),
    ...Array.from({length:25},(_,i)=>deslocarMes(mes,i-12))])]
    .filter(m=>m>='2000-01'&&m<='2099-12').sort().reverse();
  const topo=[
    ['Custo integral',v.integral,'carteira','',v.qtd],
    ['Pago',v.pago,'pago','pago',v.pagos],
    ['Em aberto',v.pendente,'aberto','pendente',v.abertos],
    ['Vencido',v.vencido,'alerta','vencido',v.atrasados],
  ] as const;
  return <>
    <div className="titulo">
      <h1>Visão geral</h1>
      <div className="filtros">
        <div className="calendario">
          <button aria-label="Mês anterior" disabled={mes==='2000-01'} onClick={()=>mudarMes(deslocarMes(mes,-1))}><Icone nome="antes"/></button>
          <select aria-label="Competência do resumo" value={mes} onChange={e=>mudarMes(e.target.value)}>
            {meses.map(m=><option key={m} value={m}>{nomeMes(m)}</option>)}
          </select>
          <button aria-label="Próximo mês" disabled={mes==='2099-12'} onClick={()=>mudarMes(deslocarMes(mes,1))}><Icone nome="depois"/></button>
        </div>
        <button className="primario" disabled={ocupado} onClick={()=>mostrar(null)}><Icone nome="mais"/>Novo custo</button>
      </div>
    </div>
    <section className="indicadores resumo-mensal" aria-label="Resumo do mês">
      {topo.map(([nome,valor,icone,filtro,n])=>
        <button key={nome} className={'kpi '+icone} onClick={()=>detalhar(mes,filtro)}>
          <span><Icone nome={icone}/>{nome}<Icone nome="depois"/></span>
          <strong>{moeda(valor)}</strong>
          <small>{!filtro && comparativo ? comparativo+' sobre o mês anterior':quantidade(n)}</small>
        </button>)}
    </section>
    {itens.length===0?<section className="quadro primeiro">
      <div>
        <span className="rotulo">Financeiro</span>
        <h2>Cadastre o primeiro custo da loja</h2>
        <p>Registre uma despesa para acompanhar os vencimentos e ver quanto a loja gasta por categoria.</p>
        <button className="primario" disabled={ocupado} onClick={()=>mostrar(null)}><Icone nome="mais"/>Cadastrar primeiro custo</button>
      </div>
      <PerfilVeiculo/>
    </section>:<>
      <div className="analises">
        <section className="quadro historico" aria-label="Evolução dos custos">
          <div className="cabecalho-bloco"><h2>Evolução dos custos</h2>
            {mesAtual!==mes&&<button onClick={()=>mudarMes(mesAtual)}>Mês atual</button>}
          </div>
          <p className="nota">Custo integral por competência nos últimos seis meses até {nomeMes(mes)}.</p>
          <div className="barras">
            {v.serie.map(s=>
              <button key={s.mes} title={nomeMes(s.mes)+' · '+moeda(s.valor)}
                aria-label={nomeMes(s.mes)+' · '+moeda(s.valor)} aria-current={mes===s.mes?'date':undefined}
                disabled={s.mes<'2000-01'} onClick={()=>mudarMes(s.mes)}>
                <span className="coluna"><i style={{height:(maior?s.valor/maior*100:0)+'%'}}/></span>
                <b>{nomeMes(s.mes).slice(0,3)}</b><small>{moeda(s.valor)}</small>
              </button>)}
          </div>
        </section>
        <section className="quadro categorias" aria-label="Custos por categoria">
          <h2>Custos por categoria</h2>
          {!v.qtd?<div className="sem-dados"><Icone nome="grafico"/><p>Sem lançamentos em {nomeMes(mes)}.</p></div>:
            <div className="grupos">{v.grupos.map(({categoria,valor})=>
              <button key={categoria} onClick={()=>detalhar(mes,'',categoria)}>
                <span>{categorias[categoria]} <b>{moeda(valor)}</b></span>
                <span className="trilho"><i style={{width:(valor/v.integral*100)+'%'}}/></span>
              </button>)}</div>}
        </section>
      </div>
      <section className="quadro agenda-curta">
        <div className="cabecalho-bloco"><h2>Pagamentos em aberto</h2><a href="#vencimentos">Ver todos <Icone nome="seta"/></a></div>
        <p className="nota">Todas as competências, em ordem de vencimento.</p>
        {agenda.length===0?<p className="sem-dados">Todas as despesas foram pagas.</p>:
          agenda.map(({item,prazo})=><LinhaPrazo key={item.id} item={item} prazo={prazo} pagar={()=>mostrar(item)} ocupado={ocupado}/>)}
      </section>
    </>}
    <p className="nota">O total em aberto inclui os vencidos. {producao?'Registrar pagamentos não movimenta dinheiro.':'Os pagamentos de teste não movimentam dinheiro.'}</p>
  </>;
}

type Prazo = ReturnType<typeof pendencias>[number];
function LinhaPrazo({item,prazo,pagar,ocupado,extras}:Prazo & {extras?:React.ReactNode;pagar:()=>void; ocupado:boolean}){
  const texto={hoje:'Vence hoje',vencido:'Vencido',futuro:'A vencer'}[prazo];
  return <article className="prazo">
    <div className="descricao"><b>{item.descricao}</b><small>{categorias[item.categoria]}{item.veiculo?' · '+item.veiculo:''}</small></div>
    <time dateTime={item.vencimento}>{dataBR(item.vencimento)}</time>
    <span className={'status '+prazo}>{texto}</span>
    <b className="valor">{moeda(item.valor)}</b>
    <button className="acao" disabled={ocupado} onClick={pagar}>Marcar como pago</button>
    {extras}
  </article>;
}

export function Vencimentos({itens,dia,ocupado,mostrar,acoesExtras}:Acoes){
  const [filtro,filtrar]=useState('');
  const lista=pendencias(itens,dia);
  const visiveis=lista.filter(p=>!filtro||p.prazo===filtro);
  return <>
    <div className="titulo"><h1>Vencimentos</h1>
      <button className="primario" disabled={ocupado} onClick={()=>mostrar(null)}><Icone nome="mais"/>Novo custo</button>
    </div>
    <p className="nota">Despesas em aberto de todas as competências em {dataBR(dia)}.</p>
    <section className="indicadores resumo-mensal" aria-label="Filtrar por prazo">
      {([['Todos','','carteira'],['Vencidos','vencido','alerta'],['Vencem hoje','hoje','aberto'],['A vencer','futuro','agenda']] as const)
        .map(([nome,id,icone])=>{
          const grupo=lista.filter(p=>!id||p.prazo===id);
          return <button key={id} aria-pressed={id===filtro} className={'kpi '+icone} onClick={()=>filtrar(id)}>
            <span><Icone nome={icone}/>{nome}</span><strong>{moeda(grupo.reduce((s,p)=>s+p.item.valor,0))}</strong>
            <small>{quantidade(grupo.length)}</small></button>;
        })}
    </section>
    <section className="quadro">
      <div className="cabecalho-bloco"><h2>Agenda de pagamentos</h2><small>{quantidade(visiveis.length)}</small></div>
      {visiveis.map(({item,prazo})=><LinhaPrazo extras={acoesExtras?.(item)} key={item.id} item={item} prazo={prazo} pagar={()=>mostrar(item)} ocupado={ocupado}/>)}
      {!visiveis.length&&<div className="sem-dados"><Icone nome="pago"/>
        <p>{lista.length?'Nenhuma despesa nesse prazo.':'Nenhuma despesa em aberto.'}</p>
        {filtro&&lista.length>0&&<button onClick={()=>filtrar('')}>Ver todos</button>}</div>}
    </section>
  </>;
}
