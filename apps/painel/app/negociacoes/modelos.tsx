import {useMemo,useRef,useState} from 'react';
import type {Modelo,PainelDocumentos} from '../../lib/documentos';
import type {Negociacao} from '../../lib/negociacoes';
import {textoCompativel} from '../../lib/pdf-negociacao';
import {Icone} from '../icones';
import {dataHora} from './dados';
import type {OperarDocumento} from './documentos';

const variaveis={
  'cliente.nome':'Cliente','loja.nome':'Loja','veiculo.placa':'Placa','veiculo.modelo':'Modelo do veículo',
  'negociacao.numero':'Número','negociacao.tipo':'Tipo','negociacao.total':'Valor total','pagamentos.tabela':'Parcelas',
  'consignacao.proprietario':'Proprietário','consignacao.prazo':'Prazo de consignação','consignacao.repasse':'Repasse',
};
const campos=Object.entries(variaveis);
const bases={
  Venda:'Veículo vendido pela loja ao cliente',
  Compra:'Veículo adquirido pela loja do cliente',
  Troca:'Veículo de saída na troca',
};
type Rascunho={titulo:string;texto:string;anterior?:string;restaurada?:number};
function base(n:Negociacao):Rascunho{
  const titulo=n.consignado?'Venda de consignado':n.tipo;
  const texto=['{{loja.nome}}','{{negociacao.tipo}} · Negociação {{negociacao.numero}}',
    'Cliente · {{cliente.nome}}','',bases[n.tipo],'{{veiculo.modelo}} · {{veiculo.placa}}',''];
  if(n.consignado)texto.push('Proprietário · {{consignacao.proprietario}}','Prazo · {{consignacao.prazo}}',
    'Repasse · {{consignacao.repasse}}','');
  texto.push(n.tipo==='Troca'?'Diferença após avaliação · {{negociacao.total}}':'Valor acordado · {{negociacao.total}}',
    '','Condições de pagamento','{{pagamentos.tabela}}');
  return {titulo:'Minuta de '+titulo.toLowerCase(),texto:texto.join('\n')};
}
function validar(titulo:string,texto:string,consignado:boolean){
  if(!titulo.trim()||!texto.trim())return 'Preencha o nome e o texto do modelo.';
  if(!textoCompativel(titulo)||!textoCompativel(texto))return 'Use caracteres do alfabeto ocidental e remova emojis ou símbolos incompatíveis com o PDF.';
  if(!consignado&&texto.includes('{{consignacao.'))return 'As variáveis de consignação só se aplicam à venda de um consignado.';
  const restante=texto.replace(/\{\{([a-z.]+)\}\}/g,(trecho,nome)=>Object.hasOwn(variaveis,nome)?'':trecho);
  if(/[{}]/.test(restante))return 'Revise as variáveis. Insira cada campo pelos botões do editor e mantenha as duas chaves de cada lado.';
  return '';
}

