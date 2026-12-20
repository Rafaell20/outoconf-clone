import {useEffect,useRef,useState} from 'react';
import {moeda} from '../../lib/custos';
import type {CriarNegociacao} from '../../lib/negociacoes';
import {Dinheiro} from '../estoque/valores';
import {Icone} from '../icones';
import {calcular,emReais,erroEtapa,etapasDe,formas,normalizar,novo,numero,parcela,pedido,tipos,tituloSaida,
  type Calculo,type Etapa,type Inicio,type Painel,type Rascunho,type Tipo} from './dados';
import {Confirmar,Resumo,Totais} from './resumo';
import Veiculos from './veiculos';

const ajuda={
  Venda:'Retirar um veículo do estoque e registrar o valor a receber.',
  Troca:'Receber outro veículo e negociar a diferença entre os valores.',
  Compra:'Adicionar um veículo próprio e registrar o valor a pagar.',
};
const titulos={
  Tipo:'Como será a negociação?',Cliente:'Quem é o cliente?',Veículos:'Dados dos veículos',
  Valores:'Desconto e serviços',Pagamento:'Condições de pagamento',Entrega:'Entrega e observações',Resumo:'Confira a negociação',
};
type Campos={d:Rascunho;c:Calculo;mudar:(x:Partial<Rascunho>)=>void};
function Cliente({d,c,p,mudar}:{p:Painel}&Campos){
  const [busca,buscar]=useState('');
  const clientes=p.clientes.filter(x=>(!c.lead?.cliente||x.id===c.lead.cliente)&&
    (!busca||normalizar(x.nome).includes(normalizar(busca))||x.id===d.cliente));
  return <div className="ng-campos">
    {d.tipo!=='Compra'&&<>
      <label>Atendimento do CRM (opcional)
        <select value={d.lead} onChange={e=>{
          const lead=p.leads.find(l=>l.id===e.target.value);
          buscar('');
          mudar({lead:e.target.value,cliente:lead?.cliente||d.cliente,
            ...(lead?.ciclo?{ciclo:lead.ciclo,versaoEstoque:p.veiculos.find(v=>v.id===lead.ciclo)?.versao}:{})});
        }}>
          <option value="">Sem atendimento vinculado</option>
          {d.lead&&!c.lead&&<option value={d.lead}>Atendimento indisponível</option>}
          {p.leads.map(l=><option key={l.id} value={l.id}>{l.nome}</option>)}
        </select>
      </label>
      {c.lead?<small>Os dados vinculados ao atendimento serão mantidos. O CRM será atualizado ao finalizar a negociação.</small>:
        <p>Inicie o atendimento no CRM para vinculá-lo aqui. <a href="/conta#crm" target="_blank" rel="noopener noreferrer">Abra o CRM em outra aba</a>, selecione o cliente e use <strong>Iniciar atendimento</strong>. Ao voltar, escolha <strong>Atualizar opções</strong>.</p>}
    </>}
    {!c.lead?.cliente&&p.clientes.length>0&&<label>Buscar cliente por nome
      <input type="search" value={busca} onChange={e=>buscar(e.target.value)} placeholder="Digite parte do nome"/>
    </label>}
    <label>Cliente
      <select value={d.cliente} required onChange={e=>mudar({cliente:e.target.value})}>
        <option value="">Selecione um cliente</option>
        {clientes.map(x=><option key={x.id} value={x.id}>{x.nome}</option>)}
      </select>
    </label>
    {!clientes.length&&<p className="ng-nota">{busca?'Nenhum cliente encontrado. Confira a busca.':'Nenhum cliente ativo disponível. Confira os cadastros da loja.'}</p>}
    {d.tipo!=='Venda'&&<p>O cliente selecionado será identificado como proprietário anterior do veículo de entrada.</p>}
    <p><a href="/conta#pessoas" target="_blank" rel="noopener noreferrer">Cadastrar cliente em outra aba</a>. Ao voltar, atualize as opções desta negociação.</p>
  </div>;
}

