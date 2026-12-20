'use client';

import {useState,type FormEvent} from 'react';
import {checklist,type Ordem,type PropsFicha,type Operar} from '../../lib/preparacao';
import {centavos,hoje,moeda} from '../../lib/custos';
import Fotos from '../estoque/fotos';
import {Dinheiro} from '../estoque/valores';
import './servicos.css';

const estados:Ordem['status'][]=['A fazer','Fazendo','Finalizado'];
const busca=(texto:string)=>texto.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt-BR').trim();
const dia=(iso:string)=>iso.slice(0,10).split('-').reverse().join('/');
const momento=(iso:string)=>new Date(iso).toLocaleString('pt-BR',{
  timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'
});
const orcado=(o:Ordem)=>o.itens.reduce((total,item)=>total+item.valor,0);

function tempo(inicio:number,fim:number){
  const minutos=Math.max(0,Math.floor((fim-inicio)/60000));
  if(minutos===0)return 'Menos de 1 min';
  const dias=Math.floor(minutos/1440),horas=Math.floor(minutos%1440/60);
  return [dias?dias+' d':'',horas?horas+' h':'',minutos%60?minutos%60+' min':''].filter(Boolean).join(' ');
}

function Relatorio({atual}:{atual:PropsFicha['atual']}){
  const {ordens,previsto,realizado,abertas}=atual;
  const finalizadas=ordens.filter(o=>o.status==='Finalizado');
  const diferenca=realizado-previsto;
  const inicio=Math.min(...ordens.map(o=>Date.parse(o.criado)));
  const agora=Date.now();
  const fim=abertas?agora:Math.max(...finalizadas.map(o=>Date.parse(o.fim||atual.atualizado)));
  const atrasadas=ordens.filter(o=>o.status!=='Finalizado'&&o.prazo<hoje()).length;
  return <section aria-label="Relatório de preparação" className="sv-painel">
    <div className="sv-topo">
      <h3>Relatório de preparação</h3>
      <span className={'sv-selo '+(abertas?'sv-aviso':'')}>{!abertas?'Nenhuma ordem pendente':
        abertas===1?'1 ordem pendente':abertas+' ordens pendentes'}</span>
    </div>
    <dl className="sv-metricas">
      <div><dt>Previsto no laudo</dt><dd>{moeda(previsto)}</dd></div>
      <div><dt>Realizado em serviços</dt><dd>{moeda(realizado)}</dd></div>
      <div><dt>Desvio</dt><dd className={diferenca>0?'sv-alerta':''}>
        {!diferenca?'Dentro do previsto':moeda(Math.abs(diferenca))+(diferenca>0?' acima':' abaixo')+' do previsto'}
      </dd></div>
      <div><dt>Tempo de preparação</dt><dd>{ordens.length?tempo(inicio,fim):'Sem ordens'}</dd></div>
    </dl>
    <small>O realizado soma as despesas das ordens finalizadas. O tempo vai da abertura da primeira ordem
      até {abertas?'esta consulta':'a última finalização'}.</small>
    {ordens.length>0&&<details>
      <summary>Desempenho por serviço · {finalizadas.length} de {ordens.length} finalizadas</summary>
      {atrasadas>0&&<p className="sv-alerta">{atrasadas===1?'Uma ordem em atraso.':atrasadas+' ordens em atraso.'}</p>}
      {ordens.map(o=><div key={o.id} className="sv-linha">
        <div><strong>OS {o.numero} · {o.descricao}</strong><small>{o.nomeFornecedor} · {o.responsavel}</small></div>
        <div>{o.status}<small>{tempo(Date.parse(o.criado),o.fim?Date.parse(o.fim):agora)}</small></div>
        <div>Orçado {moeda(orcado(o))}<small>Realizado {moeda(o.realizado)}</small></div>
      </div>)}
    </details>}
  </section>;
}

