import test from 'node:test';
import assert from 'node:assert/strict';
import { visaoMensal, pendencias, deslocarMes, comparacao } from '../../apps/painel/lib/visao.ts';

const custo = (id,valor,vencimento,extras={})=>({
  id,valor,descricao:id,vencimento,competencia:'2027-01',categoria:'operacional',pagamento:null,veiculo:'',...extras
});
const dados = [
  custo('hoje',2100,'2027-01-12'),
  custo('futuro',100,'2027-01-14',{categoria:'marketing'}),
  custo('atrasado',500,'2026-12-31'),
  custo('dezembro',1350,'2027-01-02',{competencia:'2026-12'}),
  custo('liquidado',900,'2027-01-05',{pagamento:'2027-01-10',categoria:'marketing'}),
];

test('F0-H06 · apurar vencimento por data e ordenar inclusive outras competências',()=>{
  const lista=pendencias(dados,'2027-01-12');
  assert.deepEqual(lista.map(x=>[x.item.id,x.prazo]),[
    ['atrasado','vencido'],['dezembro','vencido'],['hoje','hoje'],['futuro','futuro']
  ]);
  assert.equal(dados[0].id,'hoje');
});

test('F0-H06 · competência, custo integral e histórico na virada de ano',()=>{
  const v=visaoMensal(dados,'2027-01','2027-01-12');
  assert.equal(v.integral,3600);
  assert.equal(v.pago,900);
  assert.equal(v.pendente,2700);
  assert.equal(v.vencido,500);
  assert.deepEqual(v.grupos,[{categoria:'operacional',valor:2600},{categoria:'marketing',valor:1000}]);
  assert.deepEqual(v.serie.map(s=>s.mes),['2026-08','2026-09','2026-10','2026-11','2026-12','2027-01']);
  assert.deepEqual(v.serie.map(s=>s.valor),[0,0,0,0,1350,3600]);
  assert.equal(comparacao(v.integral,v.serie.at(-2).valor),'+166,7%');
  assert.equal(deslocarMes('2026-12',1),'2027-01');
  assert.equal(deslocarMes('2027-01',-1),'2026-12');
});

test('F0-H06 · mês vazio, divisão por zero e baixa sem alteração do total',()=>{
  assert.equal(comparacao(1200,0),null);
  assert.equal(comparacao(0,610),'-100%');
  assert.equal(comparacao(300,300),'0%');
  const vazio=visaoMensal([],'2026-10','2026-10-01');
  assert.deepEqual(vazio.grupos,[]);
  assert.equal(vazio.integral,0);
  const pago=visaoMensal(dados.map(i=>({...i,pagamento:'2027-01-12'})),'2027-01','2027-01-12');
  assert.equal(pago.vencido,0);
  assert.equal(pago.pago,3600);
  assert.equal(pago.integral,3600);
});
