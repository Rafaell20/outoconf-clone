// Servidor exclusivo dos testes em loopback. Não expõe o modo de demonstração na nuvem.
import next from 'next';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';

const piloto = process.argv.includes('--piloto');
const remoto = process.argv.includes('--homologacao');
const conta = process.argv.includes('--conta-supabase');
const port = Number(process.env.PORT || (piloto?3150:remoto?3152:conta?3153:3147));
if(conta && (piloto || remoto || process.env.RP_DEMO || process.env.RP_AMBIENTE!=='producao' ||
    !/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(process.env.SUPABASE_URL||'') ||
    !/^sb_publishable_[\w-]+$/.test(process.env.SUPABASE_PUBLISHABLE_KEY||'')))throw Error('Configure o acesso da conta.');
if (process.env.VERCEL || (piloto && remoto)) throw Error('Modo de execução inválido.');
if (!piloto && !remoto && !conta) process.env.RP_DEMO = 'local';
const dev = process.argv.includes('--dev');
const hostname = '127.0.0.1';
if (remoto && process.env.RP_AMBIENTE!=='homologacao') throw Error('Configure a homologação.');
if ((piloto || remoto) && process.env.RP_DEMO) throw Error('Desative a demonstração em memória.');
if (piloto) {
  const {iniciarPiloto} = await import('../tests/apoio/piloto.mjs');
  const fechar = await iniciarPiloto(process.argv.includes('--temporario'));
  for (const sinal of ['SIGINT','SIGTERM']) process.once(sinal,async()=>{await fechar();process.exit(0)});
}
const app = next({dev, hostname, port, dir: path.resolve('apps/painel'), webpack:true});
const handler = app.getRequestHandler();
await app.prepare();
const versao=dev?'':(await readFile('apps/painel/.next/BUILD_ID','utf8')).trim();
createServer((req,res)=>{
  // O servidor escuta apenas em loopback. Substituir qualquer valor recebido do navegador.
  req.headers['x-rp-ip']=req.socket.remoteAddress;
  const rota=req.url.split('?')[0];
  if(versao&&rota==='/api/conta')res.setHeader('X-RP-Build',versao);
  if(['/', '/conta','/conferencia'].includes(rota))
    res.setHeader('Cache-Control','private, no-store, max-age=0, must-revalidate');
  return handler(req,res);
}).listen(port,hostname,()=>{
  const modo = piloto?'Piloto local':remoto?'Homologação':conta?'Conta · Supabase de produção':'Demonstração local';
  console.log(modo+' em http://'+hostname+':'+port);
});
