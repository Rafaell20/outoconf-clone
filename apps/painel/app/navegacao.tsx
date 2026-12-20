import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Acesso } from './conta/tipos';
import { Icone } from './icones';

const paginas = [
  ['visao-geral','Visão geral','inicio'],
  ['custos','Custos','carteira'],
  ['vencimentos','Vencimentos','agenda'],
  ['conferencia','Conferência','arquivo'],
] as const;
export const contaPaginas=[
  ['crm','CRM','pessoas'],['negociacoes','Negociações','negociacoes'],['estoque','Estoque','estoque'],['preparacao','Preparação','preparacao'],['anuncios','Anúncios','anuncios'],['catalogo','Catálogo','busca'],['pessoas','Pessoas','pessoas'],['equipe','Equipe','equipe'],
  ['lojas','Lojas','loja'],['alertas','Alertas','sino'],['sessoes','Sessões','sessoes']
] as const;
export type TelaConta=typeof contaPaginas[number][0];
export function podeAbrir(tela:TelaConta,gestor=false){
  return gestor||!['equipe','lojas','pessoas','preparacao','anuncios','negociacoes'].includes(tela);
}
export type Tela=typeof paginas[number][0];

export function telaAtual(inicio:Tela, permiteArquivo:boolean):Tela {
  const hash=window.location.hash.slice(1);
  return paginas.find(([id])=>id===hash && (id!=='conferencia'||permiteArquivo))?.[0]??inicio;
}

export function Marca({marca}:{marca:boolean}){
  return marca?<span className="marca" role="img" aria-label="RP Motors"/>:
    <strong className="logo"><i>RP</i> <span>MOTORS</span></strong>;
}

type Props = {
  marca:boolean; loja:string; ambiente:string; tela:Tela|TelaConta; permiteArquivo:boolean; conta?:Acesso;
  claro:boolean; ocupado:boolean; vencidos:number; children:ReactNode;
  alternar:()=>void; atualizar:()=>void; sair:()=>void; navegar:()=>void;
};

function EscolherLoja({conta}:{conta:Acesso}){
  const {loja,lojas}=conta.painel;
  const [destino,selecionar]=useState(loja);
  if(lojas.length<2)return null;
  return <div className="troca-global">
    <label>Loja ativa<select value={destino} onChange={e=>selecionar(e.target.value)} disabled={conta.ocupado}>
      {lojas.map(l=><option key={l.id} value={l.id}>{l.nome}</option>)}
    </select></label>
    <button type="button" disabled={conta.ocupado||loja===destino} onClick={async()=>{
      if(!await conta.executar('trocar',{destino}))selecionar(loja);
    }}>Trocar loja</button>
  </div>;
}

export function Navegacao({marca,loja,conta,ambiente,tela,permiteArquivo,claro,ocupado,vencidos,
  children,alternar,atualizar,sair,navegar}:Props){
  const [compacto,recolher]=useState(false);
  const lateral=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    recolher(localStorage.getItem('rp:menu')==='compacto');
    const desktop=matchMedia('(min-width:1024px)');
    const fechar=()=>{if(desktop.matches) lateral.current?.close()};
    desktop.addEventListener('change',fechar);
    return ()=>desktop.removeEventListener('change',fechar);
  },[]);
  const titulo=[...paginas,...contaPaginas].find(([id])=>id===tela)![1];
  const naConta=contaPaginas.some(([id])=>id===tela);
  const nomeLoja=conta?.painel.nome??('Loja '+loja+' · Teste');
  function menu(movel:boolean){
    return <>
      <div className="cabeca-menu">
        <Marca marca={marca}/>
        {movel&&<button className="icone" aria-label="Fechar menu" onClick={()=>lateral.current?.close()}><Icone nome="fechar"/></button>}
      </div>
      <nav aria-label="Principal">
        {(!conta||conta.painel.gestor)&&<><p>Financeiro</p>
        {paginas.filter(([id])=>permiteArquivo||id!=='conferencia').map(([id,nome,icone])=>
          <a key={id} href={(naConta?'/#':'#')+id} aria-label={nome} title={nome} aria-current={tela===id?'page':undefined}
            onClick={e=>{
              if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey) return;
              lateral.current?.close();navegar();
            }}>
            <Icone nome={icone}/><span>{nome}</span>
            {id==='vencimentos' && vencidos>0&&<b title={vencidos+' em atraso'}>{vencidos}</b>}
          </a>)}</>}
        {conta&&<>
          <p>Minha loja</p>
          {contaPaginas.filter(([id])=>podeAbrir(id,conta.painel.gestor)).map(([id,nome,icone])=>
            <a key={id} href={'/conta#'+id} aria-label={nome} title={nome} aria-current={tela===id?'page':undefined}
              onClick={()=>lateral.current?.close()}>
              <Icone nome={icone}/><span>{nome}</span>
              {id==='alertas'&&conta.painel.alertas.some(a=>!a.lido)&&<b>{conta.painel.alertas.filter(a=>!a.lido).length}</b>}
            </a>)}
        </>}
      </nav>
      <div className="rodape-menu">
        <Icone nome="loja"/>
        <div><strong>{nomeLoja}</strong><small>{conta?(conta.painel.gestor?'Gestor':'Vendedor'):'Gestor de custos'}</small></div>
      </div>
    </>;
  }
  return <div className={'aplicativo'+(compacto?' compacto':'')}>
    <aside className="navegacao">{menu(false)}</aside>
    <dialog ref={lateral} aria-label="Menu principal" className="navegacao gaveta"
      onClick={e=>{if(e.clientX>e.currentTarget.getBoundingClientRect().right)e.currentTarget.close()}}>
      {menu(true)}
    </dialog>
    <div className="conteudo">
      <header className="topo">
        <button className="icone so-desktop" aria-label={compacto?'Expandir menu':'Recolher menu'} aria-expanded={!compacto}
          onClick={()=>{recolher(!compacto);localStorage.setItem('rp:menu',compacto?'aberto':'compacto')}}><Icone nome="lateral"/></button>
        <button className="icone so-movel" aria-label="Abrir menu" aria-haspopup="dialog" onClick={()=>lateral.current?.showModal()}>
          <Icone nome="menu"/></button>
        <span className="caminho">{naConta?'Minha loja':'Financeiro'} <Icone nome="depois"/> {titulo} <Icone nome="depois"/></span>
        <span className="identificacao" title={nomeLoja}>{nomeLoja}</span>
        <div className="espaco"/>
        <span className="selo">{ambiente}</span>
        <button className="icone" title="Atualizar dados" aria-label="Atualizar dados" disabled={ocupado} onClick={atualizar}><Icone nome="atualizar"/></button>
        <button className="icone" aria-label="Alternar tema" title="Alternar tema" onClick={alternar}><Icone nome={claro?'lua':'sol'}/></button>
        <button className="botao-sair" disabled={ocupado} aria-label="Sair" onClick={sair}><Icone nome="sair"/> <span>Sair</span></button>
      </header>
      <main className="painel" aria-busy={ocupado}>
        {conta&&<EscolherLoja conta={conta} key={conta.painel.loja}/>}
        {children}
      </main>
    </div>
  </div>;
}
