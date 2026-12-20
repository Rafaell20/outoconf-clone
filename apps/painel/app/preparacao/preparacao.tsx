import {useEffect,useRef,useState} from 'react';
import {pendencias,relatorioConsulta,type Avaliacao,type Consulta,type Operar,type PainelPreparacao,
  type PedirPreparacao,type Resumo} from '../../lib/preparacao';
import type {PedirAnuncios} from '../../lib/anuncios';
import {Icone} from '../icones';
import Avaliar from './avaliacao';
import type {OperarAvaliacao} from './identificacao';
import Servicos from './servicos';
import './preparacao.css';
import {useProducao} from '../producao';

const quando=(d:string)=>new Date(d).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'});
const rotulos:Record<string,string>={salvar:'Rascunho salvo',solicitar:'Aprovação solicitada',devolver:'Devolução para revisão',
  aprovar:'Avaliação aprovada',consultar:'Consulta solicitada',conciliar:'Consulta conciliada',receber:'Recebimento atualizado',
  reabrir:'Recebimento reaberto',ordem:'Ordem aberta',iniciar:'Serviço iniciado',vistoriar:'Vistoria registrada',finalizar:'Serviço finalizado'};

function baixar(c:Consulta){
  const arquivo=URL.createObjectURL(new Blob([relatorioConsulta(c)],{type:'application/pdf'}));
  const link=document.createElement('a');
  link.href=arquivo;link.download='Consulta-'+c.placa+'-'+c.protocolo.slice(0,8)+'.pdf';
  link.click();setTimeout(()=>URL.revokeObjectURL(arquivo),30000);
}

function Consultas({a,operar,ocupado}:{a:Avaliacao;operar:Operar;ocupado:boolean}){
  const [ativo,ativar]=useState(false),[autorizado,autorizar]=useState(false),[incerta,simular]=useState(false);
  const [tipo,selecionar]=useState('Histórico');
  const [protocolo,renovar]=useState(()=>crypto.randomUUID());
  const ultima=a.consultas.at(-1);
  const pendente=ultima?.resultado==='Incerta';
  const instrucao=!a.placa?'O veículo precisa de uma placa para consulta.':
    !ativo?'Ative o simulador para consultar a placa.':
      !autorizado?'Autorize a despesa de R$ 12,00 para consultar a placa.':'';
  async function enviar(){
    if(await operar('consultar',{tipo,ativo,autorizado,incerta,protocolo})){
      autorizar(false);simular(false);renovar(crypto.randomUUID());
    }
  }
  return <details className="pr-bloco">
    <summary>Consulta veicular</summary>
    <p>Nenhum fornecedor externo conectado. Cada pesquisa concluída lança R$ 12,00 em Custos no piloto.</p>
    {pendente?<div className="pr-acoes"><span>Resposta incerta para {ultima.placa}. Confira o protocolo antes de repetir.</span>
      <button disabled={ocupado} onClick={()=>void operar('conciliar',{protocolo:ultima.protocolo})}>Conciliar consulta</button></div>:
      <fieldset disabled={ocupado} className="pr-acoes">
        <label><input type="checkbox" checked={ativo} onChange={e=>{ativar(e.target.checked);autorizar(false)}}/>Ativar simulador</label>
        {ativo&&<>
          <select aria-label="Tipo de consulta" value={tipo} onChange={e=>selecionar(e.target.value)}>
            <option>Histórico</option><option>Débitos</option></select>
          <label><input type="checkbox" checked={incerta} onChange={e=>simular(e.target.checked)}/>Simular resposta incerta</label>
          <label><input type="checkbox" checked={autorizado} onChange={e=>autorizar(e.target.checked)}/>Autorizar despesa de R$ 12,00</label>
        </>}
        <button disabled={!!instrucao} aria-describedby={instrucao?'pr-condicao':undefined} onClick={enviar}>Consultar placa</button>
        {instrucao&&<small id="pr-condicao" role="status">{instrucao}</small>}
      </fieldset>}
    {!a.consultas.length?<p>Nenhuma consulta neste laudo.</p>:[...a.consultas].reverse().map(c=>
      <div key={c.protocolo} className="pr-linha"><div><strong>{c.placa} · {c.tipo} · {c.resultado}</strong>
        <small>{quando(c.quando)} · Protocolo {c.protocolo}</small></div>
        {c.resultado==='Concluída'&&<button onClick={()=>baixar(c)}>Baixar PDF</button>}</div>)}
  </details>;
}
function Detalhes({a,painel}:{a:Avaliacao;painel:PainelPreparacao}){
  return <details className="pr-bloco"><summary>Laudo e histórico ({a.historico.length})</summary>
    {a.laudo.cliente&&<p>Cliente · {painel.clientes.find(c=>c.id===a.laudo.cliente)?.nome??'Cadastro inativo'}</p>}
    <p>Estado geral · {a.laudo.estado||'A preencher'}</p>
    <p>Perícia · {a.laudo.pericia||'A preencher'}</p>
    <p>Documentação · {a.laudo.documentacao||'A preencher'}</p>
    {a.status==='Aprovada'&&<div className="pr-acoes">{a.laudo.fotos.map((foto,i)=>
      <img key={i} width="140" alt={'Avaliação '+(i+1)} src={foto}/>)}</div>}
    {[...a.historico].reverse().map((h,i)=><div className="pr-linha" key={i}>
      <span>{rotulos[h.acao]??h.acao}{h.motivo?' · '+h.motivo:''}</span><small>{h.autor} · {quando(h.quando)}</small>
    </div>)}
  </details>;
}
function Situacao({item,minimo,ativos}:{item:Resumo;minimo:number;ativos:Set<string>}){
  const {itens,elegivel}=pendencias(item,minimo);
  const publicados=!!item.ciclo&&ativos.has(item.ciclo);
  const faltam=itens.filter(i=>!publicados||i!=='Anúncios');
  return <div className="pr-situacao">
    <strong>{publicados&&elegivel?'Publicado no simulador':elegivel?'Elegível para publicação':item.status==='Aprovada'?'Em preparação':item.status}</strong>
    {faltam.length>0&&<small>Pendências · {faltam.join(' · ')}</small>}
  </div>;
}