function Receber({atual,ocupado,operar}:PropsFicha){
  const salvo=atual.recebimento;
  const [itens,marcar]=useState(salvo?.itens??[]);
  const [despachante,nome]=useState(salvo?.despachante??'');
  const [observacao,anotar]=useState(salvo?.observacao??'');
  const [fotos,definirFotos]=useState(salvo?.fotos??[]);
  const [mensagem,informar]=useState('');
  const [lendo,processar]=useState(false);
  const bloqueado=ocupado||lendo;
  const faltam=checklist.filter(item=>!itens.includes(item));
  const fechado=salvo?.fechado??false;
  async function salvar(fechar:boolean){
    if(bloqueado||fechado||(fechar&&faltam.length))return;
    informar('');
    if(await operar('receber',{fechar,recebimento:{itens,despachante:despachante.trim(),observacao:observacao.trim(),fotos}})){
      informar(fechar?'Recebimento fechado.':'Recebimento parcial salvo.');
    }
  }
  async function reabrir(){
    informar('');
    if(await operar('reabrir'))informar('Recebimento reaberto.');
  }
  return <section aria-label="Recebimento" className="sv-painel" onInput={()=>informar('')}>
    <div className="sv-topo">
      <h3>Recebimento</h3>
      <span className={'sv-selo '+(fechado?'':'sv-aviso')}>{fechado?'Fechado':'Em aberto'} · {itens.length} de {checklist.length}</span>
    </div>
    <div className="sv-check">
      {checklist.map(item=><label key={item}>
        <input type="checkbox" disabled={fechado||bloqueado} checked={itens.includes(item)}
          onChange={e=>marcar(e.target.checked?[...itens,item]:itens.filter(i=>i!==item))}/>{item}
      </label>)}
    </div>
    {fechado?<>
      {despachante&&<p>Despachante · {despachante}</p>}
      {observacao&&<p>{observacao}</p>}
      {fotos.length>0&&<details><summary>Fotos do recebimento ({fotos.length})</summary>
        <Fotos gestor={false} fotos={fotos} ocupado={ocupado} atualizar={definirFotos} processando={processar}/>
      </details>}
      <div className="sv-acoes"><button type="button" disabled={ocupado}
        onClick={reabrir}>Reabrir recebimento</button></div>
    </>:<>
      <div className="sv-par">
        <label>Despachante<input value={despachante} disabled={ocupado} maxLength={120} onChange={e=>nome(e.target.value)}/></label>
        <label>Observações do recebimento<textarea value={observacao} rows={2} disabled={ocupado} maxLength={1000}
          onChange={e=>anotar(e.target.value)}/></label>
      </div>
      <Fotos gestor fotos={fotos} ocupado={bloqueado} atualizar={novas=>{definirFotos(novas);informar('')}} processando={processar}/>
      {faltam.length>0&&<small>Para fechar, confira os itens restantes · {faltam.join(', ')}.</small>}
      <div className="sv-acoes">
        <button type="button" disabled={bloqueado} onClick={()=>salvar(false)}>Salvar parcial</button>
        <button type="button" disabled={bloqueado||!!faltam.length} className="primario" onClick={()=>salvar(true)}>Fechar recebimento</button>
      </div>
    </>}
    {mensagem&&<p role="status" className="av-sucesso">{mensagem}</p>}
  </section>;
}

const novoItem=()=>({descricao:'',valor:''});
function NovaOrdem({painel,operar,ocupado,fechar}:PropsFicha&{fechar:()=>void}){
  const [linhas,alterar]=useState([novoItem()]);
  const [prazo,agendar]=useState('');
  const itens=linhas.map(l=>({descricao:l.descricao.trim(),valor:centavos(l.valor)??0}));
  const total=itens.reduce((s,l)=>s+l.valor,0);
  const valido=total<=99999999999&&itens.every(l=>l.valor>0&&l.descricao);
  function editar(indice:number,valor:Partial<ReturnType<typeof novoItem>>){
    alterar(linhas.map((l,i)=>i===indice?{...l,...valor}:l));
  }
  async function salvar(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!valido||ocupado)return;
    const form=new FormData(e.currentTarget);
    const descricao=String(form.get('descricao')).trim();
    const responsavel=String(form.get('responsavel')).trim();
    if(await operar('ordem',{descricao,responsavel,prazo:form.get('prazo'),fornecedor:form.get('fornecedor'),itens}))fechar();
  }
  return <form className="sv-form" aria-label="Nova ordem de serviço" onSubmit={salvar}>
    <h4>Nova ordem de serviço</h4>
    <div className="sv-par">
      <label>Serviço<input name="descricao" maxLength={160} required autoFocus/></label>
      <label>Fornecedor<select name="fornecedor" defaultValue="" required>
        <option value="">Escolha um fornecedor ativo</option>
        {painel.fornecedores.map(f=><option value={f.id} key={f.id}>{f.nome}</option>)}
      </select></label>
      <label>Responsável<input name="responsavel" maxLength={120} required/></label>
      <label>Prazo<input type="date" name="prazo" required min="2000-01-01" max="2099-12-31"
        value={prazo} onChange={e=>agendar(e.target.value)}/></label>
    </div>
    {prazo&&prazo<hoje()&&<p role="alert" className="sv-alerta">Este prazo já passou. A ordem será criada em atraso.</p>}
    {linhas.map((linha,i)=><div key={i} className="sv-item">
      <label>Descrição do item {i+1}<input maxLength={160} required value={linha.descricao}
        onChange={e=>editar(i,{descricao:e.target.value})}/></label>
      <Dinheiro rotulo={'Valor do item '+(i+1)} texto={linha.valor} alterar={valor=>editar(i,{valor})} obrigatorio/>
      {linhas.length>1&&<button type="button" disabled={ocupado} onClick={()=>alterar(linhas.filter((_,n)=>n!==i))}>
        Remover item {i+1}
      </button>}
    </div>)}
    <div className="sv-topo">
      <button type="button" disabled={ocupado||linhas.length>=20} onClick={()=>alterar([...linhas,novoItem()])}>Adicionar item</button>
      <strong aria-live="polite">Total {moeda(total)}</strong>
    </div>
    {!valido&&<small>{total>99999999999?'O total excede o limite de R$ 999.999.999,99.':'Preencha a descrição e um valor positivo para cada item.'}</small>}
    <div className="sv-acoes">
      <button type="button" disabled={ocupado} onClick={fechar}>Cancelar</button>
      <button disabled={ocupado||!valido} className="primario">Criar ordem</button>
    </div>
  </form>;
}

