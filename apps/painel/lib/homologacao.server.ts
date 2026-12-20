import { createHash, randomUUID } from 'node:crypto';
import { centavos, dataValida, validar } from './custos.ts';
import { lerJson, problema, protegerOrigem, resposta } from './http.ts';

export class EmailNaoConfirmado extends Error {}

type Config = { url:string; chave:string; piloto:boolean; producao?:boolean; origem?:string; acessos?:readonly string[] };
type Operacao = 'rp_abrir_sessao'|'rp_sair'|'rp_custos'|'rp_cadastrar_custo'|'rp_pagar_custo'
  |'rp_negociacoes'|'rp_anuncios'|'rp_crm'|'rp_estoque'|'rp_financeiro_veiculo'|'rp_preparacao'|'rp_custos_conta'|'rp_pessoas'
  |'rp_entrar_conta'|'rp_conta'|'rp_sessoes'|'rp_revogar';
export type Banco = {
  validarSessao(token:string):void;
  cadastrar?(email:string,senha:string):Promise<void>;
  gestorAutorizado?(token:string):boolean;
  entrar(email:string, senha:string):Promise<{token:string;segundos:number}>;
  rpc(token:string, fn:Operacao, args?:Record<string,unknown>):Promise<unknown>;
  sair(token:string):Promise<void>;
};

export function configuracao(env:NodeJS.ProcessEnv=process.env):Config|null {
  if (env.RP_DEMO || env.VERCEL || env.VERCEL_ENV==='production') return null;
  const { RP_AMBIENTE:modo, SUPABASE_URL:url, SUPABASE_PUBLISHABLE_KEY:chave } = env;
  if (!url || !chave) return null;
  if (modo==='piloto-local' && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(url) && chave.startsWith('piloto_'))
    return {url,chave,piloto:true};
  if (modo!=='homologacao' || !/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url) ||
      !/^sb_publishable_[\w-]+$/.test(chave)) return null;
  return {url,chave,piloto:false};
}

const mensagens:Record<number,[string,string]> = {
  401:['sessao_ausente','Sessão encerrada ou substituída. Entre novamente.'],
  403:['acesso_negado','Sua conta precisa de permissão para gerenciar custos em uma única loja.'],
  404:['nao_encontrado','Recurso não encontrado.'],
  409:['conflito','O lançamento já foi registrado com outros dados ou a loja atingiu o limite de teste.'],
  422:['validacao','Confira os dados do lançamento.'],
  429:['limite','Muitas tentativas. Aguarde e tente novamente.'],
  503:['indisponivel','Serviço indisponível. Tente novamente.']
};
function falha(status:number) {
  if(status===422)return problema(422,...mensagens[422],[{campo:'lancamento',motivo:'Confira os dados do lançamento.'}]);
  return problema(status,...mensagens[status]);
}

// Apenas o servidor de loopback usa o mapa do processo. Na Vercel a coleção
// existe somente durante a requisição e é preenchida a partir do cookie cifrado.
export type Credencial={jwt:string;expira:number;destino:string;gestorAutorizado?:boolean};
const locais = new Map<string,Credencial>();
// Os detalhes do PostgREST podem conter valores. Aceitar apenas nomes conhecidos.
const camposValidos=new Set(['pagamentos','desconto','servicos','descricaoServicos','entrega','lead',
  'edicao','versaoEstoque','conta','portal','preco','semContato','revisado','regra','intervalo','evento','quadro',
  'resultado','ciclo','acessorios','pausa','vendedorAgenda','observacaoFinal','quitacao','tipoNegociacao','lote','destino','automacao','motivos','dias','meses','aceite','telefone','veiculo','configurar','acesso',
  'agenda','quando','vendedor','proposta','financiamento','negociacao','status','nota','outro','documento','nascimento','cpf',
  'ordem','responsavel','recebimento','despachante','observacao','itens',
  'fornecedor','aprovada','fechar','laudo','pericia','estado','documentacao','previsoes','protocolo','consulta',
  'cliente','repasse','comissao','prazo','contrato','anterior','acao','ids','dados','nome','email','perfil','permissoes','horarios','anoFabricacao','anoModelo',
  'bloqueado','canal','chassi','chave','detalhes','entrada','filtros','fotos','linhas','modalidade','motivo',
  'opcionais','parcelas','placa','serie','tags','tipo','total','venda','versao','km','compra','cor','modelo',
  'marca','versaoModelo','motor','descricao','valor','categoria','vencimento','competencia']);