type Props={n:Negociacao;painel:PainelDocumentos;ocupado:boolean;operar:OperarDocumento;vigente:boolean};
export default function Modelos({n,painel,ocupado,operar,vigente}:Props){
  const [grupo,escolher]=useState('');
  const [rascunho,editar]=useState<Rascunho>();
  const [comparar,alternar]=useState(false);
  const chave=useRef('');
  const publicados=useMemo(()=>{
    const ultimos=new Map<string,Modelo>();
    for(const m of painel.modelos)if((ultimos.get(m.grupo)?.versao??0)<m.versao)ultimos.set(m.grupo,m);
    return Array.from(ultimos.values());
  },[painel.modelos]);
  const modelo=publicados.find(m=>m.grupo===grupo)??publicados[0];
  const historico=modelo?painel.modelos.filter(m=>m.grupo===modelo.grupo).sort((a,b)=>b.versao-a.versao):[];
  const anterior=modelo&&painel.documentos.find(d=>d.grupo===modelo.grupo&&d.estado!=='Cancelado'&&d.estado!=='Recusado');
  const restricao=!vigente?'A emissão exige uma negociação aprovada ou finalizada.':
    anterior?.estado==='Assinado'?'A simulação de assinatura foi concluída. Este modelo não pode ser reemitido nesta negociação.':
    anterior?'Já existe uma emissão deste modelo. Uma nova edição exige cancelamento ou recusa da anterior.':
    modelo?validar(modelo.titulo,modelo.texto,!!n.consignado):'';
  function escolherModelo(grupo:string){
    escolher(grupo);alternar(false);chave.current='';
  }
  async function emitir(){
    if(!modelo||restricao||ocupado)return;
    chave.current||=crypto.randomUUID();
    const painelAtual=await operar('emitir',{chave:chave.current,modelo:modelo.id,versao:n.versao});
    if(painelAtual)chave.current='';
  }
  return <div className="nd-modelos">
    <div className="ng-par">
      <h3>Modelos da loja</h3>
      {!rascunho&&<button type="button" disabled={ocupado} onClick={()=>editar(base(n))}>
        <Icone nome="mais"/> Novo modelo
      </button>}
    </div>
    {rascunho?<Editor inicial={rascunho} ocupado={ocupado} consignado={!!n.consignado} fechar={()=>editar(undefined)}
      publicar={async dados=>{
        const resposta=await operar('publicar',dados);
        if(!resposta)return;
        const escolhido=resposta.modelos.find(m=>m.titulo===dados.titulo&&
          (dados.anterior?m.grupo===modelo?.grupo:m.versao===1));
        escolherModelo(escolhido?.grupo??'');editar(undefined);
      }}/>:
      modelo?<>
        <div className="nd-escolha">
          <label>Modelo publicado
            <select aria-label="Modelo publicado" disabled={ocupado} value={modelo.id} onChange={e=>{
              const proximo=publicados.find(m=>m.id===e.target.value);
              if(proximo)escolherModelo(proximo.grupo);
            }}>
              {publicados.map(m=><option key={m.id} value={m.id}>{m.titulo} · v{m.versao}</option>)}
            </select>
          </label>
          <button type="button" className="primario" disabled={ocupado||!!restricao} onClick={()=>void emitir()}>
            <Icone nome="arquivo"/> Emitir minuta
          </button>
        </div>
        <small>Publicado por {modelo.autor} em {dataHora.format(new Date(modelo.quando))}. A emissão preserva o modelo e os dados atuais da negociação.</small>
        {restricao&&<p className="ng-nota">{restricao}</p>}
        <details key={modelo.id}>
          <summary>Ver texto publicado</summary>
          <div className="nd-texto">{modelo.texto}</div>
        </details>
        <div className="ng-linha">
          <button type="button" disabled={ocupado} onClick={()=>editar({titulo:modelo.titulo,texto:modelo.texto,anterior:modelo.id})}>Editar modelo</button>
          <button type="button" disabled={ocupado} onClick={()=>editar({titulo:('Cópia de '+modelo.titulo).slice(0,100),texto:modelo.texto})}>Duplicar modelo</button>
          {historico.length>1&&<button type="button" aria-expanded={comparar} disabled={ocupado} onClick={()=>alternar(!comparar)}>{comparar?'Fechar comparação':'Comparar versões'}</button>}
        </div>
        {comparar&&historico.length>1&&<Comparacao key={modelo.id} versoes={historico} ocupado={ocupado}
          restaurar={m=>editar({titulo:m.titulo,texto:m.texto,anterior:modelo.id,restaurada:m.versao})}/>}
      </>:<p>Crie seu primeiro modelo a partir dos dados de {n.consignado?'venda de consignado':n.tipo.toLowerCase()}. Você poderá adaptá-lo e reutilizá-lo nesta loja.</p>}
  </div>;
}

