'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {portais,type Config,type Conta,type Edicao,type PropsAnuncios,type RegraConta,type Veiculo} from '../../lib/anuncios';
import type {PedirMidia} from '../../lib/anuncios';
import {moeda} from '../../lib/custos';
import {lerValor} from '../../lib/financeiro-veiculo';
import {Dinheiro} from '../estoque/valores';
import {Icone} from '../icones';
import './editor.css';
import {useProducao} from '../producao';

const variaveis=['marca','modelo','versao','ano','km','opcionais','garantia','loja','telefone'];
const acessorios=[
  '7 lugares','Abertura interna do porta-malas','Airbag de joelho','Airbag do motorista','Airbag do passageiro',
  'Airbags de cortina','Airbags laterais','Ajuste lombar','Alarme','Alerta de colisão',
  'Alerta de fadiga','Alerta de mudança de faixa','Alerta de ponto cego','Android Auto','Apoio de braço',
  'Apple CarPlay','Ar quente','Ar-condicionado','Ar-condicionado de duas zonas','Ar-condicionado digital',
  'Assistente de descida','Assistente de estacionamento','Assistente de partida em rampa','Banco com memória','Banco do motorista com ajuste de altura',
  'Banco traseiro rebatível','Bancos aquecidos','Bancos de couro','Bancos elétricos','Bancos esportivos',
  'Bancos ventilados','Blindado','Câmbio automático','Câmbio com borboletas','Câmbio CVT',
  'Câmbio manual','Câmera 360°','Câmera de ré','Capota marítima','Carregador por indução',
  'Central multimídia','Chave presencial','Comandos de voz','Computador de bordo','Conexão Bluetooth',
  'Conexão Wi-Fi','Console central','Controle de estabilidade','Controle de largada','Controle de tração',
  'Controle de velocidade adaptativo','Desembaçador traseiro','Direção elétrica','Direção eletro-hidráulica','Direção hidráulica',
  'Engate','Entrada auxiliar','Espelhamento de celular','Estribos','Faróis automáticos',
  'Faróis de LED','Faróis de neblina','Faróis de xenônio','Freio de estacionamento eletrônico','Freios a disco nas quatro rodas',
  'Freios ABS','Frenagem automática','GPS','Head-up display','Insulfilm',
  'Isofix','Limitador de velocidade','Limpador traseiro','Luz diurna','Painel digital',
  'Partida por botão','Piloto automático','Pneus run-flat','Porta-copos','Porta-malas elétrico',
  'Protetor de caçamba','Rack de teto','Rádio','Retrovisor fotocrômico','Retrovisores elétricos',
  'Retrovisores rebatíveis','Rodas de liga leve','Saída de ar traseira','Santo Antônio','Sensor de chuva',
  'Sensor de estacionamento dianteiro','Sensor de estacionamento traseiro','Sensor de luminosidade','Sensor de pressão dos pneus','Sistema de som premium',
  'Som com USB','Start-stop','Suspensão a ar','Teto panorâmico','Teto solar',
  'Tomada 12 V','Tração 4x4','Tração integral','Travas elétricas','Vidros elétricos dianteiros',
  'Vidros elétricos traseiros','Volante com regulagem de altura','Volante em couro','Volante multifuncional',
];
const tags=['Baixa KM','Único dono','Aceita troca','Revisões na concessionária','Oportunidade','Garantia',
  'Veículo periciado','Zero KM','Blindado','Transferência grátis','IPVA pago','Revisado no Agenda do Carro',
  'Veículo alienado','Licenciado','PCD','Abaixo da FIPE'];
const abas=['Fotos','Acessórios','Tags do anúncio','Site','Descrição','Integrações','Cabide'];
const inteiros=new Intl.NumberFormat('pt-BR');
const reais=(valor:number|null)=>valor===null?'':(valor/100).toFixed(2).replace('.',',');
const canais=(contas:Conta[])=>contas.filter(c=>c.portal!=='Site');
const portalNovo=():Conta=>({id:crypto.randomUUID(),nome:'',portal:'Webmotors',ativa:true,
  publicar:true,receber:false,quadro:'Vendas',showroom:true,minimo:1,contato:false});

