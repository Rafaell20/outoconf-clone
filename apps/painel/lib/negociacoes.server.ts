import {origemDaSessao,validarSessaoDoPiloto,type Identidade} from './conta.server.ts';
import {lerJson,problema,protegerOrigem,resposta} from './http.ts';

const operacoes=new Map([
  ['listar',[]],
  ['devolver',['ciclo','versaoEstoque','motivo','termo']],['reverter',['id','versao','motivo']],
  ['criar',['chave','tipo','cliente','ciclo','versaoEstoque','entrada','lead','desconto','servicos',
    'descricaoServicos','pagamentos','entrega','observacao']],
  ['aprovar',['id','versao']],['cancelar',['id','versao','motivo']],['finalizar',['id','versao']],
]);
const avisos=new Map(Object.entries({
  chave:'Esta referência já foi usada. Atualize e confira o histórico antes de tentar novamente.',
  versao:'A negociação mudou. Atualize a lista antes de continuar.',
  estado:'A etapa mudou. Confira o histórico da negociação.',
  versaoEstoque:'O estoque mudou. Confira o preço e a disponibilidade do veículo.',
  ciclo:'O veículo precisa estar disponível no estoque. Confira se houve venda, devolução ou bloqueio.',
  contrato:'Confira a referência do contrato de consignação.',
  cliente:'Confira se o cliente está ativo na loja e corresponde ao atendimento.',
  lead:'O atendimento mudou ou está incompatível com o cliente ou o veículo. Confira o CRM.',
  preco:'Confira o preço de venda do veículo no estoque.',
  tipo:'Selecione Compra, Venda ou Troca.', entrada:'Confira os dados do veículo de entrada.',
  placa:'Confira o formato e se a placa já consta no estoque.',
  chassi:'Confira o chassi e se ele já consta no estoque.',
  compra:'Informe uma avaliação ou um preço de compra positivo.',
  venda:'Confira o preço de venda do veículo de entrada.',
  desconto:'O desconto não pode ultrapassar o preço de venda.',
  servicos:'Confira os serviços adicionais e o valor informado.',
  descricaoServicos:'Descreva os serviços incluídos na negociação.',
  pagamentos:'Revise as formas, os vencimentos e a soma dos pagamentos. O total deve fechar ao centavo.',
  vencimento:'Confira as datas de vencimento.',
  total:'Confira a diferença da troca e o total dos pagamentos.',
  entrega:'Confira a data de entrega.',observacao:'Use até 500 caracteres na observação.',
  termo:'Informe a referência do termo de devolução em até 120 caracteres.',
  motivo:'Registre o motivo em até 240 caracteres.',
  repasse:'Confira o consignante e o repasse. O comprador deve ser outra pessoa e o valor da venda após o desconto deve cobrir o repasse.',
  titulos:'Confira a quantidade e os valores dos títulos. Se houver pagamento liquidado, verifique o estorno antes de reverter.',
  compensacao:'Confira os estornos e as pendências vinculadas antes de reverter.',
  dependencias:'Há movimentações posteriores. Confira o estoque, a preparação e os anúncios antes de reverter.',
}));
const devolucao=new Map(Object.entries({
  dependencias:'Há uma negociação em aberto para este veículo. Resolva a proposta antes de devolver ao proprietário.',
  repasse:'Confira se o proprietário da consignação está ativo na loja.',
}));
const ausente=()=>problema(404,'nao_encontrado','Registro indisponível para a loja ativa.');
const invalido=(campo:string,motivo:string)=>problema(422,'validacao',motivo,[{campo,motivo}]);

export async function atenderNegociacoes(req:Request,executar:Identidade){
  const bloqueio=protegerOrigem(req);
  if(bloqueio)return bloqueio;
  const url=new URL(req.url);
  if(url.pathname!=='/api/negociacoes'||url.search)return ausente();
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
  if(!dados||typeof dados!=='object'||Array.isArray(dados)||
     Object.keys(body).some(k=>k!=='acao'&&k!=='dados')||Object.keys(dados).some(k=>!permitidos.includes(k)))
    return invalido('dados','Confira os campos da negociação.');
  try{
    const r=await executar({acao,campos:dados},sessao.token,{...origemDaSessao(req),loja,estoque:'negociacoes'});
    if(r.status===401)return problema(401,'sessao_ausente','Entre novamente.');
    if(r.status===403)return problema(403,'acesso_negado','Somente gestores da loja podem negociar.');
    if(r.status===404)return ausente();
    const campo=r.campo&&avisos.has(r.campo)?r.campo:'dados';
    if(r.status===409){
      const motivo=(acao==='devolver'?devolucao.get(campo):undefined)??avisos.get(campo)??'A negociação mudou. Atualize a lista.';
      return problema(409,'conflito',motivo,[{campo,motivo}]);
    }
    if(r.status===422)return invalido(campo,avisos.get(campo)??'Confira os dados da negociação.');
    if(!r.status&&r.data)return resposta(r.data);
  }catch{ /* Manter detalhes internos no servidor. */ }
  return problema(503,'indisponivel','Não foi possível confirmar a operação. Atualize o histórico antes de repetir.');
}
