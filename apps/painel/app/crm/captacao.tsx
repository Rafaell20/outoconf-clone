'use client';

import {useRef,useState,type FormEvent} from 'react';
import {quadros,type PainelCRM,type PropsCRM} from '../../lib/crm';
import {exemplo,lerLeads} from '../../lib/crm-xlsx';
import {useProducao} from '../producao';
import {contatosVisiveis,resumoImportacao,telefoneBR} from '../../lib/crm-lista';
import {origemSimulada} from '../../../../packages/integrations/leads';
import './captacao.css';

const canais=['Manual',...origemSimulada.canais];
const direitos:Record<string,string>={captar:'Cadastrar',assumir:'Assumir da fila',aceitar:'Aceitar',recusar:'Recusar',
  iniciar:'Iniciar',mover:'Mover etapa',vincular:'Vincular cliente',desvincular:'Desvincular cliente',nota:'Anotar',
  editar:'Editar',transferir:'Transferir',agendar:'Agendar',visita:'Visita',recontato:'Recontato',prorrogar:'Prorrogar',
  concluirAgenda:'Concluir agenda',proposta:'Proposta',finalizar:'Finalizar',descartar:'Descartar'};
const campo=(f:FormData,nome:string)=>String(f.get(nome)??'').trim();

type PropsCaptacao=PropsCRM&{abrir:(id:string)=>void;previa?:PainelCRM['importacao'];resultado:string;limpar:()=>void};

