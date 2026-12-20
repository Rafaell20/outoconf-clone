import {origemDaSessao,validarSessaoDoPiloto,type Identidade} from './conta.server.ts';
import {lerJson,problema,protegerOrigem,resposta} from './http.ts';

const acoes=new Set(['listar','captar','preverImportacao','importar','configurar','acesso','redistribuir','iniciar','assumir','aceitar','recusar',
  'transferir','vincular','criarCliente','desvincular','editar','nota','consolidar','mover','reabrir','agendar','recontato',
  'visita','prorrogar','concluirAgenda','proposta','finalizar','descartar','configurarAgenda','lote','processarLote',
  'reverter','configurarAutomacao','executarAutomacao']);
const mensagens:Record<string,string>={
  status:'Esta ação não está disponível na etapa atual.',versao:'A ficha mudou. Atualize o CRM antes de tentar novamente.',
  chave:'O identificador já foi recebido com outros dados. Confira a origem ou use outro identificador.',
  nome:'Informe o nome do contato.',telefone:'Informe telefone com DDD ou um e-mail.',email:'Revise o e-mail.',
  veiculo:'Confira a placa e o veículo de interesse.',nota:'Escreva uma observação de até 1.000 caracteres.',
  tags:'Confira os nomes e as cores das tags.',configurar:'Confira o prazo, as origens e a equipe.',
  acesso:'Escolha um vendedor ativo e um quadro.',documento:'Confira o CPF ou CNPJ. Se já existir, vincule o cadastro.',
  outro:'O outro atendimento mudou ou não pode ser consolidado.',motivo:'Informe um motivo válido.',
  vendedorAgenda:'Transfira o atendimento antes de agendar para outro vendedor.',
  agenda:'Confira o tipo, a data e a hora do compromisso.',vendedor:'Selecione um vendedor ativo.',
  proposta:'Confira os valores e a forma de pagamento da proposta.',negociacao:'Confira o vínculo com a negociação simulada.',
  cpf:'Confira o CPF do financiamento.',nascimento:'Confira a data de nascimento.',parcelas:'Confira o número de parcelas.',
  entrada:'Confira a entrada e o valor da proposta.',quitacao:'Confira o valor de quitação.',
  tipoNegociacao:'Selecione o tipo de negociação.',motivos:'Revise os motivos personalizados.',
  lote:'Confira a execução do lote antes de repetir.',itens:'Revise a seleção e a versão dos atendimentos.',
  destino:'Confira o responsável e o destino do lote.',aceite:'Confirme o aceite para simular mensagens.',
  automacao:'Revise as regras de automação.',linhas:'Envie entre 1 e 30 atendimentos.',
};
const ausente=()=>problema(404,'nao_encontrado','Registro indisponível para a loja ativa.');
const invalido=(campo:string,motivo:string)=>problema(422,'validacao',motivo,[{campo,motivo}]);
export async function atenderCRM(req:Request,executar:Identidade){
  const bloqueio=protegerOrigem(req);
  if(bloqueio)return bloqueio;
  const url=new URL(req.url);
  if(url.pathname!=='/api/crm'||url.search)return ausente();
  if(req.method!=='POST')return problema(405,'metodo','Use POST.');
  const sessao=await validarSessaoDoPiloto(req,executar);
  if(sessao instanceof Response)return sessao;
  const loja=req.headers.get('x-rp-loja');
  if(!loja||!/^\d{1,18}$/.test(loja))return ausente();
  const body=await lerJson(req,2*1024*1024);
  if(body instanceof Response)return body;
  const {acao,dados}=body;
  if(typeof acao!=='string'||!acoes.has(acao))return invalido('acao','Operação inválida.');
  if(!dados||typeof dados!=='object'||Array.isArray(dados))return invalido('dados','Confira as informações.');
  const campos=dados as Record<string,unknown>;
  try{
    const r=await executar({acao,campos},sessao.token,{...origemDaSessao(req),loja,estoque:'crm'});
    if(r.status===401)return problema(401,'sessao_ausente','Entre novamente.');
    if(r.status===403)return problema(403,'acesso_negado','Sua função não permite esta ação no quadro.');
    if(r.status===404)return ausente();
    const campo=r.campo??'dados';
    if(r.status===409)return problema(409,'conflito',mensagens[campo]??'Confira a etapa atual do atendimento.');
    if(r.status===422)return invalido(campo,mensagens[campo]??'Confira os dados da operação.');
    if(!r.status&&r.data)return resposta(r.data);
  }catch{ /* Não enviar a mensagem interna do banco. */ }
  return problema(503,'indisponivel','Não foi possível acessar o CRM. Atualize a lista antes de repetir.');
}