function credencial(sessoes:Map<string,Credencial>,id:string,destino:string) {
  const sessao=sessoes.get(id);
  if (!sessao || sessao.destino!==destino || sessao.expira<=Date.now()) {
    sessoes.delete(id);
    throw falha(401);
  }
  return sessao.jwt;
}

// Auth e PostgREST só recebem a chave publicável e o token do próprio usuário.
export function supabase({url,chave,producao,acessos,origem}:Config,porRequisicao?:Map<string,Credencial>):Banco {
  const sessoes=porRequisicao??locais;
  async function post(path:string, dados:unknown, token?:string) {
    const headers = new Headers({apikey:chave,'content-type':'application/json'});
    if (token) headers.set('authorization','Bearer '+token);
    const r = await fetch(url+path,{method:'POST',redirect:'error',cache:'no-store',
      headers,body:JSON.stringify(dados),signal:AbortSignal.timeout(10000)});
    if (r.status===204) return null;
    const body = await r.json();
    if (!r.ok) {
      if (r.status===429) throw falha(429);
      if(path.startsWith('/auth/v1/signup?')){
        if(body?.code==='user_already_exists'||body?.code==='email_exists')return {existente:true};
        if(['weak_password','email_address_invalid','validation_failed'].includes(body?.code))throw falha(422);
        throw falha(503);
      }
      if(producao&&porRequisicao&&!token&&path==='/auth/v1/token?grant_type=password'&&
         r.status===400&&body?.code==='email_not_confirmed')throw new EmailNaoConfirmado();
      if (!token && [400,401,422].includes(r.status))
        throw problema(401,'credenciais','E-mail ou senha incorretos.');
      if (r.status===401) throw falha(401);
      if (r.status===403) throw falha(403);
      if (r.status===422 && body?.code==='PT422' && path==='/rest/v1/rpc/rp_conta'){
        const campo=['nome','email','horarios','permissoes','perfil'].includes(body.details)?body.details:'acao';
        throw problema(422,'validacao','Confira os dados.',[{campo,motivo:'Campo inválido.'}]);
      }
      if(porRequisicao&&[409,422].includes(r.status)&&body?.code==='PT'+r.status){
        const campo=camposValidos.has(body.details)?body.details:'dados';
        throw problema(r.status,r.status===409?'conflito':'validacao','Confira os dados.',[{campo,motivo:'Confira os dados.'}]);
      }
      if ([404,409,422].includes(r.status) && body?.code==='PT'+r.status) throw falha(r.status);
      throw falha(503);
    }
    return body;
  }
  return {
    validarSessao(token){credencial(sessoes,token,url)},
    gestorAutorizado(token){return sessoes.get(token)?.gestorAutorizado===true},
    async cadastrar(email,senha){
      if(!producao||!porRequisicao||!origem)throw falha(403);
      const conta=await post('/auth/v1/signup?redirect_to='+encodeURIComponent(origem+'/'),{email,password:senha});
      // Não usar uma sessão imediata para comprovar a posse do endereço.
      if(conta?.access_token){
        await post('/auth/v1/logout?scope=local',{},conta.access_token).catch(()=>{});
        throw falha(503);
      }
      if(!conta?.id&&!conta?.existente)throw falha(503);
    },
    async entrar(email,senha) {
      if(producao){
        email=email.trim().toLowerCase();
        if(!porRequisicao)throw falha(403);
      }
      for (const [id,s] of sessoes) if (s.expira<=Date.now()) sessoes.delete(id);
      if (sessoes.size>=100) throw falha(429);
      const sessao = await post('/auth/v1/token?grant_type=password',{email,password:senha});
      const jwt = sessao?.access_token;
      if (typeof jwt!=='string' || !/^[\w.-]+$/.test(jwt) ||
          !Number.isInteger(sessao.expires_in) || sessao.expires_in<1) throw falha(503);
      const divergente=producao&&(typeof sessao.user?.email!=='string'||sessao.user.email.trim().toLowerCase()!==email);
      if(porRequisicao&&(divergente||typeof sessao.user?.email_confirmed_at!=='string'||
          !Number.isFinite(Date.parse(sessao.user.email_confirmed_at))||jwt.length>2600)){
        await post('/auth/v1/logout?scope=local',{},jwt).catch(()=>{});
        throw falha(jwt.length>2600?503:403);
      }
      const token = randomUUID();
      const segundos = Math.min(sessao.expires_in,3600);
      sessoes.set(token,{jwt,expira:Date.now()+segundos*1000,destino:url,gestorAutorizado:producao&&acessos?.includes(email)});
      return {token,segundos};
    },
    async rpc(token,fn,args={}) {return post('/rest/v1/rpc/'+fn,args,credencial(sessoes,token,url))},
    async sair(token) {
      const jwt=credencial(sessoes,token,url);
      sessoes.delete(token);
      await post('/auth/v1/logout?scope=local',{},jwt);
    }
  };
}

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const cookie = (token='',idade=0) => 'rp_sessao='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+idade;
const versao = (token:string) => createHash('sha256').update(token).digest('hex');

