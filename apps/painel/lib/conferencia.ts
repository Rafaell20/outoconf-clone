import * as XLSX from 'xlsx';
import { centavos, dataValida } from './custos.ts';

export const colunas = ['Origem','Página','Competência','Categoria','Descrição','Vencimento','Situação',
  'Pagamento','Valor (R$)','Banco','Veículo','Alertas','Revisão'];
export const estados = ['Pendente','Revisado','Ignorado'] as const;
export type Linha = {
  id:string; pagina:number; mes:string; grupo:string; descricao:string; vencimento:string;
  situacao:string; pagamento:string; centavos:number|null; banco:string; veiculo:string;
  alertas:string; revisao:typeof estados[number];
};

function dataBR(valor:string) {
  return /^\d{2}\/\d{2}\/\d{4}$/.test(valor) && dataValida(valor.split('/').reverse().join('-'));
}

export function impedimentos(l:Linha){
  const erros:string[]=[];
  if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(l.mes)) erros.push('Use competência AAAA-MM.');
  if(!l.grupo || !l.descricao) erros.push('Informe a categoria e a descrição.');
  if(l.centavos===null || l.centavos<=0) erros.push('Informe um valor positivo.');
  if(!dataBR(l.vencimento)) erros.push('Corrija o vencimento usando DD/MM/AAAA.');
  if(/prepara|garantia|pós.venda|regulariza/i.test(l.grupo)&&!l.veiculo) erros.push('Identifique o veículo.');
  if(/^pago$/i.test(l.situacao)){
    if(!dataBR(l.pagamento)||!l.banco) erros.push('Confira a data de pagamento e o banco.');
  }else if(!/^pendente$/i.test(l.situacao)||l.pagamento) erros.push('Confira a situação e a data do pagamento.');
  return erros;
}

function dinheiro(v:unknown,n:number){
  if(v==null || v==='')return null;
  if(typeof v==='number' && v>0 && v<1e9 && Math.abs(v*100-Math.round(v*100))<0.0001) return Math.round(v*100);
  const c=centavos(typeof v==='string'?v.replace(/^R\$\s*/,''):null);
  if(c===null)throw new Error('Valor inválido na linha '+n+'. Deixe a célula vazia para revisar.');
  return c;
}

function data(v:unknown){
  if(typeof v==='number'){
    const d=XLSX.SSF.parse_date_code(v);
    if(d)return [d.d,d.m,d.y].map(n=>String(n).padStart(2,'0')).join('/');
  }
  return String(v??'').trim();
}

export function ler(bytes:ArrayBuffer):Linha[]{
  const inicio=new Uint8Array(bytes,0,Math.min(2,bytes.byteLength));
  if(bytes.byteLength>5*1024*1024 || inicio[0]!==80 || inicio[1]!==75)
    throw new Error('Escolha um arquivo XLSX de até 5 MB.');
  let aba:XLSX.WorkSheet;
  try{
    const book=XLSX.read(bytes,{type:'array',sheets:['Lancamentos'],sheetRows:5002,cellFormula:true,
      cellHTML:false,cellText:false,bookVBA:true});
    if(book.vbaraw)throw new Error();
    aba=book.Sheets.Lancamentos;
  }catch{throw new Error('Não foi possível abrir a planilha. Use o modelo XLSX sem macros.')}
  if(!aba?.['!ref']) throw new Error('A aba Lancamentos está vazia ou ausente.');
  const intervalo=XLSX.utils.decode_range(aba['!fullref']||aba['!ref']);
  if(intervalo.e.r>5000||intervalo.e.c>=colunas.length||intervalo.s.r!==0 || intervalo.s.c!==0)
    throw new Error('Confira o cabeçalho e o limite de 5.000 linhas de dados.');
  for(const [key,cell] of Object.entries(aba)) {
    if(!key.startsWith('!') && (cell.f || cell.F || cell.t==='e'))
      throw new Error('Fórmula ou erro em '+key+'. Use somente os valores da origem.');
  }
  const matriz=XLSX.utils.sheet_to_json<unknown[]>(aba,{header:1,defval:'',blankrows:true,raw:true});
  if(!colunas.every((nome,i)=>matriz[0]?.[i]===nome))throw new Error('O cabeçalho difere do modelo da aba Lancamentos.');
  const ids=new Set<string>();
  const linhas:Linha[]=[];
  for(let i=1;i<matriz.length;i++){
    const row=matriz[i];
    const txt=row.map(v=>String(v??'').trim());
    if(!txt.some(Boolean))continue;
    const [id,pg,mes,grupo,descricao,,situacao,,,banco,veiculo,alertas,estado]=txt;
    const pagina=Number(pg);
    if(!id || id.length>160 || !Number.isInteger(pagina) || pagina<1 || pagina>9999)
      throw new Error('Origem ou página inválida na linha '+(i+1)+'.');
    if(ids.has(id))throw new Error('Origem duplicada na linha '+(i+1)+'. Verifique se o lançamento foi repetido.');
    if(txt.some(s=>s.length>2000))throw new Error('Texto longo demais na linha '+(i+1)+'.');
    ids.add(id);
    const revisao=estados.find(s=>s===estado) || 'Pendente';
    const linha: Linha={id,pagina,mes,grupo,descricao,vencimento:data(row[5]),situacao,
      pagamento:data(row[7]),centavos:dinheiro(row[8],i+1),banco,veiculo,alertas,revisao};
    if(linha.revisao==='Revisado' && impedimentos(linha).length)linha.revisao='Pendente';
    linhas.push(linha);
  }
  if(!linhas.length)throw new Error('Planilha sem lançamentos. Preencha a partir da segunda linha.');
  return linhas;
}

export function exportar(linhas:Linha[]):ArrayBuffer{
  const wb=XLSX.utils.book_new();
  const aba=XLSX.utils.aoa_to_sheet([colunas,...linhas.map(l=>[
    l.id,l.pagina,l.mes,l.grupo,l.descricao,l.vencimento,l.situacao,l.pagamento,
    l.centavos===null?null:l.centavos/100,l.banco,l.veiculo,l.alertas,l.revisao
  ])]);
  aba['!cols']=[24,10,17,30,45,18,18,18,18,21,23,65,18].map(wch=>({wch}));
  aba['!autofilter']={ref:'A1:M'+(linhas.length+1)};
  linhas.forEach((_,i)=>{const c=aba['I'+(i+2)];if(c)c.z='#,##0.00'});
  XLSX.utils.book_append_sheet(wb,aba,'Lancamentos');
  return XLSX.write(wb,{type:'array',bookType:'xlsx',compression:true});
}

export const modelo=()=>exportar([]);
