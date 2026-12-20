'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { categorias, exigeVeiculo, hoje, moeda, resumo, type Categoria, type Custo } from '../lib/custos';

import type {Acesso} from './conta/tipos';
import { AcoesCusto, Historico, type EventoCusto, type Operacao } from './acoes-custo';
import dynamic from 'next/dynamic';
import { Icone, PerfilVeiculo } from './icones';
import { Marca, Navegacao, telaAtual, type Tela } from './navegacao';
import { Visao, Vencimentos } from './visao';
import {useProducao} from './producao';
import { dataBR, nomeMes, vencido } from '../lib/visao';
import './conferencia/conferencia.css';
import './navegacao.css';

const Conferencia=dynamic(()=>import('./conferencia/conferencia'),{
  ssr:false, loading:()=> <p role="status">Abrindo conferência…</p>
});
class Falha extends Error { constructor(message:string,readonly status:number){super(message)} }

type Ambiente = 'piloto'|'homologacao'|null;
type AcessoUnico=Acesso & {versao:string;erro:string;verificar:()=>Promise<boolean>};
export default function Painel({local,marca,ambiente,acessoUnico}:{local:boolean;marca:boolean;ambiente:Ambiente;acessoUnico?:AcessoUnico}){
  const inicio:Tela=ambiente?'visao-geral':'custos';
  const producao=useProducao();
  const permiteArquivo=local||ambiente==='piloto';
  const [tela,abrirTela]=useState<Tela>(inicio);
  const [planilha,manterPlanilha]=useState(false);
  const [revisaoPendente,marcarRevisao]=useState(false);
  const [dia,definirDia]=useState(hoje);
  const [competencia,selecionarMes]=useState(()=>hoje().slice(0,7));
  const [grupo,agrupar]=useState('');
  const rota=ambiente?'/api/custos':'/api/custos?loja=A';
  const acesso=ambiente?'/api/sessao':'/api/demo';
  const selo=producao?'Produção':ambiente==='piloto'?'Banco local de teste':ambiente?'Homologação':'Demonstração local';
  const [loja,definirLoja]=useState('A');
  const versao=useRef<string|null>(null);
  const geracao=useRef(0);
  async function api<T>(path:string, method='GET', body?:unknown):Promise<T>{
    const inicio=geracao.current;
    const headers = new Headers();
    if (body) headers.set('content-type','application/json');
    if(acessoUnico){
      headers.set('x-conta-versao',acessoUnico.versao);
      headers.set('x-rp-loja',acessoUnico.painel.loja);
    }
    else if (versao.current) headers.set('x-demo-versao',versao.current);
    const r=await fetch(path,{method,headers,body:body?JSON.stringify(body):undefined,cache:'no-store'});
    const resultado=await r.json();
    if (inicio!==geracao.current) throw new Falha('Sessão substituída em outra aba.',401);
    if(!r.ok&&acessoUnico&&[401,403,404].includes(r.status))await acessoUnico.verificar();
    if (!r.ok) throw new Falha(resultado.detail||'Não foi possível concluir.',r.status);
    if (r.headers.has('x-demo-versao')) versao.current=r.headers.get('x-demo-versao');
    return resultado.data;
  }
  const [claro,tema]=useState(false);
  const [logado,entrar]=useState(false);
  const [ocupado,ocupar]=useState(local||!!ambiente);
  const [erro,avisar]=useState('');
  const [itens,lista]=useState<Custo[]>([]);
  const [busca,buscar]=useState('');
  const [mes,periodo]=useState('');
  const [situacao,filtrar]=useState('');
  const [categoria,tipo]=useState<Categoria>('operacional');
  const [operacao,operar]=useState<Operacao>('cadastrar');
  const [historico,registrar]=useState<EventoCusto[]>([]);
  const [selecionado,escolher]=useState<Custo|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const chave=useRef('');
  const novo=useRef<HTMLButtonElement>(null);
  const [aberto,abrir]=useState(false);
  const [mensagem,informar]=useState('');
  function confirmarSaida(){
    return !revisaoPendente||window.confirm('Há alterações na conferência. Sair sem baixar as correções?');
  }
  const conta=acessoUnico&&{...acessoUnico,ocupado:ocupado||acessoUnico.ocupado,
    executar:(acao:string,dados?:Record<string,unknown>)=>acao==='trocar'&&!confirmarSaida()
      ?Promise.resolve(false):acessoUnico.executar(acao,dados)};
  function encerrar(){
    manterPlanilha(false);marcarRevisao(false);abrirTela(inicio);selecionarMes(hoje().slice(0,7));
    if(window.location.hash) window.history.replaceState(null,'',window.location.pathname);
    geracao.current++;versao.current=null;abrir(false);escolher(null);entrar(false);lista([]);limpar();informar('');avisar('');
  }
  async function carregar(){
    const dados=await api<Custo[]|{loja:string;itens:Custo[]}>(rota);
    definirLoja(Array.isArray(dados)?'A':dados.loja);
    lista(Array.isArray(dados)?dados:dados.itens);
    entrar(true);
  }
  useEffect(()=>{
    const observar=(e:StorageEvent)=>{if(e.key==='demo:alterada')encerrar()};
    window.addEventListener('storage',observar);
    return ()=>window.removeEventListener('storage',observar);
  },[]);
  useEffect(()=>{
    const light=localStorage.getItem('tema')==='light';
    document.documentElement.dataset.theme=light?'light':'dark';
    tema(light);
    if (!local && !ambiente) return;
    let vivo=true;
    carregar()
      .catch(e=>{if(vivo && e.status!==401) avisar(producao?'Não foi possível recuperar a sessão.':'Não foi possível recuperar a sessão de teste.')})
      .finally(()=>{if(vivo)ocupar(false)});
    return ()=>{vivo=false;geracao.current++};
  },[local,ambiente,producao]);

  useEffect(()=>{
    if(!logado)return;
    function navegar(){
      const destino=telaAtual(inicio,permiteArquivo);
      abrirTela(destino);
      if(destino==='conferencia') manterPlanilha(true);
      avisar('');informar('');abrir(false);escolher(null);
      window.scrollTo(0,0);
    }
    navegar();
    const atualizarDia=()=>definirDia(hoje());
    atualizarDia();
    const intervalo=window.setInterval(atualizarDia,60000);
    window.addEventListener('hashchange',navegar);
    return ()=>{window.removeEventListener('hashchange',navegar);window.clearInterval(intervalo)};
  },[logado,inicio,permiteArquivo]);

  function detalhar(mes:string,situacao='',categoria?:Categoria) {
    buscar('');periodo(mes);filtrar(situacao);agrupar(categoria??'');
    window.location.hash='custos';
  }
  function alternar(){
    const valor=claro?'dark':'light';
    document.documentElement.dataset.theme=valor;localStorage.setItem('tema',valor);tema(!claro);
  }
  function limpar(){periodo('');filtrar('');buscar('');agrupar('')}
  async function executar(fn:()=>Promise<void>){
    ocupar(true);avisar('');informar('');
    try{await fn()}catch(e){
      if(e instanceof Falha && (e.status===401 || (ambiente && e.status===403)))encerrar();
      avisar(e instanceof Falha?e.message:'Falha de conexão. Tente novamente.');
    }finally{ocupar(false)}
  }
  async function iniciar(credenciais?:Record<string,FormDataEntryValue>){
    await api(acesso,'POST',credenciais??{perfil:'gestor',loja:'A'});
    localStorage.setItem('demo:alterada',crypto.randomUUID());
    await carregar();
  }
  async function sair(){
    if(!confirmarSaida())return;
    if(acessoUnico){await acessoUnico.executar('sair');return}
    try {await api(acesso,'DELETE')}
    finally {encerrar();localStorage.setItem('demo:alterada',crypto.randomUUID())}
  }
  function mostrar(item:Custo|null,acao:Operacao=item?'pagar':'cadastrar'){
    operar(acao);tipo(item?.categoria??'operacional');escolher(item);chave.current=crypto.randomUUID();
    avisar('');informar('');abrir(true);registrar([]);
    if(item&&acao==='historico')void executar(async()=>{
      const r=await api<{historico:EventoCusto[]}>(rota+'?historico='+encodeURIComponent(item.id));
      registrar(r.historico);
    });
  }
  useEffect(()=>{
    if(aberto)dialog.current?.showModal();
  },[aberto]);
  function enviar(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(operacao==='historico'||ocupado)return;
    const dados=Object.fromEntries(new FormData(e.currentTarget));
    void executar(async()=>{
      const item = selecionado
        ? await api<Custo>(rota,'PATCH',acessoUnico?{...dados,id:selecionado.id,versao:selecionado.versao,acao:operacao}
            :{id:selecionado.id,pagamento:dados.pagamento})
        : await api<Custo>(rota,'POST',{...dados,chave:chave.current});
      lista(anteriores=>item.excluido?anteriores.filter(v=>v.id!==item.id):selecionado?
        anteriores.map(v=>v.id===item.id?item:v):[item,...anteriores.filter(v=>v.id!==item.id)]);
      informar(ambiente?({pagar:producao?'Pagamento registrado.':'Pagamento de teste registrado.',cadastrar:producao?'Custo salvo.':'Custo de teste salvo.',
        editar:'Custo atualizado.',excluir:'Custo excluído. O histórico foi preservado.',
        estornar:'Pagamento estornado. O custo voltou a ficar pendente.',historico:''})[operacao]:
        (selecionado?'Pagamento registrado na demonstração.':'Custo cadastrado na demonstração.'));
      if(!selecionado){
        limpar();
        if(tela==='visao-geral')selecionarMes(item.competencia);
      }else filtrar('');
      dialog.current?.close();
    });
  }
  const periodoAtivo=itens.filter(i=>!mes||i.competencia===mes);
  const totais=resumo(periodoAtivo);
  const visiveis=periodoAtivo.filter(i=>(!grupo||grupo===i.categoria) &&
    (!situacao || (situacao==='vencido'?vencido(i,dia):(i.pagamento?'pago':'pendente')===situacao)) &&
    [i.descricao,i.veiculo,categorias[i.categoria]].join(' ').toLocaleLowerCase('pt-BR').includes(busca.trim().toLocaleLowerCase('pt-BR')));
  const aviso=erro?<p role="alert" className="erro">{erro}</p>:null;
  if(acessoUnico&&!logado)return <main className="ca-espera">
    {ocupado?<p role="status">Abrindo financeiro…</p>:<>
      {aviso??<p role="alert">Não foi possível abrir o Financeiro com esta conta.</p>}
      <button onClick={()=>executar(carregar)}>Tentar de novo</button>
      <a className="ca-link" href="/conta">Voltar à conta</a>
      <button onClick={()=>void acessoUnico.executar('sair')}>Sair</button>
    </>}
  </main>;
  if(!logado)return <>
    <header><div className="barra">
      <Marca marca={marca}/>
      <div className="espaco"/>
      {local&&<a className="planilha" href="/conferencia">Planilha</a>}
      {(local||ambiente)&&<span className="selo">{selo}</span>}
      <button className="icone" type="button" aria-label="Alternar tema" onClick={alternar}><Icone nome={claro?'lua':'sol'}/></button>
    </div></header>
    <main className="entrada">
      <div className="identidade"><span className="rotulo">RP MOTORS &nbsp; / &nbsp; FINANCEIRO</span><h1>Gestão de<br/>custos<span>.</span></h1>
        <PerfilVeiculo/>
      </div>
      <section className="acesso"><div className="simbolo"><Icone nome="carteira"/></div>
        <h2>{local||ambiente?'Acessar o painel':'Acesso restrito'}</h2>
        {ambiente?<form method="post" onSubmit={e=>{
          e.preventDefault();
          const dados=Object.fromEntries(new FormData(e.currentTarget));
          e.currentTarget.reset();
          void executar(()=>iniciar(dados));
        }}>
          <p>Entre com a conta de teste vinculada à sua loja.</p>
          <label>E-mail<input name="email" type="email" required maxLength={254} autoComplete="username"/></label>
          <label>Senha<input name="senha" type="password" required maxLength={512} autoComplete="current-password"/></label>
          <button className="primario" disabled={ocupado}>{ocupado?'Carregando…':'Entrar'} <Icone nome="seta"/></button>
          <small>Homologação no Supabase. Use somente dados fictícios.</small>
        </form>:<p>{local?'Experimente o cadastro e o pagamento de despesas de uma loja fictícia. Os registros ficam nesta sessão por até uma hora.':'A demonstração está disponível apenas no ambiente local de testes.'}</p>}
        {local&&<><button className="primario" disabled={ocupado} onClick={()=>executar(iniciar)}>{ocupado?'Carregando…':'Entrar na demonstração'} <Icone nome="seta"/></button><small>Use somente dados fictícios. Nenhum pagamento real será feito.</small></>}
        {aviso}
      </section>
    </main>
  </>;
  const tituloModal={cadastrar:'Novo custo',editar:'Editar custo',pagar:'Registrar pagamento',estornar:'Estornar pagamento',
    excluir:'Excluir custo',historico:'Histórico do custo'}[operacao];
  const confirmar={cadastrar:'Salvar custo',editar:'Confirmar edição',pagar:'Confirmar pagamento',estornar:'Confirmar estorno',
    excluir:'Confirmar exclusão',historico:''}[operacao];
  const corrige=['editar','estornar','excluir'].includes(operacao);
  const acoes={itens,dia,ocupado,mostrar};
  const acoesDeCusto=(item:Custo)=><AcoesCusto item={item} ocupado={ocupado} mostrar={mostrar}/>;
  return <Navegacao conta={conta} marca={marca} loja={loja} tela={tela} permiteArquivo={permiteArquivo} ambiente={selo}
    claro={claro} ocupado={ocupado} vencidos={itens.filter(i=>vencido(i,dia)).length}
    alternar={alternar} navegar={limpar} sair={()=>executar(sair)}
    atualizar={()=>executar(async()=>{await carregar();informar('Dados atualizados.')})}>
    {acessoUnico?.erro&&<p className="erro" role="alert">{acessoUnico.erro}</p>}
    {!aberto&&aviso}
    <span role="status" className="mensagem">{mensagem}</span>
    {tela==='visao-geral'&&<Visao {...acoes} mes={competencia} mudarMes={selecionarMes} detalhar={detalhar}/>}
    {tela==='vencimentos'&&<Vencimentos {...acoes} acoesExtras={acessoUnico?acoesDeCusto:undefined}/>}
    {planilha&&<div hidden={tela!=='conferencia'}><Conferencia integrada aoAlterar={marcarRevisao}/></div>}
    {tela==='custos'&&<>
      <div className="titulo"><h1>Custos</h1>
        <div className="filtros"><select aria-label="Competência" value={mes} onChange={e=>periodo(e.target.value)}>
          <option value="">Todas as competências</option>
          {[...new Set([mes,...itens.map(i=>i.competencia)])].filter(Boolean).sort().reverse().map(m=><option key={m} value={m}>{nomeMes(m)}</option>)}
        </select><button ref={novo} className="primario" onClick={()=>mostrar(null)} disabled={ocupado}><Icone nome="mais"/>Novo custo</button></div>
      </div>
      <section className="indicadores" aria-label="Resumo por competência">
        {([['Custo integral',totais.integral,'carteira'],['Pago',totais.pago,'pago'],['Pendente',totais.pendente,'aberto'],['Total gerencial',totais.gerencial,'relatorio']] as const).map(([label,n,icon])=>
          <div className={'kpi '+icon} key={label}><div><Icone nome={icon}/>{label}</div><strong>{moeda(n)}</strong></div>)}
      </section>
      <details><summary>Como calculamos o total gerencial</summary>
        <p>{!producao&&'Simulação da regra observada. '}Para cada mês, entram 100% das demais categorias e 50% de cada grupo abaixo. Arredondamos meio centavo para cima por grupo e mês. Pagamentos permanecem integrais.</p>
        {(['preparacao','garantia'] as const).map(k=>{
          const grupo=resumo(periodoAtivo.filter(i=>i.categoria===k));
          return <p key={k}><b>{categorias[k]}</b> · {moeda(grupo.integral)} integral · {moeda(grupo.gerencial)} no resumo · {moeda(grupo.integral-grupo.gerencial)} de diferença</p>;
        })}
      </details>
      <section className="quadro">
        <div className="controle"><h2>Lançamentos <span>{visiveis.length}</span></h2>
          <div className="filtros"><label className="busca"><Icone nome="busca"/><input type="search" aria-label="Buscar lançamentos" placeholder="Buscar custo ou veículo" value={busca} onChange={e=>buscar(e.target.value)}/></label>
            <select aria-label="Filtrar categoria" value={grupo} onChange={e=>agrupar(e.target.value)}>
              <option value="">Todas as categorias</option>
              {Object.entries(categorias).map(([id,texto])=><option key={id} value={id}>{texto}</option>)}
            </select>
            <select aria-label="Situação" value={situacao} onChange={e=>filtrar(e.target.value)}>
              <option value="">Todas as situações</option><option value="pendente">Pendente</option><option value="vencido">Vencido</option><option value="pago">Pago</option>
            </select></div></div>
        {(grupo||busca||situacao||mes)&&<div className="resumo-filtro">
          <span>{visiveis.length} de {itens.length} · <b>{moeda(visiveis.reduce((total,i)=>total+i.valor,0))}</b> na lista</span>
          <button onClick={limpar}>Limpar filtros</button>
        </div>}
        <div className="linha colunas" aria-hidden="true"><span>Descrição</span><span>Competência</span><span>Vencimento</span><span>Situação</span><span>Valor</span><span/></div>
        {visiveis.map(item=><article key={item.id} className="linha">
          <div className="descricao"><b>{item.descricao}</b><small>{categorias[item.categoria]}{item.veiculo?' · '+item.veiculo:''}</small></div>
          <span className="mes">{nomeMes(item.competencia)}</span><time dateTime={item.vencimento}>{dataBR(item.vencimento)}</time>
          <span className={item.pagamento?'status pago':vencido(item,dia)?'status vencido':'status aberto'}>
            {item.pagamento?'Pago':vencido(item,dia)?'Vencido':'Pendente'}</span>
          <b className="valor">{moeda(item.valor)}</b>
          {item.pagamento?<small className="acao">Pago em {dataBR(item.pagamento)}</small>:<button className="acao" onClick={()=>mostrar(item)} disabled={ocupado}>Marcar como pago</button>}
          {acessoUnico&&acoesDeCusto(item)}
        </article>)}
        {!itens.length?<div className="vazio"><p>Esta loja ainda não tem custos.</p>
          <button disabled={ocupado} onClick={()=>mostrar(null)}>Cadastrar primeiro custo</button></div>:
          !visiveis.length&&<div className="vazio"><p>Nenhum custo corresponde aos filtros.</p></div>}
      </section>
      <p className="nota">Os totais consideram a competência selecionada. Busca, categoria e situação filtram apenas a lista. {producao?'O registro de pagamentos não movimenta dinheiro.':ambiente?selo+' · Use somente dados fictícios.':'Dados fictícios da sessão.'}</p>
    </>}
      {aberto&&<dialog aria-labelledby="titulo-modal" ref={dialog} onCancel={e=>{if(ocupado)e.preventDefault()}} onClose={()=>{abrir(false);avisar('');if(!selecionado)novo.current?.focus()}}>
        <form onSubmit={enviar}>
          <div className="controle"><h2 id="titulo-modal">{tituloModal}</h2>
            <button className="icone" aria-label="Fechar" type="button" disabled={ocupado} onClick={()=>dialog.current?.close()}><Icone nome="fechar"/></button></div>
          {selecionado&&<p>{selecionado.descricao} · <strong>{moeda(selecionado.valor)}</strong></p>}
          {operacao==='historico'&&<Historico eventos={historico} ocupado={ocupado}/>}
          {operacao==='excluir'&&<p>Este custo sairá dos totais e dos vencimentos. A justificativa e o histórico ficam registrados.</p>}
          {operacao==='estornar'&&<p>O lançamento voltará a ficar pendente. Esta ação não movimenta dinheiro.</p>}
          {operacao==='pagar'&&<>
            <label>Data do pagamento<input type="date" name="pagamento" required defaultValue={hoje()}/></label>
            <small>Este registro não movimenta dinheiro.</small></>}
          {['cadastrar','editar'].includes(operacao)&&<>
            <label>Descrição<input name="descricao" defaultValue={selecionado?.descricao} maxLength={100} required placeholder="Ex. revisão de entrega"/></label>
            <div className="par"><label>Valor (R$)<input name="valor" defaultValue={selecionado?(selecionado.valor/100).toFixed(2).replace('.',','):''} inputMode="decimal" required placeholder="0,00"/></label>
            <label>Categoria<select name="categoria" value={categoria} onChange={e=>tipo(e.target.value as Categoria)}>
              {Object.entries(categorias).map(([id,texto])=><option key={id} value={id}>{texto}</option>)}
            </select></label></div>
            <div className="par"><label>Competência<input type="month" name="competencia" required defaultValue={selecionado?.competencia??(tela==='visao-geral'?competencia:tela==='custos'&&mes?mes:dia.slice(0,7))}/></label>
            <label>Vencimento<input type="date" name="vencimento" defaultValue={selecionado?.vencimento} required/></label></div>
            <label>Veículo {exigeVeiculo(categoria)?'':'(opcional)'}<input name="veiculo" defaultValue={selecionado?.veiculo} maxLength={40} required={exigeVeiculo(categoria)} placeholder={producao?'Referência no estoque':'Referência fictícia do estoque'}/></label>
          </>}
          {corrige&&<label>Motivo<input name="motivo" required pattern=".*\S.*" maxLength={300} placeholder="Por que você está corrigindo este lançamento?"/></label>}
          {aviso}
          {operacao!=='historico'&&<button className="primario" disabled={ocupado}>{ocupado?'Salvando…':confirmar}</button>}
          {corrige&&<button type="button" onClick={()=>dialog.current?.close()} disabled={ocupado}>Cancelar</button>}
        </form>
      </dialog>}
  </Navegacao>;
}
