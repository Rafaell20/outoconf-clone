import {centavos,dataValida,validar} from './custos.ts';
import {origemDaSessao,validarSessaoDoPiloto,type Identidade} from './conta.server.ts';
import {lerJson,problema,protegerOrigem,resposta} from './http.ts';

const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const ausente=()=>problema(404,'nao_encontrado','Recurso indisponível nesta loja.');
const semSessao=()=>problema(401,'sessao_ausente','Entre novamente.');
const indisponivel=()=>problema(503,'indisponivel','Não foi possível consultar o financeiro agora.');
const erro=(campo:string,motivo:string)=>problema(422,'validacao','Confira os dados.',[{campo,motivo}]);

export async function atenderCustos(req:Request,executar:Identidade){
  const bloqueio=protegerOrigem(req);
  if(bloqueio)return bloqueio;
  const {method,headers}=req;
  const url=new URL(req.url);
  const historico=url.searchParams.get('historico');
  if(url.pathname!=='/api/custos'||(url.search&&(method!=='GET'||url.searchParams.size!==1||!historico||!uuid.test(historico))))
    return ausente();
  if(!['GET','POST','PATCH'].includes(method))return problema(405,'metodo','Método indisponível.');
  const sessao=await validarSessaoDoPiloto(req,executar);
  if(sessao instanceof Response)return sessao;
  const {token,esperado}=sessao;
  const loja=headers.get('x-rp-loja')??undefined;
  try{
    if((method!=='GET'||loja!==undefined)&&(!loja||!/^\d{1,18}$/.test(loja)))return ausente();
    let acao=historico?'historico':'listar';
    let campos:Record<string,unknown>=historico?{id:historico}:{};
    if(method!=='GET'){
      const d=await lerJson(req);
      if(d instanceof Response)return d;
      acao=method==='POST'?'cadastrar':String(d.acao??'pagar');
      if(method==='PATCH'){
        if(!['pagar','estornar','editar','excluir'].includes(acao))return erro('acao','Ação inválida.');
        if(typeof d.id!=='string'||!uuid.test(d.id))return ausente();
        if(!Number.isSafeInteger(d.versao)||Number(d.versao)<1)return erro('versao','Atualize o lançamento.');
        campos={id:d.id,versao:d.versao};
        if(acao==='pagar'){
          if(!dataValida(d.pagamento))return erro('pagamento','Informe uma data válida.');
          campos.pagamento=d.pagamento;
        }else{
          if(typeof d.motivo!=='string'||!d.motivo.trim()||d.motivo.length>300)return erro('motivo','Justifique em até 300 caracteres.');
          campos.motivo=d.motivo.trim();
        }
      }
      if(acao==='cadastrar'||acao==='editar'){
        const erros=validar(d);
        if(erros.length)return problema(422,'validacao','Confira os campos.',erros);
        if(acao==='cadastrar'){
          if(typeof d.chave!=='string'||!uuid.test(d.chave))return erro('chave','Identificador inválido.');
          campos.chave=d.chave;
        }
        Object.assign(campos,{descricao:String(d.descricao).trim(),categoria:d.categoria,valor:centavos(d.valor),
          competencia:d.competencia,vencimento:d.vencimento,veiculo:String(d.veiculo??'').trim()});
      }
    }
    const r=await executar({acao,campos},token,{...origemDaSessao(req),financeiro:true,loja});
    if(r.status===401)return semSessao();
    if(r.status===403)return problema(403,'acesso_negado','Sem permissão para o Financeiro.');
    if(r.status===404)return ausente();
    if(r.status===409)return problema(409,'conflito','O lançamento mudou. Atualize e confira a situação antes de tentar novamente.');
    if(r.status===422)return erro(r.campo||'lancamento','Confira os dados do lançamento.');
    if(r.status||!r.data||typeof r.data!=='object')return indisponivel();
    const envelope=r.data as {criado?:boolean;item?:unknown};
    const http=resposta(method==='GET'?r.data:envelope.item,envelope.criado?201:200);
    http.headers.set('x-conta-versao',esperado);
    return http;
  }catch{return indisponivel()}
}
