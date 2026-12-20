import { configuracaoOnline } from './ambiente-online.server.ts';
import { randomUUID } from 'node:crypto';

const cabecalhos = {'Cache-Control':'private, no-store', Vary:'Cookie'};

export function resposta(data: unknown, status = 200, setCookie?:string) {
  const headers = new Headers(cabecalhos);
  if (setCookie) headers.set('Set-Cookie',setCookie);
  return Response.json({data},{headers,status});
}

export function problema(status:number, code:string, title:string, errors?: {campo:string; motivo:string}[]) {
  const trace_id = randomUUID();
  console.info(JSON.stringify({trace_id, status, code}));
  return Response.json({ type:'about:blank', title, status, detail:errors?.[0]?.motivo || title, code, trace_id, errors },
    {status,headers:{...cabecalhos,'Content-Type':'application/problem+json'}});
}

export function protegerOrigem(request:Request) {
  const url = new URL(request.url);
  const host = request.headers.get('host') || url.host;
  if(process.env.VERCEL){
    const online=configuracaoOnline();
    if(online){
      const origem=request.headers.get('origin');
      // O Next pode reconstruir req.url com o endereço interno do servidor.
      // Exigir o host público configurado também quando a plataforma termina o TLS.
      const interno=['127.0.0.1','localhost','[::1]','n'].includes(url.hostname);
      const https=url.origin===online.origem||(interno&&request.headers.get('x-forwarded-proto')==='https');
      if(https&&'https://'+request.headers.get('host')===online.origem&&
          (origem===online.origem||(request.method==='GET'&&origem===null)))return;
      return problema(403,'acesso_negado','Origem não autorizada.');
    }
  }
  // Next normaliza o loopback. Exigir também a porta original.
  if (!['127.0.0.1','localhost'].includes(url.hostname) ||
      !['127.0.0.1','localhost'].some(h=>host===h+(url.port?':'+url.port:'')) ||
      (request.method!=='GET' && request.headers.get('origin')!=='http://'+host))
    return problema(403,'acesso_negado','Acesso negado.');
}

export async function lerJson(request:Request,limite=4096):Promise<Record<string,unknown>|Response> {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return problema(415,'formato','Envie JSON.');
  const reader = request.body?.getReader();
  try {
    if (!reader) throw new Error();
    const decoder = new TextDecoder('utf-8',{fatal:true});
    let bytes = 0, texto = '';
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes>limite) {
        await reader.cancel();
        return problema(413,'limite','Os dados excedem o limite desta operação.');
      }
      texto += decoder.decode(value,{stream:true});
    }
    const body = JSON.parse(texto+decoder.decode());
    if (!body || typeof body!=='object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {return problema(400,'json','JSON inválido.')}
  finally {reader?.releaseLock()}
}