function Pagamentos({d,c,mudar}:Campos){
  const primeiroClique=useRef(false);
  if(!c.total)return <p className="ng-nota">Os valores se compensam. A negociação seguirá sem parcelas e sem títulos financeiros.</p>;
  const linhas=d.pagamentos;
  const alterar=(i:number,x:Partial<typeof linhas[number]>)=>mudar({pagamentos:linhas.map((l,j)=>i===j?{...l,...x}:l)});
  return <div className="ng-campos">
    <p>Informe cada vencimento {d.tipo==='Compra'?'a pagar':'a receber'}. Você pode combinar até 24 parcelas e diferentes formas de pagamento.</p>
    {linhas.map((l,i)=><fieldset key={l.chave} className="ng-parcela">
      <legend>Parcela {i+1}</legend>
      <div className="ng-grade">
        <label>Forma {i+1}
          <select value={l.forma} required onChange={e=>alterar(i,{forma:e.target.value})}>
            <option value="">Selecione</option>{formas.map(f=><option key={f}>{f}</option>)}
          </select>
        </label>
        <label>Vencimento {i+1}<input type="date" required value={l.vencimento} onChange={e=>alterar(i,{vencimento:e.target.value})}/></label>
        <div onPointerDownCapture={e=>{primeiroClique.current=e.target!==document.activeElement}}
          onFocus={e=>{if(e.target instanceof HTMLInputElement)e.target.select()}}
          onClick={e=>{
            if(primeiroClique.current&&e.target instanceof HTMLInputElement)e.target.select();
            primeiroClique.current=false;
          }}>
          <Dinheiro obrigatorio rotulo={'Valor '+(i+1)} texto={l.valor} alterar={valor=>alterar(i,{valor})}/>
        </div>
        <div className="ng-linha ng-acoes-parcela">
          {c.saldo!==0&&c.pagamentos[i].valor+c.saldo>0&&<button type="button" onClick={()=>alterar(i,{valor:emReais(c.pagamentos[i].valor+c.saldo)})}>Completar saldo</button>}
          {linhas.length>1&&<button type="button" aria-label={'Remover parcela '+(i+1)} onClick={()=>mudar({pagamentos:linhas.filter(x=>x.chave!==l.chave)})}><Icone nome="fechar"/> Remover</button>}
        </div>
      </div>
    </fieldset>)}
    <div className="ng-par">
      <button type="button" disabled={linhas.length>=24} onClick={()=>mudar({pagamentos:[...linhas,parcela(c.saldo>0?emReais(c.saldo):'')]})}><Icone nome="mais"/> Adicionar parcela</button>
      <strong className={c.saldo?'ng-destaque':'ng-ok'} aria-live="polite">{c.saldo?(c.saldo>0?'Restam ':'Excedente de ')+moeda(Math.abs(c.saldo)):'Total distribuído'}</strong>
    </div>
  </div>;
}

