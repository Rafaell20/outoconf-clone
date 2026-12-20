'use client';

import {useEffect, useRef, useState, type FormEvent} from 'react';
import {catalogoFicticio} from '../../lib/catalogo';
import {useProducao} from '../producao';
import {categorias, hoje, moeda, type Categoria} from '../../lib/custos';
import type {PedirFinanceiro, VeiculoEstoque} from '../../lib/estoque';
import {distribuir, lerValor, resumir, simular, type PainelFinanceiroVeiculo} from '../../lib/financeiro-veiculo';
import {baseEntrada, Dinheiro, Perda} from './valores';
import './financeiro.css';

type Props = {
  veiculo:VeiculoEstoque;
  veiculos:VeiculoEstoque[];
  pedir:PedirFinanceiro;
  recarregar:()=>Promise<void>;
};
type Salvar = (acao:'preco'|'ratear',dados:Record<string,unknown>)=>Promise<boolean>;
const valor=(n:number)=>(n/100).toFixed(2).replace('.',',');
const percentual=(n:number|null)=>n===null?'Indisponível':n.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})+'%';
const identificacao=(v:VeiculoEstoque)=>v.placa||v.chassi;
const data=(iso:string)=>iso.slice(0,10).split('-').reverse().join('/');
const nomeCategoria=(chave:string)=>categorias[chave as Categoria]??chave;

export default function Financeiro(props:Props){
  const v=props.veiculo;
  const base=v.modalidade==='Consignação'?v.repasse??v.compra:v.compra;
  if(typeof base!=='number') return null;
  return <Painel key={v.id} {...props} base={base}/>;
}

function Painel({veiculo,veiculos,pedir,recarregar,base}:Props & {base:number}){
  const [painel,mostrar]=useState<PainelFinanceiroVeiculo>();
  const [erro,falhar]=useState('');
  const [aviso,informar]=useState('');
  const [ocupado,ocupar]=useState(false);
  const [aberto,abrir]=useState(false);
  const [consulta,atualizar]=useState(0);
  const api=useRef(pedir);
  const trava=useRef(false);
  const pedidos=useRef(new Map<string,string>());
  useEffect(()=>{api.current=pedir},[pedir]);
  useEffect(()=>{
    let atual=true;
    api.current<PainelFinanceiroVeiculo>('listar',{}).then(dados=>{
      if(atual){mostrar(dados);if(consulta)informar('Financeiro atualizado.')}
    }).catch(()=>{if(atual) falhar('Não foi possível consultar o financeiro deste veículo.')});
    return ()=>{atual=false};
  },[consulta]);

  async function salvar(acao:'preco'|'ratear',dados:Record<string,unknown>){
    if(trava.current) return false;
    trava.current=true;
    ocupar(true);falhar('');informar('');
    // Sem confirmação da API, a repetição do mesmo conteúdo reutiliza o pedido.
    const assinatura=JSON.stringify([acao,dados]);
    const chave=pedidos.current.get(assinatura)??crypto.randomUUID();
    pedidos.current.set(assinatura,chave);
    try{
      const resultado=await pedir<PainelFinanceiroVeiculo>(acao,{...dados,chave});
      pedidos.current.delete(assinatura);
      mostrar(resultado);
      informar(acao==='preco'?'Preço de venda atualizado.':'Despesa registrada no financeiro da loja.');
      try{await recarregar()}catch{informar('Gravação confirmada. Atualize a ficha para consultar os novos dados.')}
      return true;
    }catch(e){
      falhar(e instanceof Error?e.message:'Não foi possível confirmar a operação. Confira os dados e tente novamente.');
      return false;
    }finally{
      trava.current=false;ocupar(false);
    }
  }

  const linhas=painel?.lancamentos.filter(l=>l.id===veiculo.id)??[];
  const precos=painel?.precos.filter(p=>p.id===veiculo.id)??[];
  const bloqueado=ocupado||veiculo.bloqueado;
  return <section className="fv" aria-label="Financeiro do veículo" aria-busy={ocupado}>
    <div className="fv-topo">
      <h3>Financeiro do veículo</h3>
      {painel&&<button type="button" disabled={ocupado||aberto} onClick={()=>{
        falhar('');informar('');mostrar(undefined);atualizar(n=>n+1);
      }}>Atualizar financeiro</button>}
    </div>
    {erro&&<p role="alert" className="fv-erro">{erro}</p>}
    {aviso&&<p role="status" className="fv-aviso">{aviso}</p>}
    {!painel?(erro?<button type="button" onClick={()=>{falhar('');atualizar(n=>n+1)}}>Tentar novamente</button>:
      <p role="status">Consultando lançamentos…</p>):<>
      {veiculo.bloqueado&&<p className="nota">Os lançamentos e o preço ficam protegidos enquanto o veículo estiver bloqueado.</p>}
      <Simulador key={veiculo.venda} veiculo={veiculo} painel={painel} salvar={salvar} bloqueado={bloqueado} base={base}/>
      <details className="fv-historico">
        <summary>Histórico de preços ({precos.length})</summary>
        {!precos.length&&<p>Ainda não houve alteração de preço.</p>}
        {precos.map((p,i)=><div key={i}><small>{data(p.quando)}</small>
          <strong>{moeda(p.anterior)} → {moeda(p.venda)}</strong><span>{p.motivo}</span></div>)}
      </details>
      <div className="fv-topo"><h4>Custos e cobranças</h4>
        {!aberto&&<button type="button" className="primario" disabled={bloqueado} onClick={()=>{falhar('');informar('');abrir(true)}}>Lançar custo</button>}
      </div>
      {aberto&&<Rateio veiculo={veiculo} veiculos={veiculos} painel={painel} salvar={salvar}
        cancelar={()=>{abrir(false);falhar('')}} bloqueado={bloqueado}/>}
      {!linhas.length?<p className="nota">Nenhum custo vinculado a esta passagem.</p>:
        <ul className="fv-lista">{linhas.map(l=><li key={l.custo}>
          <div><strong>{l.descricao}</strong><small>{nomeCategoria(l.categoria)}{l.fornecedor?' · '+l.fornecedor:''}</small></div>
          <div><strong>{moeda(l.valor)}</strong><small>{l.pagamento?'Pago em '+data(l.pagamento):'Vence em '+data(l.vencimento)}</small></div>
          {!!l.cobrado&&<div><strong>{moeda(l.cobrado)}</strong><small>{l.recebivel?'A receber em '+data(l.vencimento):'Cobrança sem título'}</small></div>}
        </li>)}</ul>}
      <small>Para editar, pagar ou estornar a despesa, abra Custos no menu Financeiro.</small>
    </>}
  </section>;
}

