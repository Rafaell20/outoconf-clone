import {createHash} from 'node:crypto';
import {lerJson,problema,protegerOrigem,resposta} from './http.ts';

type Resultado={data?:unknown;status?:number;token?:string|null;campo?:string;emailNaoConfirmado?:boolean};
export type Contexto={ip?:string;dispositivo?:string;atividade?:boolean;financeiro?:boolean;pessoas?:boolean;estoque?:'documentos'|'negociacoes'|'anuncios'|'crm'|'patio'|'financeiro'|'preparacao';loja?:string};
type SessaoOnline={token?:string;cookie:(id:string|null)=>string};
export type Identidade=((dados:Record<string,unknown>,token?:string,contexto?:Contexto)=>Promise<Resultado>) & {
  online?:SessaoOnline;
};
export const versao=(v:string)=>createHash('sha256').update(v).digest('hex');
const publicas=new Set(['entrar','cadastrar','google','confirmar','recuperar','redefinir']);
const mensagens:Record<number,string>={
  401:'Sua sessão terminou. Entre novamente.',403:'Você não tem permissão para esta ação.',
  404:'Registro indisponível nesta loja.',409:'Confira o limite de vendedores e os convites já cadastrados.',
  429:'Tentativas excedidas. Aguarde 15 minutos antes de tentar novamente.',
  503:'Não foi possível acessar a conta agora. Tente novamente.'
};

export function tokenDaConta(req:Request,nome='rp_piloto'){
  const par=req.headers.get('cookie')?.split(';').map(p=>p.trim()).find(p=>p.startsWith(nome+'='));
  return par?.slice(nome.length+1);
}

// Conferir o vínculo antes de validar o formulário. A RPC faz a conferência
// definitiva, dentro da transação, inclusive se a loja mudar neste intervalo.
export async function validarSessaoDoPiloto(req:Request,executar:Identidade){
  const token=executar.online ? executar.online.token : tokenDaConta(req);
  const ausente=()=>problema(401,'sessao_ausente','Entre novamente.');
  if(!token||!(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(token)))return ausente();
  const recebido=req.headers.get('x-conta-versao');
  const esperado=versao(token);
  try{
    const r=await executar({acao:'painel'},token);
    if(r.status===401)return ausente();
    if(r.status||!r.data)throw new Error();
  }catch{return problema(503,'indisponivel','Não foi possível verificar a sessão.')}
  if((req.method!=='GET'||recebido!==null)&&recebido!==esperado)
    return problema(403,'csrf_invalido','Proteção da sessão ausente ou inválida. Atualize a página.');
  return {token,esperado};
}

export function origemDaSessao(req:Request):Contexto {
  const ua=req.headers.get('user-agent')||'';
  const browser=/Edg\//.test(ua)?'Edge':/Firefox\//.test(ua)?'Firefox':/Chrome\//.test(ua)?'Chrome':
    /Safari\//.test(ua)?'Safari':'Outro navegador';
  const sistema=/Android/.test(ua)?'Android':/iPhone|iPad/.test(ua)?'iOS':/Windows/.test(ua)?'Windows':
    /Mac OS/.test(ua)?'macOS':/Linux/.test(ua)?'Linux':'Sistema desconhecido';
  const ip=req.headers.get('x-rp-ip');
  return {ip:ip==='127.0.0.1'||ip==='::1'?ip:undefined,dispositivo:browser+' · '+sistema,
    atividade:req.headers.get('x-rp-atividade')==='1'};
}

