import * as XLSX from 'xlsx';
import {lerMatriz} from './pessoas-xlsx.ts';

const cabecalho=['Identificador','Nome','Telefone','E-mail','Veículo','Mensagem'];
export function exemplo(){
  const pasta=XLSX.utils.book_new();
  const folha=XLSX.utils.aoa_to_sheet([cabecalho,
    ['exemplo-01','Contato de exemplo A','11900510001','a@example.invalid','Lume','Gostaria de agendar uma visita.'],
    ['exemplo-02','Contato de exemplo B','11900510002','b@example.invalid','Vereda','Aceita troca?']]);
  folha['!cols']=[22,28,18,24,22,45].map(wch=>({wch}));
  XLSX.utils.book_append_sheet(pasta,folha,'Atendimentos');
  return new File([XLSX.write(pasta,{bookType:'xlsx',type:'array'})],'Leads-exemplo-F5.xlsx',
    {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}

export async function lerLeads(arquivo:File){
  const ids=new Set<string>();
  return (await lerMatriz(arquivo,cabecalho)).map((linha,i)=>{
    const [chave,nome,telefone,email,veiculo,mensagem]=linha.map(x=>String(x??'').trim());
    const erro=(texto:string)=>new Error('Linha '+(i+2)+' · '+texto);
    if(!chave||chave.length>160||ids.has(chave))throw erro('Informe um identificador único por oportunidade.');
    if(!nome||nome.length>150)throw erro('Confira o nome.');
    if((!telefone&&!email)||(telefone&&!/^(55)?\d{10,11}$/.test(telefone.replace(/[ ().+-]/g,''))))
      throw erro('Informe telefone com DDD ou e-mail.');
    if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw erro('Confira o e-mail.');
    if(veiculo.length>180||mensagem.length>2000)throw erro('Revise o veículo e a mensagem.');
    ids.add(chave);
    return {chave,nome,telefone,email,veiculo,mensagem,origem:'Planilha'};
  });
}
