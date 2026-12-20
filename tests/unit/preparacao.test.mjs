import test from 'node:test';
import assert from 'node:assert/strict';
import {simularCompra,pendencias,relatorioConsulta} from '../../apps/painel/lib/preparacao.ts';
import {consultaSimulada} from '../../packages/integrations/consulta.ts';

test('QA-PRC-03 · a previsão altera apenas o teto',()=>{
  assert.deepEqual(simularCompra(6000000,100000),{margem:900000,teto:5000000});
  assert.deepEqual(simularCompra(6000000,120000),{margem:900000,teto:4980000});
});
const pronta={status:'Aprovada',bloqueado:false,fotos:2,venda:456,recebido:true,abertas:0};
for(const [campo,valor,rotulo] of [['status','Rascunho','Avaliação'],['bloqueado',true,'Bloqueio'],
  ['fotos',1,'Fotos'],['venda',0,'Precificação'],['recebido',false,'Recebimento'],['abertas',1,'Serviços']]){
  test('RP-015 · regra de '+rotulo,()=>{
    const r=pendencias({...pronta,[campo]:valor},2);
    assert.deepEqual(r.itens,[rotulo,'Anúncios']);assert.equal(r.elegivel,false);
    assert.deepEqual(pendencias(pronta,2),{itens:['Anúncios'],elegivel:true});
  });
}
test('RP-017 · exige ativação e gera o PDF do protocolo sem nova requisição',()=>{
  assert.throws(()=>consultaSimulada.consultar(false,false));
  assert.equal(consultaSimulada.consultar(true,true),'Incerta');
  assert.equal(consultaSimulada.consultar(true,false),'Concluída');
  const pdf=relatorioConsulta({placa:'RPT1A23',protocolo:'abc',tipo:'Histórico',quando:'2026-12-19T12:00:00Z',resultado:'Concluída'});
  assert.match(pdf,/^%PDF-1\.4/);assert.match(pdf,/RPT1A23/);assert.match(pdf,/%%EOF/);
  assert.ok(pdf.slice(Number(pdf.split('startxref\n')[1].split('\n')[0])).startsWith('xref'));
});