type AcaoOrdem={ordem:Ordem;operar:Operar;ocupado:boolean};
function Vistoria({ordem,operar,ocupado,fechar}:AcaoOrdem&{fechar:()=>void}){
  const [motivo,justificar]=useState('');
  const [fotos,definir]=useState<string[]>([]);
  const [lendo,processar]=useState(false);
  const ocupadoFoto=ocupado||lendo;
  const pendente=!motivo.trim()||!fotos.length;
  async function confirmar(aprovada:boolean){
    if(ocupadoFoto||pendente)return;
    if(await operar('vistoriar',{ordem:ordem.id,aprovada,motivo:motivo.trim(),fotos}))fechar();
  }
  return <form className="sv-form" aria-label="Vistoria" onSubmit={e=>e.preventDefault()}>
    <h4>Vistoria da OS {ordem.numero} · {ordem.descricao}</h4>
    <label>Parecer<textarea autoFocus required maxLength={300} rows={3} value={motivo} onChange={e=>justificar(e.target.value)}/></label>
    <Fotos gestor fotos={fotos} ocupado={ocupadoFoto} atualizar={definir} processando={processar}/>
    {pendente&&<small>Para aprovar ou reprovar, escreva o parecer e anexe pelo menos uma foto.</small>}
    <div className="sv-acoes">
      <button type="button" disabled={ocupadoFoto} onClick={fechar}>Cancelar</button>
      <button type="button" disabled={ocupadoFoto||pendente} onClick={()=>void confirmar(false)}>Reprovar vistoria</button>
      <button type="button" className="primario" disabled={ocupadoFoto||pendente} onClick={()=>void confirmar(true)}>Aprovar vistoria</button>
    </div>
  </form>;
}

function Cartao({ordem:o,operar,ocupado,inspecionar,fornecedorAtivo}:AcaoOrdem&{inspecionar:()=>void;fornecedorAtivo:boolean}){
  const ultima=o.vistorias.at(-1);
  const finalizado=o.status==='Finalizado';
  return <article aria-label={'OS '+o.numero+' · '+o.descricao} className="sv-cartao">
    <div className="sv-topo"><strong>OS {o.numero}</strong><span className="sv-etapa">{o.status}</span></div>
    <h5>{o.descricao}</h5>
    <div>{o.nomeFornecedor}<small>Responsável · {o.responsavel}</small></div>
    <div className="sv-topo"><strong>Prazo {dia(o.prazo)}</strong>
      {!finalizado&&o.prazo<hoje()&&<span className="sv-selo sv-aviso">Em atraso</span>}
    </div>
    <details>
      <summary>{o.itens.length===1?'1 item':o.itens.length+' itens'} · {moeda(orcado(o))}</summary>
      {o.itens.map((item,i)=><div key={i} className="sv-topo"><span>{item.descricao}</span><strong>{moeda(item.valor)}</strong></div>)}
    </details>
    {ultima&&<>
      <span className={'sv-selo '+(ultima.aprovada?'':'sv-aviso')}>{ultima.aprovada?'Aprovada':'Reprovada · requer correção'}</span>
      <details><summary>Vistorias ({o.vistorias.length})</summary>
        {o.vistorias.map((v,i)=><div className="sv-decisao" key={i}>
          <strong>{v.aprovada?'Aprovada':'Reprovada'}</strong>
          <small>{v.autor} · {momento(v.quando)}</small>
          {v.motivo&&<p>{v.motivo}</p>}
          {v.fotos.map((foto,j)=><a key={j} href={foto} download={'OS-'+o.numero+'-vistoria-'+(i+1)+'-'+(j+1)+'.jpg'}>
            <img src={foto} alt={'Foto '+(j+1)+' da vistoria '+(i+1)}/>Baixar foto {j+1}
          </a>)}
        </div>)}
      </details>
    </>}
    {o.status==='A fazer'&&<button type="button" disabled={ocupado} onClick={()=>void operar('iniciar',{ordem:o.id})}>Iniciar serviço</button>}
    {o.status==='Fazendo'&&<>
      <button type="button" disabled={ocupado} onClick={inspecionar}>Vistoriar</button>
      {!ultima?.aprovada&&<small>A vistoria precisa ser aprovada para finalizar.</small>}
      {!fornecedorAtivo&&<small>O fornecedor está suspenso. Reative o cadastro em Pessoas e reabra a ficha antes de finalizar.</small>}
      <button type="button" className="primario" disabled={ocupado||!ultima?.aprovada||!fornecedorAtivo}
        onClick={()=>void operar('finalizar',{ordem:o.id})}>Finalizar ordem</button>
    </>}
    {finalizado&&<div>Realizado {moeda(o.realizado)}{o.fim&&<small>Conclusão · {momento(o.fim)}</small>}</div>}
  </article>;
}

