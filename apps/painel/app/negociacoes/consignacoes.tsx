import {useState} from 'react';
import {hoje,moeda} from '../../lib/custos';
import {Icone} from '../icones';
import {dataHora,dia,diaLocal,normalizar,tituloSaida,type Painel} from './dados';
import {Confirmar} from './resumo';

export const periodoInicial={de:'',ate:'',autor:''};
type Periodo=typeof periodoInicial;
type Evento={autor:string;quando:string};

export function incluir(f:Periodo,evento?:Evento){
  if(!evento)return !(f.de||f.ate||f.autor);
  const data=diaLocal(evento.quando);
  return (!f.autor||f.autor===evento.autor)&&(!f.de||data>=f.de)&&(!f.ate||data<=f.ate);
}

export function PeriodoHistorico({f,eventos,mudar,devolucoes=false}:{
  f:Periodo;eventos:Evento[];mudar:(periodo:Periodo)=>void;devolucoes?:boolean;
}){
  const autores=Array.from(new Set(eventos.filter(Boolean).map(e=>e.autor))).sort((a,b)=>a.localeCompare(b,'pt-BR'));
  return <div className="ng-periodo">
    <label>{devolucoes?'Registrada por':'Criada por'}
      <select aria-label={devolucoes?'Filtrar responsável':'Filtrar por criador'} value={f.autor} onChange={e=>mudar({...f,autor:e.target.value})}>
        <option value="">Todos</option>
        {autores.map(autor=><option key={autor}>{autor}</option>)}
      </select>
    </label>
    <label>{devolucoes?'Devolvida de':'Criada de'}<input type="date" value={f.de} onChange={e=>mudar({...f,de:e.target.value})}/></label>
    <label>{devolucoes?'Devolvida até':'Criada até'}<input type="date" value={f.ate} onChange={e=>mudar({...f,ate:e.target.value})}/></label>
    <button type="button" disabled={!f.de&&!f.ate&&!f.autor} onClick={()=>mudar(periodoInicial)}>Limpar período e autor</button>
    {f.ate&&f.de>f.ate&&<p role="alert" className="ng-negativo">A data inicial precisa ser anterior ou igual à final.</p>}
  </div>;
}

