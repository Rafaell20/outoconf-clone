import test from 'node:test';
import assert from 'node:assert/strict';
import {pdfNegociacao,textoCompativel} from '../../apps/painel/lib/pdf-negociacao.ts';

const base={id:'7176692d-ec81-4715-bfdc-f476b6ef35bd',versao:2,versaoModelo:5,
  titulo:'Termo de entrega · veículo',conteudo:'Ação (fictícia) e opção de entrega.\nR$ 50.000,00',
  numero:7,tipo:'Venda',loja:'Loja exemplo',cliente:'Pessoa de teste',placa:'RNG7C32',total:5000000,
  quando:'2026-12-20T18:00:00Z',autor:'Gestão local',estado:'Rascunho',signatarios:[]};
const bin=(doc,comprovante=false)=>Buffer.from(pdfNegociacao(doc,comprovante)).toString('latin1');
test('F7-H03 · emissão preserva acentos e o original não muda com o envelope',()=>{
  const original=bin(base);
  assert.ok(original.startsWith('%PDF-1.'));
  assert.ok(original.includes('Ação \\(fictícia\\)'));
  assert.match(original,/R\$ 50\.000,00/);
  assert.ok(original.includes(base.id));
  assert.doesNotMatch(original,/\/JavaScript|\/OpenAction/);
  assert.throws(()=>bin(base,true),/assin/i);
  const assinada={...base,estado:'Assinado',concluidoEm:'2026-12-20T19:11:00Z',
    signatarios:[{nome:'Parte A',email:'teste@example.invalid',papel:'Cliente',assinadoEm:'2026-12-20T19:11:00Z'}]};
  assert.equal(bin(assinada),original);
  const comprovante=bin(assinada,true);
  assert.match(comprovante,/SIMULAÇÃO/);
  assert.match(comprovante,/Parte A/);
  assert.doesNotMatch(comprovante,/teste@example.invalid/);
});
test('F7-H03 · PDF longo contém páginas numeradas e endereços válidos em bytes',()=>{
  const doc=bin({...base,conteudo:('çab '.repeat(900))+'\n'+('teste\n'.repeat(100))+'FIM'});
  assert.ok(doc.includes('(FIM)'));
  const qtd=doc.match(/\/Type \/Page\b/g).length;
  assert.ok(qtd>2);
  const xref=Number(doc.match(/startxref\s+(\d+)/)[1]);
  assert.equal(doc.slice(xref,xref+4),'xref');
  const linhas=doc.slice(xref).split('\n');
  const n=Number(linhas[1].split(' ')[1]);
  for(let i=1;i<n;i++)assert.ok(doc.slice(Number(linhas[i+2].slice(0,10))).startsWith(i+' 0 obj'));
  assert.ok(textoCompativel('R$ 20,00 · São Paulo – 1ª via'));
  assert.ok(!textoCompativel('a\0b'));
  assert.ok(!textoCompativel('🚗'));
  assert.throws(()=>bin({...base,conteudo:'🚗'}),/caractere/i);
});