function Simulador({veiculo:v,painel,salvar,bloqueado,base}:{
  veiculo:VeiculoEstoque;painel:PainelFinanceiroVeiculo;salvar:Salvar;bloqueado:boolean;base:number;
}){
  const mes=hoje().slice(0,7);
  const producao=useProducao();
  const cotacao=producao?null:catalogoFicticio.consultar({...v,versao:v.versaoModelo,mes});
  const referencia=!v.semFipe && cotacao?.estado==='disponivel'?valor(cotacao.centavos):'';
  const [dados,definir]=useState({venda:valor(v.venda),desconto:'',extra:'',impostos:'',comissao:'',referencia});
  const [liquido,selecionar]=useState(false);
  const [motivo,justificar]=useState('');
  const [erroMotivo,sinalizar]=useState(false);
  const [mesmoPreco,avisarPreco]=useState(false);
  const campoMotivo=useRef<HTMLInputElement>(null);
  const campos={venda:'Preço simulado',desconto:'Desconto',extra:'Receita extra',impostos:'Impostos',
    comissao:'Comissão',referencia:'Referência de mercado'};
  const resumo=resumir(painel.lancamentos,v.id);
  const venda=lerValor(dados.venda);
  const desconto=lerValor(dados.desconto||'0')??0;
  const invalido=Object.values(dados).some(s=>s!==''&&lerValor(s)===null);
  const r=venda===null||invalido||desconto>venda?null:simular({
    venda,compra:base,desconto,custos:resumo.custos,cobrancas:resumo.cobrancas,
    extra:lerValor(dados.extra)??0,impostos:lerValor(dados.impostos)??0,
    comissao:lerValor(dados.comissao)??0,referencia:lerValor(dados.referencia)??0
  });
  const lucro=liquido?r?.liquido:r?.bruto;
  async function aplicar(e:FormEvent){
    e.preventDefault();
    if(!r||bloqueado)return;
    if(!motivo.trim()){sinalizar(true);campoMotivo.current?.focus();return}
    if(venda===v.venda){avisarPreco(true);return}
    if(await salvar('preco',{id:v.id,versao:v.versao,venda,motivo:motivo.trim()})) justificar('');
  }
  return <>
    <div className="fv-simulador">
      <div className="fv-campos">
        <h4>Simulação de venda</h4>
        {producao&&<small>Informe a referência de mercado manualmente. Não há provedor de cotações conectado.</small>}
        <p className="nota">Use valores em reais. Informe em receita extra apenas o que ainda não consta nas cobranças vinculadas.</p>
        {v.modalidade==='Consignação'&&<p className="nota">A simulação usa o repasse como custo de entrada. A comissão acordada com o proprietário fica na ficha e não é descontada novamente.</p>}
        <div className="fv-grade">
          {(Object.keys(campos) as (keyof typeof campos)[]).map(c=><Dinheiro key={c} rotulo={campos[c]}
            texto={dados[c]} exemplo={c==='referencia'?'Sem referência':'0,00'}
            alterar={texto=>{definir({...dados,[c]:texto});if(c==='venda'){sinalizar(false);avisarPreco(false)}}}/>)}
        </div>
        {r?<small>{r.percentualReferencia===null?'Referência indisponível.':
          percentual(r.percentualReferencia)+' da referência '+(dados.referencia===referencia?'sintética de '+mes:'informada')+'.'}</small>:
          <p role="alert" className="fv-erro">Confira os valores em reais e o desconto, que não pode superar a venda.</p>}
      </div>
      <section className="fv-extrato" aria-label="Resultado simulado">
        <div className="fv-opcoes">
          <button type="button" aria-pressed={!liquido} onClick={()=>selecionar(false)}>Lucro bruto</button>
          <button type="button" aria-pressed={liquido} onClick={()=>selecionar(true)}>Lucro líquido</button>
        </div>
        {r&&<>
          <h4>{v.modelo} · {identificacao(v)}</h4>
          <div aria-live="polite" className="fv-resultado">
            <span>{liquido?'Lucro líquido':'Lucro bruto'} estimado</span>
            <strong className={lucro!<0?'fv-erro':''}>{moeda(lucro!)}</strong>
            <span>Margem {percentual(liquido?r.margemLiquida:r.margemBruta)}</span>
          </div>
          <dl>
            <div><dt>Venda simulada</dt><dd>{moeda(venda!)}</dd></div>
            <div><dt>Desconto</dt><dd>{moeda(desconto)}</dd></div>
            <div><dt>Cobranças vinculadas</dt><dd>{moeda(resumo.cobrancas)}</dd></div>
            <div><dt>Receita extra</dt><dd>{moeda(lerValor(dados.extra)??0)}</dd></div>
            <div><dt>Receita total</dt><dd>{moeda(r.receita)}</dd></div>
            <div><dt>{baseEntrada(v.modalidade)}</dt><dd>{moeda(base)}</dd></div>
            {Object.entries(resumo.categorias).map(([k,n])=><div key={k}><dt>{nomeCategoria(k)}</dt><dd>{moeda(n)}</dd></div>)}
            <div><dt>Custo total</dt><dd>{moeda(r.custo)}</dd></div>
            {liquido&&<>
              <div><dt>Impostos</dt><dd>{moeda(lerValor(dados.impostos)??0)}</dd></div>
              <div><dt>Comissão</dt><dd>{moeda(lerValor(dados.comissao)??0)}</dd></div>
            </>}
          </dl>
          <small>Simulação de venda · {data(hoje())} · Valores em reais</small>
          <button type="button" onClick={()=>window.print()}>Imprimir simulação</button>
        </>}
      </section>
    </div>
    <Perda modalidade={v.modalidade} base={base} venda={venda}/>
    <form className="fv-preco" onSubmit={aplicar} noValidate>
      <div><strong>Preço atual {moeda(v.venda)}</strong><small>Aplicar altera somente o preço de venda da ficha.</small></div>
      <label>Motivo da alteração<input ref={campoMotivo} required maxLength={300} value={motivo}
        aria-label="Motivo da alteração" aria-invalid={erroMotivo} aria-describedby={erroMotivo?'fv-motivo-erro':undefined}
        onChange={e=>{justificar(e.target.value);sinalizar(false)}}/>
        {erroMotivo&&<small id="fv-motivo-erro" role="alert" className="fv-erro">Informe o motivo da alteração.</small>}
      </label>
      <button className="primario" disabled={bloqueado||!r}>Aplicar preço</button>
      {mesmoPreco&&<p role="alert" className="fv-erro">Informe um preço simulado diferente do preço atual.</p>}
    </form>
  </>;
}

