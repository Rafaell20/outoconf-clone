// O simulador recebe apenas texto copiado pelo gestor. Nenhum segredo ou conexão com o canal.
type Entrada={chave:string;nome:string;origem:string;email:string;telefone:string;veiculo:string;mensagem:string};
interface Origem {
  canais:string[];
  exemplo:(canal:string)=>string;
  ler:(canal:string,texto:string)=>Entrada;
}
const canais=['Webmotors','Portal','Site · compra','Site · venda','Site · financiamento','Site · SAC','Site · contato',
  'Facebook Lead Ads','TikTok Lead Ads','Instagram','Messenger','WhatsApp','RD Station','Webhook','E-mail'];
const nomes=new Map([['Identificador','id'],['Nome','nome'],['Telefone','telefone'],['E-mail','email'],
  ['Veículo','veiculo'],['Mensagem','mensagem']]);

function lerTexto(texto:string){
  const dados:Record<string,string>={};
  for(const linha of texto.split(/\r?\n/)){
    const pos=linha.indexOf(':');
    if(pos<1)continue;
    const campo=nomes.get(linha.slice(0,pos).trim());
    if(!campo)continue;
    if(campo in dados)throw Error('Campo repetido na mensagem. Revise a prévia.');
    dados[campo]=linha.slice(pos+1).trim();
  }
  return dados;
}

export const origemSimulada:Origem={
  canais,
  exemplo(canal){
    const dados:Record<string,string>={id:'exemplo-01',nome:'Contato de teste',telefone:'11900510003',
      email:'contato@example.invalid',veiculo:'Lume',mensagem:'Posso conhecer o veículo no sábado?'};
    return canal==='E-mail'?Array.from(nomes,([nome,k])=>nome+': '+dados[k]).join('\n'):JSON.stringify(dados,null,2);
  },
  ler(canal,texto){
    if(!canais.includes(canal))throw Error('Escolha uma origem conhecida antes de confirmar.');
    if(texto.length>10000)throw Error('Use até 10.000 caracteres na simulação.');
    let dados;
    try{dados=canal==='E-mail'?lerTexto(texto):JSON.parse(texto);}
    catch(e){if(canal==='E-mail')throw e;throw Error('Confira o formato JSON da entrega.');}
    if(!dados||typeof dados!=='object'||Array.isArray(dados))throw Error('Use apenas uma entrega por vez.');
    if(dados.emissor==='rp-motors')throw Error('Retorno do próprio CRM ignorado.');
    const campo=(k:string)=>typeof dados[k]==='string'?dados[k].trim():'';
    const chave=campo('id'),nome=campo('nome'),email=campo('email'),telefone=campo('telefone');
    if(!chave||!nome||!(email||telefone))throw Error('Revise o identificador, o nome e uma forma de contato.');
    return {chave,nome,origem:canal,email,telefone,veiculo:campo('veiculo'),mensagem:campo('mensagem')};
  }
};
