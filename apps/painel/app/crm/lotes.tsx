'use client';

import {useState} from 'react';
import {etapas,quadros,type PropsCRM} from '../../lib/crm';
import {instante,motivosInsucesso,tiposProposta} from '../../lib/crm-agenda';
import {previaLote,regrasIniciais,type Destino,type Filtros,type Lote,type Regras} from '../../lib/crm-lotes';
import './lotes.css';
import {useProducao} from '../producao';

const opcoes=(valores:readonly string[])=>valores.map(v=><option key={v}>{v}</option>);
const distintos=(itens:string[])=>[...new Set(itens.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
const motivos=(p:PropsCRM)=>distintos([...motivosInsucesso,...(p.painel.config.motivos??[])]);
const quantidade=(n:number,singular:string,plural:string)=>n+' '+(n===1?singular:plural);

type Revisao={id:string;filtros:Filtros;destino:Destino;itens:{id:string;versao:number}[]};
function Historico({painel,operar,ocupado}:PropsCRM){
  const [reverter,escolher]=useState('');
  const membro=(id?:string)=>painel.equipe.find(p=>p.id===id)?.nome??(id?'Usuário '+id:'Fila do quadro');
  function descricao(d:Destino){
    return d.tipo==='Status'?'Alterar para '+d.status:
      [d.quadro,membro(d.responsavel??undefined),d.pendente?'Voltar a Pendente':'Manter situação'].join(' · ');
  }
  async function desfazer(l:Lote){
    if(await operar('reverter',{id:l.id}))escolher('');
  }
  return <section className="lt-caixa" aria-label="Histórico de lotes">
    <h3>Histórico de lotes</h3>
    {!painel.lotes.length&&<p>Nenhum lote confirmado nesta loja.</p>}
    {painel.lotes.map(l=><article key={l.id} className="lt-linha">
      <div>
        <small>{instante(l.criado)} · {membro(l.autor)}</small>
        <h4>{l.destino.tipo==='Status'?'Situação':'Transferência'} · {l.filtros.quadro}</h4>
        <p>{descricao(l.destino)}</p>
        <div className="lt-contagem">
          <strong>{l.estado}</strong><span>{quantidade(l.total,'selecionado','selecionados')}</span>
          {l.processado&&<span>{quantidade(l.processados,'processado','processados')}</span>}
          {l.revertido&&<span>{quantidade(l.revertidos,'revertido','revertidos')}</span>}
        </div>
        {!!l.conflitos.length&&<p className="lt-aviso">
          {quantidade(l.conflitos.length,'conflito','conflitos')} · {l.conflitos.map(x=>x.fase+' nº '+x.numero).join(', ')}.
          {' '}As alterações posteriores foram preservadas.
        </p>}
        <details>
          <summary>Filtros e execução</summary>
          <p>{Object.values(l.filtros).filter(Boolean).join(' · ')}</p>
          {l.processado&&<p>Processado por {membro(l.executor)} em {instante(l.processado)}</p>}
          {l.revertido&&<p>Revertido por {membro(l.reversor)} em {instante(l.revertido)}</p>}
        </details>
      </div>
      {l.estado==='Pendente'&&<button disabled={ocupado} className="primario"
        onClick={()=>operar('processarLote',{id:l.id})}>Processar lote</button>}
      {l.estado==='Processado'&&l.processados>0&&(reverter===l.id?<div>
        <p>Restaurar os atendimentos sem edições posteriores?</p>
        <div className="lt-acoes">
          <button disabled={ocupado} onClick={()=>escolher('')}>Cancelar</button>
          <button disabled={ocupado} onClick={()=>desfazer(l)}>Confirmar reversão</button>
        </div>
      </div>:<button disabled={ocupado} onClick={()=>escolher(l.id)}>Reverter lote</button>)}
    </article>)}
  </section>;
}

function Confirmar(p:PropsCRM){
  const producao=useProducao();
  const {painel,operar,ocupado}=p;
  const [f,filtrar]=useState<Filtros>({quadro:'Vendas',status:'Todos'});
  const [d,alterar]=useState<Destino>({tipo:'Transferir',quadro:'Vendas',responsavel:null,pendente:false});
  const [pedido,revisar]=useState<Revisao>();
  const [aviso,avisar]=useState('');
  const previa=previaLote(painel.leads,f,d);
  const equipe=painel.equipe.map(u=><option key={u.id} value={u.id}>{u.nome}</option>);
  const periodoInvalido=!!f.de&&!!f.ate&&f.de>f.ate;
  const mudar=(campo:keyof Filtros)=>(e:{target:{value:string}})=>filtrar({...f,[campo]:e.target.value});
  const pendente=d.tipo==='Transferir'&&d.pendente||d.status==='Pendente';
  async function gravar(){
    if(pedido&&await operar('lote',pedido)){
      revisar(undefined);
      avisar(producao?'Lote confirmado. Use Processar lote para aplicar as alterações.':'Lote confirmado. O piloto processa a fila a cada minuto. Para antecipar, use Processar lote.');
    }
  }
  return <form className="lt-caixa" onSubmit={e=>{
    e.preventDefault();
    if(ocupado||pedido||!previa.itens.length||periodoInvalido)return;
    avisar('');
    revisar({id:crypto.randomUUID(),filtros:f,destino:d,itens:previa.itens});
  }}>
    <h3>Novo lote</h3>
    <fieldset disabled={ocupado||!!pedido} className="lt-campos">
      <legend>Origem</legend>
      <label>Quadro de origem<select value={f.quadro} onChange={mudar('quadro')}>{opcoes(quadros)}</select></label>
      <label>Situação atual<select value={f.status} onChange={mudar('status')}>{opcoes(['Todos',...etapas])}</select></label>
      <label>Buscar atendimentos<input type="search" placeholder="Nome, telefone, e-mail ou placa" maxLength={120}
        value={f.busca??''} onChange={mudar('busca')}/></label>
      <label>Responsável atual<select value={f.responsavel??''} onChange={mudar('responsavel')}>
        <option value="">Todos</option><option value="fila">Fila do quadro</option>{equipe}
      </select></label>
      <label>Origem<select value={f.origem??''} onChange={mudar('origem')}>
        <option value="">Todas</option>{opcoes(distintos(painel.leads.map(l=>l.origem)))}
      </select></label>
      <label>Etiqueta<select value={f.tag??''} onChange={mudar('tag')}>
        <option value="">Todas</option>{opcoes(distintos(painel.leads.flatMap(l=>l.tags)))}
      </select></label>
      <label>Tipo de atendimento<select value={f.tipo??''} onChange={mudar('tipo')}>
        <option value="">Todos</option>{opcoes(['Novo','Resgate'])}
      </select></label>
      <label>Criado de<input type="date" value={f.de??''} onChange={mudar('de')}/></label>
      <label>Até<input type="date" min={f.de} value={f.ate??''} onChange={mudar('ate')}/></label>
    </fieldset>
    {periodoInvalido&&<p role="alert">A data final deve ser igual ou posterior à inicial.</p>}
    <fieldset disabled={ocupado||!!pedido} className="lt-campos">
      <legend>Destino</legend>
      <label>Ação<select value={d.tipo} onChange={e=>alterar(e.target.value==='Transferir'
        ?{tipo:'Transferir',quadro:'Vendas',responsavel:null,pendente:false}:{tipo:'Status',status:'Em atendimento'})}>
        <option value="Transferir">Transferir atendimentos</option><option value="Status">Alterar situação</option>
      </select></label>
      {d.tipo==='Transferir'?<>
        <label>Quadro de destino<select value={d.quadro} onChange={e=>alterar({...d,quadro:e.target.value})}>
          {opcoes(quadros)}
        </select></label>
        <label>Transferir para<select value={d.responsavel??''} onChange={e=>alterar({...d,responsavel:e.target.value||null})}>
          <option value="">Fila do quadro</option>{equipe}
        </select></label>
        <label>Após transferir<select value={d.pendente?'voltar':'manter'} onChange={e=>alterar({...d,pendente:e.target.value==='voltar'})}>
          <option value="manter">Manter situação atual</option><option value="voltar">Voltar a Pendente</option>
        </select></label>
      </>:<>
        <label>Nova situação<select value={d.status} onChange={e=>alterar({tipo:'Status',status:e.target.value})}>
          {opcoes(['Em atendimento','Pendente','Insucesso','Descartado','Sucesso','Arquivado'])}
        </select></label>
        {['Insucesso','Descartado'].includes(d.status??'')&&<label>Motivo<select required value={d.motivo??''}
          onChange={e=>alterar({...d,motivo:e.target.value})}><option value="">Selecione</option>
          {opcoes(d.status==='Insucesso'?motivos(p):['Inválido','Duplicado'])}</select></label>}
        {d.status==='Sucesso'&&<>
          <label>Vendedor<select required value={d.vendedor??''} onChange={e=>alterar({...d,vendedor:e.target.value})}>
            <option value="">Selecione</option>{equipe}</select></label>
          {!producao&&<label>Vínculo simulado por atendimento<select required={painel.config.negociacaoObrigatoria}
            value={d.tipoNegociacao??''} onChange={e=>alterar({...d,tipoNegociacao:e.target.value})}>
            <option value="">Sem vínculo</option>{opcoes(tiposProposta)}</select></label>}
        </>}
      </>}
    </fieldset>
    {pendente&&<p className="lt-aviso">Voltar a Pendente encerra os compromissos vigentes.</p>}
    <div className="lt-previa" aria-live="polite">
      <div>
        <div className="lt-contagem">
          <span>{quantidade(previa.filtrados,'filtrado','filtrados')}</span>
          <span>{quantidade(previa.elegiveis,'elegível','elegíveis')}</span>
          <strong>{quantidade(previa.itens.length,'será processado','serão processados')}</strong>
        </div>
        <small>Até 100 por lote, do menor número ao maior. Atendimentos aguardando aceite ficam de fora.</small>
      </div>
      {!pedido&&<button className="primario" disabled={ocupado||!previa.itens.length||periodoInvalido}>Revisar lote</button>}
    </div>
    {pedido&&<div className="lt-acoes">
      <strong>{quantidade(pedido.itens.length,'atendimento selecionado','atendimentos selecionados')}</strong>
      <button type="button" disabled={ocupado} onClick={()=>revisar(undefined)}>Cancelar</button>
      <button type="button" className="primario" disabled={ocupado} onClick={gravar}>Confirmar lote</button>
    </div>}
    {aviso&&<p role="status">{aviso}</p>}
  </form>;
}

function Automacoes(p:PropsCRM){
  const producao=useProducao();
  const {painel,operar,ocupado}=p;
  const salva=painel.config.automacao;
  const [r,mudar]=useState<Regras>(()=>producao?{...(salva??regrasIniciais),posVenda:false,aceite:false}:salva??regrasIniciais);
  const ultima=salva?.ultima;
  const alterada=!salva||(Object.keys(regrasIniciais) as (keyof Regras)[]).some(campo=>
    JSON.stringify(r[campo])!==JSON.stringify(salva[campo]));
  const marcar=(chave:keyof Regras,nome:string)=><label className="lt-check">
    <input type="checkbox" checked={!!r[chave]} onChange={e=>mudar({...r,[chave]:e.target.checked})}/>{nome}
  </label>;
  const numero=(chave:'dias'|'atraso'|'meses'|'inatividade'|'minutos',nome:string,min:number,max:number)=>
    <label>{nome}<input type="number" required min={min} max={max}
      value={Number.isNaN(r[chave])?'':r[chave]} onChange={e=>mudar({...r,[chave]:e.target.valueAsNumber})}/></label>;
  const disponiveis=motivos(p);
  const removidos=r.motivos.filter(m=>!disponiveis.includes(m));
  const faltaMotivo=(r.resgate||r.prospeccao)&&!r.motivos.length;
  const bloqueado=ocupado||!!removidos.length||faltaMotivo||r.posVenda&&!r.aceite;
  return <form className="lt-caixa" onSubmit={e=>{
    e.preventDefault();
    if(!bloqueado)void operar('configurarAutomacao',{regras:r});
  }}>
    <h3>Automações da loja</h3>
    <p>{producao?'Salve as regras e use Executar agora para criar atendimentos internos. Mensagens de pós-venda indisponíveis até a conexão de um provedor.':'O piloto executa as regras diariamente enquanto está ligado, no horário de São Paulo. O simulador cria atendimentos internos e registra o pós-venda sem enviar mensagens.'}</p>
    <fieldset disabled={ocupado} className="lt-campos">
      <legend>Resgate e prospecção</legend>
      {marcar('resgate','Resgatar insucessos')}
      {numero('dias','Dias até o resgate',1,365)}
      {numero('atraso','Dias de atraso da agenda',0,365)}
      {marcar('prospeccao','Prospectar após insucesso')}
      {numero('meses','Meses até a prospecção',1,12)}
      <small>Use zero no atraso para desativar o resgate de compromissos vencidos.</small>
    </fieldset>
    {!!removidos.length&&<div>
      <p className="lt-aviso" role="alert">Estes motivos saíram do cadastro da loja. Remova-os das regras antes de salvar ou executar.</p>
      <ul>{removidos.map(m=><li key={m}>{m}</li>)}</ul>
      <button type="button" disabled={ocupado}
        onClick={()=>mudar({...r,motivos:r.motivos.filter(m=>disponiveis.includes(m))})}>
        Remover motivos indisponíveis
      </button>
    </div>}
    {(r.resgate||r.prospeccao)&&<fieldset disabled={ocupado} className="lt-campos">
      <legend>Motivos de insucesso</legend>
      {disponiveis.map(m=><label key={m} className="lt-check">
        <input type="checkbox" checked={r.motivos.includes(m)} onChange={e=>mudar({...r,motivos:e.target.checked
          ?[...r.motivos,m]:r.motivos.filter(x=>x!==m)})}/>{m}
      </label>)}
    </fieldset>}
    <fieldset disabled={ocupado} className="lt-campos">
      <legend>Aniversários na prospecção</legend>
      {marcar('aniversario','Aniversário do cliente')}
      {marcar('compra','Aniversário da compra')}
      {marcar('financiamento','Aniversário do financiamento')}
    </fieldset>
    <small>Compra e financiamento usam a data de sucesso no CRM e a última proposta{producao?'':', em simulação'}.</small>
    {!producao&&<>
    <fieldset disabled={ocupado} className="lt-campos">
      <legend>Pós-venda simulado</legend>
      {marcar('posVenda','Simular pós-venda')}
      {r.posVenda&&<>
        <label>Canal<select value={r.canal} onChange={e=>mudar({...r,canal:e.target.value})}>
          {opcoes(['WhatsApp','E-mail'])}
        </select></label>
        {numero('inatividade','Dias de inatividade',1,365)}
        {numero('minutos','Minutos de espera',0,1440)}
        {marcar('aceite','Aceito os riscos da simulação de pós-venda')}
      </>}
    </fieldset>
    </>}
    {faltaMotivo&&<p className="lt-aviso">Escolha ao menos um motivo de insucesso.</p>}
    {r.posVenda&&!r.aceite&&<p className="lt-aviso">Confirme o aceite de risco para salvar o pós-venda.</p>}
    <div className="lt-acoes">
      <button className="primario" disabled={bloqueado}>Salvar regras</button>
      <button type="button" disabled={bloqueado||alterada} onClick={()=>operar('executarAutomacao')}>Executar agora</button>
      {alterada&&<small>Salve as regras antes de executar.</small>}
    </div>
    {ultima&&<p role="status">Última execução em {instante(ultima.quando)} · {quantidade(ultima.criados,'atendimento criado','atendimentos criados')}
      {!producao&&' · '+quantidade(ultima.mensagens,'mensagem simulada','mensagens simuladas')}</p>}
  </form>;
}

export default function Lotes(p:PropsCRM){
  const [aba,trocar]=useState('Lotes');
  if(!p.painel.gestor)return null;
  return <section className="rp-lotes" aria-label="Operações em lote">
    <div className="lt-acoes">
      {['Lotes','Automações'].map(a=><button key={a} disabled={p.ocupado}
        aria-pressed={aba===a} onClick={()=>trocar(a)}>{a}</button>)}
    </div>
    {aba==='Lotes'?<><Confirmar {...p}/><Historico {...p}/></>:<Automacoes {...p}/>}
  </section>;
}
