'use client';

import {useState,type FormEvent} from 'react';
import type {Lead,PainelCRM,PropsCRM,PropsLead} from '../../lib/crm';
import {dataAgenda,deslocar,diaBR,horaAgenda,instante,intervaloAgenda,lembretes,motivosInsucesso,
  pagamentos,tiposProposta,vigente} from '../../lib/crm-agenda';
import {formatarDocumento} from '../../lib/pessoas';
import {moeda} from '../../lib/custos';
import {lerValor} from '../../lib/financeiro-veiculo';
import {Dinheiro} from '../estoque/valores';
import './agenda.css';
import {useProducao} from '../producao';

const chave=(l:Lead)=>({id:l.id,versao:l.versao});
const habilita=(l:Lead,acao:string)=>l.acoes_permitidas.includes(acao);
const vendedor=(p:PainelCRM,id:string)=>p.equipe.find(v=>v.id===id)?.nome??'Vendedor indisponível';
const Livre=['Em atendimento','Proposta','Recontato','Agendado'];
const encerrados=['Sucesso','Insucesso','Descartado','Arquivado'];
const filtros=['Hoje / Em dia','Atrasado','Prorrogado','Concluído','Sucesso','Insucesso','Descartado'];
const motivos=(p:PainelCRM)=>[...new Set([...motivosInsucesso,...(p.config.motivos??[])])];
const situacao=(l:Lead,agora:string)=>{
  if(encerrados.includes(l.status))return l.status;
  if(!vigente(l))return 'Concluído';
  if(Date.parse(l.agenda!.quando)<=Date.parse(agora))return 'Atrasado';
  return l.agenda?.prorrogada?'Prorrogado':'Hoje / Em dia';
};
const diaSemana=new Intl.DateTimeFormat('pt-BR',{weekday:'long',timeZone:'UTC'});

function Configurar({painel,operar,ocupado}:PropsCRM){
  const producao=useProducao();
  const [obrigatoria,exigir]=useState(!producao&&!!painel.config.negociacaoObrigatoria);
  const [texto,personalizar]=useState((painel.config.motivos??[]).join('\n'));
  const adicionais=texto.split('\n').map(m=>m.trim()).filter(Boolean);
  const distintos=new Set([...motivosInsucesso,...adicionais].map(m=>m.toLocaleLowerCase('pt-BR')));
  const valido=distintos.size===motivosInsucesso.length+adicionais.length&&adicionais.length<=50&&adicionais.every(m=>m.length<=100);
  const mudou=obrigatoria!==!!painel.config.negociacaoObrigatoria||adicionais.join('\n')!==(painel.config.motivos??[]).join('\n');
  return <details className="ag-bloco">
    <summary>Regras de fechamento</summary>
    <div className="ag-grade">
      {!producao&&<label className="ag-check"><input type="checkbox" checked={obrigatoria} disabled={ocupado}
        onChange={e=>exigir(e.target.checked)}/>Exigir negociação vinculada para registrar sucesso</label>}
      <label>Motivos adicionais de insucesso<textarea value={texto} rows={3} disabled={ocupado}
        onChange={e=>personalizar(e.target.value)}/></label>
      <small>Um motivo por linha, com até 100 caracteres. Os 13 motivos padrão continuam disponíveis.</small>
      {!valido&&<p role="alert">Use até 50 motivos, sem repetir os motivos padrão ou outros itens da lista.</p>}
      <button type="button" disabled={ocupado||!valido||!mudou}
        onClick={()=>void operar('configurarAgenda',{negociacaoObrigatoria:obrigatoria,motivos:adicionais})}>Salvar regras</button>
    </div>
  </details>;
}

function Comandos({lead:l,ocupado,operar}:PropsLead){
  const ativa=vigente(l);
  return <>
    {habilita(l,'visita')&&Livre.includes(l.status)&&<button type="button" disabled={ocupado}
      onClick={()=>void operar('visita',chave(l))}>Confirmar visita</button>}
    {ativa&&habilita(l,'prorrogar')&&<button type="button" disabled={ocupado}
      onClick={()=>void operar('prorrogar',chave(l))}>Prorrogar 7 dias</button>}
    {ativa&&habilita(l,'concluirAgenda')&&<button type="button" disabled={ocupado}
      onClick={()=>void operar('concluirAgenda',chave(l))}>Concluir compromisso</button>}
  </>;
}

