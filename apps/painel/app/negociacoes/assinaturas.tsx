import {useState} from 'react';
import {dataValida,hoje} from '../../lib/custos';
import type {Documento,Signatario} from '../../lib/documentos';
import {Icone} from '../icones';
import {dataHora,dia} from './dados';
import type {OperarDocumento} from './documentos';

type Props={d:Documento;vigente:boolean;simulacao:boolean;operar:OperarDocumento;ocupado:boolean};
const estado:Record<Documento['estado'],string>={
  Rascunho:'cancelada',Pendente:'aguardando',Assinado:'finalizada',Recusado:'revertida',Cancelado:'cancelada',
};
const vazio=():Signatario=>({nome:'',email:'',papel:''});

function Preparar({d,operar,ocupado,voltar}:{d:Documento;operar:OperarDocumento;ocupado:boolean;voltar:()=>void}){
  const [prazo,definir]=useState('');
  const [lista,atualizar]=useState([vazio()]);
  const [erro,avisar]=useState('');
  function alterar(i:number,parte:Partial<Signatario>){
    avisar('');
    atualizar(lista.map((s,j)=>i===j?{...s,...parte}:s));
  }
  function enviar(){
    if(ocupado)return;
    if(!dataValida(prazo)||prazo<hoje()){avisar('Informe uma data a partir de hoje.');return}
    const signatarios=lista.map(s=>({nome:s.nome.trim(),email:s.email.trim().toLowerCase(),papel:s.papel.trim()}));
    if(signatarios.some(s=>!s.nome||!s.papel||!s.email)){avisar('Preencha os dados de cada signatário.');return}
    if(new Set(signatarios.map(s=>s.email)).size!==lista.length){avisar('Use um e-mail diferente para cada signatário.');return}
    void operar('enviar',{documento:d.id,prazo,signatarios});
  }
  return <form className="nd-preparar" onSubmit={e=>{e.preventDefault();enviar()}}>
    <label>Prazo de assinatura<input type="date" min={hoje()} required disabled={ocupado} value={prazo}
      onChange={e=>{avisar('');definir(e.target.value)}}/></label>
    {lista.map((s,i)=><fieldset key={i} disabled={ocupado}>
      <legend>Signatário {i+1}</legend>
      <label>Nome {i+1}<input required maxLength={100} value={s.nome} autoComplete="off" onChange={e=>alterar(i,{nome:e.target.value})}/></label>
      <label>E-mail {i+1}<input type="email" required maxLength={254} value={s.email} autoComplete="off" onChange={e=>alterar(i,{email:e.target.value})}/></label>
      <label>Papel {i+1}<input required maxLength={50} value={s.papel} placeholder="Comprador, representante…"
        onChange={e=>alterar(i,{papel:e.target.value})}/></label>
      {lista.length>1&&<button type="button" className="ng-negativo" onClick={()=>{avisar('');atualizar(lista.filter((_,j)=>j!==i))}}>
        Remover signatário {i+1}
      </button>}
    </fieldset>)}
    <button type="button" disabled={ocupado||lista.length>=8} onClick={()=>atualizar([...lista,vazio()])}>
      <Icone nome="mais"/> Adicionar signatário
    </button>
    {erro&&<p role="alert" className="ng-erro">{erro}</p>}
    <div className="ng-linha">
      <button type="button" disabled={ocupado} onClick={voltar}>Voltar</button>
      <button className="primario" disabled={ocupado}>Enviar para simulação</button>
    </div>
  </form>;
}

