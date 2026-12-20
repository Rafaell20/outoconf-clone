import test from 'node:test';
import assert from 'node:assert/strict';
import { alterarFiltro, catalogoFicticio, criarCatalogo } from '../../apps/painel/lib/catalogo.ts';

const carro = {
  tipo: 'Carro', marca: 'Auriva', modelo: 'Lume', anoModelo: '2026', anoFabricacao: '2025',
  versao: 'Essencial 1.0',
};
const consulta = { ...carro, mes: '2026-12' };
const fonte = serie => ({ listar: () => [{ ...carro, serie }] });

test('F2-H01 · cotação exata em centavos e consulta repetível por versão e competência', () => {
  const dezembro = catalogoFicticio.consultar(consulta);
  assert.equal(dezembro.estado, 'disponivel');
  assert.equal(dezembro.centavos, 7_765_000);
  assert.deepEqual(dezembro.historico.map(h => h.mes), ['2026-12', '2026-10', '2026-09']);
  assert.equal(catalogoFicticio.consultar({ ...consulta, mes: '2026-10' }).centavos, 7_890_000);
  assert.notEqual(catalogoFicticio.consultar({ ...consulta, versao: 'Plus 1.4' }).centavos, dezembro.centavos);
  assert.deepEqual(catalogoFicticio.consultar(consulta), dezembro);
});

test('F2-H01 · mês ausente não herda valor, zero explícito continua disponível', () => {
  const novembro = catalogoFicticio.consultar({ ...consulta, mes: '2026-11' });
  assert.equal(novembro.estado, 'indisponivel');
  assert.equal(novembro.mes, '2026-11');
  assert.equal('centavos' in novembro, false);
  assert.ok(novembro.historico.every(h => h.mes !== novembro.mes));
  assert.deepEqual(criarCatalogo(fonte([])).consultar(consulta),
    { estado: 'indisponivel', mes: consulta.mes, historico: [] });
  const zero = criarCatalogo(fonte([{ mes: consulta.mes, centavos: 0 }])).consultar(consulta);
  assert.equal(zero.estado, 'disponivel');
  assert.equal(zero.centavos, 0);
});

test('F2-H01 · RP-010 · limpar dependências e limitar opções à combinação escolhida', () => {
  assert.deepEqual(catalogoFicticio.opcoes('tipo', consulta), ['Carro', 'Moto', 'Caminhão']);
  assert.deepEqual(catalogoFicticio.opcoes('marca', consulta), ['Auriva', 'Trevano']);
  assert.deepEqual(catalogoFicticio.opcoes('versao', consulta), ['Essencial 1.0', 'Plus 1.4']);
  const novo = alterarFiltro(consulta, 'marca', 'Trevano');
  assert.deepEqual(novo, { ...consulta, marca: 'Trevano', modelo: '', anoModelo: '', anoFabricacao: '', versao: '' });
  assert.ok(!catalogoFicticio.opcoes('modelo', novo).includes('Lume'));
  assert.deepEqual(catalogoFicticio.opcoes('versao', novo), []);
  assert.equal(consulta.modelo, 'Lume');
  assert.deepEqual(alterarFiltro(consulta, 'anoFabricacao', '2026'),
    { ...consulta, anoFabricacao: '2026', versao: '' });
  for (const tipo of ['Moto', 'Caminhão']) {
    let escolha = alterarFiltro(consulta, 'tipo', tipo);
    assert.equal(escolha.marca, '');
    assert.equal(escolha.versao, '');
    for (const campo of ['marca', 'modelo', 'anoModelo', 'anoFabricacao', 'versao']) {
      const [primeira] = catalogoFicticio.opcoes(campo, escolha);
      assert.ok(primeira);
      escolha = alterarFiltro(escolha, campo, primeira);
    }
    assert.equal(catalogoFicticio.consultar(escolha).estado, 'disponivel');
  }
});

test('F2-H01 · consulta inválida identifica o campo sem expor valor nem histórico', () => {
  for (const [campo, valor] of [
    ['tipo', 'Ônibus'], ['modelo', 'Outro'], ['anoModelo', '1999'], ['anoFabricacao', '2027'],
    ['versao', ''], ['mes', '2026-13'], ['mes', '2026-00'], ['mes', '2026-9'], ['mes', '2026-09-01'],
  ]) {
    assert.deepEqual(catalogoFicticio.consultar({ ...consulta, [campo]: valor }), { estado: 'invalida', campo });
  }
  assert.deepEqual(catalogoFicticio.consultar({ ...consulta, tipo: 'Moto' }), { estado: 'invalida', campo: 'marca' });
});

test('F2-H01 · a competência nova e a mutação da fonte não alteram o catálogo anterior', () => {
  const dados = [{ ...carro, serie: [{ mes: '2026-12', centavos: 500_001 }] }];
  const adaptador = { listar: () => dados };
  const anterior = criarCatalogo(adaptador);
  const resultado = anterior.consultar(consulta);
  dados[0].serie.push({ mes: '2027-01', centavos: 501_300 });
  const seguinte = criarCatalogo(adaptador);
  dados[0].serie[0].centavos = 0;
  dados[0].modelo = 'Alterado';
  const janeiro = { ...consulta, mes: '2027-01' };
  assert.equal(anterior.consultar(janeiro).estado, 'indisponivel');
  assert.ok(anterior.meses.includes('2026-11'));
  assert.ok(!anterior.meses.includes('2027-01'));
  assert.ok(seguinte.meses.includes('2027-01'));
  assert.ok(seguinte.meses.includes('2026-12'));
  assert.deepEqual(seguinte.consultar(janeiro).historico, [
    { mes: '2027-01', centavos: 501_300 }, { mes: '2026-12', centavos: 500_001 },
  ]);
  assert.throws(() => { resultado.historico[0].centavos = 1; }, TypeError);
  assert.throws(() => resultado.historico.pop(), TypeError);
  assert.equal(anterior.consultar(consulta).centavos, 500_001);
});

test('F2-H01 · rejeitar conflitos, meses inválidos e centavos fora do contrato', () => {
  const preco = { mes: '2026-12', centavos: 1 };
  assert.throws(() => criarCatalogo({ listar: () => [...fonte([]).listar(), ...fonte([preco]).listar()] }), RangeError);
  assert.throws(() => criarCatalogo(fonte([preco, preco])), RangeError);
  assert.throws(() => criarCatalogo(fonte([{ ...preco, mes: '2026-13' }])), RangeError);
  for (const centavos of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null, '50']) {
    assert.throws(() => criarCatalogo(fonte([{ ...preco, centavos }])), RangeError);
  }
});
