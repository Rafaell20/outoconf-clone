import { randomUUID } from 'node:crypto';
import { lerJson, problema, protegerOrigem, resposta } from './http.ts';
import { centavos, validar, dataValida, hoje, type Custo, type Categoria } from './custos.ts';

type Sessao = {
  loja: 'A'|'B'; perfil: 'gestor'|'vendedor'; versao: string; expira: number; itens: Custo[];
  pedidos: Map<string, {assinatura:string; id:string}>;
};

// Dados sintéticos isolados por sessão. O servidor da demonstração escuta só em loopback.
const estado = globalThis as typeof globalThis & { sessoesDemo?: Map<string,Sessao> };
const sessoes = estado.sessoesDemo ??= new Map<string,Sessao>();
const cookie = 'revenda_demo';

function exemplos(): Custo[] {
  const mes = hoje().slice(0,7);
  const linha = (descricao:string, categoria:Categoria, valor:number, dia:string, veiculo = '', pago = false):Custo =>
    ({id: randomUUID(), descricao, categoria, valor, competencia:mes, vencimento:mes+'-'+dia, veiculo,
      pagamento:pago?mes+'-01':null});
  return [
    linha('Revisão de entrega','preparacao',125081,'25','Hatch • 018'),
    linha('Aluguel do pátio','operacional',420000,'10','',true),
    linha('Garantia do ar-condicionado','garantia',68015,'22','Sedã • 042'),
    linha('Anúncios do mês','marketing',95600,'18','',true),
    linha('Lavagem técnica','lavagem',13500,'14','SUV • 021',true),
    linha('Inspeção e documentação','regularizacao',40350,'08','Hatch • 018'),
  ];
}


export async function handle(request:Request):Promise<Response> {
  const {method,headers} = request;
  const url = new URL(request.url);
  const ausente = () => problema(404,'nao_encontrado','Recurso não encontrado.');
  const negado = () => problema(403,'acesso_negado','Acesso negado.');
  if (process.env.RP_DEMO !== 'local' || process.env.VERCEL ||
    !['127.0.0.1','localhost'].includes(url.hostname)) return ausente();
  const bloqueio = protegerOrigem(request);
  if (bloqueio) return bloqueio;
  if (url.pathname !== '/api/custos' && url.pathname !== '/api/demo') return ausente();
  for (const [token,s] of sessoes) if (s.expira<=Date.now()) sessoes.delete(token);
  const token = headers.get('cookie')?.split(';').map(p=>p.trim()).find(p=>p.startsWith(cookie+'='))?.slice(cookie.length+1);
  const sessao = token ? sessoes.get(token) : undefined;
  const versao = headers.get('x-demo-versao');
  if (versao && versao !== sessao?.versao)
    return problema(401,'sessao_trocada','Sessão encerrada ou substituída.');
  const demo = url.pathname === '/api/demo';
  if (demo && method==='DELETE') {
    if(token) sessoes.delete(token);
    return resposta(null,200,cookie+'=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  }
  if (!demo || method!=='POST') {
    if (!sessao) return problema(401,'sessao_ausente','Entre na demonstração novamente.');
    if (demo && method==='GET') return resposta({perfil:sessao.perfil,loja:sessao.loja});
    if (demo || url.searchParams.get('loja')!==sessao.loja) return ausente();
    if (sessao.perfil!=='gestor') return negado();
    if (method==='GET') {
      const result = resposta(sessao.itens);
      result.headers.set('x-demo-versao',sessao.versao);
      return result;
    }
  }
  if (!['POST','PATCH'].includes(method)) return problema(405,'metodo','Método indisponível.');
  const body = await lerJson(request);
  if (body instanceof Response) return body;
  if (demo) {
    const {perfil,loja}=body;
    if ((perfil!=='gestor' && perfil!=='vendedor') || (loja!=='A' && loja!=='B')) return negado();
    if (token) sessoes.delete(token);
    if (sessoes.size>=100) return problema(429,'limite','Limite de sessões da demonstração.');
    const id=randomUUID();
    sessoes.set(id,{perfil,loja,versao:randomUUID(),expira:Date.now()+3600000,itens:exemplos(),pedidos:new Map()});
    return resposta({loja,perfil},200,cookie+'='+id+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600');
  }
  if (!sessao || !sessoes.has(token!)) return problema(401,'sessao_encerrada','Sessão encerrada.');
  if (method==='PATCH') {
    const item=sessao.itens.find(i=>i.id===body.id);
    if (!item) return ausente();
    if (!dataValida(body.pagamento)) return problema(422,'validacao','Pagamento inválido.',[{campo:'pagamento',motivo:'Informe uma data válida.'}]);
    if (item.pagamento && item.pagamento!==body.pagamento) return problema(409,'ja_pago','Pagamento já registrado com outra data.');
    item.pagamento=body.pagamento;
    return resposta(item);
  }
  const errors=validar(body);
  const chave=body.chave;
  if (typeof chave!=='string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(chave))
    errors.push({campo:'chave',motivo:'Identificador do lançamento inválido.'});
  if (errors.length || typeof chave!=='string') return problema(422,'validacao','Confira os campos.',errors);
  const dados={descricao:(body.descricao as string).trim(), categoria:body.categoria as Categoria,
    valor:centavos(body.valor)!,competencia:body.competencia as string,vencimento:body.vencimento as string,
    veiculo:String(body.veiculo??'').trim()};
  const assinatura=JSON.stringify(dados);
  const anterior=sessao.pedidos.get(chave);
  if (anterior) {
    if(anterior.assinatura!==assinatura) return problema(409,'conflito','Identificador já usado com dados diferentes.');
    return resposta(sessao.itens.find(i=>i.id===anterior.id));
  }
  if(sessao.itens.length>=1000) return problema(409,'limite','Limite da demonstração atingido.');
  const item={...dados,id:randomUUID(),pagamento:null};
  sessao.itens.unshift(item);
  sessao.pedidos.set(chave,{assinatura,id:item.id});
  return resposta(item,201);
}