function Cadastro({conta,nova,fechar,operar,ocupado}:PropsAnuncios&{conta:Conta;nova:boolean;fechar:()=>void}){
  const [c,alterar]=useState(conta);
  const [etapa,ir]=useState(0);
  const [autorizada,autorizar]=useState(!nova);
  const titulo=useRef<HTMLHeadingElement>(null);
  const passos=c.portal==='Webmotors'?['Identificação','Conexão','Publicação','Leads']:['Identificação','Publicação','Leads'];
  const atual=passos[etapa],fim=etapa===passos.length-1;
  const mudar=(p:Partial<Conta>)=>alterar({...c,...p});
  function navegar(n:number){ir(n);requestAnimationFrame(()=>titulo.current?.focus())}
  async function salvar(e:FormEvent){
    e.preventDefault();
    if(!c.nome.trim()||ocupado)return;
    if(!fim){navegar(etapa+1);return}
    if(autorizada&&await operar('conta',{...c,nome:c.nome.trim()}))fechar();
  }
  return <form className="ae-caixa" onSubmit={salvar} aria-label="Configurar conta">
    <div className="ae-linha"><h3 ref={titulo} tabIndex={-1}>{atual}</h3>
      <small>{c.portal} · Etapa {etapa+1} de {passos.length}</small></div>
    <div className="ae-passos">{passos.map((p,i)=><span key={p} data-ativo={i<=etapa}/>)}</div>
    <fieldset className="ae-pilha" disabled={ocupado}>
      {etapa===0&&<div className="ae-grade">
        <label>Portal<select disabled={!nova} value={c.portal} onChange={e=>mudar({portal:e.target.value as Conta['portal']})}>
          {portais.map(p=><option key={p}>{p}</option>)}</select></label>
        <label>Nome da conta<input autoFocus required maxLength={80} pattern=".*\S.*" placeholder="Ex. Showroom da matriz"
          value={c.nome} onChange={e=>mudar({nome:e.target.value})}/></label>
      </div>}
      {(atual==='Conexão'||passos.length===3&&etapa===0)&&<>
        <p>Conexão local de teste. Nenhuma senha ou chave do portal é necessária.</p>
        {nova?<label className="ae-check"><input type="checkbox" required checked={autorizada}
          onChange={e=>autorizar(e.target.checked)}/>Autorizar conexão simulada</label>:
          <strong>{c.ativa?'Conexão simulada ativa':'Conexão expirada. Reconecte na lista de contas.'}</strong>}
      </>}
      {atual==='Publicação'&&<>
        <label className="ae-check"><input type="checkbox" checked={c.publicar} onChange={e=>mudar({publicar:e.target.checked})}/>Permitir publicação</label>
        <div className="ae-grade">
          <label>Veículos elegíveis<select value={Number(c.showroom)} onChange={e=>mudar({showroom:e.target.value==='1'})}>
            <option value="1">Somente showroom</option><option value="0">Showroom e atacado</option>
          </select></label>
          <label>Mínimo de fotos<select value={c.minimo} onChange={e=>mudar({minimo:Number(e.target.value)})}>
            {[1,2,3,4,5,6].map(n=><option key={n}>{n}</option>)}
          </select></label>
        </div>
        <label className="ae-check"><input type="checkbox" checked={c.contato} onChange={e=>mudar({contato:e.target.checked})}/>Permitir contato na descrição</label>
        <small>O mapeamento de versão e opcionais é feito na aba Integrações de cada anúncio.</small>
      </>}
      {fim&&<>
        <label className="ae-check"><input type="checkbox" checked={c.receber} onChange={e=>mudar({receber:e.target.checked})}/>Receber leads</label>
        <label>Quadro de destino<select disabled={!c.receber} value={c.quadro} onChange={e=>mudar({quadro:e.target.value})}>
          {['Vendas','Prospecção','Resgate'].map(q=><option key={q}>{q}</option>)}</select></label>
        <p>{c.nome} · {c.publicar?'Publicação permitida':'Publicação desligada'} · {c.receber?'Leads em '+c.quadro:'Captação desligada'}</p>
        <small>Chat indisponível no piloto.</small>
      </>}
      <div className="ae-acoes">
        <button type="button" onClick={fechar}>Cancelar</button>
        {etapa>0&&<button type="button" onClick={()=>navegar(etapa-1)}>Anterior</button>}
        <button className="primario" disabled={!c.nome.trim()}>{fim?'Salvar conta':'Continuar'}</button>
      </div>
    </fieldset>
  </form>;
}

