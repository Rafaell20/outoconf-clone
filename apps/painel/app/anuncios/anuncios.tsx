'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import type {Conta,Oferta,Operar,PainelAnuncios,PedirAnuncios,PropsAnuncios,Veiculo} from '../../lib/anuncios';
import type {PedirMidia} from '../../lib/anuncios';
import {corresponde,resumoOfertas,selecionados} from '../../lib/anuncios-lista';
import {moeda} from '../../lib/custos';
import {Conexoes,Editor} from './editor';
import './anuncios.css';
import {useProducao} from '../producao';

const avisos:Record<string,string>={
  conta:'Conta salva.',configurar:'Configuração salva.',conexao:'Conexão atualizada.',regenerar:'Modelos atualizados. Revise os textos gerados.',
  salvar:'Anúncio salvo. Confira os destinos.',publicar:'Publicação na fila.',atualizar:'Atualização na fila.',
  remover:'Retirada na fila.',destacar:'Destaque na fila.',conciliar:'Retorno conciliado.',venda:'Venda simulada. Confira as retiradas na fila.',
  sincronizar:'Destinos verificados. Confira a fila.',processar:'Processamento concluído. Confira o estado de cada destino.',
  lead:'Evento recebido no CRM. Repetir o evento preserva o atendimento.',
};
const abas=['Visão geral','Conexões','Fila e retorno'];
const estados=['Publicado','Não publicado','Na fila','Desatualizado','Com erro','Sem anúncio'];
const momento=(data:string)=>new Date(data).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'});
function Selo({o}:{o:Oferta}){
  return <span className="an-selo" data-estado={o.estado}>{o.estado}{o.destaque?' · Destaque':''}</span>;
}

type Evento={conta:string;externo:string;evento:string;nome:string;telefone:string;email:string;mensagem:string};
function Lead({conta,externo,operar,ocupado}:{conta:Conta;externo:string;operar:Operar;ocupado:boolean}){
  const [ultimo,registrar]=useState<Evento>();
  const [aviso,avisar]=useState('');
  const tentativa=useRef<Evento|undefined>(undefined);
  return <details><summary>Simular lead</summary>
    <form className="an-pilha" onSubmit={async e=>{
      e.preventDefault();
      const f=new FormData(e.currentTarget);
      const ler=(nome:string)=>String(f.get(nome)??'').trim();
      if(!ler('nome')||(!ler('telefone')&&!ler('email'))){avisar('Informe nome e telefone ou e-mail.');return}
      avisar('');
      const evento=tentativa.current??{evento:crypto.randomUUID(),conta:conta.id,externo,nome:ler('nome'),
        telefone:ler('telefone').replace(/\D/g,''),email:ler('email'),mensagem:ler('mensagem')};
      tentativa.current=evento;
      if(await operar('lead',evento)){registrar(evento);tentativa.current=undefined}
    }} onChange={()=>{tentativa.current=undefined;avisar('')}}>
      <small>Destino no CRM · {conta.quadro}</small>
      <label>Nome do interessado<input name="nome" required maxLength={100}/></label>
      <label>Telefone com DDD<input type="tel" name="telefone" maxLength={18}/></label>
      <label>E-mail do interessado<input type="email" name="email" maxLength={180}/></label>
      <label>Mensagem<input name="mensagem" maxLength={500}/></label>
      {aviso&&<span role="alert">{aviso}</span>}
      <div className="an-linha">
        <button disabled={ocupado}>Enviar ao CRM</button>
        {ultimo&&<><button type="button" disabled={ocupado} onClick={()=>operar('lead',ultimo)}>Repetir evento</button>
          <a href="/conta#crm">Abrir CRM</a></>}
      </div>
    </form>
  </details>;
}