async function iniciar(request:Request,banco:Banco) {
  const dados = await lerJson(request);
  if (dados instanceof Response) return dados;
  const {email,senha} = dados;
  const erros=[];
  if (typeof email!=='string' || !email.trim() || email.length>254)
    erros.push({campo:'email',motivo:'Informe o e-mail da conta.'});
  if (typeof senha!=='string' || !senha || senha.length>512)
    erros.push({campo:'senha',motivo:'Informe a senha da conta.'});
  if(erros.length || typeof email!=='string' || typeof senha!=='string')
    return problema(422,'credenciais','Preencha e-mail e senha.',erros);
  const {token,segundos} = await banco.entrar(email.trim(),senha);
  try {
    const loja = await banco.rpc(token,'rp_abrir_sessao');
    if (typeof loja!=='string' || !/^\d+$/.test(loja)) throw falha(503);
    const r = resposta({loja},200,cookie(token,segundos));
    r.headers.set('x-demo-versao',versao(token));
    return r;
  } catch (erro) {
    await banco.sair(token).catch(()=>{});
    throw erro;
  }
}

async function encerrar(banco:Banco,token:string) {
  // Revogar a associação no banco mesmo que o serviço Auth esteja indisponível.
  const resultado = await Promise.allSettled([banco.rpc(token,'rp_sair'),banco.sair(token)]);
  const r = resultado.every(x=>x.status==='rejected' && !(x.reason instanceof Response && x.reason.status===401))
    ? problema(503,'saida_incompleta','Sessão removida deste navegador. A revogação remota não foi confirmada.')
    : resposta(null);
  r.headers.set('set-cookie',cookie());
  return r;
}

export async function atender(request:Request,banco:Banco):Promise<Response> {
  const bloqueio = protegerOrigem(request);
  if (bloqueio) return bloqueio;
  const {method,headers} = request;
  const url = new URL(request.url);
  const sessao = url.pathname==='/api/sessao';
  if ((!sessao && url.pathname!=='/api/custos') || url.search) return falha(404);
  try {
    if (sessao && method==='POST') return await iniciar(request,banco);
    const token = headers.get('cookie')?.match(/(?:^|;\s*)rp_sessao=([\w.-]{1,3800})(?:;|$)/)?.[1];
    if (!token || ((method!=='GET' || headers.has('x-demo-versao')) &&
       headers.get('x-demo-versao')!==versao(token))) return falha(401);
    banco.validarSessao(token);
    if (sessao && method==='DELETE') return await encerrar(banco,token);
    if (sessao || !['GET','POST','PATCH'].includes(method))
      return problema(405,'metodo','Método indisponível.');
    if (method==='GET') {
      const r = resposta(await banco.rpc(token,'rp_custos'));
      r.headers.set('x-demo-versao',versao(token));
      return r;
    }
    const dados = await lerJson(request);
    if (dados instanceof Response) return dados;
    if (method==='PATCH') {
      if (typeof dados.id!=='string' || !uuid.test(dados.id)) return falha(404);
      if (!dataValida(dados.pagamento)) return problema(422,'validacao','Pagamento inválido.',
        [{campo:'pagamento',motivo:'Informe uma data válida.'}]);
      return resposta(await banco.rpc(token,'rp_pagar_custo',{p_id:dados.id,p_pagamento:dados.pagamento}));
    }
    const erros = validar(dados);
    if (typeof dados.chave!=='string' || !uuid.test(dados.chave))
      erros.push({campo:'chave',motivo:'Identificador do lançamento inválido.'});
    if (erros.length) return problema(422,'validacao','Confira os campos.',erros);
    const resultado = await banco.rpc(token,'rp_cadastrar_custo',{
      p_chave:dados.chave,p_descricao:String(dados.descricao).trim(),p_categoria:dados.categoria,
      p_valor:centavos(dados.valor),p_competencia:dados.competencia,p_vencimento:dados.vencimento,
      p_veiculo:String(dados.veiculo??'').trim()
    }) as {item:unknown;criado:boolean};
    return resposta(resultado.item,resultado.criado?201:200);
  } catch (erro) {
    return erro instanceof Response ? erro : falha(503);
  }
}