function Configuracao({painel,operar,ocupado}:PropsAnuncios){
  const [c,alterar]=useState<Config>(painel.config);
  const [confirmar,revisar]=useState(false);
  const mudou=JSON.stringify(c)!==JSON.stringify(painel.config);
  const mudar=(p:Partial<Config>)=>{revisar(false);alterar({...c,...p})};
  return <details className="ae-caixa">
    <summary>Sincronização e modelo</summary>
    <form onSubmit={e=>{e.preventDefault();void operar('configurar',{...c,modelo:c.modelo.trim(),telefone:c.telefone.trim()})}}>
      <fieldset className="ae-pilha" disabled={ocupado}>
        <div className="ae-acoes">
          <label className="ae-check"><input type="checkbox" checked={c.automatico} onChange={e=>mudar({automatico:e.target.checked})}/>Enfileirar atualizações automaticamente</label>
          <label className="ae-check"><input type="checkbox" checked={c.pausada} onChange={e=>mudar({pausada:e.target.checked})}/>Pausar fila</label>
        </div>
        <div className="ae-grade">
          <label>Intervalo em minutos<input type="number" required min={1} max={1440} value={c.intervalo||''}
            onChange={e=>mudar({intervalo:Number(e.target.value)})}/></label>
          <label>Telefone da loja<input type="tel" value={c.telefone} maxLength={30} onChange={e=>mudar({telefone:e.target.value})}/></label>
        </div>
        <label>Modelo de descrição<textarea rows={4} maxLength={2000} required value={c.modelo} onChange={e=>mudar({modelo:e.target.value})}/></label>
        <small>Inclua uma variável no fim do texto. A versão sem contato remove o telefone.</small>
        <div className="ae-acoes ae-variaveis">{variaveis.map(x=><button key={x} type="button" disabled={c.modelo.length+x.length+3>2000}
          onClick={()=>mudar({modelo:c.modelo+(c.modelo&&!/\s$/.test(c.modelo)?' ':'')+'{'+x+'}'})}>{'{'+x+'}'}</button>)}</div>
        <div className="ae-acoes">
          <button className="primario" disabled={!mudou||!c.modelo.trim()}>Salvar configuração</button>
          {!confirmar&&<button type="button" disabled={mudou} onClick={()=>revisar(true)}>Regerar descrições da loja</button>}
        </div>
        {confirmar&&<>
          <p>Os textos automáticos serão substituídos e exigirão nova revisão. As edições manuais serão preservadas.</p>
          <div className="ae-acoes"><button type="button" onClick={()=>revisar(false)}>Cancelar</button>
            <button type="button" onClick={async()=>{if(await operar('regenerar'))revisar(false)}}>Confirmar regeneração</button></div>
        </>}
      </fieldset>
    </form>
  </details>;
}

export function Conexoes(props:PropsAnuncios){
  const {painel,operar,ocupado}=props;
  const [atual,editar]=useState<Conta>();
  const contas=canais(painel.contas);
  return <section aria-label="Contas de portal" className="ae-raiz">
    <div className="ae-linha">
      <div><h2>Contas de portal</h2><small>Conexões simuladas · Publicação e captação são independentes.</small></div>
      {!atual&&<button type="button" className="primario" disabled={ocupado} onClick={()=>editar(portalNovo())}>
        <Icone nome="mais"/>Nova conta</button>}
    </div>
    {atual&&<Cadastro key={atual.id} {...props} conta={atual} nova={!contas.some(c=>c.id===atual.id)} fechar={()=>editar(undefined)}/>}
    {!contas.length&&!atual&&<div className="ae-caixa"><strong>Conecte o primeiro portal da loja</strong>
      <p>{portais.join(' · ')}</p><small>O site interno já está disponível.</small></div>}
    <div className="ae-contas">
      {contas.map(c=><article className="ae-caixa" aria-label={c.nome} key={c.id}>
        <div className="ae-linha"><span className="rotulo">{c.portal}</span>
          <span className={'ae-selo'+(c.ativa?'':' ae-alerta')}>{c.ativa?'Conectada':'Conexão expirada'}</span></div>
        <h3>{c.nome}</h3>
        <p>{c.publicar?(c.showroom?'Showroom':'Todos os veículos')+' · '+c.minimo+(c.minimo===1?' foto':' fotos'):'Publicação desligada'}</p>
        <small>{c.receber?'Leads em '+c.quadro:'Captação desligada'} · {c.contato?'Contato permitido':'Sem contato'}</small>
        <div className="ae-acoes">
          <button type="button" aria-label={'Editar '+c.nome} disabled={ocupado||!!atual} onClick={()=>editar(c)}>Editar</button>
          <button type="button" aria-label={(c.ativa?'Simular expiração de ':'Reconectar ')+c.nome} disabled={ocupado||!!atual}
            onClick={()=>void operar('conexao',{conta:c.id,ativa:!c.ativa})}>{c.ativa?'Simular expiração':'Reconectar'}</button>
        </div>
      </article>)}
    </div>
    <Configuracao {...props}/>
  </section>;
}