function Destino({painel,operar,ocupado,v,o,c}:{v:Veiculo;o:Oferta;c:Conta}&PropsAnuncios){
  const [resultado,escolher]=useState('ok');
  const alvo={ciclo:v.id,conta:o.conta};
  const executar=(acao:string)=>operar(acao,{...alvo,versao:o.versao});
  const motivo=!c.publicar?'Publicação desligada':c.showroom&&v.canal!=='Showroom'?'Exclusivo para Showroom':
    c.id==='site'&&v.edicao.site==='Não publicar'?'Site desativado no editor':
    !v.apto?'Pendências do veículo':v.totalFotos<c.minimo?'Mínimo de '+c.minimo+' fotos':'';
  const retirar=o.acao==='remover';
  return <section className="an-caixa an-pilha" aria-label={'Destino '+c.nome}>
    <div className="an-linha an-pontas"><div><small>{c.portal}{o.externo?' · '+o.externo:''}</small><h3>{c.nome}</h3></div><Selo o={o}/></div>
    <div className="an-linha an-pontas"><strong>{moeda(o.preco)}</strong>{o.ativa&&o.precoPublicado!==null&&
      <small>Publicado por {moeda(o.precoPublicado)}</small>}</div>
    {!c.ativa&&<p className="an-atencao">Conexão expirada. Reconecte em Conexões.</p>}
    {motivo&&<small>{motivo}</small>}
    {o.erro&&<p className="an-erro">{o.erro}</p>}
    <div className="an-linha">
      {!o.pendente&&<button className="primario" disabled={ocupado||!!motivo}
        onClick={()=>executar(o.ativa?'atualizar':'publicar')}>{o.ativa?'Atualizar':'Publicar'}</button>}
      {o.ativa&&!o.pendente&&!o.destaque&&c.id!=='site'&&
        <button disabled={ocupado||!!motivo} onClick={()=>executar('destacar')}>Destacar</button>}
      {(o.ativa||o.pendente)&&!(o.pendente&&retirar)&&<button disabled={ocupado} onClick={()=>executar('remover')}>Remover</button>}
    </div>
    {o.pendente&&<div className="an-linha">
      {o.incerta?<><small>Aceite sem confirmação. Confira antes de reenviar.</small>
        <button disabled={ocupado||!c.ativa} onClick={()=>executar('conciliar')}>Conciliar</button></>:
        <><small>Na fila para {o.acao}</small>
          {!retirar&&<label>Retorno simulado<select value={resultado} onChange={e=>escolher(e.target.value)}>
            <option value="ok">Sucesso</option><option value="foto">Recusar foto</option><option value="incerto">Aceite incerto</option>
          </select></label>}
          <button className="primario" disabled={ocupado||!c.ativa||painel.config.pausada}
            onClick={async()=>{if(await operar('processar',{...alvo,resultado:retirar?'ok':resultado}))escolher('ok')}}>Processar</button></>}
    </div>}
    <details><summary>{c.id==='site'?'Ver no site · simulação':'Prévia do portal'}</summary>
      <h4>{v.marca} {v.modelo} · {v.anoModelo}</h4><p>{v.km.toLocaleString('pt-BR')} km · {moeda(o.preco)}</p>
      <p className="an-texto">{o.descricao||'Preencha a descrição do anúncio.'}</p>
      <small>Prévia da última edição salva.</small>
    </details>
    {o.ativa&&o.externo&&c.ativa&&c.receber&&!v.vendido&&!v.bloqueado&&<Lead conta={c} externo={o.externo} operar={operar} ocupado={ocupado}/>}
    <details><summary>Histórico ({o.logs.length})</summary>
      {!o.logs.length?<p>Sem eventos neste destino.</p>:<ol>{o.logs.slice().reverse().map((l,i)=>
        <li key={i}>{l.evento} · v{l.versao} · {momento(l.quando)}</li>)}</ol>}
    </details>
  </section>;
}

