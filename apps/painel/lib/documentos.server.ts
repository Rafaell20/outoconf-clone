import {origemDaSessao,validarSessaoDoPiloto,type Identidade} from './conta.server.ts';
import {lerJson,problema,protegerOrigem,resposta} from './http.ts';

const operacoes=new Map<string,string[]>([
  ['listar',[]],
  ['publicar',['chave','titulo','texto','anterior']],
  ['emitir',['chave','versao','modelo']],
  ['obter',['documento']],
  ['enviar',['documento','prazo','signatarios']],
  ['cancelar',['documento','motivo']],
  ['evento',['documento','indice','resultado','motivo']],
]);
const avisos=new Map(Object.entries({
  negociacao:'Confira a negociação e a loja selecionada.',
  estado:'A situação mudou ou não permite essa ação. Confira a negociação e o documento atual.',
  versao:'A versão mudou. Atualize os documentos antes de continuar.',
  dados:'Confira os dados do documento.',
  titulo:'Informe um título de até 100 caracteres.',
  texto:'Confira as variáveis e os caracteres do modelo, do cliente e do emissor. O limite é de 6.000 caracteres no modelo e 60.000 na minuta.',
  modelo:'Use a versão publicada mais recente e confira se o modelo se aplica à negociação.',
  chave:'Esta operação já está registrada com outros dados. Atualize os documentos.',
  documento:'Confira a emissão selecionada e a situação das versões anteriores.',
  signatarios:'Informe de um a oito signatários, com nome, papel e e-mail diferente para cada um.',
  motivo:'Registre o motivo em até 240 caracteres.',
  prazo:'Confira o prazo de assinatura e se o documento ainda está vigente.',
  evento:'Confira o signatário e o estado atual da assinatura.',
}));
const ausente=()=>problema(404,'nao_encontrado','Documento ou negociação indisponível na loja ativa.');
const invalido=(campo:string,motivo:string)=>problema(422,'validacao',motivo,[{campo,motivo}]);

export async function atenderDocumentos(req:Request,executar:Identidade){
  const bloqueio=protegerOrigem(req);
  if(bloqueio)return bloqueio;
  const url=new URL(req.url);
  if(url.pathname!=='/api/documentos'||url.search)return ausente();
  if(req.method!=='POST')return problema(405,'metodo','Use POST.');
  const sessao=await validarSessaoDoPiloto(req,executar);
  if(sessao instanceof Response)return sessao;
  const loja=req.headers.get('x-rp-loja');
  if(!loja||!/^\d{1,18}$/.test(loja))return ausente();
  const body=await lerJson(req,48*1024);
  if(body instanceof Response)return body;
  const {acao,dados}=body;
  const permitidos=typeof acao==='string'?operacoes.get(acao):undefined;
  if(!permitidos)return invalido('acao','Operação inválida.');
  if(!dados||typeof dados!=='object'||Array.isArray(dados)||!Object.hasOwn(dados,'negociacao')||
    Object.keys(body).some(k=>k!=='acao'&&k!=='dados')||
    Object.keys(dados).some(k=>k!=='negociacao'&&!permitidos.includes(k)))
    return invalido('dados','Confira a negociação e os campos do documento.');
  try{
    const r=await executar({acao,campos:dados},sessao.token,{...origemDaSessao(req),loja,estoque:'documentos'});
    if(r.status===401)return problema(401,'sessao_ausente','Entre novamente.');
    if(r.status===403)return problema(403,'acesso_negado','Operação de documento indisponível para esta conta ou ambiente.');
    if(r.status===404)return ausente();
    if(r.status===409||r.status===422){
      const campo=r.campo&&avisos.has(r.campo)?r.campo:'dados';
      const motivo=avisos.get(campo)!;
      return r.status===409?problema(409,'conflito',motivo,[{campo,motivo}]):invalido(campo,motivo);
    }
    if(!r.status&&r.data)return resposta(r.data);
  }catch{ /* Não propagar detalhes do banco ou do documento. */ }
  return problema(503,'indisponivel','Não foi possível confirmar a operação. Atualize os documentos antes de tentar novamente.');
}
