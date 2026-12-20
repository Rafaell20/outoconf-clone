// Provedor fictício do piloto de conta. Sem conexão externa, envio de e-mail ou senhas reais.
import {randomInt,randomUUID,scryptSync,timingSafeEqual} from 'node:crypto';
import {autenticar,consultar,id} from './base.mjs';

const minuto=60000;
const invalido={status:401};
const camposValidos=new Set(['edicao','versaoEstoque','conta','portal','preco','semContato','revisado','regra','intervalo','evento','quadro',
  'resultado','ciclo','acessorios','pausa','vendedorAgenda','observacaoFinal','quitacao','tipoNegociacao','lote','destino','automacao','motivos','dias','meses','aceite','telefone','veiculo','configurar','acesso',
  'agenda','quando','vendedor','proposta','financiamento','negociacao','status','nota','outro','documento','nascimento','cpf',
  'ordem','responsavel','recebimento','despachante','observacao','itens',
  'fornecedor','aprovada','fechar','laudo','pericia','estado','documentacao','previsoes','protocolo','consulta',
  'cliente','repasse','comissao','prazo','contrato','anterior','acao','ids','dados','nome','email','perfil','permissoes','horarios','anoFabricacao','anoModelo',
  'bloqueado','canal','chassi','chave','detalhes','entrada','filtros','fotos','linhas','modalidade','motivo',
  'opcionais','parcelas','placa','serie','tags','tipo','total','venda','versao','km','compra','cor','modelo',
  'marca','versaoModelo','motor','descricao','valor','categoria','vencimento','competencia']);