type Galeria={fotos:string[];suja:boolean};
async function reduzir(foto:File){
  if(foto.size>2*1024*1024||!['image/jpeg','image/png','image/webp'].includes(foto.type))
    throw Error('Use JPEG, PNG ou WebP de até 2 MB.');
  const imagem=await createImageBitmap(foto);
  try{
    if(imagem.width<1280||imagem.height<960||imagem.width*3!==imagem.height*4)
      throw Error('Use uma foto em 4:3 de pelo menos 1280 × 960 px.');
    const tela=document.createElement('canvas');
    tela.width=1280;tela.height=960;
    const ctx=tela.getContext('2d',{alpha:false});
    if(!ctx)throw Error('A imagem não pôde ser processada.');
    ctx.drawImage(imagem,0,0,tela.width,tela.height);
    for(const qualidade of [.9,.8,.7,.6,.5,.4,.3,.2]){
      const jpeg=tela.toDataURL('image/jpeg',qualidade);
      if(jpeg.startsWith('data:image/jpeg;base64,')&&jpeg.length<=300000)return jpeg;
    }
    throw Error('Reduza o tamanho da imagem antes de enviar.');
  }finally{imagem.close()}
}

function Fotos({fotos,atualizar,processar,ocupado}:{fotos:string[];atualizar:(f:string[])=>void;
  processar:(b:boolean)=>void;ocupado:boolean}){
  const [erro,avisar]=useState('');
  const [mensagem,informar]=useState('');
  const [limpar,confirmar]=useState(false);
  async function adicionar(arquivos:File[]){
    if(ocupado||!arquivos.length)return;
    processar(true);avisar('');confirmar(false);
    const novas=[...fotos],erros:string[]=[];
    try{
      for(const [i,item] of arquivos.entries()){
        if(novas.length===6){erros.push('O limite é de seis fotos.');break}
        informar('Preparando foto '+(i+1)+' de '+arquivos.length+'…');
        try{novas.push(await reduzir(item))}
        catch(e){erros.push('Foto '+(i+1)+' · '+(e instanceof Error&&e.name==='Error'?e.message:'Arquivo inválido.'))}
      }
      if(novas.length!==fotos.length)atualizar(novas);
      avisar(erros.join(' '));
    }finally{informar('');processar(false)}
  }
  function mudar(i:number,destino?:number){
    avisar('');confirmar(false);
    const ordem=[...fotos],foto=ordem.splice(i,1)[0];
    if(destino!==undefined)ordem.splice(destino,0,foto);
    atualizar(ordem);
  }
  return <div className="ae-pilha">
    <div className="ae-linha"><h3>Fotos · {fotos.length} de 6</h3>
      {!!fotos.length&&!limpar&&<button type="button" onClick={()=>confirmar(true)}>Excluir todas as fotos</button>}
      {limpar&&<div className="ae-acoes">
        <button type="button" onClick={()=>confirmar(false)}>Cancelar</button>
        <button type="button" onClick={()=>{atualizar([]);confirmar(false);avisar('')}}>Confirmar exclusão de todas</button>
      </div>}
    </div>
    <label className="ae-envio" onDragOver={e=>e.preventDefault()} onDrop={e=>{
      e.preventDefault();void adicionar(Array.from(e.dataTransfer.files));
    }}>
      <input type="file" multiple aria-label="Adicionar fotos" accept="image/jpeg,image/png,image/webp"
        disabled={ocupado||fotos.length>=6} onChange={e=>{
          const arquivos=Array.from(e.target.files??[]);e.target.value='';void adicionar(arquivos);
        }}/>
      <strong>Escolher ou arrastar fotos</strong>
      <small>4:3 · Mínimo de 1280 × 960 px · JPEG, PNG ou WebP até 2 MB por foto</small>
    </label>
    {mensagem&&<p role="status">{mensagem}</p>}
    {erro&&<p role="alert">{erro}</p>}
    <div className="ae-fotos">{fotos.map((foto,i)=><article key={i}>
      <img alt={'Foto '+(i+1)} src={foto}/>
      <div className="ae-linha"><strong>{i===0?'Capa':'Foto '+(i+1)}</strong>
        <a href={foto} download={'anuncio-'+(i+1)+'.jpg'} aria-label={'Baixar foto '+(i+1)}>Baixar</a>
      </div>
      <div className="ae-acoes">
        <button type="button" aria-label={'Mover foto '+(i+1)+' para a esquerda'} disabled={!i} onClick={()=>mudar(i,i-1)}><Icone nome="antes"/></button>
        <button type="button" aria-label={'Mover foto '+(i+1)+' para a direita'} disabled={i===fotos.length-1} onClick={()=>mudar(i,i+1)}><Icone nome="depois"/></button>
        <button type="button" aria-label={'Remover foto '+(i+1)} onClick={()=>mudar(i)}>Remover</button>
      </div>
      {i>0&&<button type="button" aria-label={'Definir capa da foto '+(i+1)} onClick={()=>mudar(i,0)}>Definir capa</button>}
    </article>)}</div>
  </div>;
}