export function Agenda(props:PropsCRM){
  const {painel:p}=props;
  const hoje=dataAgenda(p.agora);
  const [data,escolher]=useState(hoje);
  const [semana,alternar]=useState(false);
  const [responsavel,filtrar]=useState('');
  const [estado,ver]=useState('');
  const dias=intervaloAgenda(data,semana);
  const comAgenda=p.leads.filter(l=>l.agenda&&(!responsavel||l.agenda.vendedor===responsavel));
  const doMes=comAgenda.filter(l=>dataAgenda(l.agenda!.quando).slice(0,7)===data.slice(0,7));
  const vencidos=lembretes(comAgenda,p.agora);
  const visiveis=comAgenda.filter(l=>dias.includes(dataAgenda(l.agenda!.quando))&&(!estado||situacao(l,p.agora)===estado))
    .sort((a,b)=>Date.parse(a.agenda!.quando)-Date.parse(b.agenda!.quando));
  const passo=semana?7:1;
  return <section className="rp-agenda" aria-label="Agenda geral">
    <div className="ag-bloco">
      <div className="ag-linha">
        <h3>Agenda da equipe</h3>
        <div className="ag-acoes">
          <button type="button" aria-pressed={!semana} onClick={()=>alternar(false)}>Dia</button>
          <button type="button" aria-pressed={semana} onClick={()=>alternar(true)}>Semana</button>
        </div>
      </div>
      <div className="ag-linha">
        <div className="ag-acoes">
          <button type="button" onClick={()=>escolher(deslocar(data,-passo))}>Anterior</button>
          <button type="button" onClick={()=>escolher(hoje)}>Hoje</button>
          <button type="button" onClick={()=>escolher(deslocar(data,passo))}>Próximo</button>
        </div>
        <label>Data da agenda<input type="date" value={data} onChange={e=>{
          if(e.target.value.length===10)escolher(e.target.value);
        }}/></label>
        <label>Filtrar vendedor<select value={responsavel} onChange={e=>filtrar(e.target.value)}>
          <option value="">Todos os vendedores</option>
          {p.equipe.map(v=><option key={v.id} value={v.id}>{v.nome}</option>)}
        </select></label>
      </div>
      <div className="ag-linha">
        <small>Resumo de {data.slice(5,7)}/{data.slice(0,4)} · Atualizado em {instante(p.agora)} (São Paulo)</small>
        <button type="button" disabled={props.ocupado} onClick={()=>void props.operar('listar')}>Atualizar agenda</button>
      </div>
      <div className="ag-acoes ag-filtros">
        {filtros.map(s=><button key={s} type="button" aria-pressed={estado===s}
          onClick={()=>ver(estado===s?'':s)}>{s} · {doMes.filter(l=>situacao(l,p.agora)===s).length}</button>)}
      </div>
      {vencidos.length>0&&<div className="ag-linha">
        <span className="ag-aviso">{vencidos.length===1?'1 compromisso em atraso':vencidos.length+' compromissos em atraso'}</span>
        <button type="button" onClick={()=>{
          const antigo=vencidos.reduce((a,b)=>Date.parse(a.agenda!.quando)<Date.parse(b.agenda!.quando)?a:b);
          escolher(dataAgenda(antigo.agenda!.quando));ver('Atrasado');
        }}>Ver o mais antigo</button>
      </div>}
    </div>
    {dias.map(dia=>{
      const eventos=visiveis.filter(l=>dataAgenda(l.agenda!.quando)===dia);
      return <section key={dia} className="ag-bloco">
        <h4>{diaBR(dia)} · {diaSemana.format(new Date(dia+'T12:00Z'))}</h4>
        {!eventos.length&&<small>{estado||responsavel?'Sem compromissos para estes filtros.':'Nenhum compromisso neste dia.'}</small>}
        {eventos.map(l=>{
          const s=situacao(l,p.agora);
          return <article key={l.id} className="ag-linha ag-evento">
            <div><strong>{horaAgenda(l.agenda!.quando)} · {l.agenda!.tipo}</strong>
              <small className={s==='Atrasado'?'ag-aviso':''}>{s}</small></div>
            <div><strong>#{l.numero} · {l.nome}</strong><small>{vendedor(p,l.agenda!.vendedor)}</small></div>
            {vigente(l)&&<div className="ag-acoes"><Comandos {...props} lead={l}/></div>}
          </article>;
        })}
      </section>;
    })}
    {p.gestor&&<Configurar {...props}/>}
  </section>;
}