const acoes=new Set(['painel','trocar','convidar','suspender','reativar','permissoes','salvar','ler','exportar']);
const identificador=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function senhaValida(conta,senha){
  return typeof senha==='string' && senha.length<=512 &&
    timingSafeEqual(scryptSync(senha,conta.sal,32),conta.segredo);
}
export function criarIdentidade(db,agora=Date.now){
  const sessoes=new Map();
  const contas=new Map(['mfa','gestor-b','vendedor','gestor','recuperar'].map((email,i)=>{
    const sal=randomUUID();
    return [email+'@example.invalid',{numero:i+1,sal,segredo:scryptSync('teste-local',sal,32),erros:0,ate:0}];
  }));
  async function registrar(claims,contexto){
    await db.query(`update app_private.sessoes set
      dispositivo=coalesce(dispositivo,$2),ip=coalesce(ip,$3::inet),ultima_atividade=clock_timestamp()
      where id=$1 and revogada_em is null`,
      [claims.session_id,contexto.dispositivo??null,contexto.ip??null]);
  }
  async function iniciar(conta,contexto){
    if(sessoes.size>=100){
      // Uma suspensão pode revogar a sessão de outra conta diretamente no banco.
      const {rows}=await db.query('select id from app_private.sessoes where revogada_em is null');
      const ativas=new Set(rows.map(r=>r.id));
      for(const [chave,s] of sessoes)if(!ativas.has(s.claims.session_id))sessoes.delete(chave);
      if(sessoes.size>=100)return {status:429};
    }
    const claims=await autenticar(db,conta.numero);
    claims.aal=conta.numero===1?'aal2':'aal1';
    const q=consultar(db,claims);
    try{
      await q('select public.rp_entrar_conta()');
      await registrar(claims,contexto);
      const [{painel}]=await q("select public.rp_conta('painel','{}') as painel");
      const token=randomUUID();
      sessoes.set(token,{conta,claims,expira:agora()+60*minuto});
      return {data:{painel},token};
    }catch(e){
      await db.query('delete from auth.sessions where id=$1',[claims.session_id]);
      throw e;
    }
  }
  async function executar(d,token,contexto={}){
    const {acao,email,senha}=d;
    for(const [chave,s] of sessoes) if(s.expira<=agora()){
      sessoes.delete(chave);
      await db.query('delete from auth.sessions where id=$1',[s.claims.session_id]);
    }
    if(!contexto.estoque&&!contexto.pessoas&&!contexto.financeiro){
      if(acao==='google')return iniciar(contas.get('vendedor@example.invalid'),contexto);
      if(acao==='entrar'||acao==='recuperar'){
        const conta=contas.get(email.trim().toLowerCase());
        if(acao==='recuperar'){
          const link=randomUUID();
          if(conta)conta.link={valor:link,expira:agora()+10*minuto};
          return {data:{link}};
        }
        if(!conta||!senhaValida(conta,senha))return invalido;
        if(conta.numero!==1)return iniciar(conta,contexto);
        if(conta.ate>agora())return {status:429};
        const desafio=randomUUID(),codigo=String(randomInt(100000,1000000));
        conta.mfa={desafio,codigo,expira:agora()+10*minuto};
        return {data:{desafio,codigo}};
      }
      if(acao==='confirmar'){
        const conta=contas.get('mfa@example.invalid');
        if(conta.ate>agora())return {status:429};
        const m=conta.mfa;
        if(!m||m.desafio!==d.desafio||m.expira<=agora())return invalido;
        if(m.codigo!==d.codigo){
          if(++conta.erros<5)return invalido;
          conta.erros=0;conta.ate=agora()+15*minuto;
          delete conta.mfa;
          return {status:429};
        }
        conta.erros=0;
        delete conta.mfa;
        return iniciar(conta,contexto);
      }
      if(acao==='redefinir'){
        const conta=[...contas.values()].find(c=>c.link&&c.link.valor===d.link&&c.link.expira>agora());
        if(!conta)return invalido;
        delete conta.link;delete conta.mfa;
        const novo=scryptSync(senha,conta.sal,32);
        await db.query('delete from auth.sessions where user_id=$1',[id(conta.numero)]);
        conta.segredo=novo;
        for(const [chave,s] of sessoes)if(s.conta===conta)sessoes.delete(chave);
        return {data:{alterada:true}};
      }
    }
    const s=sessoes.get(token);
    if(!s)return invalido;
    const q=consultar(db,s.claims);
    if(acao!=='painel'||contexto.atividade)await registrar(s.claims,contexto);
    if(contexto.estoque){
      const sql=contexto.estoque==='negociacoes'
        ? 'select public.rp_negociacoes($1,$2,$3::jsonb) as dados'
        : contexto.estoque==='anuncios'
        ? 'select public.rp_anuncios($1,$2,$3::jsonb) as dados'
        : contexto.estoque==='crm'
        ? 'select public.rp_crm($1,$2,$3::jsonb) as dados'
        : contexto.estoque==='preparacao'
        ? 'select public.rp_preparacao($1,$2,$3::jsonb) as dados'
        : contexto.estoque==='financeiro'
        ? 'select public.rp_financeiro_veiculo($1,$2,$3::jsonb) as dados'
        : 'select public.rp_estoque($1,$2,$3::jsonb) as dados';
      const [{dados}]=await q(sql,[contexto.loja,acao,JSON.stringify(d.campos)]);
      return {data:dados};
    }
    if(contexto.pessoas){
      const [{dados}]=await q('select public.rp_pessoas($1,$2,$3::jsonb) as dados',
        [contexto.loja,acao,JSON.stringify(d.campos)]);
      return {data:dados};
    }
    if(contexto.financeiro){
      const pLoja=contexto.loja??(await q("select public.rp_conta('painel','{}') as p"))[0].p.loja;
      const [{dados}]=await q('select public.rp_custos_conta($1,$2,$3::jsonb) as dados',
        [pLoja,acao,JSON.stringify(d.campos)]);
      return {data:dados};
    }
    if(acoes.has(acao)){
      const [{painel}]=await q('select public.rp_conta($1,$2::jsonb) as painel',[acao,JSON.stringify(d)]);
      return {data:{painel}};
    }
    const listar=async()=>(await q('select public.rp_sessoes() as lista'))[0].lista;
    if(acao==='sessoes')return {data:{sessoes:await listar()}};
    if(acao==='push'&&process.env.RP_SIMULAR_PUSH==='1'){
      await listar();
      return {data:{simulado:true}};
    }
    if(acao==='revogar'||acao==='sair'||acao==='todas'){
      const todas=acao==='todas';
      const alvo=todas?null:acao==='sair'?s.claims.session_id:d.id;
      if(!todas&&(typeof alvo!=='string'||!identificador.test(alvo)))return {status:404};
      if(todas&&!senhaValida(s.conta,senha))return {status:403};
      if(todas){
        const [r]=await consultar(db,s.claims,'service_role')('select app_private.encerrar_todas() as total');
        if(!r.total)return invalido;
      }else await q('select public.rp_revogar($1)',[alvo]);
      for(const [chave,outra] of sessoes)if(outra.conta===s.conta&&(todas||alvo===outra.claims.session_id))sessoes.delete(chave);
      if(!sessoes.has(token))return {data:{encerrada:true},token:null};
      return {data:{sessoes:await listar()}};
    }
    return {status:404};
  }
  // O relógio e o estado de identidade são locais a uma única instância de teste.
  let anterior=Promise.resolve();
  return (dados,token,contexto)=>{
    const r=anterior.then(()=>executar(dados,token,contexto)).catch(e=>({
      status:/^PT4\d\d$/.test(e.code)?Number(e.code.slice(2)):503,
      campo:camposValidos.has(e.detail)?e.detail:undefined
    }));
    anterior=r;
    return r;
  };
}