function Escolhas({selos,selecionados,alterar}:{selos:boolean;selecionados:string[];alterar:(s:string[])=>void}){
  const [busca,procurar]=useState('');
  const opcoes=selos?tags:acessorios;
  const todas=[...new Set([...opcoes,...selecionados])];
  const normalizar=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
  const visiveis=todas.filter(item=>normalizar(item).includes(normalizar(busca)));
  return <div className="ae-pilha">
    <div className="ae-linha"><h3>{selos?'Tags do anúncio':'Acessórios'}</h3>
      <span className="ae-selo">{selecionados.length} de {opcoes.length}</span></div>
    {selos?<><small>A vitrine mostra as primeiras quatro tags no computador e duas no celular.</small>
      <div className="ae-acoes ae-tags">{selecionados.slice(0,4).map(x=><span key={x} className="ae-selo">{x}</span>)}</div></>:
      <label>Buscar acessório<input type="search" value={busca} onChange={e=>procurar(e.target.value)}/></label>}
    {!visiveis.length&&<p>Nenhum acessório encontrado.</p>}
    <div className="ae-escolhas">
      {visiveis.map(x=><label className="ae-check" key={x}><input type="checkbox"
        checked={selecionados.includes(x)} disabled={!selecionados.includes(x)&&selecionados.length>=opcoes.length}
        onChange={e=>alterar(e.target.checked?[...selecionados,x]:selecionados.filter(a=>a!==x))}/>{x}</label>)}
    </div>
  </div>;
}

// Evitar interpretar versão, ano e quilometragem adjacentes como telefone.
const telefone=/(?<!\d)(?:\+?55[ .-]*)?\(?\d{2}\)?[ .-]*\d{4,5}[ .-]*\d{4}(?!\d)|(?<!\d)[2-9]\d{3,4}[-.]?\d{4}(?!\d)/g;
const temContato=(texto:string)=>/@|www\.|https?:\/\/|[a-z0-9-]+\.(?:com|net|me|br|link|org|io)\b/i.test(texto)||texto.search(telefone)>=0;
function restrito(texto:string){
  return texto.replace(/https?:\/\/\S*|www\.\S*|[a-z0-9-]+\.(?:com|net|me|br|link|org|io)\b\S*|\S*@\S*/gi,'').replace(telefone,'').replace(/[ \t]+/g,' ').trim();
}
function sugerir(p:PropsEditor,ed:Edicao,km:number,assistido:boolean){
  const v=p.veiculo;
  const dados:Record<string,string>={
    marca:v.marca,modelo:v.modelo,versao:v.versaoModelo,ano:v.anoModelo,km:assistido?inteiros.format(km):String(km),
    opcionais:assistido?[...new Set([v.opcionais,...ed.acessorios].filter(Boolean))].join(', '):v.opcionais,
    garantia:ed.garantia,loja:p.painel.loja,telefone:p.painel.config.telefone,
  };
  const montar=(telefone:boolean)=>{
    const modelo=assistido?['{marca} {modelo} {versao} · {ano}','{km} km',dados.opcionais&&'Opcionais · {opcionais}',
      dados.garantia&&'Garantia · {garantia}','{loja}',telefone&&'{telefone}'].filter(Boolean).join('\n'):p.painel.config.modelo;
    return modelo.replace(/\{([^{}]+)\}/g,(_,nome:string)=>
      (!telefone&&nome==='telefone')||!variaveis.includes(nome)?'':dados[nome]||'')
      .replace(/[ \t]+/g,' ').replace(/^[ ·,|\-]+|[ ·,|\-]+$/gm,'').replace(/\n{2,}/g,'\n').trim();
  };
  return {descricao:montar(true),semContato:restrito(montar(false))};
}

