import * as XLSX from 'xlsx';
import type {EntradaVeiculo,VeiculoEstoque,PainelEstoque} from './estoque.ts';
import {validarEntrada} from './entrada.ts';
import {centavos} from './custos.ts';

export const cabecalho=['Modalidade','Placa','Chassi','Tipo','Marca','Modelo','Versão','Fabricação','Ano modelo','Cor',
  'Km','Compra','Venda','Canal','Zero km','Autopropelido','Série','Motor','Tração','Cabine','Opcionais'];
export const colunas=['Placa','Marca','Modelo','Versão','Ano modelo','Km','Venda','Compra','Chassi','Cor',
  'Fabricação','Tipo','Modalidade','Canal','Situação','Origem','Tags'] as const;
export type Coluna=typeof colunas[number];
export type PreviaLinha={numero:number;placa:string;estado:'Aceita'|'Duplicada'|'Revisar';motivo:string;entrada?:EntradaVeiculo};

export function lerEstoque(bytes:ArrayBuffer):unknown[][]{
  const inicio=new Uint8Array(bytes,0,Math.min(2,bytes.byteLength));
  if(inicio[0]!==80||inicio[1]!==75||bytes.byteLength>5242880)throw Error('Use uma planilha XLSX de até 5 MB.');
  let pasta:XLSX.WorkBook;
  try{pasta=XLSX.read(bytes,{type:'array',sheetRows:32,cellFormula:true,bookVBA:true,cellHTML:false,cellStyles:true})}
  catch{throw Error('Não foi possível ler a planilha. Baixe o modelo e tente novamente.')}
  if(pasta.SheetNames.length!==1||pasta.vbaraw||pasta.Workbook?.Sheets?.[0]?.Hidden)
    throw Error('Use apenas uma aba visível e sem macros.');
  const folha=pasta.Sheets[pasta.SheetNames[0]];
  if(!folha?.['!ref'])throw Error('A planilha está vazia.');
  const faixa=XLSX.utils.decode_range(folha['!fullref']||folha['!ref']);
  if(faixa.s.r||faixa.s.c||faixa.e.r>30||faixa.e.c>=cabecalho.length)
    throw Error('Mantenha o cabeçalho na primeira linha e informe até 30 veículos.');
  if(folha['!rows']?.some(r=>r?.hidden)||folha['!cols']?.some(c=>c?.hidden))
    throw Error('Reexiba as linhas e colunas ocultas antes de importar.');
  for(const [ref,c] of Object.entries(folha)){
    if(!ref.startsWith('!')&&(c.f||c.F||c.t==='e'))throw Error('Confira '+ref+'. Remova fórmulas e erros.');
  }
  const [titulos,...dados]=XLSX.utils.sheet_to_json<unknown[]>(folha,{header:1,raw:true,blankrows:true,defval:''});
  if(!cabecalho.every((c,i)=>titulos?.[i]===c))throw Error('Confira os nomes e a ordem das colunas do modelo.');
  if(!dados.length)throw Error('Inclua pelo menos um veículo.');
  return dados;
}

function valor(v:unknown):number{
  if(typeof v==='number')return Math.abs(v*100-Math.round(v*100))<0.0001?Math.round(v*100):NaN;
  const s=String(v??'').trim();
  return /^0(,00?)?$/.test(s)?0:centavos(s)??NaN;
}
function montar(linha:unknown[]):EntradaVeiculo{
  const [modalidade,placa,chassi,tipo,marca,modelo,versaoModelo,anoFabricacao,anoModelo,cor,km,,,canal,zero,
    autopropelido,serie,motor,tracao,cabine,opcionais]=cabecalho.map((_,i)=>String(linha[i]??'').trim());
  const sim=(s:string)=>{
    if(/^(?:sim|s)$/i.test(s))return true;
    if(/^(?:n[aã]o|n)?$/i.test(s))return false;
    throw Error('Use Sim ou Não em Zero km e Autopropelido.');
  };
  const detalhes:Record<string,string>={};
  if(tracao)detalhes.tracao=tracao;
  if(cabine)detalhes.cabine=cabine;
  return {chave:crypto.randomUUID(),modalidade:modalidade as EntradaVeiculo['modalidade'],
    placa:placa.replace('-','').toUpperCase(),chassi:chassi.toUpperCase(),tipo:tipo as EntradaVeiculo['tipo'],
    marca,modelo,versaoModelo,anoFabricacao,anoModelo,cor,km:/^\d+$/.test(km)?Number(km):NaN,
    compra:valor(linha[11]),venda:valor(linha[12]),canal:canal as EntradaVeiculo['canal'],zeroKm:sim(zero),
    semFipe:true,autopropelido:sim(autopropelido),serie,motor,opcionais,detalhes};
}

