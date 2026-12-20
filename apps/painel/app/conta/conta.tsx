'use client';

import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import dynamic from 'next/dynamic';
import type {PedirEstoque,PedirFinanceiro} from '../../lib/estoque';
import type {PedirDocumentos} from '../../lib/documentos';
import type {PedirNegociacoes,InicioNegociacao} from '../../lib/negociacoes';
import type {PedirAnuncios} from '../../lib/anuncios';
import type {PedirCRM} from '../../lib/crm';
import type {PedirPreparacao} from '../../lib/preparacao';
import type {PainelPessoas} from '../../lib/pessoas';
import {Icone,PerfilVeiculo} from '../icones';
import Financeiro from '../painel';
import { Navegacao,contaPaginas,podeAbrir,type TelaConta } from '../navegacao';
import Catalogo from '../catalogo/catalogo';
import ContaLoja from './loja';
import type {Painel} from './tipos';
import {Producao,useProducao} from '../producao';

const Negociacoes=dynamic(()=>import('../negociacoes/negociacoes'),{ssr:false,loading:()=> <p role="status">Abrindo as negociações…</p>});
const Anuncios=dynamic(()=>import('../anuncios/anuncios'),{ssr:false,loading:()=> <p role="status">Abrindo os anúncios…</p>});
const CRM=dynamic(()=>import('../crm/crm'),{ssr:false,loading:()=> <p role="status">Abrindo o CRM…</p>});
const Preparacao=dynamic(()=>import('../preparacao/preparacao'),{ssr:false,loading:()=> <p role="status">Abrindo a preparação…</p>});
const Patio=dynamic(()=>import('../estoque/estoque'),{ssr:false,loading:()=> <p role="status">Abrindo o pátio…</p>});
const Pessoas=dynamic(()=>import('../pessoas/pessoas'),{ssr:false,loading:()=> <p role="status">Abrindo cadastros…</p>});

type Sessao={id:string;loja:string;atual:boolean;inicio:string;nome?:string;ip?:string;dispositivo?:string;ultima_atividade?:string};
type Etapa='entrar'|'cadastrar'|'google'|'confirmar'|'recuperar'|'enviado'|'redefinir';
type Retorno={painel?:Painel;sessoes?:Sessao[];encerrada?:boolean;desafio?:string;codigo?:string;link?:string};
const titulos={entrar:'Entrar na conta',cadastrar:'Criar conta',google:'Conta Google de teste',confirmar:'Verificação em duas etapas',
  recuperar:'Recuperar senha',enviado:'Confira seu e-mail',redefinir:'Escolha uma nova senha'};

function erroCadastro(status:number){
  if(status===429)return 'Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.';
  if(status===503)return 'Cadastro indisponível no momento. Tente novamente mais tarde.';
  if(status===422||status===403)return 'Confira o e-mail autorizado pela loja e os requisitos da senha. Se precisar, fale com o gestor.';
  return 'Não foi possível concluir o cadastro. Confira sua conexão e tente novamente.';
}