type PropsEditor=PropsAnuncios&{veiculo:Veiculo;estoque:PedirMidia};
type NovaDescricao=Pick<Edicao,'descricao'|'semContato'>;
function Textos({props,ed,km,mudar}:{props:PropsEditor;ed:Edicao;km:number;mudar:(e:Partial<Edicao>)=>void}){
  const [pendente,confirmar]=useState<NovaDescricao>();
  const [erro,avisar]=useState('');
  function aplicar(d:NovaDescricao){
    mudar({...d,manual:false,revisado:false});confirmar(undefined);avisar('');
  }
  function gerar(assistido:boolean){
    const sugestao=sugerir(props,ed,km,assistido);
    if(!sugestao.descricao||!sugestao.semContato||[sugestao.descricao,sugestao.semContato].some(t=>t.length>3000)){
      avisar('Revise o modelo. Cada descrição precisa ter de 1 a 3.000 caracteres.');return;
    }
    if(ed.manual)confirmar(sugestao);else aplicar(sugestao);
  }
  const possuiContato=temContato(ed.semContato);
  const valido=!!ed.descricao.trim()&&!!ed.semContato.trim()&&!possuiContato;
  const editar=(campo:'descricao'|'semContato',texto:string)=>{
    confirmar(undefined);avisar('');mudar({[campo]:texto,manual:true,revisado:false});
  };
  return <div className="ae-pilha">
    <div className="ae-linha"><h3>{ed.manual?'Edição manual':'Descrição do anúncio'}</h3>
      <div className="ae-acoes">
        <button type="button" onClick={()=>gerar(false)}>Aplicar modelo</button>
        <button type="button" onClick={()=>gerar(true)}>Sugerir texto</button>
      </div>
    </div>
    <small>O modelo usa os opcionais do estoque. A sugestão local também inclui os acessórios marcados. Revise os textos antes de publicar.</small>
    {erro&&<p role="alert">{erro}</p>}
    {pendente&&<div className="ae-caixa">
      <h4>Substituir sua edição manual?</h4>
      <strong>Com contato</strong><p className="ae-texto">{pendente.descricao}</p>
      <strong>Sem contato</strong><p className="ae-texto">{pendente.semContato}</p>
      <div className="ae-acoes">
        <button type="button" onClick={()=>confirmar(undefined)}>Manter edição manual</button>
        <button type="button" onClick={()=>aplicar(pendente)}>Usar novos textos</button>
      </div>
    </div>}
    <div className="ae-grade">
      <label>Descrição com contato<textarea rows={7} maxLength={3000} value={ed.descricao}
        onChange={e=>editar('descricao',e.target.value)}/></label>
      <label>Descrição sem contato<textarea rows={7} maxLength={3000} value={ed.semContato} aria-invalid={possuiContato}
        onChange={e=>editar('semContato',e.target.value)}/></label>
    </div>
    <label className="ae-check"><input type="checkbox" disabled={!valido} checked={ed.revisado}
      onChange={e=>mudar({revisado:e.target.checked})}/>Revisei as duas descrições</label>
    {!valido&&<small>Preencha os dois textos para liberar a revisão.</small>}
  </div>;
}

const semRegra=(conta:string):RegraConta=>({conta,preco:null,versao:'',plano:'',destaque:false,opcionais:''});
function Cabide({loja,v,km,valor}:{loja:string;v:Veiculo;km:number;valor:number}){
  const [marca,definir]=useState(true);
  return <div className="ae-pilha">
    <section aria-label="Etiqueta de vitrine" className="ae-cabide">
      <div className="ae-linha">
        {marca?<img src="/brand/marca.png" alt="RP Motors" onError={()=>definir(false)}/>:<strong>RP MOTORS</strong>}
        <span>{loja}</span>
      </div>
      <h3>{v.marca} {v.modelo}</h3>
      <p>{v.versaoModelo} · {v.anoModelo} · {v.cor}</p>
      <p>{inteiros.format(km)} km</p>
      <strong>{valor?moeda(valor):'Sob consulta'}</strong>
    </section>
    <div className="ae-linha"><small>Prévia com o preço do site. Confira os dados antes de imprimir.</small>
      <button type="button" onClick={()=>window.print()}>Imprimir etiqueta</button>
    </div>
  </div>;
}

