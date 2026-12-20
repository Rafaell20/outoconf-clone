export type PessoaEntrada = {
  nome:string;
  tipo:'PF'|'PJ'|'Fornecedor';
  documento:string;
  email:string;
  telefone:string;
  nascimento:string|null;
  detalhes:Record<string,string>;
};

export type Pessoa = PessoaEntrada & {id:string;ativo:boolean;criado:string;versao:number};
export type OpcaoVeiculo={id:string;nome:string};
export type PainelPessoas = {
  pessoas:Pessoa[];
  contatos:{id:string;pessoa:string;origem:string;veiculo:string;criado:string;ciclo?:string|null;catalogo?:string|null}[];
  estoque?:OpcaoVeiculo[];
  catalogo?:OpcaoVeiculo[];
  inseridos?:number;
  previa?:{linha:number;estado:'aceita'|'invalida'|'duplicada';motivo:string}[];
};

export function formatarDocumento(texto:string,proteger=false,tipo?:PessoaEntrada['tipo']){
  const d=texto.replace(/\D/g,'').slice(0,tipo==='PF'?11:14);
  if(tipo==='PJ'||d.length>11) return d.replace(/^(\d{2})(\d)/,'$1.$2')
    .replace(/^(\d{2}\.\d{3})(\d)/,'$1.$2').replace(/(\.\d{3}\.\d{3})(\d)/,'$1/$2')
    .replace(/(\/\d{4})(\d)/,'$1-$2');
  if(proteger && d) return '***.***.*'+d.slice(-4,-2)+'-'+d.slice(-2);
  return d.replace(/^(\d{3})(\d)/,'$1.$2').replace(/^(\d{3}\.\d{3})(\d)/,'$1.$2')
    .replace(/(\.\d{3}\.\d{3})(\d)/,'$1-$2');
}

export function formatarTelefone(texto:string){
  const d=texto.replace(/\D/g,'').slice(0,13);
  const pais=d.length>11?'+'+d.slice(0,2)+' ':'';
  const local=pais?d.slice(2):d;
  if(local.length<3)return pais+local;
  const fone=local.slice(2);
  return pais+'('+local.slice(0,2)+') '+fone.replace(fone.length>8?/^(\d{5})(\d)/:/^(\d{4})(\d)/,'$1-$2');
}

const tiposFornecedor=new Set([
  'Preparação de veículos','Financeiras','Operadora de cartão','Administradora de consórcio','Outros'
]);

function objeto(valor:unknown):valor is Record<string,unknown> {
  return valor!==null && typeof valor==='object' && !Array.isArray(valor) &&
    (Object.getPrototypeOf(valor)===Object.prototype || Object.getPrototypeOf(valor)===null);
}

function documentoValido(numero:string,tipo:PessoaEntrada['tipo']) {
  const cpf=numero.length===11;
  if(cpf ? tipo==='PJ' : numero.length!==14 || tipo==='PF') return false;
  if(!/^\d+$/.test(numero) || /^(\d)\1+$/.test(numero)) return false;
  // Nos dois verificadores do CNPJ os pesos voltam a 2 depois de 9, da direita para a esquerda.
  for(let fim=numero.length-2;fim<numero.length;fim++){
    let soma=0;
    for(let i=0;i<fim;i++){
      const peso=fim+1-i;
      soma+=Number(numero[i])*(cpf || peso<=9 ? peso : peso-8);
    }
    const resto=soma%11;
    if(Number(numero[fim])!==(resto<2?0:11-resto)) return false;
  }
  return true;
}

function dataValida(valor:string,hoje:string){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(valor) || valor.startsWith('0000') || valor>hoje) return false;
  const data=new Date(valor+'T00:00:00Z');
  return Number.isFinite(+data) && data.toISOString().slice(0,10)===valor;
}

