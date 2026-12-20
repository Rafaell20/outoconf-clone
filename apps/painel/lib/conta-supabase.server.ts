import type { Banco } from './homologacao.server.ts';
import type { Identidade } from './conta.server.ts';

// Este servidor é iniciado separadamente. Nunca reaproveitar o simulador de custos.
export function configuracaoConta(env:NodeJS.ProcessEnv=process.env){
  const {SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:chave}=env;
  if(env.RP_AMBIENTE!=='producao'||env.RP_DEMO||env.VERCEL||env.VERCEL_ENV||
    !url||!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)||
    !chave||!/^sb_publishable_[\w-]+$/.test(chave))return null;
  return {url,chave,piloto:false};
}

const campos=new Map<string,string[]>([
  ['painel',['loja']],['trocar',['loja','destino']],['ler',['loja']],['exportar',['loja']],
  ['salvar',['loja','nome','horarios']],['permissoes',['loja','id','permissoes']],
  ['suspender',['loja','id','substituto']],['reativar',['loja','id']],
  ['convidar',['loja','nome','email','perfil']]
]);

export function identidadeSupabase(banco:Banco):Identidade{
  return async(d,token)=>{
    const acao=String(d.acao);
    if(['google','confirmar','recuperar','redefinir','todas','push'].includes(acao))return {status:403};
    try{
      if(acao==='entrar'){
        const sessao=await banco.entrar(String(d.email).trim(),String(d.senha));
        try{
          const loja=await banco.rpc(sessao.token,'rp_entrar_conta');
          const painel=await banco.rpc(sessao.token,'rp_conta',{p_acao:'painel',p_dados:{}});
          if(!painel||typeof painel!=='object'||!('loja' in painel)||painel.loja!==loja)throw Error('Conta indisponível.');
          return {data:{painel},token:sessao.token};
        }catch(e){
          await banco.sair(sessao.token).catch(()=>{});
          throw e;
        }
      }
      if(!token)return {status:401};
      banco.validarSessao(token);
      if(acao==='sair'){
        const encerradas=await Promise.allSettled([banco.rpc(token,'rp_sair'),banco.sair(token)]);
        if(encerradas.every(r=>r.status==='rejected'))return {status:503};
        return {data:{encerrada:true},token:null};
      }
      if(acao==='sessoes'||acao==='revogar'){
        if(acao==='revogar'){
          if(typeof d.id!=='string'||!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(d.id))return {status:404};
          const atuais=await banco.rpc(token,'rp_sessoes');
          if(!Array.isArray(atuais))return {status:503};
          const alvo=atuais.find(s=>s.id===d.id);
          if(!alvo)return {status:404};
          await banco.rpc(token,'rp_revogar',{p_id:alvo.id});
          if(alvo.atual){
            await banco.sair(token).catch(()=>{});
            return {data:{encerrada:true},token:null};
          }
        }
        return {data:{sessoes:await banco.rpc(token,'rp_sessoes')}};
      }
      const permitidos=campos.get(acao);
      if(!permitidos)return {status:404};
      const p_dados=Object.fromEntries(permitidos.filter(k=>Object.hasOwn(d,k)).map(k=>[k,d[k]]));
      return {data:{painel:await banco.rpc(token,'rp_conta',{p_acao:acao,p_dados})}};
    }catch(e){
      if(!(e instanceof Response))return {status:503};
      if(e.status===422){
        const p=await e.json().catch(()=>null);
        return {status:422,campo:p?.errors?.[0]?.campo};
      }
      return {status:e.status};
    }
  };
}
