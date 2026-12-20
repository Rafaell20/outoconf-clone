import {useEffect,useRef,type ReactNode} from 'react';
import {moeda} from '../../lib/custos';
import type {EntradaVeiculo} from '../../lib/estoque';
import {Icone} from '../icones';
import {dia,parcelas,type Tipo,type Negociacao} from './dados';

type Valores=Pick<Negociacao,'tipo'|'preco'|'total'|'servicos'|'desconto'|'entrada'|'consignado'|'margem'|'repasse'|'proprietario'|'contrato'>&{estado?:Negociacao['estado']};
export function Totais({dados:d,children}:{dados:Valores;children?:ReactNode}){
  const compra=d.tipo==='Compra';
  const margem=d.repasse!=null?d.margem??d.preco-d.desconto-d.repasse:null;
  const encerrada=d.estado==='Revertida'||d.estado==='Cancelada';
  return <aside className="ng-cartao ng-conta" aria-label="Composição do valor">
    <div className="ng-par"><h3>Resumo financeiro</h3><Icone nome="carteira"/></div>
    <dl>
      <div><dt>{compra?'Valor de compra':'Preço de venda'}</dt><dd>{moeda(d.preco)}</dd></div>
      {!compra&&<>
        <div><dt>Desconto</dt><dd>{d.desconto>0?'− ':''}{moeda(d.desconto)}</dd></div>
        <div><dt>Serviços</dt><dd>{d.servicos>0?'+ ':''}{moeda(d.servicos)}</dd></div>
        {d.tipo==='Troca'&&<div><dt>Veículo na troca</dt><dd>− {moeda(d.entrada?.compra||0)}</dd></div>}
      </>}
    </dl>
    <div className="ng-valor">
      <span>{encerrada?'Valor original':compra?'A pagar':d.total===0?'Saldo':'A receber'}</span>
      <strong className={d.total<0?'ng-negativo':''}>{moeda(d.total)}</strong>
    </div>
    {d.consignado&&<div className="ng-repasse">
      <h3>Consignação</h3>
      <dl>
        <div><dt>Proprietário</dt><dd>{d.proprietario}</dd></div>
        {d.contrato&&<div><dt>Contrato</dt><dd>{d.contrato}</dd></div>}
        <div><dt>Repasse</dt><dd>{d.repasse==null?'Indisponível':moeda(d.repasse)}</dd></div>
        {margem!==null&&<div><dt>Margem antes de despesas</dt><dd className={margem<0?'ng-negativo':'ng-ok'}>{moeda(margem)}</dd></div>}
      </dl>
      <small>A margem desconta o repasse do preço de venda após o desconto. Serviços ficam fora do cálculo.</small>
    </div>}
    {children}
  </aside>;
}

type Dados={
  clienteNome:string;tipo:Tipo;entrada?:EntradaVeiculo|null;placa?:string|null;modelo?:string|null;
  lead?:string|null;descricaoServicos?:string|null;entrega?:string|null;observacao?:string|null;
  pagamentos:{forma:string;valor:number;vencimento:string}[];
};
export function Resumo({dados:d,atendimento}:{dados:Dados;atendimento?:string}){
  const e=d.entrada;
  return <div className="ng-blocos">
    <div>
      <h3>Cliente</h3><p>{d.clienteNome}</p>
      {d.lead&&<small>{atendimento?'Atendimento · '+atendimento:'Atendimento vinculado ao CRM'}</small>}
    </div>
    <div className="ng-grade ng-movimentos">
      {d.tipo!=='Compra'&&<div>
        <small><Icone nome="sair"/> Saída do estoque</small>
        <strong>{d.modelo||'Veículo da loja'}</strong>
        <span>{d.placa||'Sem placa'}</span>
      </div>}
      {e&&<div>
        <small><Icone nome="estoque"/> Entrada no estoque</small>
        <strong>{e.marca} {e.modelo}</strong>
        <span>{e.placa||'Sem placa'} · {e.anoFabricacao}/{e.anoModelo}</span>
        <details>
          <summary>Ficha de entrada</summary>
          <dl>
            <div><dt>Tipo</dt><dd>{e.tipo}</dd></div>
            <div><dt>Versão</dt><dd>{e.versaoModelo}</dd></div>
            <div><dt>Chassi</dt><dd>{e.chassi}</dd></div>
            <div><dt>Cor</dt><dd>{e.cor}</dd></div>
            <div><dt>Quilometragem</dt><dd>{e.km.toLocaleString('pt-BR')} km</dd></div>
            <div><dt>Canal</dt><dd>{e.canal}</dd></div>
            <div><dt>Preço de revenda</dt><dd>{moeda(e.venda)}</dd></div>
            {e.serie&&<div><dt>Série</dt><dd>{e.serie}</dd></div>}
            {e.motor&&<div><dt>Motor</dt><dd>{e.motor}</dd></div>}
            {e.opcionais&&<div><dt>Opcionais</dt><dd>{e.opcionais}</dd></div>}
          </dl>
        </details>
      </div>}
    </div>
    {d.descricaoServicos&&<div><h3>Serviços</h3><p>{d.descricaoServicos}</p></div>}
    <div>
      <h3>Pagamento</h3>
      {d.pagamentos.length?<ol className="ng-vencimentos" aria-label={parcelas(d.pagamentos.length)}>
        {d.pagamentos.map((l,i)=><li key={i}>
          <span>{i+1}. {l.forma}<small>Vencimento em {dia(l.vencimento)}</small></span>
          <strong>{moeda(l.valor)}</strong>
        </li>)}
      </ol>:<p>Sem diferença financeira. Nenhum título previsto.</p>}
    </div>
    <div>
      <h3>Entrega</h3><p>{d.entrega?dia(d.entrega):'Sem data definida'}</p>
      {d.observacao&&<p className="ng-observacao">{d.observacao}</p>}
    </div>
  </div>;
}

export function Confirmar({titulo,voltar,ocupado,children}:{titulo:string;voltar:()=>void;ocupado:boolean;children:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialogo=ref.current!;
    dialogo.showModal();
    return ()=>dialogo.close();
  },[]);
  return <dialog ref={ref} className="ng-dialogo" aria-labelledby="ng-pergunta" onCancel={e=>{
    e.preventDefault();if(!ocupado)voltar();
  }}>
    <div className="ng-par">
      <h2 id="ng-pergunta">{titulo}</h2>
      <button type="button" aria-label="Fechar" disabled={ocupado} onClick={voltar}><Icone nome="fechar"/></button>
    </div>
    {children}
  </dialog>;
}