function camposExtras(valor:unknown,tipo:PessoaEntrada['tipo']):Record<string,string>|string {
  if(!objeto(valor) || Object.keys(valor).length>32) return 'Detalhes devem ter até 32 campos de texto.';
  const detalhes:Record<string,string>={};
  for(const [campo,conteudo] of Object.entries(valor)){
    if(!campo.trim() || campo.length>64 || /[\x00-\x1f]/.test(campo) ||
        ['__proto__','constructor','prototype'].includes(campo))
      return 'Revise os nomes dos campos em detalhes. Use até 64 caracteres.';
    if(typeof conteudo!=='string' || conteudo.includes('\0') || conteudo.trim().length>1000)
      return 'O campo '+campo+' em detalhes deve ser um texto de até 1.000 caracteres.';
    detalhes[campo]=conteudo.trim();
  }
  if(tipo==='Fornecedor'){
    const categoria=detalhes.tipoFornecedor;
    if(!tiposFornecedor.has(categoria)) return 'Escolha um tipo de fornecedor válido.';
    if((categoria==='Financeiras' || categoria==='Operadora de cartão') && !detalhes.tabela)
      return 'Informe a tabela de retorno ou de taxas do fornecedor.';
  }
  if(detalhes.responsavelCPF){
    const cpf=detalhes.responsavelCPF.replace(/[.\s-]/g,'');
    if(!documentoValido(cpf,'PF'))return 'Confira o CPF do responsável.';
    detalhes.responsavelCPF=cpf;
  }
  if(detalhes.responsavelTelefone){
    const fone=detalhes.responsavelTelefone.replace(/^\+/,'').replace(/[\s().-]/g,'');
    if(!/^\d{10,13}$/.test(fone))return 'Confira o telefone do responsável com DDD.';
    detalhes.responsavelTelefone=fone;
  }
  return detalhes;
}

function validarPessoa(linha:unknown,hoje:string):PessoaEntrada|string {
  if(!objeto(linha)) return 'A linha não contém um cadastro.';
  const {tipo,nome,documento}=linha;
  if(tipo!=='PF' && tipo!=='PJ' && tipo!=='Fornecedor') return 'Informe o tipo PF, PJ ou Fornecedor.';
  if(typeof nome!=='string' || !nome.trim() || nome.trim().length>150 || /[\x00-\x1f\x7f]/.test(nome.trim()))
    return 'Informe o nome com até 150 caracteres.';
  const numero=typeof documento==='string'?documento.replace(/[.\s/-]/g,''):'';
  if(!documentoValido(numero,tipo)) return 'Confira o documento CPF ou CNPJ e o tipo de pessoa.';

  const email=linha.email??'';
  if(typeof email!=='string' || email.trim().length>254 ||
      (email.trim() && !/^[^\s@.\0]+(?:\.[^\s@.\0]+)*@[^\s@.\0]+(?:\.[^\s@.\0]+)+$/.test(email.trim())))
    return 'Informe um e-mail válido de até 254 caracteres.';
  const telefone=linha.telefone??'';
  if(typeof telefone!=='string') return 'Informe o telefone como texto.';
  const digitos=telefone.trim().replace(/^\+/,'').replace(/[\s().-]/g,'');
  if(telefone.trim() && !/^\d{10,13}$/.test(digitos)) return 'Confira o telefone com DDD, de 10 a 13 dígitos.';
  const nascimento=linha.nascimento??'';
  if(typeof nascimento!=='string' || (nascimento.trim() && !dataValida(nascimento.trim(),hoje)))
    return 'Informe o nascimento no formato AAAA-MM-DD, sem data futura.';
  const detalhes=camposExtras(linha.detalhes??{},tipo);
  if(typeof detalhes==='string') return detalhes;
  return {tipo,nome:nome.trim(),documento:numero,email:email.trim(),telefone:digitos,
    nascimento:nascimento.trim()||null,detalhes};
}

function chave({tipo,documento}:PessoaEntrada){
  return (tipo==='Fornecedor'?'fornecedor:':'cliente:')+documento.replace(/[.\s/-]/g,'');
}

export function validarLote(linhas:unknown[],pessoas:Pessoa[]):{
  previa:NonNullable<PainelPessoas['previa']>;aceitas:PessoaEntrada[];
} {
  const hoje=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
  const documentos=new Set(pessoas.map(chave));
  const previa:NonNullable<PainelPessoas['previa']>=[];
  const aceitas:PessoaEntrada[]=[];
  for(const [indice,entrada] of linhas.entries()){
    const linha=indice+2;
    const pessoa=validarPessoa(entrada,hoje);
    if(typeof pessoa==='string'){
      previa.push({linha,estado:'invalida',motivo:pessoa});
      continue;
    }
    const id=chave(pessoa);
    if(documentos.has(id)){
      previa.push({linha,estado:'duplicada',motivo:'Documento já cadastrado ou repetido neste lote.'});
      continue;
    }
    documentos.add(id);
    aceitas.push(pessoa);
    previa.push({linha,estado:'aceita',motivo:''});
  }
  return {previa,aceitas};
}
