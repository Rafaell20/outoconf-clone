import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { ler, exportar, modelo, impedimentos } from '../../apps/painel/lib/conferencia.ts';

const item = { id:'p1-001',pagina:1, mes:'2026-12', grupo:'Operação fixa',descricao:'Exemplo sintético',
  vencimento:'04/12/2026', situacao:'Pendente', pagamento:'', centavos:12345, banco:'',
  veiculo:'',alertas:'',revisao:'Pendente' };

test('conferência preserva origem, texto, vazio e centavos ao exportar e reabrir',()=>{
  const outro={...item,id:'p1-002',descricao:'=texto literal',centavos:null, alertas:'Sem valor'};
  assert.deepEqual(ler(exportar([item,outro])),[item,outro]);
  assert.throws(()=>ler(exportar([item,item])),/duplicada/i);
  assert.throws(()=>ler(modelo()),/vazia|sem lançamentos/i);
});
test('revisão não confunde pagamento e pendência nem aceita calendário inválido',()=>{
  assert.deepEqual(impedimentos(item),[]);
  for(const attrs of [{mes:'2026-00'},{vencimento:'31/02/2026'},{pagamento:'15/12/2026'},
    {situacao:'Pago'},{centavos:null},{grupo:'Preparação',veiculo:''}])
    assert.ok(impedimentos({...item,...attrs}).length);
  assert.deepEqual(impedimentos({...item,situacao:'Pago',pagamento:'15/12/2026',banco:'Simulado'}),[]);
});

test('F0-H01 · INF-04 · aceita exatamente 5 MiB e recusa o byte seguinte',()=>{
  const limite = 5 * 1024 * 1024;
  const livro = XLSX.read(exportar([item]),{type:'array'});
  // Um XLSX válido com uma aba auxiliar, sem alterar os dados de Lancamentos.
  // A saída sem compressão cresce um byte por caractere ASCII adicionado.
  const quantidade = 180;
  const auxiliar = XLSX.utils.aoa_to_sheet(Array.from({length:quantidade},()=>['x']));
  XLSX.utils.book_append_sheet(livro,auxiliar,'Auxiliar');
  const gravar = ()=>XLSX.write(livro,{type:'array',bookType:'xlsx',compression:false});
  const inicial = gravar().byteLength;
  function arquivo(tamanho) {
    const diferenca = tamanho-inicial;
    const base = 1 + Math.floor(diferenca/quantidade);
    for (let i=0; i<quantidade; i++) {
      auxiliar['A'+(i+1)].v='x'.repeat(base + Number(i<diferenca%quantidade));
    }
    const bytes = gravar();
    assert.equal(bytes.byteLength,tamanho);
    return bytes;
  }
  assert.deepEqual(ler(arquivo(limite)),[item]);
  const excedente = arquivo(limite+1);
  assert.throws(()=>ler(excedente),/5 MB/);
});

test('F0-H01 · INF-04 · o cabeçalho não conta nas 5.000 linhas e a 5.001ª não é truncada',()=>{
  const linhas = Array.from({length:5000},(_,i)=>({...item,id:'linha-'+(i+1)}));
  assert.deepEqual(ler(exportar(linhas)),linhas);
  const excedente = exportar([...linhas,{...item,id:'linha-5001'}]);
  assert.ok(excedente.byteLength<5*1024*1024);
  assert.throws(()=>ler(excedente),/limite de 5\.000 linhas/);
});