type Veiculo=Painel['veiculos'][number];
type Props={
  p:Painel;ocupado:boolean;erro:string;limparErro:()=>void;voltar:()=>void;vender:(ciclo:string)=>void;
  devolver:(dados:Record<string,unknown>)=>Promise<boolean>;
};
export default function Consignacoes({p,ocupado,erro,limparErro,voltar,vender,devolver}:Props){
  const [busca,buscar]=useState('');
  const [periodo,filtrar]=useState(periodoInicial);
  const [alvo,selecionar]=useState<Veiculo>();
  const [termo,referenciar]=useState('');
  const [motivo,informar]=useState('');
  const consulta=normalizar(busca);
  const filtra=(v:{placa?:string;modelo:string;proprietario?:string})=>
    normalizar([v.placa,v.modelo,v.proprietario].join(' ')).includes(consulta);
  const ativos=p.veiculos.filter(v=>v.consignado&&filtra(v));
  const historico=p.devolucoes??[];
  const devolucoes=historico.filter(d=>filtra(d)&&incluir(periodo,d));
  const hojeLocal=hoje();
  const vigente=alvo&&p.veiculos.some(v=>v.id===alvo.id&&v.versao===alvo.versao&&v.consignado);
  function fechar(){selecionar(undefined);limparErro();referenciar('');informar('')}
  return <>
    <div className="ng-par">
      <div><div className="rotulo">Negociações / Estoque de terceiros</div><h1>Consignações</h1></div>
      <button type="button" onClick={voltar} disabled={ocupado}><Icone nome="antes"/> Voltar à lista</button>
    </div>
    <div className="ng-cartao ng-campos">
      <div className="ng-par">
        <h2>Disponíveis na loja · {ativos.length}</h2>
        <label className="ng-busca">
          <Icone nome="busca"/>
          <input type="search" aria-label="Buscar consignação" placeholder="Placa, modelo ou proprietário"
            value={busca} onChange={e=>buscar(e.target.value)}/>
        </label>
      </div>
      {!ativos.length&&<p>{busca?'Nenhum consignado disponível com essa busca.':'Não há consignados disponíveis. Confira as entradas e os bloqueios no estoque.'}</p>}
      <ul className="ng-consignados">
        {ativos.map(v=>{
          const nome=v.placa||v.modelo;
          const expirado=v.prazo&&v.prazo<hojeLocal;
          return <li key={v.id}>
            <div className="ng-par">
              <h3>{v.marca} {v.modelo}</h3><strong>{v.placa||'Sem placa'}</strong>
            </div>
            <dl>
              <div><dt>Proprietário</dt><dd>{v.proprietario}</dd></div>
              <div><dt>Preço de venda</dt><dd>{moeda(v.venda)}</dd></div>
              <div><dt>Repasse</dt><dd>{v.repasse!=null?moeda(v.repasse):'Indisponível'}</dd></div>
              {v.contrato&&<div><dt>Contrato</dt><dd>{v.contrato}</dd></div>}
              {v.prazo&&<div><dt>{expirado?'Prazo vencido':'Prazo'}</dt><dd className={expirado?'ng-destaque':''}>{dia(v.prazo)}</dd></div>}
            </dl>
            <div className="ng-par">
              <button type="button" aria-label={'Devolver '+nome} disabled={ocupado}
                onClick={()=>{limparErro();selecionar(v)}}>Devolver</button>
              <button type="button" aria-label={'Vender '+nome} className="primario" disabled={ocupado}
                onClick={()=>vender(v.id)}>Vender <Icone nome="seta"/></button>
            </div>
          </li>;
        })}
      </ul>
    </div>
    <div className="ng-cartao ng-campos">
      <h2>Histórico de devoluções · {devolucoes.length}</h2>
      <PeriodoHistorico devolucoes f={periodo} eventos={historico} mudar={filtrar}/>
      {!devolucoes.length&&<p>{historico.length?'Nenhuma devolução corresponde aos filtros.':'Nenhuma devolução registrada.'}</p>}
      <ol className="ng-devolucoes">
        {devolucoes.map(v=><li key={v.ciclo}>
          <div className="ng-par">
            <strong>{v.placa||'Sem placa'} · {v.modelo}</strong>
            <small>{v.autor} · <time dateTime={v.quando}>{dataHora.format(new Date(v.quando))}</time></small>
          </div>
          <p>{v.proprietario} · Termo {v.termo}</p><small>{v.motivo}</small>
        </li>)}
      </ol>
    </div>
    {alvo&&<Confirmar titulo="Devolver ao proprietário?" ocupado={ocupado} voltar={fechar}>
      <form onSubmit={async e=>{
        e.preventDefault();
        if(ocupado||!vigente||!termo.trim()||!motivo.trim())return;
        if(await devolver({ciclo:alvo.id,versaoEstoque:alvo.versao,termo:termo.trim(),motivo:motivo.trim()})){
          fechar();filtrar(periodoInicial);buscar('');
        }
      }}>
        <div><strong>{tituloSaida(alvo)}</strong><p>Proprietário · {alvo.proprietario}</p></div>
        <p>A devolução retira o veículo do estoque sem gerar títulos ou pagamentos. Registre a referência do termo e guarde o documento com a loja.</p>
        <label>Referência do termo<input required maxLength={120} value={termo} onChange={e=>referenciar(e.target.value)}/></label>
        <label>Motivo da devolução<textarea required rows={3} maxLength={240} value={motivo} onChange={e=>informar(e.target.value)}/></label>
        {(!vigente||erro)&&<p role="alert" className="ng-erro">{!vigente?'O estoque mudou. Feche esta janela e confira os dados atuais.':erro}</p>}
        <div className="ng-par">
          <button type="button" disabled={ocupado} onClick={fechar}>Voltar</button>
          <button type="submit" className="primario" disabled={ocupado||!vigente||!motivo.trim()||!termo.trim()}>Confirmar devolução</button>
        </div>
      </form>
    </Confirmar>}
  </>;
}
