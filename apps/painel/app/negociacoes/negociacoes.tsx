'use client';

import {useEffect,useRef,useState} from 'react';
import {moeda} from '../../lib/custos';
import type {CriarNegociacao,PedirNegociacoes} from '../../lib/negociacoes';
import {Icone} from '../icones';
import Assistente from './assistente';
import {Confirmar,Resumo,Totais} from './resumo';
import {estados,normalizar,numero,parcelas,tipos,type Inicio,type Negociacao,type Painel} from './dados';
import './negociacoes.css';

const dataHora=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
const simbolos={'Em aprovação':'aberto',Aprovada:'pago',Finalizada:'pago',Cancelada:'fechar'} as const;
const cores={'Em aprovação':'aguardando',Aprovada:'aprovada',Finalizada:'finalizada',Cancelada:'cancelada'} as const;
const acoes={
  aprovar:{titulo:'Aprovar',confirmar:'Confirmar aprovação',retorno:'Negociação aprovada. A finalização requer uma nova confirmação.'},
  cancelar:{titulo:'Cancelar negociação',confirmar:'Confirmar cancelamento',retorno:'Negociação cancelada.'},
  finalizar:{titulo:'Finalizar negociação',confirmar:'Confirmar finalização',retorno:'Negociação finalizada. Confira os movimentos e o histórico.'},
};
type Acao=keyof typeof acoes;
const acoesDe=(n:Negociacao):Acao[]=>n.estado==='Em aprovação'?['cancelar','aprovar']:n.estado==='Aprovada'?['cancelar','finalizar']:[];
const veiculo=(n:Negociacao)=>[n.placa||n.modelo,n.entrada?.placa||n.entrada?.modelo].filter(Boolean).join(' / ');
const semFiltros={busca:'',tipo:'',estado:''};

function Estado({estado}:{estado:Negociacao['estado']}){
  return <span className={'ng-estado ng-'+cores[estado]}><Icone nome={simbolos[estado]}/> {estado}</span>;
}
function Lista({itens,abrir,novo,bloqueio,filtros,filtrar}:{
  itens:Negociacao[];abrir:(x:string)=>void;novo:()=>void;bloqueio:boolean;
  filtros:typeof semFiltros;filtrar:(f:typeof semFiltros)=>void;
}){
  const {tipo,estado,busca}=filtros;
  const consulta=normalizar(busca);
  const linhas=itens.filter(n=>(!tipo||n.tipo===tipo)&&(!estado||n.estado===estado)&&
    normalizar([n.numero,numero(n.numero),n.clienteNome,n.modelo,n.placa,n.entrada?.placa,n.entrada?.modelo].join(' ')).includes(consulta));
  return <>
    <div className="ng-par">
      <div><div className="rotulo">Comercial</div><h1>Negociações</h1></div>
      <button type="button" className="primario" disabled={bloqueio} onClick={novo}><Icone nome="mais"/> Nova negociação</button>
    </div>
    <div className="ng-indicadores" role="group" aria-label="Filtrar por situação">
      {estados.map(s=>{
        const lista=itens.filter(n=>n.estado===s);
        return <button type="button" key={s} aria-pressed={estado===s} onClick={()=>filtrar({...filtros,estado:s===estado?'':s})}>
          <span><Icone nome={simbolos[s]}/>{s}</span><strong>{lista.length}</strong>
        </button>;
      })}
    </div>
    <div className="ng-cartao ng-lista">
      <div className="ng-filtros">
        <label><Icone nome="busca"/>
          <input type="search" aria-label="Buscar negociação" placeholder="Número, cliente ou veículo"
            value={busca} onChange={e=>filtrar({...filtros,busca:e.target.value})}/>
        </label>
        <select aria-label="Filtrar por tipo" value={tipo} onChange={e=>filtrar({...filtros,tipo:e.target.value})}>
          <option value="">Todos os tipos</option>
          {tipos.map(t=><option key={t}>{t}</option>)}
        </select>
        <select aria-label="Filtrar situação" value={estado} onChange={e=>filtrar({...filtros,estado:e.target.value})}>
          <option value="">Todas as situações</option>
          {estados.map(s=><option key={s}>{s}</option>)}
        </select>
      </div>
      {linhas.length>0?<>
        <div className="ng-linha-lista ng-cabeca" aria-hidden="true">
          <span>Negociação</span><span>Cliente e veículo</span><span>Situação</span><span>Valor</span>
        </div>
        <ul aria-label="Lista de negociações">
          {linhas.map(n=>{
            const inicio=n.historico[0];
            return <li key={n.id}>
              <button type="button" className="ng-linha-lista" aria-label={'Abrir negociação '+n.numero} aria-describedby={'ng-linha-'+n.id} onClick={()=>abrir(n.id)}>
                <span><b>{numero(n.numero)} · {n.tipo}</b><small>{inicio&&dataHora.format(new Date(inicio.quando))}</small></span>
                <span id={'ng-linha-'+n.id}><b>{n.clienteNome}</b><small>{veiculo(n)}</small></span>
                <Estado estado={n.estado}/>
                <span className="ng-preco"><b>{moeda(n.total)}</b><small>{n.tipo==='Compra'?'Compra':n.tipo==='Troca'?'Diferença':'Venda'}</small></span>
                <Icone nome="depois"/>
              </button>
            </li>;
          })}
        </ul>
      </>:<div className="ng-vazio">
        <Icone nome={itens.length?'busca':'arquivo'}/>
        <h2>{itens.length?'Nenhuma negociação encontrada':'Comece uma negociação'}</h2>
        <p>{itens.length?'Tente outro nome, número ou veículo.':'Registre uma compra, venda ou troca para acompanhar os valores e as aprovações da loja.'}</p>
        {itens.length>0&&<button type="button" onClick={()=>filtrar(semFiltros)}>Limpar filtros</button>}
      </div>}
    </div>
  </>;
}

