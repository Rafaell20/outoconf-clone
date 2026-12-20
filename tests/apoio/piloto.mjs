// Simulador só em loopback, chamado por scripts/serve.mjs --piloto.
// As permissões e transações são executadas pelas migrações da aplicação.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { preparar } from './base.mjs';
import { prepararLojas } from './lojas.mjs';
import { iniciarRotina } from './rotina.mjs';
import { criarIdentidade } from './identidade.mjs';

export async function iniciarPiloto(temporario) {
  const chave = 'piloto_'+randomUUID();
  const db = await preparar(temporario ? undefined : '.piloto');
  // Os tokens sintéticos só duram até o encerramento deste simulador.
  await db.exec('delete from app_private.sessoes; delete from auth.sessions;');
  await prepararLojas(db);
  const parar=temporario?null:iniciarRotina(db);
  const conta=criarIdentidade(db);
  const servidor = createServer(async (req,res) => {
    function enviar(status,valor) {
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(valor));
    }
    if (req.headers.apikey!==chave || req.method!=='POST') return enviar(403,{});
    try {
      let bytes=0;
      const partes=[];
      for await (const bloco of req) {
        bytes+=bloco.length;
        if (bytes>2200*1024) return enviar(413,{});
        partes.push(bloco);
      }
      const dados=JSON.parse(Buffer.concat(partes).toString('utf8'));
      if(req.url==='/conta')return enviar(200,await conta(dados.dados,dados.token,dados.contexto));
      return enviar(404,{});
    } catch (e) {
      if (/^PT4\d\d$/.test(e.code)) return enviar(Number(e.code.slice(2)),{code:e.code});
      enviar(500,{});
    }
  });
  servidor.listen(0,'127.0.0.1');
  await once(servidor,'listening');
  process.env.RP_AMBIENTE='piloto-local';
  process.env.SUPABASE_URL='http://127.0.0.1:'+servidor.address().port;
  process.env.SUPABASE_PUBLISHABLE_KEY=chave;
  return async () => {
    servidor.close();
    await parar?.();
    await db.close();
  };
}