function Planilha({operar,ocupado,previa,resultado,limpar}:PropsCaptacao){
  const producao=useProducao();
  const [linhas,prever]=useState<Awaited<ReturnType<typeof lerLeads>>>([]);
  const [erro,falhar]=useState('');
  const [lendo,ler]=useState(false);
  async function abrir(arquivo?:File){
    if(!arquivo)return;
    prever([]); falhar(''); limpar(); ler(true);
    try{
      const lidas=await lerLeads(arquivo);
      const validas=producao?lidas.map(l=>({...l,origem:'Manual'})):lidas;
      if(await operar('preverImportacao',{linhas:validas}))prever(validas);
    }
    catch(e){falhar(e instanceof Error?e.message:'Não foi possível abrir a planilha.');}
    finally{ler(false);}
  }
  function baixar(){
    const arquivo=exemplo();
    const a=document.createElement('a');
    a.href=URL.createObjectURL(arquivo);a.download=arquivo.name;a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  return <details className="cap-caixa">
    <summary>Importar atendimentos</summary>
    <p>Até 30 linhas em XLSX de 5 MB. Repetir o mesmo arquivo preserva os atendimentos. Para um novo interesse, use outro identificador.</p>
    <div className="cr-acoes">
      {producao?<p>Use as colunas Identificador, Nome, Telefone, E-mail, Veículo e Mensagem, nessa ordem. A origem será Manual.</p>:<>
        <button disabled={lendo||ocupado} onClick={()=>void abrir(exemplo())}>Carregar exemplo</button>
        <button onClick={baixar}>Baixar exemplo</button>
      </>}
      <label className="cap-arquivo">Escolher planilha<input aria-label="Planilha de atendimentos" type="file"
        disabled={lendo||ocupado} accept=".xlsx" onChange={e=>{void abrir(e.target.files?.[0]);e.target.value='';}}/></label>
    </div>
    {lendo&&<p role="status">Conferindo os identificadores na loja…</p>}
    {erro&&<p role="alert" className="cr-erro">{erro}</p>}
    {resultado&&<p role="status" className="cr-ok">{resultado}</p>}
    {linhas.length>0&&previa&&<>
      <h3>{linhas.length} {linhas.length===1?'atendimento':'atendimentos'} na prévia</h3>
      <div className="cap-previa">
        <strong role="status">{resumoImportacao(previa)}</strong>
        <small>Ao confirmar, vamos conferir novamente os identificadores e salvar apenas os novos atendimentos.</small>
      </div>
      <ol>{linhas.map(l=><li key={l.chave}>{l.chave} · {l.nome} · {telefoneBR(l.telefone)||l.email} · {l.veiculo||'Sem veículo de interesse'}</li>)}</ol>
      <button className="primario" disabled={ocupado} onClick={async()=>{if(await operar('importar',{linhas}))prever([]);}}>Confirmar importação</button>
    </>}
  </details>;
}

function Acessos({painel,operar,ocupado}:PropsCRM){
  const vendedores=painel.equipe.filter(e=>e.perfil==='Vendedor');
  const [usuario,escolher]=useState(vendedores[0]?.id??'');
  const [quadro,mudar]=useState<string>('Vendas');
  const permissoes=painel.config.acessos?.find(a=>a.usuario===usuario&&a.quadro===quadro)?.acoes??Object.keys(direitos);
  if(!vendedores.length)return null;
  return <details className="cap-caixa">
    <summary>Permissões por quadro</summary>
    <p>Vendedores acessam a fila e as próprias fichas. Escolha as ações que cada um pode executar.</p>
    <form onSubmit={e=>{
      e.preventDefault();
      void operar('acesso',{usuario,quadro,acoes:new FormData(e.currentTarget).getAll('acoes')});
    }}>
      <div className="cap-grade">
        <label>Vendedor<select value={usuario} onChange={e=>escolher(e.target.value)}>
          {vendedores.map(v=><option key={v.id} value={v.id}>{v.nome}</option>)}
        </select></label>
        <label>Quadro de acesso<select value={quadro} onChange={e=>mudar(e.target.value)}>
          {quadros.map(q=><option key={q}>{q}</option>)}
        </select></label>
      </div>
      <div key={usuario+quadro} className="cap-grade cap-direitos">
        {Object.entries(direitos).map(([id,titulo])=><label key={id}>
          <input type="checkbox" name="acoes" value={id} defaultChecked={permissoes.includes(id)}/>{titulo}
        </label>)}
      </div>
      <button disabled={ocupado}>Salvar permissões</button>
    </form>
  </details>;
}

function Integracao({operar,ocupado}:PropsCRM){
  const [canal,mudar]=useState('RD Station');
  const [texto,editar]=useState(origemSimulada.exemplo(canal));
  const [erro,avisar]=useState('');
  const [previa,prever]=useState<ReturnType<typeof origemSimulada.ler>>();
  function entrada(t:string){editar(t);prever(undefined);avisar('');}
  return <details className="cap-caixa">
    <summary>Simular integração de leads</summary>
    <p>Cole uma entrega de teste. O identificador e a origem distinguem o reenvio de um novo interesse. Nenhum canal será conectado.</p>
    <form onSubmit={e=>{
      e.preventDefault();
      try{prever(origemSimulada.ler(canal,texto));}catch(err){avisar(err instanceof Error?err.message:'Confira os dados.');}
    }}>
      <label>Canal simulado<select value={canal} onChange={e=>{mudar(e.target.value);entrada(origemSimulada.exemplo(e.target.value));}}>
        {origemSimulada.canais.map(o=><option key={o}>{o}</option>)}
      </select></label>
      <label>{canal==='E-mail'?'Corpo do e-mail':'Entrega em JSON'}<textarea rows={8} maxLength={10000} value={texto} onChange={e=>entrada(e.target.value)}/></label>
      <button disabled={ocupado}>Conferir entrega</button>
    </form>
    {erro&&<p role="alert" className="cr-erro">{erro}</p>}
    {previa&&<><h3>{previa.nome} · {previa.origem}</h3><p>{previa.telefone||previa.email} · {previa.veiculo}</p><p>{previa.mensagem}</p>
      <button disabled={ocupado} onClick={async()=>{if(await operar('captar',previa))prever(undefined);}}>Confirmar entrega</button></>}
  </details>;
}

function Filas({painel,operar,ocupado}:PropsCRM){
  const producao=useProducao();
  const {config,equipe}=painel;
  const [tags,rotular]=useState(config.etiquetas??[]);
  function salvar(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const f=new FormData(e.currentTarget);
    const origens=Array.from(new Set(campo(f,'origens').split('\n').map(x=>x.trim()).filter(Boolean)));
    void operar('configurar',{modo:campo(f,'modo'),minutos:Number(campo(f,'minutos')),disponiveis:f.getAll('presentes'),
      eventos:!producao&&f.has('eventos'),origens:producao?config.origens??[]:origens,etiquetas:tags.map(t=>({...t,nome:t.nome.trim()}))});
  }
  return <details className="cap-caixa">
    <summary>Distribuição, origens e tags</summary>
    <form onSubmit={salvar}>
      <div className="cap-grade">
        <label>Distribuição<select name="modo" defaultValue={config.modo??'Fila'}><option>Fila</option><option>Rodízio</option></select></label>
        <label>Redistribuir após (min)<input name="minutos" required type="number" min="0" max="1440" defaultValue={config.minutos??0}/></label>
      </div>
      <p>Na fila, o vendedor assume o atendimento. O rodízio alterna os disponíveis em cada quadro. {producao?'Use Rever pendentes agora para aplicar os prazos.':'O piloto revisa os prazos a cada minuto.'} Use zero para manter o responsável.</p>
      <fieldset><legend>Disponíveis para o rodízio</legend>
        {equipe.map(p=><label key={p.id}><input type="checkbox" name="presentes" value={p.id} defaultChecked={p.disponivel}/>{p.nome}</label>)}
      </fieldset>
      {!producao&&<><label><input name="eventos" type="checkbox" defaultChecked={config.eventos===true}/>Registrar mudanças de etapa na fila de integração simulada</label>
      <label>Origens adicionais, uma por linha<textarea name="origens" rows={3} defaultValue={config.origens?.join('\n')}/></label></>}
      {tags.map((t,i)=><div key={i} className="cr-acoes">
        <label>Nome da tag<input required maxLength={50} value={t.nome} onChange={e=>rotular(tags.map((v,j)=>j===i?{...v,nome:e.target.value}:v))}/></label>
        <label>Cor<input type="color" value={t.cor} onChange={e=>rotular(tags.map((v,j)=>j===i?{...v,cor:e.target.value}:v))}/></label>
        <button type="button" onClick={()=>rotular(tags.filter((_,j)=>j!==i))}>Remover</button>
      </div>)}
      <div className="cr-acoes">
        <button type="button" onClick={()=>rotular([...tags,{nome:'',cor:'#339933'}])}>Nova tag</button>
        <button disabled={ocupado} className="primario">Salvar distribuição</button>
        <button type="button" disabled={ocupado||!config.minutos} onClick={()=>void operar('redistribuir')}>Rever pendentes agora</button>
      </div>
    </form>
  </details>;
}

export default function Captacao(props:PropsCaptacao){
  const producao=useProducao();
  const {painel,operar,ocupado,abrir,limpar}=props;
  const [origem,canal]=useState('Manual');
  const [ciclo,selecionar]=useState('');
  const [telefone,digitarTelefone]=useState('');
  const [email,digitarEmail]=useState('');
  const [escolha,escolher]=useState('');
  const [consentimento,confirmar]=useState('');
  const [erro,falhar]=useState('');
  const chave=useRef('');
  const fontes=painel.gestor&&!producao?Array.from(new Set([...canais,...painel.config.origens??[]])):['Manual'];
  const contatos=origem==='Manual'?contatosVisiveis(painel.leads,telefone,email):[];
  const existente=contatos.find(l=>l.id===escolha)??contatos.find(l=>l.status!=='Arquivado')??contatos[0];
  const coincidencias=contatos.map(l=>l.id).join(',');
  const confirmado=!!existente&&consentimento===coincidencias;
  function revisar(){confirmar('');escolher('');}
  async function salvar(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=e.currentTarget;
    const f=new FormData(form);
    const tel=campo(f,'telefone'),endereco=campo(f,'email');
    if(!tel&&!endereco){falhar('Informe o telefone ou o e-mail do contato.');return;}
    if(origem==='Manual'){
      const repetidos=contatosVisiveis(painel.leads,tel,endereco);
      if(repetidos.length&&consentimento!==repetidos.map(l=>l.id).join(',')){
        digitarTelefone(tel);digitarEmail(endereco);revisar();
        falhar('Confira o atendimento existente antes de prosseguir.');return;
      }
    }
    falhar('');
    if(!chave.current)chave.current=crypto.randomUUID();
    if(await operar('captar',{nome:campo(f,'nome'),telefone:tel,email:endereco,origem,ciclo,
      veiculo:campo(f,'veiculo'),mensagem:campo(f,'mensagem'),responsavel:campo(f,'responsavel'),
      quadro:campo(f,'quadro')||'Vendas',chave:campo(f,'chave')||chave.current})){
      form.reset();selecionar('');canal('Manual');chave.current='';digitarTelefone('');digitarEmail('');revisar();
    }
  }
  return <div className="cap-colunas">
    <section className="cap-caixa">
      <h2>Novo atendimento</h2>
      <p>Informe o nome e ao menos uma forma de contato. {producao?'Captação automática indisponível. Nenhum provedor conectado.':'Use apenas dados fictícios.'}</p>
      <form onSubmit={salvar} onInput={()=>{falhar('');limpar();}}>
        <label>Nome do contato<input required name="nome" maxLength={150}/></label>
        <div className="cap-grade">
          <label>Telefone<input name="telefone" type="tel" placeholder="(00) 00000-0000" maxLength={22}
            value={telefone} onChange={e=>{digitarTelefone(e.target.value);revisar();}}/></label>
          <label>E-mail<input name="email" type="email" maxLength={254} value={email}
            onChange={e=>{digitarEmail(e.target.value);revisar();}}/></label>
          <label>Origem<select value={origem} onChange={e=>{canal(e.target.value);revisar();}}>
            {fontes.map(o=><option key={o}>{o}</option>)}
          </select></label>
          {painel.gestor&&<label>Quadro<select name="quadro">{quadros.map(q=><option key={q}>{q}</option>)}</select></label>}
        </div>
        {existente&&<div className="cap-coincidencia">
          <strong role="status">Já existe atendimento com este telefone ou e-mail.</strong>
          {contatos.length===1?<p>#{existente.numero} · {existente.nome} · {existente.status}</p>:
            <label>Atendimentos encontrados<select value={existente.id} onChange={e=>escolher(e.target.value)}>
              {contatos.map(l=><option key={l.id} value={l.id}>#{l.numero} · {l.nome} · {l.status}</option>)}
            </select></label>}
          <button type="button" disabled={ocupado} onClick={()=>abrir(existente.id)}>Abrir atendimento existente</button>
          <label><input type="checkbox" checked={confirmado} disabled={ocupado}
            onChange={e=>confirmar(e.target.checked?coincidencias:'')}/>Registrar novo interesse</label>
          <small>Marque esta opção para salvar uma oportunidade separada e preservar a anterior.</small>
        </div>}
        {origem!=='Manual'&&<div className="cap-simular">
          <p>Entrega simulada, sem conexão externa. {origem==='Webmotors'?'O atendimento exige aceite.':''}</p>
          <label>Identificador da entrega<input name="chave" maxLength={160} required/></label>
        </div>}
        {painel.gestor&&<label>Responsável<select name="responsavel"><option value="">Usar distribuição da loja</option>
          {painel.equipe.map(p=><option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>}
        <label>Veículo do estoque<select value={ciclo} onChange={e=>selecionar(e.target.value)}>
          <option value="">Sem vínculo com o estoque</option>
          {painel.veiculos.map(c=><option value={c.id} key={c.id}>{c.marca} {c.modelo} · {c.placa}</option>)}
        </select></label>
        {!ciclo&&<label>Veículo de interesse<input name="veiculo" maxLength={180} placeholder="Opcional"/></label>}
        <label>Mensagem<textarea name="mensagem" rows={3} maxLength={2000}/></label>
        {erro&&<p role="alert" className="cr-erro">{erro}</p>}
        <div><button className="primario" disabled={ocupado||!!existente&&!confirmado}>Salvar atendimento</button></div>
      </form>
    </section>
    {painel.gestor&&<aside><Planilha {...props}/>{!producao&&<Integracao {...props}/>}<Filas {...props}/><Acessos {...props}/></aside>}
  </div>;
}