type OpcoesConta={remoto:boolean;financeiro?:boolean;simularPush?:boolean;online?:boolean};
export default function Conta({producao=false,...opcoes}:OpcoesConta&{producao?:boolean}){
  return <Producao.Provider value={producao}><Conteudo {...opcoes}/></Producao.Provider>;
}
function Conteudo({remoto,financeiro=false,simularPush=false,online=false}:OpcoesConta){
  const producao=useProducao();
  const ambiente=producao?'Produção':'Homologação · Dados fictícios';
  const menu=!remoto||online;
  const [inicioNegociacao,iniciarNegociacao]=useState<InicioNegociacao>();
  const [endereco,irPara]=useState('');
  const retorno=useRef<'confirmacao'|'erro'|null>(null);
  useLayoutEffect(()=>{
    const mudar=(evento?:HashChangeEvent)=>{
      const fragmento=window.location.hash;
      const erroAuth=/(?:#|&)error(?:_code)?=/.test(fragmento);
      if(producao&&(erroAuth||/(?:#|&)(?:access_token|refresh_token)=/.test(fragmento))){
        retorno.current=erroAuth?'erro':'confirmacao';
        window.history.replaceState(null,'',window.location.pathname);
        if(evento&&!versao.current&&!trava.current){
          navegar('entrar');
          orientarRetorno();
        }
      }
      const origem=/^#negociacoes\?(ciclo|lead)=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(window.location.hash);
      if(origem){
        iniciarNegociacao({[origem[1].toLowerCase()]:origem[2]});
        window.history.replaceState(window.history.state,'','#negociacoes');
      }else iniciarNegociacao(undefined);
      irPara(window.location.hash.slice(1));window.scrollTo(0,0);
    };
    mudar();
    window.addEventListener('hashchange',mudar);
    return ()=>window.removeEventListener('hashchange',mudar);
  },[producao]);
  const [painel,atualizar]=useState<Painel|null>(null);
  const [sessoes,listar]=useState<Sessao[]|null>(null);
  const [ocupado,ocupar]=useState(true);
  const [pronto,iniciar]=useState(false);
  const [erro,avisar]=useState('');
  const [mensagem,informar]=useState('');
  const [claro,tema]=useState(false);
  const [etapa,ir]=useState<Etapa>('entrar');
  const [entrada,exibir]=useState(false);
  const [passo,definir]=useState<Retorno>({});
  const versao=useRef('');
  const build=useRef('');
  const [desatualizado,sinalizar]=useState(false);
  const contador=useRef(0);
  const trava=useRef(false);
  const canal=useRef<BroadcastChannel|null>(null);
  function navegar(e:Etapa){
    avisar('');informar('');exibir(false);ir(e);
    if(e==='entrar')definir({});
  }
  function limpar(){
    versao.current='';atualizar(null);listar(null);navegar('entrar');
  }
  function orientarRetorno(){
    if(retorno.current==='confirmacao')informar('Entre com o e-mail autorizado e a senha que você criou.');
    else if(retorno.current==='erro')avisar('O link pode estar inválido ou expirado. Confira o e-mail mais recente ou fale com o gestor da loja.');
    retorno.current=null;
  }
  async function executar(acao:string,dados:Record<string,unknown>={},silencioso=false){
    if(trava.current)return false;
    const seq=++contador.current;
    if(!silencioso){trava.current=true;ocupar(true);avisar('');informar('')}
    try{
      const headers=new Headers({'Content-Type':'application/json'});
      if(!silencioso)headers.set('x-rp-atividade','1');
      if(versao.current)headers.set('x-conta-versao',versao.current);
      if(acao==='sair'){
        listar(null);atualizar(null);versao.current='';
        navegar('entrar');
        window.history.replaceState(null,'',window.location.pathname);
        irPara('');
      }
      const r=await fetch('/api/conta',{method:'POST',cache:'no-store',headers,
        body:JSON.stringify({...dados,acao,loja:acao==='painel'?undefined:painel?.loja}),
        signal:AbortSignal.timeout(15000)});
      const json=acao==='cadastrar'&&!r.ok?null:await r.json();
      if(seq!==contador.current)return false;
      if(acao==='cadastrar'){
        const resultado=json?.data?.cadastro;
        if(!r.ok||resultado!=='confirmar'){
          avisar(erroCadastro(r.status));
          return false;
        }
        navegar('entrar');
        informar('Verifique seu e-mail, confirme o cadastro e volte para entrar. O acesso depende da autorização da loja.');
        return true;
      }
      const ativa=r.headers.get('x-rp-build');
      if(ativa&&build.current&&build.current!==ativa){
        if(!versao.current||r.status===401){window.location.reload();return false}
        sinalizar(true);
      }else if(ativa)build.current=ativa;
      if(!r.ok){
        if(r.status===401&&(versao.current||acao==='painel')){
          limpar();
          if(retorno.current)orientarRetorno();
          else if(!silencioso||pronto)avisar('Sessão encerrada. Entre novamente.');
        }else{
          if(acao==='painel'&&[403,404].includes(r.status))limpar();
          if(acao==='exportar'&&r.status===403){
            atualizar(null);
            trava.current=false;
            await executar('painel',{},true);
          }
          avisar(json.detail||'Não foi possível concluir a ação.');
        }
        return false;
      }
      const data:Retorno=json.data;
      if(data.encerrada)limpar();
      if(data.painel){
        retorno.current=null;
        versao.current=r.headers.get('x-conta-versao')||'';
        if(painel&&painel.loja!==data.painel.loja)iniciarNegociacao(undefined);
        atualizar(data.painel);
        if(!silencioso){listar(null);navegar('entrar')}
      }
      if(data.sessoes)listar(data.sessoes);
      if(data.desafio){definir(data);navegar('confirmar')}
      if(data.link){definir(data);navegar('enviado')}
      if(acao==='redefinir'){navegar('entrar');informar('Senha alterada. Entre com a nova senha.')}
      if(acao==='push')informar('Notificação de teste recebida neste simulador.');
      if(!['painel','sessoes','push','recuperar'].includes(acao))canal.current?.postMessage('verificar');
      return true;
    }catch{
      if(seq===contador.current){
        if(acao==='painel')limpar();
        avisar(acao==='sair'?'Não foi possível confirmar a saída no servidor. Verifique a conexão.':'Não foi possível acessar a conta. Tente novamente.');
      }
      return false;
    }finally{
      if(seq===contador.current){trava.current=false;ocupar(false);iniciar(true)}
    }
  }
  useEffect(()=>{
    const light=localStorage.getItem('tema')==='light';
    document.documentElement.dataset.theme=light?'light':'dark';tema(light);
    void executar('painel',{},true);
    return ()=>{contador.current++};
  },[]);
  useEffect(()=>{
    const verificar=()=>{
      if(versao.current&&!document.hidden&&!trava.current)void executar('painel',{},true);
    };
    const canalLocal=new BroadcastChannel('rp-conta');
    canal.current=canalLocal;canalLocal.onmessage=verificar;
    const restaurar=(e:PageTransitionEvent)=>{if(e.persisted)window.location.reload()};
    const ciclo=window.setInterval(verificar,15000);
    window.addEventListener('focus',verificar);
    document.addEventListener('visibilitychange',verificar);
    window.addEventListener('pageshow',restaurar);
    return ()=>{
      window.clearInterval(ciclo);
      window.removeEventListener('focus',verificar);
      document.removeEventListener('visibilitychange',verificar);
      window.removeEventListener('pageshow',restaurar);
      canalLocal.close();
    };
  },[pronto]);
  const destino=contaPaginas.find(([id])=>id===endereco)?.[0];
  const tela:TelaConta=destino&&podeAbrir(destino,painel?.gestor)
    ?destino:painel?.gestor?'equipe':'estoque';
  const lojaAtiva=painel?.loja;
  const contextoAtual=versao.current;
  const [revisaoPatio,recarregarPatio]=useState(0);
  const permissoesAtuais=painel?.permissoes.join(',');
  const pedidos=useRef<AbortController|null>(null);
  useLayoutEffect(()=>{
    const controle=new AbortController();
    pedidos.current=controle;
    return ()=>controle.abort();
  },[lojaAtiva,contextoAtual,permissoesAtuais,painel?.gestor,tela,revisaoPatio]);
  const pedirModulo=useCallback(async(modulo:'documentos'|'negociacoes'|'anuncios'|'crm'|'estoque'|'pessoas'|'preparacao',acao:string,dados:Record<string,unknown>={})=>{
    if(!lojaAtiva||!contextoAtual)throw new Error('Entre novamente.');
    const controle=pedidos.current;
    if(!controle||controle.signal.aborted)throw new Error('Atualize o painel.');
    const r=await fetch('/api/'+modulo,{method:'POST',cache:'no-store',
      signal:AbortSignal.any([controle.signal,AbortSignal.timeout(15000)]),
      headers:{'content-type':'application/json','x-conta-versao':contextoAtual,'x-rp-loja':lojaAtiva},
      body:JSON.stringify({acao,dados})});
    const json=await r.json();
    if(controle.signal.aborted||versao.current!==contextoAtual)throw new Error('A conta mudou. Atualize o painel.');
    if(!r.ok){
      if([401,403,404].includes(r.status))await executar('painel',{},true);
      throw Object.assign(new Error(json.detail||'Não foi possível consultar o cadastro.'),{campo:json.errors?.[0]?.campo});
    }
    return json.data;
  },[lojaAtiva,contextoAtual]);
  const pedirPessoas=useCallback((acao:string,dados?:Record<string,unknown>):Promise<PainelPessoas>=>
    pedirModulo('pessoas',acao,dados),[pedirModulo]);
  const pedirEstoque=useCallback<PedirEstoque>((acao,dados)=>pedirModulo('estoque',acao,dados),[pedirModulo]);
  const pedirDocumentos=useCallback<PedirDocumentos>((acao,dados)=>pedirModulo('documentos',acao,dados),[pedirModulo]);
  const pedirNegociacoes=useCallback<PedirNegociacoes>((acao,dados)=>pedirModulo('negociacoes',acao,dados),[pedirModulo]);
  const pedirAnuncios=useCallback<PedirAnuncios>((acao,dados)=>pedirModulo('anuncios',acao,dados),[pedirModulo]);
  const pedirCRM=useCallback<PedirCRM>((acao,dados)=>pedirModulo('crm',acao,dados),[pedirModulo]);
  const pedirPreparacao=useCallback<PedirPreparacao>((acao,dados)=>pedirModulo('preparacao',acao,dados),[pedirModulo]);
  const pedirFinanceiro=useCallback<PedirFinanceiro>((acao,dados)=>pedirModulo('estoque','fin_'+acao,dados),[pedirModulo]);
  useEffect(()=>{
    if(menu&&painel&&tela==='sessoes'&&!ocupado&&!sessoes&&!erro)void executar('sessoes');
  },[tela,painel,ocupado,sessoes,erro,menu]);
  useEffect(()=>{if(menu&&tela!=='sessoes')listar(null)},[tela,menu]);
  function alternar(){
    const proximo=claro?'dark':'light';
    document.documentElement.dataset.theme=proximo;tema(!claro);localStorage.setItem('tema',proximo);
  }
  const feedback=<>{desatualizado&&<div role="status" className="ca-info">Há uma atualização disponível. Confira suas edições antes de recarregar. <button onClick={()=>window.location.reload()}>Recarregar versão</button></div>}{erro&&<p role="alert" className="ca-erro">{erro}</p>}
    {mensagem&&<p role="status" className="ca-info">{mensagem}</p>}</>;
  const acessos=sessoes?<section className="ca-sessoes">
          <button onClick={()=>{listar(null);if(menu)window.location.hash=painel?.gestor?'equipe':'estoque'}}><Icone nome="antes"/> Voltar às configurações</button>
          <h1>Sessões</h1>
          <p>Confira os acessos ativos da sua conta e encerre os que não reconhece.</p>
          <ul>{sessoes.map(s=><li key={s.id}>
            <div><strong>{s.atual?'Nesta janela':'Outro acesso'} · {s.nome||painel?.lojas.find(l=>l.id===s.loja)?.nome||'Loja indisponível'}</strong>
            <small>Início · {new Date(s.inicio).toLocaleString('pt-BR')}</small>
            <small>Dispositivo · {s.dispositivo||'Indisponível'}</small>
            <small>Endereço IP · {s.ip||'Indisponível'}</small>
            <small>Última atividade · {s.ultima_atividade?new Date(s.ultima_atividade).toLocaleString('pt-BR'):'Indisponível'}</small></div>
            <button disabled={ocupado} onClick={()=>void executar('revogar',{id:s.id})}>Encerrar sessão</button>
          </li>)}</ul>
          {!remoto&&<>{simularPush&&<button disabled={ocupado} onClick={()=>void executar('push')}>Simular notificação de teste</button>}
          <form className="ca-todas" onSubmit={e=>{
            e.preventDefault();const senha=new FormData(e.currentTarget).get('senha');e.currentTarget.reset();
            void executar('todas',{senha});
          }}>
            <label>Confirme a senha atual<input type="password" name="senha" autoComplete="current-password" required/></label>
            <button disabled={ocupado}>Encerrar todas as sessões</button>
          </form></>}
        </section>:null;
  if(menu&&painel){
    const conta={painel,executar,ocupado};
    const chave=[versao.current,painel.loja,painel.gestor,...painel.permissoes].join(':');
    if(financeiro&&painel.gestor&&!destino){
      return <Financeiro key={chave} local={false} ambiente={online?'homologacao':'piloto'} marca={false}
        acessoUnico={{...conta,versao:versao.current,erro,verificar:()=>executar('painel',{},true)}}/>;
    }
    const ativa=tela==='alertas'?'Alertas':tela==='lojas'?'Loja e horários':tela==='estoque'?'Estoque':'Equipe';
    return <Navegacao key={chave} marca={false} conta={conta} loja={painel.loja} tela={tela}
      permiteArquivo={!online} ambiente={online?ambiente:'Banco local de teste'} claro={claro} ocupado={ocupado} vencidos={0}
      alternar={alternar} sair={()=>void executar('sair')} navegar={()=>{}}
      atualizar={()=>{if(tela==='negociacoes'||tela==='anuncios'||tela==='crm'||tela==='estoque'||tela==='preparacao')recarregarPatio(r=>r+1);void executar(tela==='sessoes'?'sessoes':'painel')}}>
      {feedback}
      {tela==='sessoes'?acessos??(!erro&&<p role="status">Consultando sessões…</p>):
        tela==='negociacoes'?<Negociacoes documentos={pedirDocumentos} pedir={pedirNegociacoes} inicio={inicioNegociacao} revisao={revisaoPatio}/>:
        tela==='anuncios'?<Anuncios key={lojaAtiva+'-'+revisaoPatio} pedir={pedirAnuncios} estoque={pedirEstoque}/>:
        tela==='crm'?<CRM key={lojaAtiva+'-'+revisaoPatio} pedir={pedirCRM}/>:
        tela==='preparacao'?<Preparacao key={revisaoPatio} pedir={pedirPreparacao} anuncios={pedirAnuncios}/>:
        tela==='pessoas'?<Pessoas pedir={pedirPessoas}/>:
        tela==='catalogo'?<Catalogo/>:<ContaLoja {...conta} ativa={ativa} patio={tela==='estoque'?
          <Patio key={revisaoPatio} pedir={pedirEstoque} financeiro={pedirFinanceiro}/>:undefined}/>}
    </Navegacao>;
  }
  return <>
    <header><div className="barra ca-barra">
      <a href="/" className="logo" aria-label={remoto?'RP Motors':'RP Motors · Voltar ao painel financeiro'}><i>RP</i> MOTORS</a>
      <div className="espaco"/>
      <span className="selo">{online?ambiente:remoto?'Supabase · Produção':'Conta local de teste'}</span>
      {painel&&<button type="button" disabled={ocupado} onClick={()=>void executar('sessoes')}>Sessões</button>}
      <button type="button" className="icone" aria-label="Alternar tema" onClick={alternar}><Icone nome={claro?'lua':'sol'}/></button>
      {painel&&<button type="button" disabled={ocupado} onClick={()=>void executar('sair')}><Icone nome="sair"/> Sair</button>}
    </div></header>
    {!pronto?<main className="ca-espera" role="status">Verificando acesso…</main>:painel?
      <main className="ca-painel">
        {feedback}
        {acessos??<ContaLoja key={versao.current} painel={painel} executar={executar} ocupado={ocupado}/>}
      </main>:
      <main className="entrada ca-entrada">
        <div className="identidade">
          <div className="rotulo">RP Motors / {online&&!producao?'Homologação':remoto?'Produção':'Acesso'}</div>
          <h1>Sua loja.<br/><span>Sua equipe.</span></h1>
          <PerfilVeiculo/>
        </div>
        <section className="acesso ca-acesso">
          <h2>{titulos[etapa]}</h2>
          {feedback}
          {etapa==='enviado'?<>
            <p>Se a conta existir, o link poderá ser usado uma vez nos próximos dez minutos.</p>
            <a className="ca-link" href="#redefinir" onClick={e=>{e.preventDefault();navegar('redefinir')}}>Abrir link de teste</a>
          </>:etapa==='google'?<>
            <p>Simulação local do Google. A conta de vendedor tem acesso apenas à loja Matriz.</p>
            <button className="primario" disabled={ocupado} onClick={()=>void executar('google')}>Confirmar como vendedor</button>
          </>:<form key={etapa} method="post" onSubmit={e=>{
            e.preventDefault();
            const campos=Object.fromEntries(new FormData(e.currentTarget));
            if(etapa==='cadastrar'){
              const senha=String(campos.senha);
              if(Array.from(senha).length<8)return avisar('Use pelo menos 8 caracteres na senha.');
              if(new TextEncoder().encode(senha).length>72)return avisar('Use uma senha de até 72 bytes. Acentos e emojis podem ocupar mais de um byte.');
              if(senha!==campos.confirmacao)return avisar('As senhas não coincidem. Confira a confirmação.');
              void executar('cadastrar',{email:String(campos.email).trim(),senha});
              return;
            }
            void executar(etapa,{...campos,desafio:passo.desafio,link:passo.link});
          }}>
            {etapa==='cadastrar'&&<p>Use o e-mail autorizado pelo gestor da loja. Se ainda não recebeu autorização, fale com ele antes de criar a conta.</p>}
            {(etapa==='entrar'||etapa==='recuperar'||etapa==='cadastrar')&&<label>E-mail<input name="email" type="email" maxLength={254} autoComplete="username" required/></label>}
            {etapa==='cadastrar'&&<>
              <label>Senha<input name="senha" type="password" autoComplete="new-password" aria-describedby="ca-requisitos" required/></label>
              <small id="ca-requisitos">Use pelo menos 8 caracteres e até 72 bytes. Acentos e emojis podem ocupar mais de um byte.</small>
              <label>Confirmar senha<input name="confirmacao" type="password" autoComplete="new-password" required/></label>
            </>}
            {etapa==='entrar'&&<>
              <div className="ca-senha"><label htmlFor="ca-senha">Senha</label>
                <input id="ca-senha" name="senha" type={entrada?'text':'password'} autoComplete="current-password" maxLength={512} required/>
                <button type="button" className="ca-texto" aria-label={entrada?'Ocultar senha':'Mostrar senha'} onClick={()=>exibir(!entrada)}>{entrada?'Ocultar':'Mostrar'}</button>
              </div>
              {!remoto&&<button type="button" className="ca-texto" onClick={()=>navegar('recuperar')}>Esqueci minha senha</button>}
            </>}
            {etapa==='redefinir'&&<>
              <label>Nova senha<input name="senha" type="password" autoComplete="new-password" minLength={8} maxLength={512} aria-describedby="ca-minimo" required/></label>
              <small id="ca-minimo">Mínimo de oito caracteres.</small>
            </>}
            {etapa==='confirmar'&&<>
              <p>Use o código do coletor de teste em até dez minutos.</p>
              <output data-testid="codigo-local">{passo.codigo}</output>
              <label>Código de verificação<input name="codigo" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required/></label>
            </>}
            <button className="primario" disabled={ocupado}>
              {etapa==='entrar'?'Entrar':etapa==='cadastrar'?'Criar conta':etapa==='confirmar'?'Confirmar código':etapa==='recuperar'?'Enviar link':'Salvar senha'} <Icone nome="seta"/>
            </button>
            {producao&&etapa==='entrar'&&<button type="button" disabled={ocupado} onClick={()=>navegar('cadastrar')}>Criar conta</button>}
            {!remoto&&etapa==='entrar'&&<>
              <button type="button" disabled={ocupado} onClick={()=>navegar('google')}>Entrar com Google</button>
              <details className="contas"><summary>Preencher com uma conta de teste</summary>
                <div>{[['gestor','Gestor de duas lojas'],['vendedor','Vendedor da Matriz'],['mfa','Gestor com segundo fator'],['gestor-b','Gestor da Filial']].map(([nome,texto])=>
                  <button type="button" key={nome} onClick={e=>{
                    const form=e.currentTarget.form!;
                    (form.elements.namedItem('email') as HTMLInputElement).value=nome+'@example.invalid';
                    (form.elements.namedItem('senha') as HTMLInputElement).value='teste-local';
                    exibir(false);form.querySelector('details')?.removeAttribute('open');form.querySelector<HTMLButtonElement>('.primario')?.focus();
                  }}>{texto}</button>)}</div>
              </details>
            </>}
          </form>}
          {etapa!=='entrar'&&<button type="button" disabled={ocupado} onClick={()=>navegar('entrar')}>{etapa==='google'?'Cancelar':'Voltar ao login'}</button>}
          {etapa!=='cadastrar'&&<small>{producao?'Entre com a sua conta autorizada e vinculada à loja.':online?'Use sua conta vinculada à loja. Cadastre somente dados fictícios durante os testes.':remoto?'Supabase de produção. Entre com uma conta autorizada e vinculada à loja.':'Ambiente local. Use apenas contas fictícias. Nenhuma mensagem será enviada.'}</small>}
        </section>
      </main>}
  </>;
}
