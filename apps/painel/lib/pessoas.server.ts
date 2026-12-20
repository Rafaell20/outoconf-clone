import {origemDaSessao,validarSessaoDoPiloto,type Identidade} from './conta.server.ts';
import {lerJson,problema,protegerOrigem,resposta} from './http.ts';
import {validarLote,type PainelPessoas} from './pessoas.ts';

const ausente=()=>problema(404,'nao_encontrado','Recurso indisponível nesta loja.');
const invalido=(campo:string,motivo:string)=>problema(422,'validacao',motivo,[{campo,motivo}]);
const indisponivel=()=>problema(503,'indisponivel','Não foi possível consultar os cadastros.');

export async function atenderPessoas(req:Request,executar:Identidade){
  const bloqueio=protegerOrigem(req);
  if(bloqueio)return bloqueio;
  const url=new URL(req.url);
  if(url.pathname!=='/api/pessoas'||url.search)return ausente();
  if(req.method!=='POST')return problema(405,'metodo','Use POST.');
  const sessao=await validarSessaoDoPiloto(req,executar);
  if(sessao instanceof Response)return sessao;
  const {token}=sessao;
  const loja=req.headers.get('x-rp-loja');
  if(!loja||!/^\d{1,18}$/.test(loja))return ausente();
  const d=await lerJson(req,128*1024);
  if(d instanceof Response)return d;
  const {acao,dados}=d;
  if(typeof acao!=='string'||!['listar','salvar','editar','situacao','opcoes','contato','previa','importar'].includes(acao))
    return invalido('acao','Operação inválida.');
  if(!dados||typeof dados!=='object'||Array.isArray(dados))return invalido('dados','Confira os dados.');
  async function chamar(operacao:string,campos:object={}):Promise<PainelPessoas>{
    const r=await executar({acao:operacao,campos},token,{...origemDaSessao(req),loja:loja!,pessoas:true});
    if(r.status===401)throw problema(401,'sessao_ausente','Entre novamente.');
    if(r.status===403)throw problema(403,'acesso_negado','Acesso a cadastros restrito à gestão da loja.');
    if(r.status===404)throw ausente();
    if(r.status===409)throw problema(409,'conflito',operacao==='editar'
      ?'O cadastro mudou ou o documento já está em uso nesta loja. Reabra a ficha e confira os dados.'
      :'Já existe um cadastro com este documento nesta loja.');
    if(r.status===422)throw invalido(r.campo||'dados','Confira os dados do cadastro.');
    if(r.status||!r.data)throw indisponivel();
    return r.data as PainelPessoas;
  }
  try{
    if(acao==='previa'||acao==='importar'||acao==='salvar'||acao==='editar'){
      const painel=await chamar('listar');
      const atual=acao==='editar' && 'id' in dados?painel.pessoas.find(p=>p.id===dados.id):undefined;
      if(acao==='editar'&&!atual)return ausente();
      const linhas=acao==='salvar'||acao==='editar'?[dados]:'linhas' in dados?dados.linhas:null;
      if(!Array.isArray(linhas)||!linhas.length||linhas.length>30)return invalido('linhas','Envie de 1 a 30 linhas.');
      const {aceitas,previa}=validarLote(linhas,painel.pessoas.filter(p=>p.id!==atual?.id));
      if(acao==='previa')return resposta({previa});
      const erro=previa.find(l=>l.estado==='invalida');
      if(erro)return invalido('dados',erro.motivo);
      if(acao==='salvar'||acao==='editar'){
        if(!aceitas.length)return problema(409,'duplicado','Já existe um cadastro com este documento nesta loja.');
        if(atual){
          if(atual.tipo!==aceitas[0].tipo)return invalido('tipo','Mantenha o tipo original do cadastro.');
          if(!('versao' in dados))return invalido('versao','Reabra a ficha antes de editar.');
          return resposta(await chamar(acao,{...aceitas[0],id:atual.id,versao:dados.versao}));
        }
        return resposta(await chamar(acao,aceitas[0]));
      }
      if(!aceitas.length)return resposta({...painel,inseridos:0});
      return resposta(await chamar(acao,{linhas:aceitas}));
    }
    return resposta(await chamar(acao,dados));
  }catch(e){return e instanceof Response?e:indisponivel()}
}
