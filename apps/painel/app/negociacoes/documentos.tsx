'use client';

import {useEffect,useRef,useState} from 'react';
import type {Documento,PainelDocumentos,PedirDocumentos} from '../../lib/documentos';
import type {Negociacao} from '../../lib/negociacoes';
import {baixarDocumento,textoCompativel} from '../../lib/pdf-negociacao';
import {moeda} from '../../lib/custos';
import {Icone} from '../icones';
import {useProducao} from '../producao';
import {dataHora,numero} from './dados';
import Modelos from './modelos';
import Assinaturas from './assinaturas';
import './documentos.css';

type Props={n:Negociacao;pedir:PedirDocumentos};
export type OperarDocumento=(acao:string,dados:Record<string,unknown>)=>Promise<PainelDocumentos|undefined>;

export default function Documentos(props:Props){
  return <Painel key={props.n.id} {...props}/>;
}

function Painel({n,pedir}:Props){
  const producao=useProducao();
  const [aberto,abrir]=useState(false);
  const [painel,definir]=useState<PainelDocumentos>();
  const [id,escolher]=useState('');
  const [ocupado,ocupar]=useState(false);
  const [erro,falhar]=useState('');
  const [aviso,avisar]=useState('');
  const trava=useRef(false);
  const ativo=useRef(true);
  const alerta=useRef<HTMLParagraphElement>(null);
  const bloco=useRef<HTMLDivElement>(null);
  const simulacao=!producao&&painel?.simulacao===true;
  const documentos=painel?.documentos??[];
  const selecionado=documentos.find(d=>d.id===id)??documentos[0];
  const vigente=n.estado==='Aprovada'||n.estado==='Finalizada';

  useEffect(()=>{ativo.current=true;return ()=>{ativo.current=false}},[]);
  useEffect(()=>{if(erro)alerta.current?.focus()},[erro]);

  async function executar(acao:string,dados:Record<string,unknown>,comprovante=false){
    if(trava.current)return;
    trava.current=true;ocupar(true);falhar('');avisar('');
    let autorizado=false;
    try{
      const resposta=await pedir(acao,{...dados,negociacao:n.id});
      if(!ativo.current)return;
      if(acao==='obter'){
        const original=resposta.documentos.find(d=>d.id===dados.documento);
        if(!original||comprovante&&(!simulacao||!resposta.simulacao||original.estado!=='Assinado'))
          throw new Error('O arquivo não está disponível. Atualize os documentos.');
        autorizado=true;
        await baixarDocumento(original,comprovante);
        return resposta;
      }
      definir(resposta);
      if(acao==='publicar')avisar('Modelo publicado. Os documentos já emitidos ficam preservados.');
      if(acao==='emitir'){
        const novo=resposta.documentos.find(d=>d.modelo===dados.modelo&&d.estado==='Rascunho');
        if(novo)escolher(novo.id);
        avisar('Minuta emitida. Confira o conteúdo antes de baixar.');
        requestAnimationFrame(()=>bloco.current?.focus());
      }
      if(acao==='enviar')avisar('Simulação iniciada. Nenhum e-mail foi enviado.');
      if(acao==='cancelar')avisar('Documento cancelado. O histórico foi preservado.');
      if(acao==='evento')avisar(dados.resultado==='recusar'?'Recusa simulada registrada.':'Assinatura simulada registrada.');
      return resposta;
    }catch(e){
      if(ativo.current){
        if(acao==='obter'&&!autorizado){definir(undefined);escolher('')}
        falhar(e instanceof Error?e.message:'Não foi possível concluir a operação. Confira sua conexão e tente novamente.');
      }
    }finally{
      trava.current=false;
      if(ativo.current)ocupar(false);
    }
  }
  function alternar(){
    abrir(!aberto);
    if(!aberto)void executar('listar',{});
  }
  return <section aria-label="Documentos" aria-busy={ocupado} className="ng-cartao nd-painel">
    <div className="ng-par">
      <div className="nd-titulo">
        <span><Icone nome="arquivo"/></span>
        <div><h2>Documentos</h2><small>Modelos da loja e minutas desta negociação</small></div>
      </div>
      <button type="button" aria-expanded={aberto} disabled={ocupado} onClick={alternar}>
        {aberto?'Recolher documentos':'Documentos e assinaturas'}<Icone nome={aberto?'antes':'depois'}/>
      </button>
    </div>
    {aberto&&<>
      <div className="ng-par nd-abertura">
        <p>{simulacao?'Piloto local. As assinaturas são simuladas, sem efeito jurídico ou envio de e-mail.':
          painel?'A loja pode emitir minutas e baixar o PDF. A assinatura digital não está disponível neste ambiente.':'Consulte os modelos e as minutas da negociação.'}</p>
        <button type="button" onClick={()=>void executar('listar',{})} disabled={ocupado}><Icone nome="atualizar"/> Atualizar documentos</button>
      </div>
      {ocupado&&<p role="status">Processando documentos…</p>}
      {erro&&<p ref={alerta} tabIndex={-1} className="ng-erro" role="alert">{erro}</p>}
      {aviso&&<p role="status" className="ng-aviso"><Icone nome="pago"/>{aviso}</p>}
      {painel&&<>
        <Modelos n={n} painel={painel} ocupado={ocupado} operar={executar} vigente={vigente}/>
        <div ref={bloco} tabIndex={-1} className="nd-emitidos">
          <div className="ng-par">
            <h3>Minutas emitidas · {documentos.length}</h3>
            {selecionado&&<label>Documento emitido
              <select aria-label="Documento emitido" value={selecionado.id} disabled={ocupado} onChange={e=>{
                escolher(e.target.value);falhar('');avisar('');
              }}>
                {documentos.map(d=><option value={d.id} key={d.id}>{d.titulo} · Edição {d.versao} · {d.estado}</option>)}
              </select>
            </label>}
          </div>
          {!selecionado?<p>Nenhuma minuta emitida para esta negociação.</p>:
            <div className="nd-colunas">
              <Minuta d={selecionado} ocupado={ocupado} simulacao={simulacao}
                baixar={comprovante=>void executar('obter',{documento:selecionado.id},comprovante)}/>
              <Assinaturas key={selecionado.id+'-'+selecionado.estado} d={selecionado} vigente={vigente}
                simulacao={simulacao} operar={executar} ocupado={ocupado}/>
            </div>}
        </div>
      </>}
    </>}
  </section>;
}