function Indicadores({veiculos}:{veiculos:Veiculo[]}){
  const r=resumoOfertas(veiculos);
  return <>
    <div className="an-dados">{[['Publicados',r.publicadas],['Não publicados',r.inativas],['Na fila',r.fila],
      ['Desatualizados',r.desatualizadas],['Com erro',r.erros],['Veículos sem anúncio',r.semAnuncio]].map(([titulo,n])=>
      <div className="an-caixa" key={titulo}><small>{titulo}</small><b>{n}</b></div>)}</div>
    {r.erros>0&&<p className="an-atencao">Falhas por anúncio · {r.erros} &nbsp; Veículos afetados · {r.veiculos} &nbsp; Contas afetadas · {r.contas}</p>}
  </>;
}
function Fila({painel,operar,ocupado,abrir}:PropsAnuncios&{abrir:(id:string)=>void}){
  const [confirmar,alterar]=useState(false);
  const fila=painel.veiculos.flatMap(v=>v.ofertas.filter(o=>o.pendente||o.erro||o.estado==='Desatualizado').map(o=>({v,o})));
  const contas=new Map(painel.contas.map(c=>[c.id,c]));
  const processavel=fila.some(({o})=>o.pendente&&!o.incerta&&contas.get(o.conta)?.ativa);
  return <>
    <section className="an-caixa an-pilha"><h2>Sincronização</h2>
      <p>{painel.config.automatico?'Automática a cada '+painel.config.intervalo+' min enquanto o piloto está aberto.':'Processamento manual.'} Retiradas têm prioridade.</p>
      <div className="an-linha">
        {!confirmar?<button onClick={()=>alterar(true)}>Sincronizar destinos</button>:<>
          <span>Programar publicações e atualizações de todos os veículos elegíveis?</span>
          <button disabled={ocupado} onClick={async()=>{if(await operar('sincronizar'))alterar(false)}}>Confirmar sincronização</button>
          <button onClick={()=>alterar(false)}>Cancelar</button></>}
        <button className="primario" disabled={ocupado||!processavel||painel.config.pausada} onClick={()=>operar('processar')}>Processar fila</button>
      </div>
      {!processavel&&<small>Nenhum envio disponível agora. Confira as conexões e os retornos pendentes.</small>}
    </section>
    <section className="an-caixa an-pilha"><h2>Pendências ({fila.length})</h2>
      {!fila.length&&<p>Fila em dia. As próximas ações por destino aparecerão aqui.</p>}
      {fila.map(({v,o})=><div key={v.id+o.conta} className="an-linha an-pontas an-item">
        <strong>{v.placa} · {contas.get(o.conta)?.nome}</strong><Selo o={o}/>
        <small>{o.incerta?'Conciliar retorno':o.erro||o.acao}</small>
        <button onClick={()=>abrir(v.id)}>Abrir anúncio {v.placa}</button>
      </div>)}
    </section>
  </>;
}

