export function emailAcesso(e:string){
  return e.length<=254&&/^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(e);
}

// Ativação explícita no domínio estável de um único projeto. Nunca confiar em
// Host ou X-Forwarded-Host para escolher a origem ou o destino do banco.
export function configuracaoOnline(env:NodeJS.ProcessEnv=process.env){
  const {SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:chave,RP_SESSAO_CHAVE:segredo}=env;
  const origem=env.RP_ORIGEM??(env.VERCEL_PROJECT_PRODUCTION_URL?'https://'+env.VERCEL_PROJECT_PRODUCTION_URL:'');
  const producao=env.RP_AMBIENTE==='producao';
  const acessos=producao?(env.RP_ACESSOS??'').split(',').map(e=>e.trim().toLowerCase()).sort():[];
  if(producao&&(acessos.length!==2||acessos[0]===acessos[1]||
    acessos.some(e=>!emailAcesso(e))))return null;
  if(env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||(!producao&&env.RP_AMBIENTE!=='homologacao-online')||
    env.RP_DEMO||env.RP_SIMULAR_PUSH==='1'||!url||!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)||
    !chave||!/^sb_publishable_[\w-]+$/.test(chave)||!segredo||!/^[a-f0-9]{64}$/i.test(segredo)||
    !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(origem))return null;
  return {url,chave,segredo,origem,piloto:false,producao,acessos};
}
