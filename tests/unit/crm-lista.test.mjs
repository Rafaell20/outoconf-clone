import test from 'node:test';
import assert from 'node:assert/strict';
import { indicadores, filtrar, coluna, proximos, candidatos, contatosVisiveis, telefoneBR, resumoImportacao } from '../../apps/painel/lib/crm-lista.ts';

const agora = '2026-12-19T13:00:00Z';
const lead = (id, status, extras = {}) => ({
  id, status, numero: Number(id), nome: 'Contato sintético ' + id, origem: 'Manual', quadro: 'Vendas',
  telefone: '1190000000' + id, email: 'teste' + id + '@example.invalid', placa: 'RPL1A0' + id,
  responsavel: '3', criado: agora, atualizado: agora, tags: [], acoes_permitidas: [], ...extras,
});

test('RP-057 · espera dos pendentes e indicadores com calendário da loja', () => {
  const lista = [
    lead('1', 'Pendente', { criado: '2026-12-19T12:58:00Z' }),
    lead('2', 'Pendente', { criado: '2026-12-19T12:52:00Z', responsavel: null }),
    lead('3', 'Agendado', { agenda: { quando: '2026-12-20T03:00:00Z' } }),
    lead('4', 'Agendado', { agenda: { quando: '2026-12-20T02:59:59Z' } }),
    lead('5', 'Recontato', { agenda: { quando: agora } }),
    lead('6', 'Sucesso', { visita: agora, finalizado: agora }),
    lead('7', 'Descartado', { finalizado: '2026-12-01T02:59:00Z' }),
    lead('8', 'Agendado', { agenda: { quando: agora, encerrada: true } }),
  ];
  assert.deepEqual(indicadores(lista, '3', agora), {
    espera: 5, pendentes: 2, meus: 7, agendamentos: 1, visitas: 1, sucessos: 1, descartes: 0, recontatos: 1,
  });
  assert.equal(indicadores([], '3', agora).espera, null);
  assert.equal(indicadores([lead('9', 'Pendente')], '3', agora).espera, 0);
});

test('RP-056 · combina busca, origem e responsável e mantém a lista original', () => {
  const itens = [lead('1', 'Pendente'), lead('2', 'Recontato', { responsavel: null }), lead('3', 'Proposta')];
  const filtros = { busca: '(11) 90000-0001', campo: 'Telefone', origem: 'Manual', responsavel: '3' };
  assert.deepEqual(filtrar(itens, filtros).map(l => l.id), ['1']);
  assert.equal(filtrar(itens, { ...filtros, responsavel: 'fila' }).length, 0);
  assert.equal(filtrar(itens, { busca: 'RPL-1A03', campo: 'Placa' })[0].id, '3');
  assert.equal(filtrar(itens, { busca: 'sintetico', campo: 'Cliente' }).length, 3);
  assert.equal(filtrar(itens, { busca: 'TESTE2@', campo: 'E-mail' })[0].id, '2');
  assert.equal(filtrar(itens, { fase: 'Em atendimento' }).length, 2);
  assert.deepEqual(itens.map(l => l.id), ['1', '2', '3']);
});

test('RP-018, RP-058 · quadro agrupa recontatos e nunca concede transição por conta própria', () => {
  assert.equal(coluna('Recontato'), 'Em atendimento');
  assert.equal(coluna('Proposta'), 'Em atendimento');
  assert.deepEqual(proximos(lead('1', 'Pendente')), []);
  assert.ok(!proximos(lead('1', 'Pendente', { acoes_permitidas: ['iniciar', 'mover'] })).includes('Visita'));
  assert.ok(proximos(lead('2', 'Em atendimento', { acoes_permitidas: ['mover'] })).includes('Proposta'));
});

test('QA-CRM-01 · consolidação respeita vínculos, aceite, histórico e autorização', () => {
  const principal = lead('1', 'Pendente', {
    outros: ['2', '3', '4', '5', '6'], cliente: 'cliente A', acoes_permitidas: ['consolidar'],
  });
  const itens = [
    lead('2', 'Em atendimento'), lead('3', 'Proposta', { cliente: 'cliente A' }),
    lead('4', 'Pendente', { cliente: 'cliente B' }), lead('5', 'Arquivado'),
    lead('6', 'Pendente', { aceite: 'pendente' }), lead('7', 'Pendente'),
  ];
  assert.deepEqual(candidatos(principal, itens).map(l => l.id), ['2', '3']);
  assert.deepEqual(candidatos({ ...principal, acoes_permitidas: [] }, itens), []);
});

test('F5-H01 · telefone brasileiro completo ou e-mail identificam apenas os atendimentos visíveis', () => {
  const a = lead('1', 'Em atendimento');
  const b = lead('2', 'Pendente', { telefone: '555533334444' });
  const c = lead('3', 'Pendente', { telefone: '', email: '' });
  const lista = [a, b, c];
  assert.deepEqual(contatosVisiveis(lista, '+55 (11) 90000-0001', ''), [a]);
  assert.deepEqual(contatosVisiveis(lista, '(11) 90000-0001', ' TESTE1@example.invalid '), [a]);
  assert.deepEqual(contatosVisiveis(lista, '', 'TESTE1@example.invalid'), [a]);
  assert.deepEqual(contatosVisiveis(lista, '(55) 3333-4444', ''), [b]);
  assert.deepEqual(contatosVisiveis(lista, '5511900000001', b.email), [a, b]);
  assert.deepEqual(contatosVisiveis([b, c], a.telefone, a.email), []);
  for (const contato of ['', '1190000', '1190000001', '21900000001', 'abc11900000001']) {
    assert.deepEqual(contatosVisiveis(lista, contato, ''), []);
  }
  assert.equal(telefoneBR('5511900000001'), '(11) 90000-0001');
  assert.equal(telefoneBR('5533334444'), '(55) 3333-4444');
  assert.equal(telefoneBR(''), '');
  assert.deepEqual(filtrar(lista, { campo: 'Telefone', busca: '+55 (11) 90000-0001' }), [a]);
});

test('F5-H01 · a prévia e o resultado diferenciam cadastro e reentrega', () => {
  assert.equal(resumoImportacao({ novos: 1, repetidos: 1 }), '1 novo atendimento e 1 já recebido.');
  assert.equal(resumoImportacao({ novos: 0, repetidos: 2 }), 'Nenhum novo atendimento. 2 já recebidos.');
  assert.equal(resumoImportacao({ novos: 2, repetidos: 0 }), '2 novos atendimentos e nenhum já recebido.');
});

test('F5-H02 · arquivados ficam fora dos indicadores e aparecem com o filtro correspondente', () => {
  const itens = [lead('1', 'Em atendimento'), lead('2', 'Arquivado', { visita: agora })];
  assert.deepEqual(filtrar(itens, {}).map(l => l.id), ['1']);
  assert.deepEqual(filtrar(itens, { fase: 'Arquivados' }).map(l => l.id), ['2']);
  assert.deepEqual(filtrar(itens, { fase: 'Arquivados', busca: 'sem correspondência' }), []);
  assert.deepEqual(indicadores(itens, '3', agora), indicadores([itens[0]], '3', agora));
});