function Formulario(props:PropsEditor&{aba:number;trocar:(i:number)=>void}){
  const producao=useProducao();
  const {veiculo:v,painel:p,operar,ocupado,estoque,aba,trocar}=props;
  const [ed,editar]=useState<Edicao>(v.edicao);
  const [precos,cotar]=useState<Record<string,string>>(()=>({
    site:reais(ed.precoSite),promocao:reais(ed.promocao),portais:reais(ed.precoPortais),
    ...Object.fromEntries(ed.regras.map(r=>[r.conta,reais(r.preco)])),
  }));
  const [km,rodar]=useState(String(v.km));
  const [busca,tentar]=useState(0);
  const [galeria,definir]=useState<Galeria>();
  const [falha,falhar]=useState(false);
  const [preparando,processar]=useState(false);
  const travado=ocupado||preparando||v.vendido;
  const botoes=useRef<(HTMLButtonElement|null)[]>([]);
  useEffect(()=>{
    if(!v.totalFotos){definir({fotos:[],suja:false});return}
    let ativa=true;
    falhar(false);
    estoque('midiaAnuncio',{id:v.id}).then(dados=>{
      if(!ativa)return;
      const atual=dados.veiculos.find(x=>x.id===v.id);
      if(!atual||atual.fotos.length!==v.totalFotos||atual.versao!==v.versaoEstoque)falhar(true);
      else definir({fotos:atual.fotos,suja:false});
    }).catch(()=>{if(ativa)falhar(true)});
    return ()=>{ativa=false};
  },[estoque,v.id,v.totalFotos,v.versaoEstoque,busca]);
  const contaAtiva=canais(p.contas);
  const campoPreco=(chave:string,rotulo:string,leitura=false)=>
    <Dinheiro rotulo={rotulo} texto={precos[chave]??''} leitura={leitura}
      alterar={texto=>cotar({...precos,[chave]:texto})}/>;
  const moedaCampo=(chave:string)=>precos[chave]?lerValor(precos[chave]):null;
  const site=moedaCampo('promocao')??moedaCampo('site')??v.venda;
  const precoConta=(id:string)=>ed.personalizar?(moedaCampo(id)??moedaCampo('portais')??v.venda):v.venda;
  const valorRuim=Object.keys(precos).find(k=>!!precos[k]&&!moedaCampo(k));
  const kmValido=/^\d{1,7}$/.test(km);
  const erro=!kmValido?'Informe a quilometragem inteira entre 0 e 9.999.999.':
    valorRuim?'Confira o valor em '+(valorRuim==='site'||valorRuim==='promocao'?'Site':valorRuim==='portais'?'Descrição':'Integrações')+
      '. Use um valor maior que zero ou deixe em branco.':
    temContato(ed.semContato)?'Retire telefone, e-mail e links da descrição sem contato.':
    /\{[^{}]*\}/.test(ed.descricao+ed.semContato)?'Substitua as variáveis pendentes na aba Descrição.':'';
  const alterar=(valores:Partial<Edicao>)=>editar({...ed,...valores});
  const editarRegra=(regra:RegraConta,dados:Partial<RegraConta>)=>
    alterar({regras:[...ed.regras.filter(r=>r.conta!==regra.conta),{...regra,...dados}]});
  async function salvar(){
    if(erro||travado)return;
    const regras=contaAtiva.map(c=>({...ed.regras.find(r=>r.conta===c.id)??semRegra(c.id),preco:moedaCampo(c.id)}))
      .filter(r=>r.preco!==null||r.versao||r.plano||r.opcionais||r.destaque);
    await operar('salvar',{ciclo:v.id,versao:v.versao,versaoEstoque:v.versaoEstoque,km:Number(km),
      edicao:{...ed,regras,precoSite:moedaCampo('site'),promocao:moedaCampo('promocao'),precoPortais:moedaCampo('portais')},
      ...(galeria?.suja&&{fotos:galeria.fotos})});
  }
  return <section aria-label="Editor do anúncio" className="ae-raiz ae-caixa">
    <div className="ae-linha">
      <div><h2>Editor do anúncio</h2><small>{v.placa||'Sem placa'} · Preço base {moeda(v.venda)}</small></div>
      <label>Quilometragem<input value={km} inputMode="numeric" maxLength={7} aria-invalid={!kmValido}
        disabled={travado} onChange={e=>{rodar(e.target.value);alterar({revisado:false})}}/></label>
    </div>
    <div className="ae-abas" role="tablist" aria-label="Editar anúncio">
      {abas.map((nome,i)=><button role="tab" type="button" key={nome} id={'ae-passo-'+i} aria-selected={aba===i}
        ref={btn=>{botoes.current[i]=btn}} aria-controls={'ae-painel-'+i} tabIndex={aba===i?0:-1} disabled={preparando}
        onClick={()=>trocar(i)} onKeyDown={e=>{
          const proximo=e.key==='Home'?0:e.key==='End'?abas.length-1:e.key==='ArrowRight'?(i+1)%abas.length:
            e.key==='ArrowLeft'?(i+abas.length-1)%abas.length:-1;
          if(proximo>=0){e.preventDefault();trocar(proximo);botoes.current[proximo]?.focus()}
        }}>{nome}</button>)}
    </div>
    {abas.map((nome,i)=><div key={nome} role="tabpanel" id={'ae-painel-'+i} aria-labelledby={'ae-passo-'+i}
      tabIndex={0} hidden={aba!==i}>
      {aba===i&&<fieldset className="ae-pilha" disabled={travado}>
        {i===0&&(falha?<div role="alert">Não foi possível conferir a galeria. Atualize o anúncio ou tente novamente.
          <button type="button" onClick={()=>tentar(busca+1)}>Recarregar fotos</button></div>:
          galeria?<Fotos fotos={galeria.fotos} ocupado={travado} atualizar={fotos=>definir({fotos,suja:true})}
            processar={processar}/>:<p role="status">Carregando fotos…</p>)}
        {i===1&&<Escolhas selos={false} selecionados={ed.acessorios} alterar={acessorios=>alterar({acessorios,revisado:false})}/>}
        {i===2&&<Escolhas selos selecionados={ed.tags} alterar={tags=>alterar({tags})}/>}
        {i===3&&<>
          <h3>Site da loja</h3>
          <div className="ae-grade">
            <label>Exibição no site<select value={ed.site} onChange={e=>alterar({site:e.target.value as Edicao['site']})}>
              {['Alta','Normal','Não publicar'].map(x=><option key={x}>{x}</option>)}</select></label>
            <label>Garantia<input value={ed.garantia} maxLength={120} onChange={e=>alterar({garantia:e.target.value,revisado:false})}/></label>
            {campoPreco('site','Valor do site')}{campoPreco('promocao','Valor promocional')}
          </div>
          <p>Preço na vitrine <strong>{moeda(site)}</strong></p>
          <small>O valor promocional tem preferência. Sem valores específicos, o site usa o preço base.</small>
        </>}
        {i===4&&<>
          <div className="ae-grade">
            <label className="ae-check"><input type="checkbox" checked={ed.personalizar}
              onChange={e=>alterar({personalizar:e.target.checked})}/>Personalizar preços dos portais</label>
            {campoPreco('portais','Preço geral dos portais',!ed.personalizar)}
          </div>
          <small>{ed.personalizar?'Uma exceção na aba Integrações tem preferência sobre o preço geral.':
            'Os portais usam o preço base. As exceções permanecem salvas.'}</small>
          <Textos props={props} ed={ed} km={Number(km)||0} mudar={alterar}/>
        </>}
        {i===5&&<>
          <div className="ae-linha"><h3>Regras por conta</h3><small>Salve para aplicar as regras aos destinos.</small></div>
          {producao?<p>Nenhum provedor conectado. O conteúdo permanece na loja.</p>:
            !contaAtiva.length&&<p>Adicione uma conta em Conexões para configurar os portais.</p>}
          <div className="ae-contas">
            {!producao&&contaAtiva.map(c=>{
              const r=ed.regras.find(x=>x.conta===c.id)??semRegra(c.id);
              const oferta=v.ofertas.find(x=>x.conta===c.id);
              const texto=c.contato?ed.descricao:ed.semContato;
              return <fieldset key={c.id} aria-label={c.nome} className="ae-caixa ae-regra">
                <div className="ae-linha"><span className="rotulo">{c.portal}</span>
                  <small>{c.ativa?(oferta?.estado??'Não publicado'):'Conexão expirada'}</small></div>
                <h4>{c.nome}</h4>
                <strong>{moeda(precoConta(c.id))}</strong>
                {campoPreco(c.id,'Preço da conta',!ed.personalizar)}
                {!ed.personalizar&&<small>Ative a personalização em Descrição para editar este valor.</small>}
                <label>Versão do portal<input maxLength={100} value={r.versao} onChange={e=>editarRegra(r,{versao:e.target.value})}/></label>
                {c.portal==='Mobiauto'&&!r.versao.trim()&&<small>A versão é obrigatória para publicar na Mobiauto.</small>}
                <label>Plano<input maxLength={100} value={r.plano} onChange={e=>editarRegra(r,{plano:e.target.value})}/></label>
                <label>Opcionais do portal<textarea rows={2} maxLength={600} value={r.opcionais} onChange={e=>editarRegra(r,{opcionais:e.target.value})}/></label>
                <label className="ae-check"><input type="checkbox" checked={r.destaque} onChange={e=>editarRegra(r,{destaque:e.target.checked})}/>Destacar anúncio</label>
                <small>{c.contato?'Descrição com contato':'Descrição sem contato'}</small>
                <p className="ae-texto">{!c.contato&&temContato(texto)?'Remova os contatos antes de visualizar.':texto||'Descrição pendente'}</p>
              </fieldset>;
            })}
          </div>
        </>}
        {i===6&&<Cabide loja={p.loja} v={v} km={Number(km)||0} valor={site}/>}
      </fieldset>}
    </div>)}
    {erro&&<p role="alert">{erro}</p>}
    <div className="ae-linha ae-rodape">
      <small>{producao?(v.vendido?'Edição indisponível.':'Conteúdo interno da loja.'):v.vendido?'Venda simulada. Edição indisponível.':ed.revisado?'Descrições revisadas':'A publicação exige a revisão das descrições.'}</small>
      <button type="button" className="primario" disabled={travado||!!erro} onClick={salvar}>Salvar anúncio</button>
    </div>
  </section>;
}

export function Editor(props:PropsEditor){
  const [aba,trocar]=useState(0);
  const v=props.veiculo;
  return <Formulario key={[v.id,v.versao,v.versaoEstoque].join('-')} {...props} aba={aba} trocar={trocar}/>;
}
