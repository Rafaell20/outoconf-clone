import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {configuracaoOnline} from './ambiente-online.server.ts';
import {atenderConta,tokenDaConta,type Identidade} from './conta.server.ts';
import {identidadeSupabase} from './conta-supabase.server.ts';
import {supabase,type Credencial} from './homologacao.server.ts';
import {problema,protegerOrigem} from './http.ts';
import {atenderCustos} from './custos-conta.server.ts';
import {atenderEstoque} from './estoque.server.ts';
import {atenderDocumentos} from './documentos.server.ts';
import {atenderNegociacoes} from './negociacoes.server.ts';
import {atenderAnuncios} from './anuncios.server.ts';
import {atenderPessoas} from './pessoas.server.ts';
import {atenderPreparacao} from './preparacao.server.ts';
import {atenderCRM} from './crm.server.ts';

export {configuracaoOnline};
type Config=NonNullable<ReturnType<typeof configuracaoOnline>>;
const nome='__Host-rp_conta';
const rotas=new Map<string,(r:Request,id:Identidade)=>Promise<Response>>([
  ['/api/conta',(r,id)=>atenderConta(r,id,true)],
  ['/api/custos',atenderCustos],['/api/estoque',atenderEstoque],['/api/pessoas',atenderPessoas],
  ['/api/documentos',atenderDocumentos],['/api/negociacoes',atenderNegociacoes],
  ['/api/preparacao',atenderPreparacao],['/api/crm',atenderCRM],['/api/anuncios',atenderAnuncios]
]);

// O cookie transporta a credencial cifrada entre instâncias. O Supabase
// continua verificando identidade, sessão, perfil e loja em cada operação.
function sessao(req:Request,config:Config):Identidade {
  const chave=Buffer.from(config.segredo,'hex');
  const escopo=config.producao?['producao',...config.acessos]:[];
  const contexto=Buffer.from([nome,'v1',config.origem,config.url,...escopo].join('|'));
  const credenciais=new Map<string,Credencial>();
  function abrir(){
    const valor=tokenDaConta(req,nome);
    if(!valor||valor.length>3900||!/^[\w-]+$/.test(valor))return;
    try{
      const bytes=Buffer.from(valor,'base64url');
      if(bytes.length<=28||bytes.toString('base64url')!==valor)return;
      const dec=createDecipheriv('aes-256-gcm',chave,bytes.subarray(0,12));
      dec.setAAD(contexto);
      dec.setAuthTag(bytes.subarray(12,28));
      const [id,jwt,expira,gestorAutorizado]=JSON.parse(Buffer.concat([dec.update(bytes.subarray(28)),dec.final()]).toString('utf8'));
      if(typeof id!=='string'||typeof jwt!=='string'||!Number.isSafeInteger(expira)||expira<=Date.now())return;
      credenciais.set(id,{jwt,expira,destino:config.url,gestorAutorizado:gestorAutorizado===true});
      return id as string;
    }catch{return}
  }
  function cookie(id:string|null){
    const flags='; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=';
    if(!id)return nome+'='+flags+'0';
    const c=credenciais.get(id);
    if(!c||c.expira<=Date.now())throw Error('Sessão indisponível');
    const iv=randomBytes(12);
    const enc=createCipheriv('aes-256-gcm',chave,iv);
    enc.setAAD(contexto);
    const conteudo=Buffer.concat([enc.update(JSON.stringify([id,c.jwt,c.expira,c.gestorAutorizado===true]),'utf8'),enc.final()]);
    const valor=Buffer.concat([iv,enc.getAuthTag(),conteudo]).toString('base64url');
    return nome+'='+valor+flags+Math.ceil((c.expira-Date.now())/1000);
  }
  const identidade=identidadeSupabase(supabase(config,credenciais),config.producao);
  return Object.assign(identidade,{online:{token:abrir(),cookie}});
}

export async function atenderOnline(req:Request){
  const config=configuracaoOnline();
  const rota=rotas.get(new URL(req.url).pathname);
  if(!config||!rota)return problema(404,'rota','Recurso não encontrado.');
  const bloqueio=protegerOrigem(req);
  if(bloqueio)return bloqueio;
  const resposta=await rota(req,sessao(req,config));
  const revisao=process.env.VERCEL_GIT_COMMIT_SHA;
  if(revisao&&/^[a-f0-9]{40}$/.test(revisao))resposta.headers.set('x-rp-build',revisao);
  return resposta;
}
