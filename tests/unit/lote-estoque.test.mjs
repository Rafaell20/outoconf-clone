import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {cabecalho,conferir,lerEstoque,exportarEstoque} from '../../apps/painel/lib/lote-estoque.ts';

const linha=['Compra','TST1A23','9RPTEST0800000002','Carro','Marca','Modelo','Versão','2025','2026','Azul',10,50000,60000,'Showroom'];
const arquivo=folha=>{
  const p=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(p,folha,'Estoque');
  return XLSX.write(p,{bookType:'xlsx',type:'array'});
};
test('RP-050 · separar duplicidade de divergência de placa e chave física e repetir sem sobrescrever',()=>{
  const bytes=arquivo(XLSX.utils.aoa_to_sheet([cabecalho,linha,linha,linha.map((x,i)=>i===2?'9RPTEST0X00000003':x)]));
  const dados=lerEstoque(bytes);
  const a=conferir(dados,[]);
  assert.deepEqual(a.map(r=>r.estado),['Aceita','Duplicada','Revisar']);
  assert.equal(a[0].entrada.compra,5000000);
  assert.equal(conferir(dados,[{...a[0].entrada,id:'a'}])[0].estado,'Duplicada');
  assert.equal(conferir(dados,[{...a[0].entrada,id:'a',venda:1}])[0].estado,'Revisar');
  for(const ruim of ['',-1,0.9,'12 km'])assert.equal(conferir([linha.map((x,i)=>i===10?ruim:x)],[])[0].estado,'Revisar');
});

test('RP-012 · XLSX sem compra, coluna oculta ou fórmula na planilha restrita',()=>{
  const item={...conferir([linha],[])[0].entrada,id:'a',tags:[],modelo:'   =5+1'};
  const painel={veiculos:[item],exportar:true,verCompra:false};
  const campos=['Placa','Modelo','Venda','Compra'];
  const ler=p=>XLSX.read(exportarEstoque(p,['a'],campos,'Filtrados'),{type:'array',cellStyles:true}).Sheets.Estoque;
  const f=ler(painel);
  assert.deepEqual(XLSX.utils.sheet_to_json(f,{header:1})[0],campos.slice(0,-1));
  assert.ok(!Object.values(f).some(c=>c.f||c.F||c.v===50000));
  assert.ok(!f['!cols']?.some(c=>c.hidden));
  assert.match(f.B2.v,/^'/);
  assert.equal(ler({...painel,verCompra:true}).D2.v,50000);
  assert.throws(()=>ler({...painel,exportar:false}),/permissão/);
  assert.throws(()=>ler({...painel,veiculos:[]}),/veículo/i);
});
test('F3-H04 · não confiar em fórmulas nem descartar linhas excedentes',()=>{
  const f=XLSX.utils.aoa_to_sheet([cabecalho,linha]);
  f.E2={t:'n',f:'1+2',v:3};
  assert.throws(()=>lerEstoque(arquivo(f)),/fórmula/i);
  assert.throws(()=>lerEstoque(arquivo(XLSX.utils.aoa_to_sheet([cabecalho,...Array(31).fill(linha)]))),/30/);
});