export default function Anuncios({pedir,estoque}:{pedir:PedirAnuncios;estoque:PedirMidia}){
  const producao=useProducao();
  const [painel,guardar]=useState<PainelAnuncios>();
  const [aba,trocar]=useState(0);
  const [id,focar]=useState('');
  const [busca,buscar]=useState('');
  const [conta,filtrarConta]=useState('');
  const [estado,filtrarEstado]=useState('');
  const [ocupado,aguardar]=useState(false);
  const [venda,confirmar]=useState(false);
  const [aviso,avisar]=useState('');
  const [erro,falhar]=useState('');
  const trava=useRef(false);
  const topo=useRef<HTMLHeadingElement>(null);
  const operar:Operar=useCallback(async(acao:string,dados:Record<string,unknown>={})=>{
    if(trava.current)return false;
    trava.current=true;aguardar(true);avisar('');falhar('');
    try{
      const p=await pedir(acao,dados);
      guardar(p);avisar(producao&&acao==='salvar'?'Conteúdo salvo na loja.':avisos[acao]??'');return true;
    }catch(e){falhar(e instanceof Error?e.message:'Falha ao acessar o painel.');return false}
    finally{trava.current=false;aguardar(false)}
  },[pedir,producao]);
  useEffect(()=>{void operar('listar')},[operar]);
  useEffect(()=>{
    if(!aviso)return;
    const t=setTimeout(()=>avisar(''),5000);
    return ()=>clearTimeout(t);
  },[aviso]);
  function abrir(ciclo:string,indice=aba){
    focar(ciclo);trocar(indice);confirmar(false);avisar('');falhar('');
    topo.current?.focus();
  }
  if(!painel)return erro?<div><p role="alert">{erro}</p><button onClick={()=>operar('listar')}>Tentar novamente</button></div>:
    <p role="status">Carregando anúncios…</p>;
  const props={painel,operar,ocupado};
  const v=painel.veiculos.find(x=>x.id===id);
  if(producao){
    const texto=busca.trim().toLowerCase();
    const lista=painel.veiculos.filter(x=>[x.placa,x.marca,x.modelo,x.versaoModelo].join(' ').toLowerCase().includes(texto));
    return <div className="an-painel">
      <div className="an-linha an-pontas"><h1 tabIndex={-1} ref={topo}>Anúncios</h1>
        <button disabled={ocupado} onClick={()=>operar('listar')}>Atualizar painel</button></div>
      <p className="an-atencao">Portais e site sem conexão. Salve o conteúdo na loja para revisão. A publicação externa está indisponível.</p>
      {(erro||aviso)&&<p role={erro?'alert':'status'}>{erro||aviso}</p>}
      {v?<><button onClick={()=>abrir('')}>Voltar à lista</button>
        <Editor {...props} veiculo={v} estoque={estoque}/></>:
        <section className="an-caixa an-pilha" aria-label="Lista de anúncios">
          <label>Buscar anúncio<input type="search" placeholder="Placa, marca ou modelo" value={busca} onChange={e=>buscar(e.target.value)}/></label>
          {!lista.length&&<p>{painel.veiculos.length?'Nenhum veículo encontrado.':'Cadastre um veículo no estoque para preparar o primeiro anúncio.'}</p>}
          {lista.map(x=><article key={x.id} className="an-item an-linha an-pontas">
            <strong>{x.placa||'Sem placa'} · {x.marca} {x.modelo}</strong>
            <small>{x.totalFotos} fotos · {moeda(x.venda)} · {x.edicao.revisado?'Revisado':'Rascunho'}</small>
            <button onClick={()=>abrir(x.id)}>Abrir anúncio {x.placa||x.modelo}</button>
          </article>)}
        </section>}
    </div>;
  }
  const contas=new Map(painel.contas.map(c=>[c.id,c]));
  const lista=selecionados(painel.veiculos,busca,conta,estado);
  const expiradas=painel.contas.filter(c=>!c.ativa);
  return <div className="an-painel">
    <div className="an-linha an-pontas">
      <div><small>COMERCIAL &nbsp; / &nbsp; {painel.loja}</small><h1 tabIndex={-1} ref={topo}>Anúncios</h1></div>
      <div className="an-linha"><small>Ambiente simulado · {momento(painel.agora)}</small>
        <button disabled={ocupado} onClick={()=>operar('listar')}>Atualizar painel</button></div>
    </div>
    {(erro||aviso)&&<div className="an-recado" role={erro?'alert':'status'}>{erro||aviso}
      <button onClick={()=>{falhar('');avisar('')}} aria-label="Dispensar aviso">×</button></div>}
    <div className="an-linha an-abas">{abas.map((nome,i)=>
      <button key={nome} aria-pressed={aba===i&&!v} onClick={()=>abrir('',i)}>{nome}</button>)}</div>
    {painel.config.pausada&&<p className="an-atencao">Fila pausada. Para processar, retome a sincronização em Conexões.</p>}
    {!!expiradas.length&&<p className="an-atencao">Reconecte em Conexões · {expiradas.map(c=>c.nome).join(', ')}</p>}
    {v?<><div className="an-linha an-pontas">
      <h2>{v.placa} · {v.marca} {v.modelo}</h2>
      <button onClick={()=>abrir('')}>Voltar à lista</button>
    </div>
      {v.apto?<p className="an-ok">Veículo elegível para publicação</p>:
        <p className="an-atencao">{v.vendido?'Venda simulada. Publicações encerradas.':'Pendências · '+v.pendencias.join(' · ')}</p>}
      <Editor {...props} veiculo={v} estoque={estoque}/>
      <div className="an-linha an-pontas"><h2>Destinos</h2>
        {!v.vendido&&<button disabled={ocupado} onClick={()=>confirmar(true)}>Simular venda</button>}</div>
      {venda&&!v.vendido&&<div className="an-caixa an-pilha">
        <p>A simulação encerra os anúncios deste veículo e programa a retirada em todos os destinos. Não é possível desfazer. O estoque e o financeiro permanecem iguais.</p>
        <div className="an-linha"><button onClick={()=>confirmar(false)}>Cancelar</button>
          <button disabled={ocupado} onClick={()=>operar('venda',{ciclo:v.id})}>Confirmar retirada</button></div>
      </div>}
      <div className="an-grade">{v.ofertas.map(o=><Destino key={v.id+o.conta} {...props} v={v} o={o} c={contas.get(o.conta)!}/>)}</div>
    </>:aba===1?<Conexoes {...props}/>:<>
      <Indicadores veiculos={aba===0&&conta?painel.veiculos.map(x=>({...x,ofertas:x.ofertas.filter(o=>o.conta===conta)})):painel.veiculos}/>
      {aba===2?<Fila {...props} abrir={abrir}/>:<>
        <div className="an-linha an-filtros">
          <label>Buscar anúncio<input type="search" placeholder="Placa, marca ou modelo" value={busca} onChange={e=>buscar(e.target.value)}/></label>
          <label>Destino<select value={conta} onChange={e=>filtrarConta(e.target.value)}><option value="">Todos os destinos</option>
            {painel.contas.map(c=><option key={c.id} value={c.id}>{c.portal} · {c.nome}</option>)}</select></label>
          <label>Situação<select value={estado} onChange={e=>filtrarEstado(e.target.value)}><option value="">Todas as situações</option>
            {estados.map(s=><option key={s}>{s}</option>)}</select></label>
        </div>
        <section className="an-caixa an-pilha" aria-label="Lista de anúncios">
          <div className="an-linha an-pontas"><h2>Veículos ({lista.length})</h2><small>Indicadores {conta?'do destino':'de toda a loja'} · uma oferta por destino</small></div>
          {!lista.length&&<p>{!painel.veiculos.length?'Cadastre um veículo no estoque para preparar o primeiro anúncio.':'Nenhum veículo corresponde aos filtros.'}</p>}
          {lista.map(x=><article className="an-item an-carro" key={x.id}>
            <div className="an-pilha"><strong>{x.placa} · {x.marca} {x.modelo}</strong>
              <small>{x.anoModelo} · {x.totalFotos} {x.totalFotos===1?'foto':'fotos'} · {moeda(x.venda)}</small>
              <small>{x.ofertas.filter(o=>o.ativa).length} de {x.ofertas.length} destinos no ar</small>
              {x.apto?<span className="an-ok">Elegível</span>:<small>Pendente · {x.pendencias.join(', ')}</small>}</div>
            <div className="an-linha">{x.ofertas.filter(o=>corresponde(o,conta,estado==='Sem anúncio'?'':estado)).map(o=>
              <div className="an-pilha" key={o.conta}><small>{contas.get(o.conta)?.nome}</small><Selo o={o}/></div>)}</div>
            <button onClick={()=>abrir(x.id)}>Abrir anúncio {x.placa}</button>
          </article>)}
        </section>
      </>}
    </>}
    <small>Todos os retornos são simulados. Nenhum veículo ou contato é enviado a portais externos.</small>
  </div>;
}
