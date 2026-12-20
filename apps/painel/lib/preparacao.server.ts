import {origemDaSessao,validarSessaoDoPiloto,type Identidade} from './conta.server.ts';
import {lerJson,problema,protegerOrigem,resposta} from './http.ts';
import {erroEntrada} from './entrada.ts';
import type {PainelPreparacao,Veiculo} from './preparacao.ts';
import {bloqueados,invalidos} from '../app/preparacao/identificacao.ts';
import {consultaSimulada} from '../../../packages/integrations/consulta.ts';

const acoes=new Set(['listar','abrir','salvar','solicitar','aprovar','devolver','configurar','consultar',
  'conciliar','receber','reabrir','ordem','iniciar','vistoriar','finalizar']);
const mensagens:Record<string,string>={
  entrada:'Revise os dados do veículo.',pericia:'Preencha a perícia na etapa 4.',
  estado:'Informe o estado geral na etapa 3.',documentacao:'Confira a documentação na etapa 7.',
  compra:'Informe valores de compra e venda maiores que zero na etapa 8.',
  laudo:'Confira a etapa e os dados do laudo.',previsoes:'Confira os itens e os valores previstos.',
  recebimento:'Confira os itens obrigatórios do recebimento.',ordem:'Confira a ordem de serviço.',
  motivo:'Informe um motivo com até 300 caracteres.',prazo:'Informe um prazo válido.',
  fotos:'Confira a quantidade e o formato das fotos.',itens:'Confira os itens obrigatórios e seus valores.',
  fornecedor:'Escolha um fornecedor ativo.',placa:'Confira a placa antes de consultar.',
  versao:'A avaliação foi alterada. Volte à lista e abra a versão atual.',
  protocolo:'Confira o histórico e concilie a consulta pendente antes de repetir.',
  bloqueado:'Desbloqueie o veículo no estoque antes de continuar.',
};
const ausente=()=>problema(404,'nao_encontrado','Registro indisponível para a loja ativa.');
const invalido=(campo:string,motivo:string)=>problema(422,'validacao',motivo,[{campo,motivo}]);
const conflito=(campo:string,motivo:string)=>problema(409,'conflito',motivo,[{campo,motivo}]);
const repetidos={
  placa:'Esta placa já está no estoque desta loja.',
  chassi:'Este chassi já está no estoque desta loja.',
  anterior:'A placa e o chassi já constam na mesma entrada do estoque desta loja.',
};
export async function atenderPreparacao(req:Request,executar:Identidade){
  const bloqueio=protegerOrigem(req);
  if(bloqueio)return bloqueio;
  const url=new URL(req.url);
  if(url.pathname!=='/api/preparacao'||url.search)return ausente();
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
  if(acao==='salvar'&&campos.veiculo){
    const erro=erroEntrada({...Object(campos.veiculo),chave:campos.id},'entrar');
    if(erro)return invalido(erro.campo,erro.campo==='placa'||erro.campo==='chassi'?invalidos[erro.campo]:erro.motivo);
  }
  if(acao==='consultar'){
    if(campos.autorizado!==true)return invalido('consulta','Autorize a despesa simulada de R$ 12,00.');
    try{campos.resultado=consultaSimulada.consultar(campos.ativo===true,campos.incerta===true)}
    catch{return invalido('consulta','Ative o simulador antes de consultar.')}
  }
  try{
    const contexto={...origemDaSessao(req),loja,estoque:'preparacao' as const};
    const r=await executar({acao,campos},sessao.token,contexto);
    if(r.status===401)return problema(401,'sessao_ausente','Entre novamente.');
    if(r.status===403)return problema(403,'acesso_negado','A preparação exige acesso de gestão nesta loja.');
    if(r.status===404)return ausente();
    const campo=r.campo??'dados';
    if(r.status===409){
      // A RPC também usa "placa" ao impedir alteração de identificação após uma consulta.
      if(acao==='salvar'&&campo==='placa'&&campos.versao!==0&&campos.veiculo){
        const leitura=await executar({acao:'abrir',campos:{id:campos.id}},sessao.token,contexto);
        const ficha=(leitura.data as PainelPreparacao|undefined)?.atual;
        if(!ficha||ficha.versao!==campos.versao)return conflito('versao',mensagens.versao);
        const v=campos.veiculo as Veiculo;
        if(ficha.consultas.length)for(const k of ['placa','chassi'] as const){
          if(ficha.veiculo[k]!==v[k])return conflito(k,bloqueados[k]);
        }
      }
      if(campo==='placa'||campo==='chassi'||campo==='anterior')return conflito(campo,
        repetidos[campo]+' Verifique o cadastro. Se for o mesmo veículo, abra a avaliação existente ou use Avaliar em estoque.');
      return conflito(campo,mensagens[campo]??'Esta operação não está disponível no estado atual. Volte à lista e confira a avaliação.');
    }
    if(r.status===422&&acao==='salvar'&&(campo==='placa'||campo==='chassi'))return invalido(campo,invalidos[campo]);
    if(r.status===422)return invalido(campo,mensagens[campo]??'Confira os dados da operação.');
    if(!r.status&&r.data)return resposta(r.data);
  }catch{ /* Não expor falhas do banco. */ }
  return problema(503,'indisponivel','Não foi possível acessar a preparação. Confira a ficha antes de repetir.');
}