function Movimentos({n}:{n:Negociacao}){
  return <div className="ng-cartao ng-blocos">
    <div>
      <h3>Movimentos</h3>
      {n.estado==='Cancelada'?<p>Cancelada antes da finalização. O estoque e o financeiro foram preservados.</p>:
        n.estado!=='Finalizada'?<p>O estoque e os títulos só mudam após a finalização.</p>:<ul className="ng-efeitos">
          {n.ciclo&&<li><Icone nome="sair"/> Saída · {n.placa||n.modelo}</li>}
          {n.cicloEntrada&&<li><Icone nome="estoque"/> Entrada · {n.entrada?.placa||n.entrada?.modelo}</li>}
          <li><Icone nome="carteira"/> {n.total?parcelas(n.pagamentos.length)+(n.tipo==='Compra'?' a pagar':' a receber'):'Sem títulos financeiros'}</li>
          {n.lead&&<li><Icone nome="pago"/> Atendimento concluído no CRM</li>}
        </ul>}
    </div>
    <div>
      <h3>Histórico</h3>
      <ol className="ng-historico">
        {n.historico.map((h,i)=><li key={i}><Icone nome={simbolos[h.estado]}/>
          <div><b>{h.estado}</b><small>{h.autor} · <time dateTime={h.quando}>{dataHora.format(new Date(h.quando))}</time></small>
          {h.motivo&&<p>{h.motivo}</p>}</div>
        </li>)}
      </ol>
    </div>
  </div>;
}

function Detalhe({n,ocupado,erro,voltar,agir,limparErro}:{
  n:Negociacao;ocupado:boolean;erro:string;voltar:()=>void;agir:(acao:Acao,dados:Record<string,unknown>)=>Promise<boolean>;limparErro:()=>void;
}){
  const [acao,abrir]=useState<Acao>();
  const [motivo,digitar]=useState('');
  const [aviso,avisar]=useState('');
  function cancelar(){abrir(undefined);avisar('');digitar('');limparErro()}
  const permitido=acoesDe(n);
  return <>
    <div className="ng-par">
      <div><div className="rotulo">Negociações / {numero(n.numero)}</div>
        <h1>{n.tipo} · {n.clienteNome}</h1>
      </div>
      <button type="button" disabled={ocupado} onClick={voltar}><Icone nome="antes"/> Voltar à lista</button>
    </div>
    <div className="ng-par ng-acoes">
      <Estado estado={n.estado}/>
      <div className="ng-linha">
        {permitido.map(a=><button key={a} type="button" disabled={ocupado} className={a==='cancelar'?'ng-negativo':'primario'}
          onClick={()=>{limparErro();abrir(a)}}>{acoes[a].titulo}</button>)}
      </div>
    </div>
    <div className="ng-dupla">
      <div className="ng-cartao"><Resumo dados={n}/></div>
      <div className="ng-campos">
        <Totais dados={n}/>
        <Movimentos n={n}/>
      </div>
    </div>
    {acao&&permitido.includes(acao)&&<Confirmar titulo={acoes[acao].titulo+' '+numero(n.numero)+'?'} voltar={cancelar} ocupado={ocupado}>
      <form onSubmit={async e=>{
        e.preventDefault();
        if(ocupado)return;
        if(acao==='cancelar'&&!motivo.trim()){avisar('Informe por que a negociação será cancelada.');return}
        if(await agir(acao,{id:n.id,versao:n.versao,...(acao==='cancelar'?{motivo:motivo.trim()}:{})}))cancelar();
      }}>
        <strong>{n.clienteNome} · {moeda(n.total)}</strong>
        {acao==='cancelar'?<>
          <p>O cancelamento será registrado no histórico. A negociação não poderá ser finalizada.</p>
          <label>Motivo do cancelamento<textarea value={motivo} maxLength={240} rows={3} onChange={e=>{digitar(e.target.value);avisar('')}}/></label>
        </>:acao==='aprovar'?<p>Confirme os valores e os vencimentos acordados. A aprovação libera a etapa de finalização.</p>:<>
          <p>{n.tipo==='Troca'?'O veículo vendido sairá do estoque e o veículo recebido entrará na loja.':n.tipo==='Venda'?'O veículo vendido sairá do estoque.':'O veículo adquirido entrará no estoque.'}</p>
          <p>{n.total?'Os títulos serão registrados como pendentes, sem movimentar o caixa.':'A troca será registrada sem movimentar o caixa e sem gerar títulos.'}</p>
          {n.lead&&<p>O atendimento vinculado será concluído no CRM.</p>}
          <strong>Esta ação é definitiva.</strong>
        </>}
        {(aviso||erro)&&<p className="ng-erro" role="alert">{aviso||erro}</p>}
        <div className="ng-par">
          <button type="button" disabled={ocupado} onClick={cancelar}>Voltar</button>
          <button className={acao==='cancelar'?'ng-negativo':'primario'} disabled={ocupado}>{ocupado?'Aguarde…':acoes[acao].confirmar}</button>
        </div>
      </form>
    </Confirmar>}
  </>;
}

