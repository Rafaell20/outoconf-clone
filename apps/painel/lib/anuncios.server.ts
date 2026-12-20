import {origemDaSessao,validarSessaoDoPiloto,type Identidade} from './conta.server.ts';
import {lerJson,problema,protegerOrigem,resposta} from './http.ts';
import {simularRetorno} from '../../../packages/integrations/anuncios.ts';

const acoes=new Set(['listar','conta','conexao','configurar','salvar','publicar','atualizar','remover','destacar',
  'sincronizar','processar','conciliar','retorno','venda','lead','regenerar']);
const mensagens:Record<string,string>={
  versao:'O anúncio mudou. Atualize o painel antes de repetir.',versaoEstoque:'O estoque mudou. Reabra o anúncio.',
  edicao:'Revise as informações do anúncio.',fotos:'Confira o formato e o limite de fotos do anúncio.',
  conta:'Confira se a conta está ativa e habilitada para esta ação.',portal:'Selecione um portal disponível.',
  preco:'Confira os preços do site e dos portais.',descricao:'Confira as versões da descrição.',
  semContato:'Remova os telefones, links e e-mails da descrição sem contato.',revisado:'Revise a descrição antes de publicar.',
  regra:'Confira o mínimo de fotos e as regras de cada destino.',intervalo:'Informe um intervalo de 1 a 1440 minutos.',
  modelo:'Confira o modelo usado para gerar o texto.',telefone:'Informe um telefone com DDD ou um e-mail válido.',
  evento:'Confira o identificador do lead e a conta de origem.',quadro:'Selecione um quadro de atendimentos.',
  ciclo:'Verifique as pendências do veículo em Preparação.',km:'Confira a quilometragem.',
  tags:'Confira as etiquetas do anúncio.',acessorios:'Revise os acessórios selecionados.',
  pausa:'A fila está pausada. Retome em Conexões.',resultado:'Confira o retorno do simulador.',
};
const ausente=()=>problema(404,'nao_encontrado','Registro indisponível para a loja ativa.');
const invalido=(campo:string,motivo:string)=>problema(422,'validacao',motivo,[{campo,motivo}]);
export async function atenderAnuncios(req:Request,executar:Identidade){
  const bloqueio=protegerOrigem(req);
  if(bloqueio)return bloqueio;
  const url=new URL(req.url);
  if(url.pathname!=='/api/anuncios'||url.search)return ausente();
  if(req.method!=='POST')return problema(405,'metodo','Use POST.');
  const sessao=await validarSessaoDoPiloto(req,executar);
  if(sessao instanceof Response)return sessao;
  const loja=req.headers.get('x-rp-loja');
  if(!loja||!/^\d{1,18}$/.test(loja))return ausente();
  const body=await lerJson(req,5*1024*1024);
  if(body instanceof Response)return body;
  const {acao,dados}=body;
  if(typeof acao!=='string'||!acoes.has(acao))return invalido('acao','Operação inválida.');
  if(!dados||typeof dados!=='object'||Array.isArray(dados))return invalido('dados','Confira as informações.');
  const campos=dados as Record<string,unknown>;
  if(acao==='processar'){
    try{campos.resultado=simularRetorno(campos.resultado);}
    catch{return invalido('resultado',mensagens.resultado);}
  }
  try{
    const r=await executar({acao,campos},sessao.token,{...origemDaSessao(req),loja,estoque:'anuncios'});
    if(r.status===401)return problema(401,'sessao_ausente','Entre novamente.');
    if(r.status===403)return problema(403,'acesso_negado','A gestão de anúncios exige acesso de gestor.');
    if(r.status===404)return ausente();
    const campo=r.campo??'dados';
    if(r.status===409)return problema(409,'conflito',mensagens[campo]??'Confira o estado atual do anúncio e atualize a lista.');
    if(r.status===422)return invalido(campo,mensagens[campo]??'Confira os dados da operação.');
    if(!r.status&&r.data)return resposta(r.data);
  }catch{ /* Não expor erros do provedor. */ }
  return problema(503,'indisponivel','Não foi possível acessar os anúncios. Confira a fila antes de repetir.');
}