export default function Assinaturas({d,vigente,simulacao,operar,ocupado}:Props){
  const [modo,mudar]=useState<'preparar'|'cancelar'|number>();
  const [motivo,escrever]=useState('');
  function voltar(){mudar(undefined);escrever('')}
  const recusar=typeof modo==='number';
  const rascunho=d.estado==='Rascunho';
  const pendente=d.estado==='Pendente';
  const vencido=!!d.prazo&&d.prazo<hoje()&&pendente;
  const interagir=simulacao&&vigente&&pendente&&!vencido;
  const podeCancelar=rascunho||simulacao&&pendente;
  const assinados=d.signatarios.filter(s=>s.assinadoEm).length;
  return <div className="nd-assinaturas">
    <div className="ng-par">
      <h3>{simulacao?'Envelope de teste':'Situação da minuta'}</h3>
      <span className={'ng-estado ng-'+estado[d.estado]}>{d.estado}{d.estado==='Assinado'?' no piloto':''}</span>
    </div>
    {simulacao&&<small>Use dados fictícios. Cada ação simula uma resposta do signatário e não substitui uma assinatura real.</small>}
    {!vigente&&<p>Esta negociação já não admite novas assinaturas.</p>}
    {d.motivo&&<p className="ng-nota"><b>{d.estado==='Recusado'?'Motivo da recusa':'Motivo do cancelamento'}</b><br/>{d.motivo}</p>}
    {d.prazo&&<p className={vencido?'ng-negativo':''}>{vencido?'Prazo encerrado em ':'Prazo de assinatura até '}{dia(d.prazo)}</p>}
    {d.concluidoEm&&<p>Simulação concluída em {dataHora.format(new Date(d.concluidoEm))}.</p>}
    {simulacao&&d.signatarios.length>0&&<>
      <div className="nd-progresso">
        <strong>{assinados}/{d.signatarios.length} assinaturas simuladas</strong>
        <progress aria-label="Assinaturas simuladas" value={assinados} max={d.signatarios.length}/>
      </div>
      <ol className="nd-signatarios">
        {d.signatarios.map((s,i)=><li key={i}>
          <strong>{i+1}. {s.nome} · {s.papel}</strong><small>{s.email}</small>
          {s.assinadoEm?<small className="ng-ok">Assinatura simulada em {dataHora.format(new Date(s.assinadoEm))}</small>:
            interagir&&modo===undefined&&<div className="ng-linha">
              <button type="button" disabled={ocupado} onClick={()=>void operar('evento',{documento:d.id,indice:i,resultado:'assinar'})}>
                Simular assinatura {i+1}
              </button>
              <button type="button" disabled={ocupado} className="ng-negativo" onClick={()=>mudar(i)}>Simular recusa {i+1}</button>
            </div>}
        </li>)}
      </ol>
    </>}
    {modo===undefined&&<>
      {simulacao&&rascunho&&vigente&&<button type="button" disabled={ocupado} className="primario" onClick={()=>mudar('preparar')}>Preparar assinatura</button>}
      {podeCancelar&&<button type="button" className="ng-negativo" disabled={ocupado} onClick={()=>mudar('cancelar')}>Cancelar minuta</button>}
    </>}
    {modo==='preparar'&&simulacao&&rascunho&&vigente&&<Preparar d={d} ocupado={ocupado} operar={operar} voltar={voltar}/>}
    {(recusar&&interagir||modo==='cancelar'&&podeCancelar)&&<form onSubmit={e=>{
      e.preventDefault();
      if(ocupado||!motivo.trim())return;
      if(recusar)void operar('evento',{documento:d.id,indice:modo,resultado:'recusar',motivo:motivo.trim()});
      else void operar('cancelar',{documento:d.id,motivo:motivo.trim()});
    }}>
      <p>{recusar?'Recusa simulada de '+d.signatarios[modo].nome+'.':'O cancelamento encerra esta edição. As versões anteriores permanecem disponíveis para consulta.'}</p>
      <label>{recusar?'Motivo da recusa':'Motivo do cancelamento'}
        <textarea required value={motivo} disabled={ocupado} maxLength={240} rows={3} onChange={e=>escrever(e.target.value)}/>
      </label>
      <div className="ng-linha">
        <button type="button" disabled={ocupado} onClick={voltar}>Voltar</button>
        <button className="ng-negativo" disabled={ocupado||!motivo.trim()}>{recusar?'Confirmar recusa':'Confirmar cancelamento'}</button>
      </div>
    </form>}
  </div>;
}