type Formulario=PropsLead&{fechar:()=>void};
const equipe=(p:PainelCRM)=>p.equipe.map(v=><option key={v.id} value={v.id}>{v.nome}</option>);
function Compromisso({painel,lead:l,operar,ocupado,fechar,retorno}:Formulario&{retorno:boolean}){
  const antigo=vigente(l)?l.agenda:undefined;
  const quando=antigo?.quando;
  const vendedores=painel.equipe.filter(v=>!l.responsavel||v.id===l.responsavel);
  const [tipo,trocar]=useState(retorno?'Recontato':antigo?.tipo==='Recontato'?'Visita':antigo?.tipo??'Visita');
  const [horario,marcar]=useState(quando?dataAgenda(quando)+'T'+horaAgenda(quando):'');
  const instanteMarcado=horario+':00-03:00';
  const passado=horario!==''&&Date.parse(instanteMarcado)<=Date.parse(painel.agora);
  async function salvar(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const f=new FormData(e.currentTarget);
    const agenda={tipo,vendedor:f.get('vendedor'),quando:instanteMarcado};
    if(await operar(retorno?'recontato':'agendar',{...chave(l),agenda}))fechar();
  }
  return <form className="ag-grade" aria-label="Compromisso" onSubmit={salvar}>
    <h4>{retorno?'Recontato':antigo?'Remarcar compromisso':'Novo compromisso'}</h4>
    {!retorno&&<label>Tipo de compromisso<select value={tipo} onChange={e=>trocar(e.target.value)}>
      {['Visita','Ligação','Test-drive'].map(t=><option key={t}>{t}</option>)}
    </select></label>}
    <label>Data e hora<input type="datetime-local" required name="quando" step={60} autoFocus
      aria-describedby={passado?'ag-horario-passado':undefined}
      value={horario} onChange={e=>marcar(e.target.value)}/></label>
    {passado&&<p id="ag-horario-passado" className="ag-aviso ag-passado" role="status">
      Esse horário já passou em São Paulo. Se você salvar, o compromisso aparecerá como atrasado.
    </p>}
    <label>Vendedor do compromisso<select name="vendedor" required defaultValue={l.responsavel??antigo?.vendedor??''}>
      <option value="">Escolha o vendedor</option>
      {vendedores.map(v=><option key={v.id} value={v.id}>{v.nome}</option>)}
    </select></label>
    {!vendedores.length?<p role="alert">Responsável indisponível. Transfira a ficha para alguém da equipe ativa.</p>:
      <small>{l.responsavel?'Para marcar com outro vendedor, transfira o atendimento primeiro.':
        'Ao salvar, o vendedor escolhido assumirá o atendimento que está na fila.'}</small>}
    <small>Horário de São Paulo. {antigo&&'O novo horário substitui o lembrete anterior.'}</small>
    <div className="ag-acoes">
      <button type="button" disabled={ocupado} onClick={fechar}>Cancelar</button>
      <button disabled={ocupado||!vendedores.length} className="primario">Salvar compromisso</button>
    </div>
  </form>;
}

