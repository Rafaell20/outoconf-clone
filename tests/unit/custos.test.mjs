import test from 'node:test';
import assert from 'node:assert/strict';
import { centavos, validar, resumo } from '../../apps/painel/lib/custos.ts';

test('valor em pt-BR preserva centavos, recusa negativos, frações extras e vazios', () => {
  for (const [v, n] of [['1.215,05',121505],['32',3200],['0,01',1],['17,5',1750]])
    assert.equal(centavos(v), n);
  for (const v of ['01.2','1,002','0,00','-10','1e3','','1.0.000',null,125,{},'9999999999999999999'])
    assert.equal(centavos(v), null);
});

test('total gerencial arredonda cada grupo por mês, sem arredondar cada lançamento', () => {
  const item = (categoria, valor, mes='2026-04') => ({categoria, valor, competencia:mes, pagamento:null});
  const items = [item('preparacao',101), item('preparacao',101), item('garantia',101), item('operacional',75), item('preparacao',101,'2026-05'), item('garantia',101,'2026-05')];
  assert.deepEqual(resumo(items), {integral:580, gerencial:329, pago:0, pendente:580});
  assert.deepEqual(resumo([{...items[0],pagamento:'2026-05-06'}]), {integral:101,gerencial:51,pago:101,pendente:0});
});

test('validação de campos obrigatórios, competência, data real e referência de veículo', () => {
  const item={descricao:'Preparar banco',categoria:'preparacao',valor:'15,48',vencimento:'2028-02-29',competencia:'2028-02',veiculo:'V-08'};
  assert.equal(validar(item).length,0);
  assert.ok(validar({...item,veiculo:{toString:0}}).some(e=>e.campo==='veiculo'));
  for (const [campo, valor] of Object.entries({descricao:'  ',categoria:'desconhecida',valor:'0',vencimento:'2027-02-29',competencia:'2026-14',veiculo:''}))
    assert.ok(validar({...item,[campo]:valor}).some(e=>e.campo===campo),campo);
});
