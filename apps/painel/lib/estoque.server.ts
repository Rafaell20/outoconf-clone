import {origemDaSessao,validarSessaoDoPiloto,type Identidade} from './conta.server.ts';
import {lerJson,problema,protegerOrigem,resposta} from './http.ts';
import {erroEntrada} from './entrada.ts';

const acoes=new Set(['listar','midiaAnuncio','midia','capas','entrar','ficha','filtro','bloquear','renomear','importar','exportar','fin_listar','fin_preco','fin_ratear']);
const ausente=()=>problema(404,'nao_encontrado','Registro indisponível nesta loja.');
const invalido=(campo:string,motivo:string)=>problema(422,'validacao','Confira o estoque.',[{campo,motivo}]);
const indisponivel=()=>problema(503,'indisponivel','Não foi possível acessar o estoque.');
const conflitos=new Map([
  ['placa','Esta placa já está no pátio desta loja. Confira a placa informada.'],
  ['chassi','Este chassi já está no pátio desta loja. Confira o chassi informado.'],
  ['anterior','Esta placa e este chassi já constam na mesma entrada do pátio. Abra a ficha existente.'],
  ['chave','Uma entrada anterior já usou esta identificação. Atualize a lista antes de tentar novamente.'],
]);
function fotoValida(d:unknown){
  if(typeof d!=='string'||d.length>300000||!/^data:image\/jpeg;base64,\/[\w+/]+={0,2}$/.test(d))return false;
  const bytes=Buffer.from(d.split(',')[1],'base64');
  return bytes.length>30&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217;
}

export async function atenderEstoque(req:Request,executar:Identidade){
  const bloqueio=protegerOrigem(req);
  if(bloqueio)return bloqueio;
  const url=new URL(req.url);
  if(url.pathname!=='/api/estoque'||url.search)return ausente();
  if(req.method!=='POST')return problema(405,'metodo','Use POST.');
  const sessao=await validarSessaoDoPiloto(req,executar);
  if(sessao instanceof Response)return sessao;
  const loja=req.headers.get('x-rp-loja');
  if(!loja||!/^\d{1,18}$/.test(loja))return ausente();
  const body=await lerJson(req,2*1024*1024);
  if(body instanceof Response)return body;
  const {acao,dados}=body;
  if(typeof acao!=='string'||!acoes.has(acao))return invalido('acao','Operação inválida.');
  if(!dados||typeof dados!=='object'||Array.isArray(dados))return invalido('dados','Informe os dados.');
  const campos=dados as Record<string,unknown>;
  if(acao==='entrar'||acao==='importar'){
    const linhas=acao==='entrar'?[campos]:campos.linhas;
    if(!Array.isArray(linhas)||!linhas.length||linhas.length>30)return invalido('linhas','Selecione de 1 a 30 entradas.');
    for(const [i,linha] of linhas.entries()){
      const erro=erroEntrada(linha,acao);
      if(erro)return invalido(erro.campo,acao==='importar'?'Item '+(i+1)+' · '+erro.motivo:erro.motivo);
    }
  }
  if(acao==='ficha'&&(!Array.isArray(campos.fotos)||campos.fotos.length>6||!campos.fotos.every(fotoValida)))
    return invalido('fotos','Use até seis fotos JPEG válidas e reduzidas.');
  const financeiro=acao.startsWith('fin_');
  try{
    const r=await executar({acao:financeiro?acao.slice(4):acao==='midiaAnuncio'?'midia':acao,campos},sessao.token,
      {...origemDaSessao(req),loja,estoque:financeiro?'financeiro':'patio'});
    if(r.status===401)return problema(401,'sessao_ausente','Entre novamente.');
    if(r.status===403)return problema(403,'acesso_negado','Sem permissão para esta ação na loja.');
    if(r.status===404)return ausente();
    if(r.status===409){
      const campo=r.campo??'dados';
      const motivo=conflitos.get(campo);
      if(motivo&&(acao==='entrar'||acao==='importar'))return problema(409,'conflito',motivo,[{campo,motivo}]);
      return problema(409,'conflito','O registro mudou ou já existe. Atualize e confira antes de tentar novamente.');
    }
    if(r.status===422)return invalido(r.campo??'dados',r.campo==='motivo'&&acao==='bloquear'
      ?'Informe o motivo da alteração em uma linha de até 300 caracteres.'
      :'Confira os dados da operação e tente novamente.');
    if(r.status||!r.data)return indisponivel();
    if(acao==='midiaAnuncio'){
      const {veiculos,gestor}=r.data as {veiculos:{id:string;versao:number;fotos:string[]}[];gestor:boolean};
      if(!gestor)return problema(403,'acesso_negado','A gestão de anúncios exige acesso de gestor.');
      return resposta({veiculos:veiculos.filter(x=>x.id===campos.id).map(({id,versao,fotos})=>({id,versao,fotos}))});
    }
    return resposta(r.data);
  }catch{return indisponivel()}
}