export async function atenderConta(req:Request,executar:Identidade,remota=false){
  const bloqueio=protegerOrigem(req);
  if(bloqueio)return bloqueio;
  if(req.method!=='POST')return problema(405,'metodo','Use POST.');
  if(new URL(req.url).search)return problema(404,'destino','Endereço inválido.');
  const d=await lerJson(req);
  if(d instanceof Response)return d;
  const acao=typeof d.acao==='string'?d.acao:'';
  if(acao==='cadastrar'&&!executar.online)return problema(403,'acesso_negado',mensagens[403]);
  const nome=remota?'rp_conta_remota':'rp_piloto';
  const escopo=remota?'/api/conta':'/api';
  const token=executar.online ? executar.online.token : tokenDaConta(req,nome);
  if(token&&!/^[\da-f-]{36}$/i.test(token))return problema(401,'sessao',mensagens[401]);
  const cookiePara=(id:string|null)=>executar.online ? executar.online.cookie(id) :
    nome+'='+(id||'')+'; HttpOnly; SameSite=Strict; Path='+escopo+'; Max-Age='+(id?3600:0);
  const recebido=req.headers.get('x-conta-versao');
  if(!publicas.has(acao)&&(!token||((acao!=='painel'||recebido!==null)&&recebido!==versao(token))))
    return problema(401,'sessao',mensagens[401]);
  if(acao==='push'&&(remota||process.env.RP_SIMULAR_PUSH!=='1'))return problema(403,'acesso_negado',mensagens[403]);
  const erros=[];
  if(['recuperar','entrar'].includes(acao)&&(typeof d.email!=='string'||!d.email.trim()||d.email.length>254))
    erros.push({campo:'email',motivo:'Informe o e-mail da conta.'});
  if((acao==='entrar'||acao==='redefinir')&&(typeof d.senha!=='string'||d.senha.length>512||
      d.senha.length<(acao==='redefinir'?8:1)))
    erros.push({campo:'senha',motivo:acao==='redefinir'?'Use pelo menos oito caracteres.':'Informe a senha.'});
  if(!acao||erros.length)return problema(422,'validacao','Confira os dados.',erros);
  try{
    const r=await executar(d,token,origemDaSessao(req));
    if(acao==='sair'&&r.status===503){
      const falha=problema(503,'saida_incompleta','Acesso local encerrado. Não foi possível confirmar a revogação remota.');
      falha.headers.set('Set-Cookie',cookiePara(null));
      return falha;
    }
    if(executar.online&&acao==='entrar'&&r.status===403&&r.emailNaoConfirmado)
      return problema(403,'conta_email_nao_confirmado','Confirme seu e-mail pelo link recebido e tente entrar novamente.');
    if(r.status===422)return problema(422,'validacao','Confira os dados.',[{campo:r.campo??'acao',motivo:'Confira os dados da operação.'}]);
    if(r.status){
      const msg=r.status===401&&publicas.has(acao)?
        acao==='entrar'?'E-mail ou senha incorretos.':'Código ou link inválido ou vencido.':
        r.status===403&&acao==='todas'?'Confirme a senha atual.':mensagens[r.status];
      const falha=problema(msg?r.status:503,'conta_'+(msg?r.status:503),msg||mensagens[503]);
      if(executar.online&&token&&acao==='painel'&&r.status===401)
        falha.headers.set('Set-Cookie',cookiePara(null));
      return falha;
    }
    const cookie=r.token===undefined?undefined:cookiePara(r.token);
    const result=resposta(r.data,200,cookie);
    const atual=r.token??(r.token===undefined&&!publicas.has(acao)?token:null);
    if(atual)result.headers.set('x-conta-versao',versao(atual));
    return result;
  }catch{return problema(503,'indisponivel',mensagens[503])}
}

// A simulação jamais é encaminhada para uma instância externa.
export function identidadeLocal(config:{url:string;chave:string;piloto:boolean}):Identidade {
  if(!config.piloto||!/^http:\/\/127\.0\.0\.1:\d+$/.test(config.url))throw Error('Exige piloto local.');
  return async(dados,token,contexto)=>{
    const r=await fetch(config.url+'/conta',{method:'POST',cache:'no-store',redirect:'error',
      signal:AbortSignal.timeout(10000),headers:{'content-type':'application/json',apikey:config.chave},
      body:JSON.stringify({dados,token,contexto})});
    if(!r.ok)throw Error('Simulador indisponível.');
    return r.json();
  };
}
