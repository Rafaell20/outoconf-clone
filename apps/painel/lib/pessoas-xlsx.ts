import * as XLSX from 'xlsx';
import type {PessoaEntrada} from './pessoas.ts';

export const colunas = ['Tipo', 'Nome', 'Documento', 'E-mail', 'Telefone', 'Nascimento', 'Tipo de fornecedor', 'Tabela'];
export const numeros = (v: string) => v.replace(/[.\/()+\s-]/g, '');

export async function lerMatriz(arquivo: File,colunas:string[]): Promise<unknown[][]> {
  if (!/\.xlsx$/i.test(arquivo.name) || arquivo.size > 5242880)
    throw new Error('Escolha um arquivo XLSX de até 5 MB.');
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  let folha: XLSX.WorkSheet;
  try {
    if (bytes[0] !== 80 || bytes[1] !== 75) throw new Error();
    const pasta = XLSX.read(bytes, { type: 'array', sheetRows: 32, cellFormula: true, bookVBA: true, cellHTML: false });
    if (pasta.vbaraw || pasta.SheetNames.length !== 1) throw new Error();
    folha = pasta.Sheets[pasta.SheetNames[0]];
  } catch {
    throw new Error('Use o modelo XLSX com apenas uma aba e sem macros.');
  }
  if (!folha?.['!ref']) throw new Error('A planilha está vazia.');
  const faixa = XLSX.utils.decode_range(folha['!fullref'] || folha['!ref']);
  if (faixa.s.r !== 0 || faixa.s.c !== 0 || faixa.e.c >= colunas.length || faixa.e.r > 30)
    throw new Error('Confira as colunas do modelo e o limite de 30 cadastros.');
  for (const [celula, dado] of Object.entries(folha)) {
    if (!celula.startsWith('!') && (dado.f || dado.F || dado.t === 'e'))
      throw new Error('Confira a célula ' + celula + '. Use somente valores, sem fórmulas.');
  }
  const matriz = XLSX.utils.sheet_to_json<unknown[]>(folha, { header: 1, blankrows: true, defval: '', raw: true });
  if (!colunas.every((titulo, i) => matriz[0]?.[i] === titulo)) throw new Error('Use o cabeçalho do modelo sem alterar as colunas.');
  if (matriz.length < 2) throw new Error('Preencha os cadastros a partir da segunda linha.');
  return matriz.slice(1);
}

export async function lerPlanilha(arquivo: File): Promise<PessoaEntrada[]> {
  const linhas = await lerMatriz(arquivo,colunas);
  return linhas.map((valores, i) => {
    const [tipo, nome, documento, email, telefone, data, tipoFornecedor, texto] = valores.map(v => String(v ?? '').trim());
    if (!valores.some(v => String(v ?? '').trim())) throw new Error('Remova a linha vazia ' + (i + 2) + ' e envie novamente.');
    let nascimento = data;
    if (typeof valores[5] === 'number') {
      const d = XLSX.SSF.parse_date_code(valores[5]);
      if (d) nascimento = [d.y, d.m, d.d].map(n => String(n).padStart(2, '0')).join('-');
    } else if (/^\d{2}\/\d{2}\/\d{4}$/.test(data)) nascimento = data.split('/').reverse().join('-');
    const detalhes: Record<string, string> = {};
    if (tipoFornecedor) detalhes.tipoFornecedor = tipoFornecedor;
    if (texto) detalhes.tabela = texto;
    return { tipo: tipo as PessoaEntrada['tipo'], nome, documento: numeros(documento), email,
      telefone: numeros(telefone), nascimento: nascimento || null, detalhes };
  });
}

export function exemploPessoas(oficinas:boolean){
  const dados=oficinas?[
    ["Fornecedor","Oficina de pintura · Simulação","00069091080","","","","Preparação de veículos",""],
    ["Fornecedor","Polimento · Simulação","00069091161","","","","Preparação de veículos",""]
  ]:[
    ["PF","Exemplo Um","00000000191","um@example.invalid","11900000001","29/02/2000","",""],
    ["PF","Exemplo Dois","00000000191","dois@example.invalid","11900000002","01/03/2000","",""],
    ["PF","Exemplo Tres","00000000199","tres@example.invalid","11900000003","01/03/2000","",""],
    ["PF","Exemplo Quatro","00000000272","quatro@example.invalid","11900000004","31/02/2020","",""]
  ];
  const pasta=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(pasta,XLSX.utils.aoa_to_sheet([colunas,...dados]),'Exemplo');
  return new File([XLSX.write(pasta,{bookType:'xlsx',type:'array'})],
    oficinas?'Oficinas-exemplo-F4.xlsx':'Pessoas-exemplo-F2.xlsx');
}
