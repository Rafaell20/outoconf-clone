'use client';

import {useEffect,useRef,useState} from 'react';
import {exemploEstoque,cabecalho,colunas,conferir,exportarEstoque,lerEstoque,planilha,type Coluna,type PreviaLinha} from '../../lib/lote-estoque';
import type {PainelEstoque,PedirEstoque,VeiculoEstoque} from '../../lib/estoque';
import {Icone} from '../icones';
import './lote.css';
import {useProducao} from '../producao';

type Props={painel:PainelEstoque;visiveis:VeiculoEstoque[];pedir:PedirEstoque;atualizar:(p:PainelEstoque)=>void};

function baixar(nome:string,bytes:ArrayBuffer){
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  link.download=nome+'.xlsx';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

export default function Lote({painel,visiveis,pedir,atualizar}:Props){
  const producao=useProducao();
  const [modo,abrir]=useState<'importar'|'exportar'|null>(null);
  const [linhas,prever]=useState<PreviaLinha[]>([]);
  const [nome,escolher]=useState('');
  const [erro,falhar]=useState('');
  const [aviso,informar]=useState('');
  const [modelo,prepararModelo]=useState(false);
  const [ocupado,ocupar]=useState(false);
  const [campos,selecionar]=useState<Coluna[]>([]);
  const [escopo,filtrar]=useState<'Filtrados'|'Showroom'|'Todos'>('Filtrados');
  const dialogo=useRef<HTMLDialogElement>(null);
  const arquivo=useRef<HTMLInputElement>(null);
  const disponiveis=colunas.filter(c=>c!=='Compra'||painel.verCompra);
  const aceitas=linhas.flatMap(l=>l.entrada?[l.entrada]:[]);
  const dup=linhas.filter(l=>l.estado==='Duplicada').length;
  const quantidade=escopo==='Filtrados'?visiveis.length:painel.veiculos.filter(v=>escopo==='Todos'||v.canal==='Showroom').length;
  useEffect(()=>{if(modo)dialogo.current?.showModal()},[modo]);
  function mostrar(m:'importar'|'exportar'){
    informar('');falhar('');prepararModelo(false);prever([]);escolher('');selecionar(disponiveis);filtrar('Filtrados');abrir(m);
  }
  async function executar(tarefa:()=>Promise<void>){
    if(ocupado)return;
    ocupar(true);falhar('');
    try{await tarefa()}
    catch(e){falhar(e instanceof Error?e.message:'Não foi possível concluir a operação.')}
    finally{ocupar(false)}
  }
  function ler(f:File){
    escolher(f.name);prever([]);
    void executar(async()=>{
      if(!/\.xlsx$/i.test(f.name)||f.size>5242880)throw Error('Escolha uma planilha XLSX de até 5 MB.');
      const dados=lerEstoque(await f.arrayBuffer());
      const atual=await pedir('listar');
      prever(conferir(dados,atual.veiculos));
    });
  }
  function finalizar(){
    void executar(async()=>{
      if(modo==='importar'){
        if(!aceitas.length)return;
        const atualizado=await pedir('importar',{linhas:aceitas});
        atualizar(atualizado);
        informar('Importação conferida. Linhas enviadas ao pátio · '+aceitas.length+'.');
      }else{
        const atual=await pedir('exportar');
        atualizar(atual.gestor?{...atual,clientes:atual.clientes??painel.clientes}:atual);
        const dados=exportarEstoque(atual,visiveis.map(v=>v.id),campos,escopo);
        baixar('Estoque',dados);
        informar('Planilha preparada com as permissões atuais.');
      }
      dialogo.current?.close();abrir(null);
    });
  }
  return <>
    {painel.gestor&&<button type="button" onClick={()=>mostrar('importar')}><Icone nome="arquivo"/> Importar estoque</button>}
    {painel.exportar&&<button type="button" disabled={!painel.veiculos.length} onClick={()=>mostrar('exportar')}>
      <Icone nome="arquivo"/> Exportar estoque</button>}
    {aviso&&<span className="lt-aviso" role="status">{aviso}</span>}
    {modo&&<dialog className="lt-estoque" ref={dialogo} aria-labelledby="lt-titulo"
      onCancel={e=>{if(ocupado)e.preventDefault();else abrir(null)}}>
      <div className="lt-conteudo">
        <h2 id="lt-titulo">{modo==='importar'?'Importar estoque':'Exportar estoque'}</h2>
        {modo==='importar'?<>
          <p>Envie uma aba XLSX com até 30 veículos e 5 MB. Use valores em reais{producao?'':' e dados fictícios'}. As entradas são históricas, com dados livres e sem geração de títulos.</p>
          <div className="lt-acoes">
            <button type="button" disabled={ocupado} onClick={()=>void executar(async()=>{
              baixar('Modelo de estoque',planilha([cabecalho]));prepararModelo(true);
            })}>Baixar modelo</button>
            <button type="button" disabled={ocupado} onClick={()=>arquivo.current?.click()}>Selecionar planilha</button>
            {!producao&&<button type="button" disabled={ocupado} onClick={()=>ler(exemploEstoque())}>Exemplo de estoque</button>}
            <input hidden ref={arquivo} type="file" accept=".xlsx" aria-label="Arquivo de estoque" disabled={ocupado}
              onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)ler(f)}}/>
          </div>
          {modelo&&!nome&&<small role="status">Modelo de estoque preparado para download.</small>}
          <small>{nome||'Nenhum arquivo selecionado'}</small>
          <details><summary>Como preencher</summary>
            <p>Informe Compra, Troca ou Consignação. Selecione Carro, Moto ou Caminhão e use Showroom ou Atacado. Preencha chassi, ano, cor, versão e quilometragem. Use Sim ou Não para Zero km e Autopropelido. Preencha tração e cabine para caminhões.</p>
            <p>Na coluna Compra, use o valor histórico da avaliação para trocas e do repasse para consignações. Para vincular o cliente e informar condições atuais, use Nova entrada.</p>
          </details>
          {!!linhas.length&&<>
            <strong role="status">{aceitas.length} {aceitas.length===1?'aceita':'aceitas'} · {dup} {dup===1?'duplicada':'duplicadas'} · {linhas.length-dup-aceitas.length} para revisão</strong>
            <ol>{linhas.map(l=><li key={l.numero}><span>Linha {l.numero} · {l.placa||'Sem placa'}<small>{l.motivo}</small></span><strong>{l.estado}</strong></li>)}</ol>
            <p>Só as linhas aceitas serão importadas. As demais ficam de fora e nenhum veículo existente será alterado.</p>
          </>}
        </>:<>
          <label>Veículos da planilha
            <select value={escopo} disabled={ocupado} onChange={e=>filtrar(e.target.value as typeof escopo)}>
              <option value="Filtrados">Resultado dos filtros</option><option value="Todos">Estoque completo</option>
              <option value="Showroom">Showroom</option>
            </select>
          </label>
          <div className="lt-acoes">
            <button type="button" disabled={ocupado} onClick={()=>selecionar(disponiveis)}>Todas as colunas</button>
            <button type="button" disabled={ocupado} onClick={()=>selecionar(['Placa','Marca','Modelo','Ano modelo','Venda'])}>Lista simplificada</button>
          </div>
          <fieldset disabled={ocupado}><legend>Escolha as colunas</legend>
            <div className="lt-colunas">{disponiveis.map(c=><label key={c}>
              <input type="checkbox" checked={campos.includes(c)} onChange={e=>selecionar(e.target.checked?[...campos,c]:campos.filter(x=>x!==c))}/>{c}
            </label>)}</div></fieldset>
          <p>{quantidade} {quantidade===1?'veículo selecionado':'veículos selecionados'} · {campos.length} colunas</p>
        </>}
        {erro&&<p className="lt-erro" role="alert">{erro}</p>}
        {ocupado&&<progress aria-label="Processando planilha"/>}
        <div className="lt-acoes lt-rodape">
          <button type="button" disabled={ocupado} onClick={()=>{dialogo.current?.close();abrir(null)}}>Cancelar</button>
          <button type="button" className="primario" onClick={finalizar}
            disabled={ocupado||(modo==='importar'?!aceitas.length:!campos.length||!quantidade)}>
            {modo==='importar'?'Importar '+aceitas.length+(aceitas.length===1?' veículo':' veículos'):'Baixar XLSX'}
          </button>
        </div>
      </div>
    </dialog>}
  </>;
}