function Propor({lead:l,painel,operar,ocupado,fechar}:Formulario){
  const producao=useProducao();
  const [tipo,escolher]=useState('Venda');
  const [forma,pagamento]=useState('À vista');
  const [valor,preco]=useState('');
  const [entrada,adiantar]=useState('');
  const [quitacao,quitar]=useState('');
  const [cpf,documento]=useState('');
  const usaForma=['Venda','Troca','Financiamento'].includes(tipo);
  const credito=usaForma&&forma==='Financiado';
  const total=lerValor(valor),sinal=usaForma?lerValor(entrada||'0'):0;
  const saldo=tipo==='Compra'?lerValor(quitacao||'0'):0;
  const valido=!!total&&saldo!==null&&sinal!==null&&sinal<=total&&(!credito||sinal<total);
  async function salvar(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!valido)return;
    const f=new FormData(e.currentTarget);
    const proposta={tipo,veiculo:String(f.get('veiculo')).trim(),valor:total,
      ...(usaForma&&{forma,entrada:sinal}),
      ...(tipo==='Compra'&&{quitacao:saldo,financiamento:String(f.get('financiamento')).trim()}),
      ...(credito&&{cpf:cpf.replace(/\D/g,''),nascimento:f.get('nascimento'),parcelas:Number(f.get('parcelas'))})};
    if(await operar('proposta',{...chave(l),proposta}))fechar();
  }
  return <form className="ag-grade" aria-label="Proposta" onSubmit={salvar}>
    <h4>Nova proposta</h4>
    <div className="ag-par">
      <label>Tipo de proposta<select value={tipo} autoFocus onChange={e=>{
        escolher(e.target.value);pagamento(e.target.value==='Financiamento'?'Financiado':'À vista');
        documento('');adiantar('');quitar('');
      }}>{tiposProposta.map(t=><option key={t}>{t}</option>)}</select></label>
      {usaForma&&<label>Pagamento<select value={forma} disabled={tipo==='Financiamento'}
        onChange={e=>{pagamento(e.target.value);documento('')}}>
        {pagamentos.map(x=><option key={x}>{x}</option>)}
      </select></label>}
    </div>
    <label>Veículo da proposta<input required name="veiculo" maxLength={150} defaultValue={l.veiculo}/></label>
    <div className="ag-par">
      <Dinheiro rotulo="Valor do veículo" texto={valor} alterar={preco} obrigatorio/>
      {usaForma&&<Dinheiro rotulo="Entrada" texto={entrada} alterar={adiantar}/>}
      {tipo==='Compra'&&<Dinheiro rotulo="Quitação de financiamento" texto={quitacao} alterar={quitar}/>}
    </div>
    {tipo==='Compra'&&<label>Dados do financiamento<textarea name="financiamento" rows={2} maxLength={300}/></label>}
    {credito&&<>
      <div className="ag-par">
        <label>CPF para financiamento<input autoComplete="off" inputMode="numeric" required value={cpf}
          onChange={e=>documento(formatarDocumento(e.target.value,false,'PF'))}/></label>
        <label>Nascimento<input type="date" name="nascimento" required max={dataAgenda(painel.agora)}/></label>
        <label>Parcelas<input type="number" name="parcelas" min={1} max={999} required/></label>
      </div>
      {valido&&<strong aria-live="polite">Principal a financiar {moeda(total!-sinal!)}</strong>}
    </>}
    {!valido&&<small>Informe um valor positivo. A entrada não pode superar o valor do veículo e, no financiamento, deve sobrar saldo.</small>}
    <small>A proposta é uma simulação. {producao?'Não há contratação de crédito ou registro de venda.':'O piloto não contrata crédito nem registra uma venda.'}</small>
    <div className="ag-acoes">
      <button type="button" disabled={ocupado} onClick={fechar}>Cancelar</button>
      <button className="primario" disabled={ocupado||!valido}>Salvar proposta</button>
    </div>
  </form>;
}

function Encerrar({lead:l,painel,operar,ocupado,fechar,descarte}:Formulario&{descarte:boolean}){
  const podeGanhar=['Em atendimento','Proposta','Recontato','Visita'].includes(l.status);
  const [status,selecionar]=useState(descarte?'Descartado':'');
  const [vincular,marcar]=useState(false);
  const [tipo,escolher]=useState('');
  const [usuario,atribuir]=useState('');
  const [motivo,justificar]=useState('');
  const producao=useProducao();
  const obrigatorio=!producao&&!!painel.config.negociacaoObrigatoria;
  const ganho=status==='Sucesso';
  const pronto=!!status&&(ganho?!!usuario&&(!obrigatorio||vincular)&&(!vincular||!!tipo):!!motivo);
  async function salvar(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!pronto)return;
    const f=new FormData(e.currentTarget);
    const dados=descarte?{motivo}:ganho?{status,vendedor:usuario,...(!producao&&vincular&&{
      tipoNegociacao:tipo,negociacao:'SIM-'+l.id})}:{status,motivo,observacaoFinal:String(f.get('observacaoFinal')??'').trim()};
    if(await operar(descarte?'descartar':'finalizar',{...chave(l),...dados}))fechar();
  }
  return <form className="ag-grade" aria-label="Encerramento" onSubmit={salvar}>
    {descarte?<h4>Descartar atendimento</h4>:<>
      <label>Desfecho<select autoFocus required value={status} onChange={e=>{selecionar(e.target.value);justificar('')}}>
        <option value="">Escolha o resultado</option>
        {podeGanhar&&<option>Sucesso</option>}
        <option>Insucesso</option>
      </select></label>
      {!podeGanhar&&<small>{l.status==='Agendado'?'Confirme a visita antes de registrar sucesso.':
        'Inicie o atendimento antes de registrar sucesso.'}</small>}
    </>}
    {ganho&&<>
      <label>Vendedor da venda<select required value={usuario} onChange={e=>atribuir(e.target.value)}>
        <option value="">Selecione o vendedor</option>{equipe(painel)}
      </select></label>
      {!producao&&<><label className="ag-check"><input type="checkbox" checked={vincular} required={obrigatorio}
        onChange={e=>marcar(e.target.checked)}/>Vincular negociação simulada</label>
      <small>{obrigatorio?'Esta loja exige o vínculo para registrar sucesso.':'O vínculo é opcional nesta loja.'}
        {' '}A referência pertence a este atendimento na loja ativa.</small>
      {vincular&&<label>Tipo de negociação<select required value={tipo} onChange={e=>escolher(e.target.value)}>
        <option value="">Escolha o tipo</option>
        {tiposProposta.map(t=><option key={t}>{t}</option>)}
      </select></label>}</>}
    </>}
    {status&&!ganho&&<>
      <label>{descarte?'Motivo do descarte':'Motivo do insucesso'}
        <select required value={motivo} onChange={e=>justificar(e.target.value)}>
          <option value="">Selecione o motivo</option>
          {(descarte?['Inválido','Duplicado']:motivos(painel)).map(m=><option key={m}>{m}</option>)}
        </select>
      </label>
      {!descarte&&<label>Observação final<textarea name="observacaoFinal" rows={3} maxLength={1000}/></label>}
    </>}
    {vigente(l)&&<small>Ao confirmar, o lembrete deste compromisso será encerrado.</small>}
    <div className="ag-acoes">
      <button type="button" disabled={ocupado} onClick={fechar}>Cancelar</button>
      <button disabled={ocupado||!pronto} className="primario">{descarte?'Confirmar descarte':'Confirmar desfecho'}</button>
    </div>
  </form>;
}