function Comparacao({versoes,restaurar,ocupado}:{versoes:Modelo[];restaurar:(m:Modelo)=>void;ocupado:boolean}){
  const [atual,...anteriores]=versoes;
  const [id,selecionar]=useState(anteriores[0].id);
  const anterior=anteriores.find(m=>m.id===id)??anteriores[0];
  function lado(m:Modelo,outro:Modelo){
    const linhas=outro.texto.split('\n');
    return <div className="nd-texto" key={m.id}>
      <strong>v{m.versao} · {m.titulo}</strong>
      <small>{m.autor} · {dataHora.format(new Date(m.quando))}</small>
      {m.texto.split('\n').map((linha,i)=>linha===linhas[i]?<div key={i}>{linha||'\u00a0'}</div>:<mark key={i}>{linha||'\u00a0'}</mark>)}
    </div>;
  }
  return <div className="nd-comparacao">
    <div className="nd-escolha">
      <label>Versão anterior
        <select aria-label="Versão anterior" value={anterior.id} onChange={e=>selecionar(e.target.value)}>
          {anteriores.map(m=><option value={m.id} key={m.id}>v{m.versao} · {m.titulo}</option>)}
        </select>
      </label>
      <button type="button" onClick={()=>restaurar(anterior)} disabled={ocupado}>Restaurar versão</button>
    </div>
    <small>As linhas diferentes aparecem em destaque. A restauração abre uma cópia para publicar como nova versão.</small>
    <div className="ng-grade">{lado(anterior,atual)}{lado(atual,anterior)}</div>
  </div>;
}

function Editor({inicial,ocupado,consignado,fechar,publicar}:{
  inicial:Rascunho;ocupado:boolean;consignado:boolean;fechar:()=>void;publicar:(dados:Record<string,unknown>)=>Promise<void>;
}){
  const [titulo,nomear]=useState(inicial.titulo);
  const [texto,escrever]=useState(inicial.texto);
  const [aviso,avisar]=useState('');
  const campo=useRef<HTMLTextAreaElement>(null);
  const chave=useRef('');
  const erro=validar(titulo,texto,consignado);
  function alterar(valor:string){
    chave.current='';avisar('');escrever(valor);
  }
  function inserir(variavel:string){
    const area=campo.current;
    if(!area)return;
    const posicao=area.selectionStart;
    const trecho='{{'+variavel+'}}';
    const novo=texto.slice(0,posicao)+trecho+texto.slice(area.selectionEnd);
    if(novo.length>6000){avisar('Não há espaço para esta variável. Use até 6.000 caracteres.');return}
    alterar(novo);
    area.focus();
    requestAnimationFrame(()=>area.setSelectionRange(posicao+trecho.length,posicao+trecho.length));
  }
  return <form className="nd-editor" onSubmit={e=>{
    e.preventDefault();
    if(erro||ocupado)return;
    chave.current||=crypto.randomUUID();
    void publicar({chave:chave.current,titulo:titulo.trim(),texto,...(inicial.anterior?{anterior:inicial.anterior}:{})});
  }}>
    <label>Nome do modelo<input required maxLength={100} disabled={ocupado} value={titulo}
      onChange={e=>{chave.current='';nomear(e.target.value)}}/></label>
    <div className="nd-edicao">
      <label>Texto do modelo
        <textarea aria-label="Texto do modelo" ref={campo} rows={13} value={texto} onChange={e=>alterar(e.target.value)}
          required disabled={ocupado} maxLength={6000} aria-describedby="nd-limite"/>
      </label>
      <div className="nd-variaveis">
        <strong>Inserir variável</strong>
        <small>Posicione o cursor no texto. O sistema preencherá os campos ao emitir a minuta.</small>
        <div className="ng-linha">{campos.filter(([chave])=>consignado||!chave.startsWith('consignacao.')).map(([v,nome])=>
          <button type="button" key={v} disabled={ocupado} title={'{{'+v+'}}'} onClick={()=>inserir(v)}>{nome}</button>)}</div>
      </div>
    </div>
    <small id="nd-limite">{texto.length} de 6.000 caracteres · {inicial.restaurada?'Restauração da versão '+inicial.restaurada:inicial.anterior?'Nova versão do modelo':'Novo modelo para a loja'}</small>
    {(aviso||erro)&&<p className="ng-erro" role="alert">{aviso||erro}</p>}
    <div className="ng-par">
      <button type="button" disabled={ocupado} onClick={fechar}>Descartar edição</button>
      <button type="submit" className="primario" disabled={ocupado||!!erro}>Publicar modelo</button>
    </div>
  </form>;
}