export function conferir(linhas:unknown[][],estoque:VeiculoEstoque[]):PreviaLinha[]{
  const existentes:(VeiculoEstoque|EntradaVeiculo)[]=[...estoque];
  return linhas.map((linha,i)=>{
    const info={numero:i+2,placa:String(linha[1]??'').slice(0,12)};
    let d:EntradaVeiculo;
    try{d=montar(linha)}
    catch(e){return {...info,estado:'Revisar',motivo:e instanceof Error?e.message:'Linha inválida.'}}
    const erro=validarEntrada(d,'importar');
    if(erro)return {...info,estado:'Revisar',motivo:erro};
    const outro=existentes.find(v=>v.chassi===d.chassi||!!d.placa&&v.placa===d.placa);
    if(outro){
      const igual=Object.entries(d).every(([k,v])=>{
        if(k==='chave')return true;
        if(k==='detalhes')return Object.keys(outro.detalhes).length===Object.keys(d.detalhes).length&&
          Object.entries(d.detalhes).every(([campo,valor])=>outro.detalhes[campo]===valor);
        return outro[k as Exclude<keyof EntradaVeiculo,'chave'>]===v;
      });
      return igual?{...info,estado:'Duplicada',motivo:'Entrada já identificada.'}:
        {...info,estado:'Revisar',motivo:'Placa ou chassi já existe com dados diferentes.'};
    }
    existentes.push(d);
    return {...info,estado:'Aceita',motivo:d.marca+' '+d.modelo,entrada:d};
  });
}

function seguro(v:string|number){
  return typeof v==='string'&&/^[\s\u0000-\u001f]*[=+@-]/.test(v)?"'"+v:v;
}
export function planilha(linhas:(string|number)[][]):ArrayBuffer{
  const folha=XLSX.utils.aoa_to_sheet(linhas.map(l=>l.map(seguro)));
  folha['!cols']=linhas[0].map(()=>({wch:21}));
  const pasta=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(pasta,folha,'Estoque');
  return XLSX.write(pasta,{bookType:'xlsx',type:'array'});
}

// Conferir novamente permissões e valores na resposta de exportar, mesmo se a aba estiver desatualizada.
export function exportarEstoque(painel:PainelEstoque,ids:string[],campos:readonly Coluna[],escopo:'Filtrados'|'Showroom'|'Todos'){
  if(!painel.exportar)throw Error('Sem permissão para exportar.');
  const selecionadas=colunas.filter(c=>campos.includes(c)&&(c!=='Compra'||painel.verCompra));
  if(!selecionadas.length)throw Error('Escolha pelo menos uma coluna permitida.');
  const porId=new Map(painel.veiculos.map(v=>[v.id,v]));
  const registros=escopo==='Filtrados'?ids.map(id=>porId.get(id)).filter((v):v is VeiculoEstoque=>!!v)
    :painel.veiculos.filter(v=>escopo==='Todos'||v.canal==='Showroom');
  if(!registros.length)throw Error('Nenhum veículo para exportar.');
  const linhas=registros.map(v=>{
    const linha:Record<Coluna,string|number>={
      Placa:v.placa,Marca:v.marca,Modelo:v.modelo,Versão:v.versaoModelo,'Ano modelo':v.anoModelo,Km:v.km,
      Venda:v.venda/100,Compra:painel.verCompra&&v.compra!==undefined?v.compra/100:'',
      Chassi:v.chassi,Cor:v.cor,Fabricação:v.anoFabricacao,Tipo:v.tipo,Modalidade:v.modalidade,Canal:v.canal,
      Situação:v.bloqueado?'Bloqueado':'Em estoque',Origem:v.origem,Tags:v.tags.join(', '),
    };
    return selecionadas.map(c=>linha[c]);
  });
  return planilha([selecionadas,...linhas]);
}

export function exemploEstoque(){
  const dados=planilha([cabecalho,
    ["Compra","RPT3A11","9RPTEST0X00000101","Carro","Auriva","Lume","Essencial 1.0","2025","2026","Azul",17250,50000,60000,"Showroom","Não","Não","","","","","Ar e alarme"],
    ["Consignação","RPT3A12","9RPTEST0100000102","Moto","Nivori","Brisa","Urbana 160","2025","2025","Prata",1820,11500,16900,"Showroom","Não","Não","","","","","Partida elétrica"],
    ["Troca","RPT3A13","9RPTEST0300000103","Caminhão","Rodalva","Carga","Cabine alta 6x2","2023","2024","Branco",54000,310000,368000,"Atacado","Não","Não","","","6x2","Alta",""],
    ["Compra","RPT3A11","9RPTEST0X00000101","Carro","Auriva","Lume","Essencial 1.0","2025","2026","Azul",17250,50000,60000,"Showroom","Não","Não","","","","","Ar e alarme"],
    ["Consignação","RPT3A12","9RPTEST0500000104","Moto","Nivori","Brisa","Urbana 160","2025","2025","Prata",1820,11500,16900,"Showroom","Não","Não","","","","","Partida elétrica"]
  ]);
  return new File([dados],'Estoque-exemplo-F3.xlsx');
}