function Minuta({d,ocupado,baixar,simulacao}:{
  d:Documento;ocupado:boolean;baixar:(comprovante:boolean)=>void;simulacao:boolean;
}){
  const compativel=textoCompativel(d.titulo)&&textoCompativel(d.conteudo);
  return <div className="nd-minuta">
    <article className="nd-folha" aria-label="Minuta emitida">
      <div className="ng-par"><strong>{d.loja}</strong><span>{d.tipo} · {numero(d.numero)}</span></div>
      <h3>{d.titulo}</h3>
      <div className="ng-par"><span>{d.cliente}</span><b>{moeda(d.total)}</b></div>
      <div className="nd-corpo">{d.conteudo}</div>
      <div className="nd-rodape">
        Modelo v{d.versaoModelo} · Edição {d.versao} · Emissão em {dataHora.format(new Date(d.quando))} por {d.autor}
      </div>
    </article>
    <div className="ng-linha">
      <button type="button" disabled={ocupado||!compativel} onClick={()=>baixar(false)}><Icone nome="arquivo"/> Baixar PDF</button>
      {simulacao&&d.estado==='Assinado'&&<button type="button" disabled={ocupado||!compativel} onClick={()=>baixar(true)}>
        <Icone nome="pago"/> Baixar comprovante simulado
      </button>}
    </div>
    {!compativel&&<p className="ng-erro">Há caracteres incompatíveis com o PDF. Revise os dados e faça uma nova emissão.</p>}
  </div>;
}