type Acao='agendar'|'recontato'|'proposta'|'finalizar'|'descartar';
function Ficha(props:PropsLead){
  const producao=useProducao();
  const {lead:l,painel,ocupado}=props;
  const [acao,abrir]=useState<Acao>();
  const livre=Livre.includes(l.status);
  const encerrado=encerrados.includes(l.status);
  const entrada={...props,fechar:()=>abrir(undefined)};
  const acionar=(a:Acao,texto:string)=>habilita(l,a)&&
    <button type="button" disabled={ocupado} onClick={()=>abrir(a)}>{texto}</button>;
  const remarcando=vigente(l);
  return <section className="rp-agenda ag-bloco" aria-label="Agenda e propostas">
    <h3>Agenda e propostas</h3>
    {l.agenda&&<div className="ag-registro">
      <strong>{l.agenda.tipo} · {instante(l.agenda.quando)}</strong>
      <small>{vendedor(painel,l.agenda.vendedor)} · {situacao(l,painel.agora)}</small>
    </div>}
    {l.visita&&<p>Visita confirmada em {instante(l.visita)}</p>}
    {l.propostas?.map((p,i)=><div key={i} className="ag-registro">
      <div className="ag-linha"><strong>{p.tipo} · {moeda(p.valor)}</strong><small>{instante(p.quando)}</small></div>
      <p>{p.veiculo}{p.forma?' · '+p.forma:''}</p>
      {p.forma&&<small>Entrada {moeda(p.entrada)}{p.parcelas?' · '+p.parcelas+' parcelas · Principal '+moeda(p.principal):''}</small>}
      {p.tipo==='Compra'&&<small>Quitação {moeda(p.quitacao??0)}{p.financiamento?' · '+p.financiamento:''}</small>}
    </div>)}
    {!l.agenda&&!l.visita&&!l.propostas?.length&&<small>Nenhum compromisso ou proposta neste atendimento.</small>}
    {encerrado?<div className="ag-registro">
      <strong>{l.status==='Sucesso'?'Ganho':l.status==='Insucesso'?'Perdido':l.status}
        {l.finalizado?' · '+instante(l.finalizado):''}</strong>
      {l.motivo&&<p>{l.motivo}</p>}
      {l.observacaoFinal&&<p>{l.observacaoFinal}</p>}
      {l.vendedor&&<p>Vendedor · {vendedor(painel,l.vendedor)}</p>}
      {!producao&&l.negociacao&&<small>{l.tipoNegociacao} · Vínculo simulado · Loja de origem {l.lojaOrigem}</small>}
    </div>:acao&&habilita(l,acao)?
      (acao==='agendar'||acao==='recontato'?<Compromisso {...entrada} retorno={acao==='recontato'}/>:
        acao==='proposta'?<Propor {...entrada}/>:<Encerrar {...entrada} descarte={acao==='descartar'}/>):
      <div className="ag-acoes">
        {(livre||l.status==='Visita')&&acionar('agendar',remarcando&&l.status==='Agendado'?'Remarcar':'Agendar')}
        {livre&&acionar('recontato',remarcando&&l.status==='Recontato'?'Remarcar recontato':'Agendar recontato')}
        <Comandos {...props}/>
        {(livre||l.status==='Visita')&&acionar('proposta','Nova proposta')}
        {acionar('finalizar','Finalizar atendimento')}
        {l.status==='Pendente'&&acionar('descartar','Descartar atendimento')}
      </div>}
  </section>;
}

export function Atendimento(props:PropsLead){
  return <Ficha key={props.lead.id} {...props}/>;
}