type Props={pedir:PedirNegociacoes;inicio?:Inicio;revisao?:number};
export default function Negociacoes({pedir,inicio,revisao=0}:Props){
  const [painel,definir]=useState<Painel>();
  const [edicao,editar]=useState<{inicio?:Inicio}|null>(inicio?{inicio}:null);
  const [id,selecionar]=useState('');
  const [ocupado,ocupar]=useState(false);
  const [erro,falhar]=useState('');
  const [mensagem,avisar]=useState('');
  const [filtros,filtrar]=useState(semFiltros);
  const trava=useRef(false);
  const alerta=useRef<HTMLDivElement>(null);
  const executar=async(acao:string,dados:Record<string,unknown>={})=>{
    if(trava.current)return;
    trava.current=true;ocupar(true);falhar('');avisar('');
    try{
      const resposta=await pedir(acao,dados);
      definir(resposta);
      return resposta;
    }catch(e){
      falhar(e instanceof Error?e.message:'Não foi possível atualizar a negociação. Confira a conexão e tente novamente.');
    }finally{
      ocupar(false);trava.current=false;
    }
  };
  useEffect(()=>{void executar('listar')},[pedir,revisao]);
  useEffect(()=>{if(erro)alerta.current?.focus()},[erro]);
  const item=painel?.negociacoes.find(n=>n.id===id);
  function abrir(novoId=''){
    selecionar(novoId);editar(null);falhar('');avisar('');window.scrollTo(0,0);
  }
  async function enviar(dados:CriarNegociacao){
    const resposta=await executar('criar',dados);
    if(!resposta)return;
    const criado=resposta.negociacoes.find(n=>n.chave===dados.chave);
    abrir(criado?.id);
    filtrar(semFiltros);
    avisar('Negociação enviada para aprovação.');
  }
  async function agir(acao:Acao,dados:Record<string,unknown>){
    if(!await executar(acao,dados))return false;
    avisar(acoes[acao].retorno);window.scrollTo(0,0);return true;
  }
  return <section aria-label="Negociações" className="rp-negocios" aria-busy={ocupado}>
    {erro&&<div ref={alerta} tabIndex={-1} className="ng-erro ng-par" role="alert">
      <p>{erro}</p>
      <button type="button" disabled={ocupado} onClick={()=>void executar('listar')}><Icone nome="atualizar"/> Atualizar dados</button>
    </div>}
    {mensagem&&<p className="ng-aviso" role="status"><Icone nome="pago"/> {mensagem}</p>}
    {!painel?(!erro&&<p role="status">Carregando negociações…</p>):edicao?
      <Assistente p={painel} inicio={edicao.inicio} ocupado={ocupado} voltar={()=>abrir()} atualizar={()=>void executar('listar')} enviar={enviar}/>:
      item?<Detalhe key={item.id+'-'+item.versao} n={item} ocupado={ocupado} voltar={()=>abrir()} agir={agir} erro={erro} limparErro={()=>falhar('')}/>:
      <Lista itens={painel.negociacoes} abrir={abrir} novo={()=>{editar({});avisar('');falhar('')}} bloqueio={ocupado} filtros={filtros} filtrar={filtrar}/>}
  </section>;
}