export default function Preparacao({pedir,anuncios}:{pedir:PedirPreparacao;anuncios:PedirAnuncios}){
  const producao=useProducao();
  const [ativos,registrar]=useState<Set<string>>(new Set());
  useEffect(()=>{
    if(producao)return;
    let vigente=true;
    anuncios('listar').then(p=>{if(vigente)registrar(new Set(p.veiculos.filter(v=>
      !v.vendido&&!v.bloqueado&&v.ofertas.some(o=>o.ativa)).map(v=>v.id)));}).catch(()=>{if(vigente)registrar(new Set());});
    return ()=>{vigente=false;};
  },[anuncios,producao]);
  const [painel,mostrar]=useState<PainelPreparacao>();
  const [novo,criar]=useState(false),[ocupado,ocupar]=useState(false),[erro,avisar]=useState('');
  const [busca,buscar]=useState(''),[filtro,filtrar]=useState(''),[ciclo,escolher]=useState('');
  const [minimo,ajustar]=useState(1);
  const [confirmacao,informar]=useState('');
  const trava=useRef(false);
  const alerta=useRef<HTMLParagraphElement>(null);
  const atual=painel?.atual??null;
  const operar:OperarAvaliacao=async(acao,dados={},indicar)=>{
    if(trava.current)return false;
    trava.current=true;ocupar(true);avisar('');informar('');
    try{
      const contexto=atual&&!['listar','abrir','configurar'].includes(acao)?{id:atual.id,versao:atual.versao}:{};
      const r=await pedir(acao,{...dados,...contexto});
      mostrar(r);ajustar(r.minimo);criar(false);escolher('');
      if(acao==='configurar')informar('Mínimo salvo. O pátio exige '+r.minimo+(r.minimo===1?' foto.':' fotos.'));
      if(['listar','abrir','aprovar'].includes(acao))window.scrollTo(0,0);
      return true;
    }catch(e){
      if(indicar&&e instanceof Error&&'campo' in e&&(e.campo==='placa'||e.campo==='chassi')){
        indicar({campo:e.campo,motivo:e.message});
        return false;
      }
      avisar(e instanceof Error?e.message:'Não foi possível acessar a preparação.');
      requestAnimationFrame(()=>alerta.current?.focus());
      return false;
    }finally{trava.current=false;ocupar(false)}
  };
  useEffect(()=>{
    let ativo=true;
    pedir('listar').then(r=>{if(ativo){mostrar(r);ajustar(r.minimo)}})
      .catch(()=>{if(ativo)avisar('Não foi possível abrir a preparação. Atualize os dados para tentar novamente.')});
    return ()=>{ativo=false};
  },[pedir]);
  const mensagem=erro&&<p role="alert" className="pr-erro" tabIndex={-1} ref={alerta}>{erro}</p>;
  if(!painel)return mensagem||<p role="status">Consultando a preparação…</p>;
  if(novo||atual)return <div className="pr-raiz">
    <div className="pr-cabeca"><button disabled={ocupado} onClick={()=>void operar('listar')}><Icone nome="antes"/> Voltar à lista</button>
      {atual&&<small>{atual.placa||'Sem placa'} · {atual.marca} {atual.modelo}</small>}</div>
    {mensagem}
    {atual?.status==='Aprovada'?<>
      <div className="pr-linha"><h2>Avaliação aprovada</h2><Situacao ativos={ativos} item={atual} minimo={painel.minimo}/></div>
      <Servicos atual={atual} painel={painel} ocupado={ocupado} operar={operar}/>
    </>:<Avaliar atual={atual} painel={painel} ocupado={ocupado} operar={operar}/>}
    {producao&&<p className="pr-bloco">Consulta veicular indisponível. Nenhum provedor conectado. Os dados da avaliação são preenchidos manualmente.</p>}
    {atual&&<>{!producao&&<Consultas a={atual} ocupado={ocupado} operar={operar}/>}<Detalhes a={atual} painel={painel}/></>}
  </div>;
  const lista=painel.resumos;
  const classificacao=(r:Resumo)=>pendencias(r,painel.minimo).elegivel?'Elegíveis':r.status==='Aprovada'?'Em preparação':r.status;
  const exibidos=lista.filter(r=>(!filtro||classificacao(r)===filtro)&&
    [r.placa,r.marca,r.modelo].join(' ').toLowerCase().includes(busca.toLowerCase().trim()));
  return <div className="pr-raiz">
    <div className="pr-cabeca"><div><div className="rotulo">Estoque / Preparação</div><h1>Avaliações</h1></div>
      <button disabled={ocupado} className="primario" onClick={()=>{avisar('');criar(true)}}>Nova avaliação</button></div>
    {mensagem}
    <div className="pr-metricas">{['Rascunho','Em aprovação','Em preparação','Elegíveis'].map(f=>
      <button key={f} aria-pressed={filtro===f} onClick={()=>filtrar(filtro===f?'':f)}>
        <span>{f}</span><b>{lista.filter(r=>classificacao(r)===f).length}</b></button>)}</div>
    <div className="pr-bloco pr-acoes">
      <label>Veículo em estoque<select value={ciclo} aria-label="Veículo em estoque" onChange={e=>escolher(e.target.value)}>
        <option value="">{painel.estoque.length?'Selecione uma unidade':'Sem veículos disponíveis'}</option>
        {painel.estoque.map(v=><option key={v.id} value={v.id}>{v.placa||'Sem placa'} · {v.marca} {v.modelo}</option>)}
      </select></label>
      <button className="primario" disabled={!ciclo||ocupado} onClick={()=>void operar('salvar',{
        id:crypto.randomUUID(),versao:0,ciclo,laudo:{etapa:1,fotos:[],previsoes:[]}})}>Avaliar em estoque</button>
      <label>Mínimo de fotos no pátio<select value={minimo} disabled={ocupado} onChange={e=>{ajustar(Number(e.target.value));informar('')}}>
        {[1,2,3,4,5,6].map(n=><option key={n}>{n}</option>)}</select></label>
      <button disabled={ocupado||minimo===painel.minimo} onClick={()=>void operar('configurar',{minimo})}>Salvar mínimo</button>
      {confirmacao&&<p role="status" className="pr-sucesso">{confirmacao}</p>}
    </div>
    <section className="pr-bloco">
      <div className="pr-cabeca"><h2>{filtro||'Todos os laudos'} · {exibidos.length}</h2>
        <div className="pr-acoes"><input type="search" aria-label="Buscar avaliação" value={busca}
          placeholder="Placa, marca ou modelo" onChange={e=>buscar(e.target.value)}/>
          {(busca||filtro)&&<button onClick={()=>{filtrar('');buscar('')}}>Limpar filtros</button>}</div>
      </div>
      {!exibidos.length&&<p className="pr-vazio">{lista.length?'Nenhuma avaliação com estes filtros.':
        'Nenhuma avaliação cadastrada. Selecione um veículo do pátio ou inicie uma nova avaliação antes da compra.'}</p>}
      {exibidos.map(r=><article className="pr-linha" key={r.id}>
        <div><strong>{r.placa||'Sem placa'} · {r.marca} {r.modelo}</strong><small>Atualizado em {quando(r.atualizado)}</small></div>
        <Situacao ativos={ativos} item={r} minimo={painel.minimo}/>
        <button disabled={ocupado} aria-label={'Abrir '+(r.placa||r.modelo)} onClick={()=>void operar('abrir',{id:r.id})}>Abrir <Icone nome="depois"/></button>
      </article>)}
    </section>
    <small>A elegibilidade considera a avaliação, o preço, o bloqueio, as fotos, o recebimento e os serviços. {producao?<a href="/conta#anuncios">Preparar conteúdo em Anúncios</a>:'O módulo Anúncios simula a publicação por destino.'}</small>
  </div>;
}
