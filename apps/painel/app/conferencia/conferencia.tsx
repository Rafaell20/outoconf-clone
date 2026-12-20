'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { centavos, moeda } from '../../lib/custos';
import { estados, exportar, impedimentos, ler, modelo, type Linha } from '../../lib/conferencia';

const limite=30;
const normalizar=(s:string)=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const opcoes=['Todos','Sem valor','Com alertas',...estados];

function baixar(bytes:ArrayBuffer,nome:string){
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  link.download=nome+'.xlsx';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

export default function Conferencia({integrada=false,aoAlterar}:{integrada?:boolean;aoAlterar?:(mudou:boolean)=>void}){
  const Container=integrada?'section':'main';
  const [linhas,atualizar]=useState<Linha[]>([]);
  const [nome,arquivo]=useState('');
  const [erro,falha]=useState('');
  const [lendo,carregar]=useState(false);
  const [busca,buscar]=useState('');
  const [mes,selecionarMes]=useState('');
  const [status,selecionar]=useState(opcoes[0]);
  const [grupo,categorizar]=useState('');
  const [pagina,ir]=useState(0);
  const [mudou,alterar]=useState(false);
  const [editando,editar]=useState<Linha|null>(null);
  const [aviso,informar]=useState('');
  const seletor=useRef<HTMLInputElement>(null);
  const dialog=useRef<HTMLDialogElement>(null);

  useEffect(()=>{aoAlterar?.(mudou)},[aoAlterar,mudou]);
  useEffect(()=>{
    document.documentElement.dataset.theme=localStorage.getItem('tema')==='light'?'light':'dark';
    function sair(e:BeforeUnloadEvent){e.preventDefault();e.returnValue=true;}
    if(mudou)window.addEventListener('beforeunload',sair);
    return ()=>window.removeEventListener('beforeunload',sair);
  },[mudou]);
  useEffect(()=>{
    if(!editando)return;
    dialog.current?.showModal();
    const cancelar=()=>dialog.current?.close();
    window.addEventListener('hashchange',cancelar);
    return ()=>window.removeEventListener('hashchange',cancelar);
  },[editando]);

  function filtros(){buscar('');selecionarMes('');categorizar('');selecionar(opcoes[0]);ir(0)}
  function limpar(){atualizar([]);editar(null);arquivo('');informar('');falha('');alterar(false);filtros()}
  async function abrir(f?:File){
    if(!f)return;
    falha('');carregar(true);
    try{
      if(!/\.xlsx$/i.test(f.name)||f.size>5242880)throw new Error('Use o modelo em XLSX de até 5 MB.');
      const dados=ler(await f.arrayBuffer());
      atualizar(dados);arquivo(f.name);filtros();
    }catch(e){falha(e instanceof Error?e.message:'Arquivo inválido.')}
    finally{carregar(false);if(seletor.current)seletor.current.value=''}
  }

  const pesquisa=normalizar(busca.trim());
  const filtradas=linhas.filter(l=>
    (!mes||l.mes===mes)&&(!grupo||l.grupo===grupo)&&
    (status==='Todos'||l.revisao===status||(status==='Com alertas'&&l.alertas)||(status==='Sem valor'&&l.centavos===null))&&
    (!pesquisa||normalizar([l.id,l.grupo,l.descricao,l.banco,l.veiculo].join(' ')).includes(pesquisa)));
  const max=Math.max(1,Math.ceil(filtradas.length/limite));
  const atual=Math.min(pagina,max-1);
  const grupos=[...new Set(linhas.map(l=>l.grupo))].filter(Boolean).sort();
  const meses=[...new Set(linhas.map(l=>l.mes))].filter(Boolean).sort();
  const cards=[['Linhas',linhas.length],['Sem valor',linhas.filter(l=>l.centavos===null).length],
    ['Revisadas',linhas.filter(l=>l.revisao==='Revisado').length],
    ['A conferir',linhas.filter(l=>l.revisao==='Pendente').length]] as const;

  function salvar(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!editando)return;
    const form=new FormData(e.currentTarget);
    const campo=(nome:string)=>String(form.get(nome)??'').trim();
    const valor=campo('valor');
    const novo:Linha={...editando,descricao:campo('descricao'),grupo:campo('grupo'),mes:campo('mes'),
      situacao:campo('situacao'), vencimento:campo('vencimento'),pagamento:campo('pagamento'),
      centavos:centavos(valor),banco:campo('banco'),veiculo:campo('veiculo'),
      revisao:estados.find(s=>s===campo('revisao'))||'Pendente'};
    if(valor&&novo.centavos===null){informar('Informe um valor como 123,45 ou deixe o campo vazio.');return}
    const erros=impedimentos(novo);
    if(novo.revisao==='Revisado' && erros.length){informar(erros.join(' '));return}
    atualizar(anteriores=>anteriores.map(l=>l.id===novo.id?novo:l));
    alterar(true);dialog.current?.close();
  }

  return <>
    {!integrada&&<header><div className="barra"><strong className="logo"><i>RP</i> MOTORS</strong>
    <a className="voltar" href="/">Voltar ao painel</a></div></header>}
    <Container className={integrada?"conferencia":"painel conferencia"}>
      {!integrada&&<span className="rotulo">FINANCEIRO &nbsp; / &nbsp; IMPORTAÇÃO LOCAL</span>}
      <h1>{integrada?'Conferência':'Conferência de custos'}</h1>
      <p className="nota">Os dados ficam nesta aba. Nenhum lançamento ou pagamento é enviado ao sistema. Baixe suas correções antes de sair.</p>
      {!linhas.length?<section className="quadro entrada-arquivo">
        <h2>Escolha a planilha de trabalho</h2>
        <p>Use o arquivo de conferência preenchido ou o modelo abaixo. A leitura usa somente a aba <b>Lancamentos</b>. Guarde o original com os resumos e anexos.</p>
        <label className="selecionar-arquivo"><span>Escolher planilha</span><input type="file" ref={seletor} aria-label="Escolher planilha" accept=".xlsx" disabled={lendo} onChange={e=>abrir(e.target.files?.[0])}/></label>
        <small>{lendo?'Lendo a planilha…':'XLSX de até 5 MB e 5.000 linhas. Somente valores, sem fórmulas.'}</small>
        <button onClick={()=>baixar(modelo(),'Modelo-Custos')}>Baixar modelo vazio</button>
        {erro&&<p role="alert" className="erro">{erro}</p>}
      </section>:<>
        <section className="indicadores">{cards.map(([titulo,n])=><div className="kpi" key={titulo}><div>{titulo}</div><strong>{n.toLocaleString('pt-BR')}</strong></div>)}</section>
        <div className="acoes"><strong>{nome}</strong>
          <button className="primario" onClick={()=>{baixar(exportar(linhas),'Custos-conferidos');alterar(false)}}>Baixar conferência</button>
          <button onClick={()=>{if(!mudou||window.confirm('Descartar alterações ainda não baixadas?'))limpar()}}>Limpar dados</button>
        </div>
        <p role="status" className="nota">{mudou?'Há correções ainda não baixadas. ':''}A cópia inclui todas as linhas de Lancamentos, inclusive as filtradas. As demais abas permanecem apenas no arquivo original.</p>
        <section className="quadro">
          <div className="acoes">
            <input aria-label="Pesquisar" placeholder="Descrição, veículo ou origem" type="search" value={busca} onChange={e=>{buscar(e.target.value);ir(0)}}/>
            <select aria-label="Filtrar competência" value={mes} onChange={e=>{selecionarMes(e.target.value);ir(0)}}><option value="">Todas as competências</option>
            {meses.map(v=><option key={v}>{v}</option>)}</select>
            <select aria-label="Filtrar categoria" value={grupo} onChange={e=>{categorizar(e.target.value);ir(0)}}><option value="">Todas as categorias</option>
            {grupos.map(v=><option key={v}>{v}</option>)}</select>
            <select aria-label="Filtrar revisão" value={status} onChange={e=>{selecionar(e.target.value);ir(0)}}>{opcoes.map(v=><option key={v}>{v}</option>)}</select>
            <button onClick={filtros}>Limpar filtros</button>
          </div>
          <div className="acoes paginacao">
            <span>{filtradas.length} linhas · Página {atual+1} de {max}</span>
            <button disabled={atual===0} onClick={()=>ir(atual-1)}>Anterior</button>
            <button disabled={atual+1===max} onClick={()=>ir(atual+1)}>Próxima</button>
          </div>
          {filtradas.slice(atual*limite,(atual+1)*limite).map(l=>
            <article key={l.id} className="candidato">
              <div><strong>{l.descricao||'Sem descrição'}</strong><small>{l.grupo} · {l.mes} · PDF p. {l.pagina} · {l.id}</small>
                {l.alertas&&<small className="alertas">{l.alertas}</small>}</div>
              <div>{l.situacao||'Sem situação'}<small>{l.vencimento?'Venc. '+l.vencimento:'Sem vencimento'}</small></div>
              <div><strong>{l.centavos===null?'Sem valor':moeda(l.centavos)}</strong><small>{l.revisao}</small></div>
              <button onClick={()=>{informar('');editar(l)}}>Editar</button>
            </article>)}
          {!filtradas.length&&<p className="vazio">Nenhuma linha corresponde aos filtros.</p>}
        </section>
      </>}
      {editando&&<dialog ref={dialog} aria-labelledby="edicao" onClose={()=>editar(null)}>
        <form onSubmit={salvar}>
          <div className="controle"><h2 id="edicao">Revisar lançamento</h2><button type="button" onClick={()=>dialog.current?.close()}>Cancelar</button></div>
          <small>Página {editando.pagina} · {editando.id} · Alertas da origem permanecem para conferência.</small>
          {editando.alertas&&<small className="alertas">{editando.alertas}</small>}
          <label>Descrição<input name="descricao" maxLength={300} defaultValue={editando.descricao}/></label>
          <div className="par">
            <label>Valor (R$)<input name="valor" inputMode="decimal" defaultValue={editando.centavos===null?'':(editando.centavos/100).toFixed(2).replace('.',',')}/></label>
            <label>Competência<input name="mes" placeholder="AAAA-MM" defaultValue={editando.mes}/></label>
            <label>Categoria<input name="grupo" list="grupos" defaultValue={editando.grupo}/><datalist id="grupos">{grupos.map(g=><option key={g} value={g}/>)}</datalist></label>
            <label>Situação<input name="situacao" list="situacoes" defaultValue={editando.situacao}/><datalist id="situacoes"><option value="Pago"/><option value="Pendente"/></datalist></label>
            <label>Vencimento<input name="vencimento" placeholder="DD/MM/AAAA" defaultValue={editando.vencimento}/></label>
            <label>Pagamento<input name="pagamento" placeholder="DD/MM/AAAA" defaultValue={editando.pagamento}/></label>
            <label>Banco<input name="banco" defaultValue={editando.banco}/></label>
            <label>Veículo<input name="veiculo" defaultValue={editando.veiculo}/></label>
          </div>
          <label>Revisão<select name="revisao" defaultValue={editando.revisao}>{estados.map(e=><option key={e}>{e}</option>)}</select></label>
          {aviso&&<p role="alert" className="erro">{aviso}</p>}
          <button className="primario">Salvar revisão</button>
        </form>
      </dialog>}
    </Container>
  </>;
}
