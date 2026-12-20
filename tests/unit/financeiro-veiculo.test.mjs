import test from 'node:test';
import assert from 'node:assert/strict';
import {simular, distribuir, lerValor, resumir} from '../../apps/painel/lib/financeiro-veiculo.ts';

const base={venda:6000000,compra:5000000,custos:120000};

test('QA-PRC-01 e 02 · previsão separada, prejuízo de um centavo e referência opcional',()=>{
  const r=simular(base);
  assert.equal(r.custo,5120000);
  assert.equal(r.bruto,880000);
  assert.equal(r.liquido,880000);
  assert.equal(r.percentualReferencia,null);
  assert.equal(simular({...base,venda:5119999}).liquido,-1);
  assert.equal(simular({...base,referencia:6100000}).percentualReferencia,98.36);
  assert.equal(simular({...base,venda:0}).margemLiquida,null);
  assert.equal(base.venda,6000000);
});

test('RP-013 · margens sobre a receita total e custos já lançados exatamente uma vez',()=>{
  const valores=simular({...base,extra:20000,impostos:90000,comissao:30000});
  assert.equal(valores.receita,6020000);
  assert.equal(valores.bruto,900000);
  assert.equal(valores.liquido,780000);
  assert.equal(valores.margemBruta,14.95);
  assert.equal(valores.margemLiquida,12.96);
  assert.equal(simular({...base,desconto:20000,cobrancas:20000}).bruto,880000);
  assert.equal(simular({...base,impostos:86120,comissao:120000}).liquido,673880);
  for(const venda of [-1,1.25,Infinity,Number.MAX_SAFE_INTEGER+1])
    assert.throws(()=>simular({...base,venda}),RangeError);
  assert.throws(()=>simular({...base,desconto:6000001}),RangeError);
});

test('RP-014 · rateio exato por ciclo, cobrado não depende da baixa nem duplica pelo título',()=>{
  assert.deepEqual(distribuir(10000,3),[3334,3333,3333]);
  assert.deepEqual(distribuir(10001,2),[5001,5000]);
  for(const argumentos of [[100,0],[100,1.5],[1,2]]) assert.throws(()=>distribuir(...argumentos),RangeError);
  const linhas=[
    {id:'a',valor:6001,cobrado:7500,receber:true,categoria:'preparacao',pagamento:'2026-12-30'},
    {id:'b',valor:4000,cobrado:0,receber:false,categoria:'preparacao',pagamento:'2026-12-30'}
  ];
  const a=resumir(linhas,'a'),b=resumir(linhas,'b');
  assert.equal(a.custos+b.custos,10001);
  assert.equal(a.cobrancas-a.custos,1499);
  assert.equal(b.cobrancas-b.custos,-4000);
  assert.equal(a.categorias.preparacao,6001);
  assert.equal(resumir([{...linhas[0],receber:false}],'a').cobrancas,7500);
});

test('campos em reais não arredondam casas decimais extras nem interpretam milhares como fração',()=>{
  assert.equal(lerValor('60.000,01'),6000001);
  assert.equal(lerValor('0,00'),0);
  assert.equal(lerValor('125,5'),12550);
  for(const entrada of ['-1','1,234','50.01','', '1e5', '1.000.000.000,00']) assert.equal(lerValor(entrada),null);
});