type Parcela={id:string;valor:string;cobrado:string;receber:boolean};
const novaParcela=(id:string):Parcela=>({id,valor:'',cobrado:'',receber:false});

function Rateio({veiculo,veiculos,painel,salvar,cancelar,bloqueado}:{
  veiculo:VeiculoEstoque;veiculos:VeiculoEstoque[];painel:PainelFinanceiroVeiculo;
  salvar:Salvar;cancelar:()=>void;bloqueado:boolean;
}){
  const [linhas,definir]=useState([novaParcela(veiculo.id)]);
  const [texto,alterarTotal]=useState('');
  const total=lerValor(texto);
  const candidatos=veiculos.filter(v=>!v.bloqueado&&!linhas.some(l=>l.id===v.id));
  const parcelas=linhas.map(l=>({id:l.id,valor:lerValor(l.valor),cobrado:lerValor(l.cobrado||'0'),receber:l.receber}));
  const soma=parcelas.reduce((s,l)=>s+(l.valor??0),0);
  const pronto=!!total && soma===total && parcelas.every(p=>p.valor && p.cobrado!==null && (!p.receber||p.cobrado>0));
  function repartir(novas:Parcela[],quantia=total){
    const valores=quantia&&quantia>=novas.length?distribuir(quantia,novas.length):null;
    definir(novas.map((l,i)=>({...l,valor:valores?valor(valores[i]):''})));
  }
  function editar(i:number,campos:Partial<Parcela>){
    definir(linhas.map((l,pos)=>pos===i?{...l,...campos}:l));
  }
  async function enviar(evento:FormEvent<HTMLFormElement>){
    evento.preventDefault();
    if(bloqueado||!pronto) return;
    const f=new FormData(evento.currentTarget);
    if(await salvar('ratear',{descricao:String(f.get('descricao')).trim(),categoria:f.get('categoria'),
      fornecedor:f.get('fornecedor')||null,competencia:f.get('competencia'),vencimento:f.get('vencimento'),
      total,parcelas})) cancelar();
  }
  return <form className="fv-rateio" onSubmit={enviar}>
    <h4>Lançar custo</h4>
    <div className="fv-grade">
      <label>Descrição do custo<input name="descricao" maxLength={100} required/></label>
      <label>Categoria<select name="categoria" defaultValue="preparacao">
        {Object.entries(categorias).map(([k,n])=><option key={k} value={k}>{n}</option>)}
      </select></label>
      <label>Fornecedor<select name="fornecedor"><option value="">Sem fornecedor</option>
        {painel.fornecedores.map(f=><option key={f.id} value={f.id}>{f.nome}</option>)}
      </select></label>
      <Dinheiro rotulo="Valor total (R$)" obrigatorio texto={texto}
        alterar={valor=>{alterarTotal(valor);if(linhas.length===1) editar(0,{valor})}}/>
      <label>Competência<input type="month" name="competencia" defaultValue={hoje().slice(0,7)} required/></label>
      <label>Vencimento<input type="date" name="vencimento" defaultValue={hoje()} required/></label>
    </div>
    <div className="fv-topo">
      <label>Adicionar veículo ao rateio
        <select value="" disabled={!candidatos.length||linhas.length>=30} onChange={e=>{
          if(e.target.value) repartir([...linhas,novaParcela(e.target.value)]);
        }}>
          <option value="">Escolha outra passagem</option>
          {candidatos.map(v=><option key={v.id} value={v.id}>{identificacao(v)} · {v.modelo}</option>)}
        </select>
      </label>
      {linhas.length>1&&<button type="button" disabled={!total||total<linhas.length}
        onClick={()=>repartir(linhas)}>Dividir igualmente</button>}
    </div>
    <small>Ao incluir ou remover um veículo, o total é dividido igualmente. Ajuste as partes antes de confirmar.</small>
    {linhas.map((l,i)=>{
      const v=veiculos.find(v=>v.id===l.id);
      const nome=v?identificacao(v):l.id;
      return <fieldset className="fv-parcela" key={l.id}><legend>{nome} · {v?.modelo}</legend>
        <Dinheiro rotulo={'Custo de '+nome} obrigatorio leitura={linhas.length===1} texto={l.valor}
          alterar={valor=>editar(i,{valor})}/>
        <Dinheiro rotulo={'Cobrado de '+nome} texto={l.cobrado}
          alterar={cobrado=>editar(i,{cobrado,receber:l.receber&&!!lerValor(cobrado)})}/>
        <label className="fv-marcar"><input type="checkbox" checked={l.receber} disabled={!lerValor(l.cobrado)}
          onChange={e=>editar(i,{receber:e.target.checked})}/>Gerar recebível de {nome}</label>
        {i>0&&<button type="button" onClick={()=>repartir(linhas.filter(item=>item.id!==l.id))}>Remover {nome}</button>}
      </fieldset>;
    })}
    <p role="status" className={texto&&!pronto?'fv-erro':''}>{pronto?
      'Uma despesa de '+moeda(total)+' e '+parcelas.filter(l=>l.receber).length+' título(s) a receber.':
      'Confira os valores. A soma das partes é '+moeda(soma)+'.'}</p>
    <small>As cobranças entram no resultado uma única vez. Os recebíveis usam o vencimento acima.</small>
    <div className="fv-acoes">
      <button type="button" disabled={bloqueado} onClick={cancelar}>Cancelar</button>
      <button className="primario" disabled={bloqueado||!pronto}>Confirmar lançamento</button>
    </div>
  </form>;
}