type Props={
  p:Painel;inicio?:Inicio;ocupado:boolean;voltar:()=>void;atualizar:()=>void;
  enviar:(dados:CriarNegociacao)=>Promise<void>;
};
export default function Assistente({p,inicio,ocupado,voltar,atualizar,enviar}:Props){
  const [d,definir]=useState(()=>novo(p,inicio));
  const [etapa,ir]=useState<Etapa>('Tipo');
  const [erro,falhar]=useState('');
  const [confirmar,perguntar]=useState(false);
  const titulo=useRef<HTMLHeadingElement>(null);
  const alerta=useRef<HTMLParagraphElement>(null);
  const c=calcular(d,p);
  const etapas=etapasDe(d.tipo);
  const indice=etapas.indexOf(etapa);
  const revisao=etapa==='Resumo';
  const concorrentes=revisao&&c.saida?p.negociacoes.filter(n=>n.ciclo===c.saida?.id&&n.chave!==d.chave&&
    (n.estado==='Em aprovação'||n.estado==='Aprovada')):[];
  const resumo=indice>=2;
  function mudar(x:Partial<Rascunho>){definir({...d,...x});falhar('')}
  function escolher(tipo:Tipo){
    mudar({tipo});
    ir('Cliente');
  }
  function voltarEtapa(destino:Etapa){ir(destino);falhar('')}
  useEffect(()=>{
    titulo.current?.focus({preventScroll:true});
    window.scrollTo(0,0);
  },[etapa]);
  useEffect(()=>{
    if(erro)alerta.current?.focus();
  },[erro,etapa]);
  function prosseguir(){
    if(ocupado||etapa==='Tipo')return;
    for(const atual of etapas.slice(0,indice+1)){
      const aviso=erroEtapa(atual,d,c);
      if(aviso){ir(atual);falhar(aviso);return}
    }
    if(revisao){void enviar(pedido(d,c));return}
    const proxima=etapas[indice+1];
    if(proxima==='Resumo'&&c.saida)atualizar();
    if(proxima==='Pagamento'&&d.pagamentos.length===1&&!d.pagamentos[0].valor&&c.total>0){
      mudar({pagamentos:[{...d.pagamentos[0],valor:emReais(c.total)}]});
    }
    voltarEtapa(proxima);
  }
  return <>
    <div className="ng-par">
      <div><div className="rotulo">Comercial / {indice?d.tipo:'Nova negociação'}</div>
        <h1>Nova negociação</h1>
      </div>
      <button type="button" disabled={ocupado} onClick={()=>indice?perguntar(true):voltar()}><Icone nome="fechar"/> Sair da edição</button>
    </div>
    <ol aria-label="Etapas da negociação" className="ng-etapas">
      {etapas.map((nome,i)=><li key={nome} aria-current={etapa===nome?'step':undefined}>
        <button type="button" disabled={i>=indice||ocupado} onClick={()=>voltarEtapa(nome)}>
          <span>{i<indice?<Icone nome="pago"/>:i+1}</span>{nome}
        </button>
      </li>)}
    </ol>
    <div className={revisao?'ng-dupla ng-revisao':resumo?'ng-dupla':''}>
      <form className="ng-cartao ng-form" noValidate onSubmit={e=>{e.preventDefault();prosseguir()}}>
        <div className="ng-par">
          <div><small>Etapa {indice+1} de {etapas.length}</small>
            <h2 tabIndex={-1} ref={titulo}>{titulos[etapa]}</h2>
          </div>
          {(etapa==='Cliente'||etapa==='Veículos')&&<button type="button" disabled={ocupado} onClick={atualizar}><Icone nome="atualizar"/> Atualizar opções</button>}
        </div>
        {etapa==='Tipo'&&<>
          {(inicio?.lead||inicio?.ciclo)&&<div className="ng-nota">
            <p>{c.lead?'Atendimento · '+c.lead.nome:c.saida?tituloSaida(c.saida):'A origem da negociação não está disponível. Confira as opções antes de avançar.'}</p>
            <small>Escolha Venda ou Troca para aproveitar os dados selecionados.</small>
          </div>}
          <div className="ng-tipos">
            {tipos.map(tipo=><button type="button" key={tipo} aria-label={tipo} disabled={ocupado} onClick={()=>escolher(tipo)}>
              <span><Icone nome={tipo==='Troca'?'atualizar':tipo==='Venda'?'sair':'estoque'}/><Icone nome="seta"/></span>
              <strong>{tipo}</strong><small>{ajuda[tipo]}</small>
            </button>)}
          </div>
        </>}
        {etapa==='Cliente'&&<Cliente d={d} c={c} p={p} mudar={mudar}/>}
        {etapa==='Veículos'&&<Veiculos d={d} p={p} calculo={c} mudar={mudar}/>}
        {etapa==='Valores'&&<div className="ng-campos">
          <p>O preço de venda vem do estoque. Registre aqui os ajustes acordados com o cliente.</p>
          <div className="ng-grade">
            <Dinheiro rotulo="Desconto" texto={d.desconto} alterar={desconto=>mudar({desconto})}/>
            <Dinheiro rotulo="Serviços adicionais" texto={d.servicos} alterar={servicos=>mudar({servicos})}/>
          </div>
          {c.servicos>0&&<label>Descrição dos serviços
            <input required maxLength={160} value={d.descricaoServicos} onChange={e=>mudar({descricaoServicos:e.target.value})}/>
          </label>}
        </div>}
        {etapa==='Pagamento'&&<Pagamentos d={d} c={c} mudar={mudar}/>}
        {etapa==='Entrega'&&<div className="ng-campos">
          <label>Data de entrega (opcional)<input type="date" value={d.entrega} onChange={e=>mudar({entrega:e.target.value})}/></label>
          <label>Observação<textarea maxLength={500} rows={4} value={d.observacao} onChange={e=>mudar({observacao:e.target.value})}/></label>
          <small>{d.observacao.length} de 500 caracteres</small>
        </div>}
        {revisao&&<>
          {concorrentes.length>0&&<div role="status" className="ng-concorrentes">
            <Icone nome="alerta"/>
            <div>
              <strong>Já existe proposta para este veículo.</strong>
              <ul>{concorrentes.map(n=><li key={n.id}>{numero(n.numero)} · {n.estado}</li>)}</ul>
              <p>Você pode enviar outra proposta. Só uma delas poderá ser finalizada.</p>
            </div>
          </div>}
          <Resumo dados={{...pedido(d,c),clienteNome:c.cliente?.nome||'',placa:c.saida?.placa,
            modelo:c.saida?[c.saida.marca,c.saida.modelo].join(' '):undefined}} atendimento={c.lead?.nome}/>
          <p className="ng-nota">Ao enviar, você registra a proposta para aprovação. Apenas a finalização altera o estoque e gera os títulos.</p>
        </>}
        {erro&&<p tabIndex={-1} ref={alerta} role="alert" className="ng-erro">{erro}</p>}
        {indice>0&&<div className="ng-par ng-rodape">
          <button type="button" disabled={ocupado} onClick={()=>voltarEtapa(etapas[indice-1])}><Icone nome="antes"/> Voltar</button>
          <button className="primario" type="submit" disabled={ocupado}>
            {ocupado?'Aguarde…':revisao?'Enviar para aprovação':'Próximo'} <Icone nome="seta"/>
          </button>
        </div>}
      </form>
      {resumo&&<Totais dados={{...c,tipo:d.tipo,consignado:c.saida?.consignado,proprietario:c.saida?.proprietario,
        repasse:c.saida?.repasse,contrato:c.saida?.contrato}}>
        <small>{d.tipo==='Troca'?'O veículo recebido abate a diferença. Só o saldo gera títulos.':'Os títulos ficam pendentes até a baixa financeira.'}</small>
        {c.cliente&&<div className="ng-pessoa"><Icone nome="equipe"/> {c.cliente.nome}</div>}
      </Totais>}
    </div>
    {confirmar&&<Confirmar titulo="Descartar a edição?" voltar={()=>perguntar(false)} ocupado={ocupado}>
      <p>Os dados preenchidos ainda não foram enviados para aprovação.</p>
      <div className="ng-par">
        <button type="button" onClick={()=>perguntar(false)}>Continuar editando</button>
        <button type="button" className="ng-negativo" onClick={voltar}>Descartar edição</button>
      </div>
    </Confirmar>}
  </>;
}