function Ordens(props:PropsFicha){
  const {atual,painel,operar,ocupado}=props;
  const [quadro,modo]=useState(true);
  const [termo,buscar]=useState('');
  const [nova,criar]=useState(false);
  const [id,inspecionar]=useState('');
  const vistoria=atual.ordens.find(o=>o.id===id);
  const escrevendo=!!vistoria||nova;
  const filtradas=atual.ordens.filter(o=>busca([atual.placa,atual.marca,atual.modelo,'OS '+o.numero,
    o.descricao,o.nomeFornecedor,o.responsavel].join(' ')).includes(busca(termo)));
  const renderizar=(o:Ordem)=><Cartao key={o.id} ordem={o} operar={operar} ocupado={ocupado||escrevendo}
    fornecedorAtivo={painel.fornecedores.some(f=>f.id===o.fornecedor)} inspecionar={()=>inspecionar(o.id)}/>;
  return <section className="sv-painel" aria-label="Ordens de serviço">
    <div className="sv-topo">
      <h3>Ordens de serviço</h3>
      {!escrevendo&&<button className="primario" type="button" disabled={ocupado||!painel.fornecedores.length}
        onClick={()=>{buscar('');criar(true)}}>Nova ordem</button>}
    </div>
    {!painel.fornecedores.length&&<small>Cadastre ou reative um fornecedor em Pessoas para criar a primeira ordem.</small>}
    {nova&&<NovaOrdem {...props} fechar={()=>criar(false)}/>}
    {vistoria&&<Vistoria ordem={vistoria} operar={operar} ocupado={ocupado} fechar={()=>inspecionar('')}/>}
    <div className="sv-topo">
      <input aria-label="Buscar ordem" type="search" placeholder="OS, placa, marca, modelo ou serviço"
        value={termo} onChange={e=>buscar(e.target.value)}/>
      <div className="sv-acoes">
        <button type="button" aria-pressed={quadro} onClick={()=>modo(true)}>Quadro</button>
        <button type="button" aria-pressed={!quadro} onClick={()=>modo(false)}>Lista</button>
      </div>
    </div>
    {!filtradas.length?<p>{atual.ordens.length?'Nenhuma ordem corresponde à busca.':'Nenhuma ordem criada para este veículo.'}</p>:
      quadro?<div className="sv-quadro">{estados.map(estado=>{
        const grupo=filtradas.filter(o=>o.status===estado);
        return <div key={estado} className="sv-coluna">
          <h4>{estado} <span>{grupo.length}</span></h4>
          {grupo.length?grupo.map(renderizar):<small>Nenhuma ordem</small>}
        </div>;
      })}</div>:<div className="sv-lista">{filtradas.map(renderizar)}</div>}
  </section>;
}

export default function Servicos(props:PropsFicha){
  if(props.atual.status!=='Aprovada')return null;
  return <div key={props.atual.id} className="rp-servicos" aria-busy={props.ocupado}>
    <Receber {...props}/>
    <Relatorio atual={props.atual}/>
    <Ordens {...props}/>
  </div>;
}
