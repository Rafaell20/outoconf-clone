import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';

const anterior = process.env.RP_DEMO;
process.env.RP_DEMO = 'local';
const { handle } = await import('../../apps/painel/lib/demo.ts');

after(() => {
  if (anterior === undefined) delete process.env.RP_DEMO;
  else process.env.RP_DEMO = anterior;
});

// Apenas Request e Response em memória. Nenhuma porta precisa estar aberta.
const base = new URL('http://127.0.0.1:43127');
const demo = '/api/demo';
const custos = '/api/custos?loja=A';

function enviar(metodo, caminho, cookie, dados, opcoes = {}) {
  const headers = new Headers({ Host: base.host });
  if (opcoes.versao) headers.set('x-demo-versao',opcoes.versao);
  if (cookie) headers.set('Cookie', cookie);
  if (metodo !== 'GET') headers.set('Origin', opcoes.origem ?? base.origin);
  if (dados !== undefined) headers.set('Content-Type', opcoes.tipo ?? 'application/json');
  return handle(new Request(new URL(caminho, base), {
    method: metodo,
    headers,
    body: JSON.stringify(dados),
  }));
}

async function entrar(perfil = 'gestor', loja = 'A') {
  const resposta = await enviar('POST', demo, undefined, { perfil, loja });
  assert.equal(resposta.status, 200);
  const sessao = resposta.headers.get('set-cookie');
  assert.ok(sessao, 'A demonstração precisa iniciar uma sessão');
  assert.match(sessao, /;\s*HttpOnly(?:;|$)/i);
  return sessao.split(';')[0];
}

test('escrita respeita papéis, loja, sessão e identificadores do próprio conjunto', async () => {
  const a = await entrar();
  const b = await entrar('gestor','B');
  const vendedor = await entrar('vendedor');
  const primeira = await enviar('GET',custos,a);
  const versao = primeira.headers.get('x-demo-versao');
  assert.ok(versao);
  const dados = (await primeira.json()).data;
  const id = dados.find(i => !i.pagamento).id;
  const outra = '/api/custos?loja=B';
  for (const [metodo, body] of [['POST',{}],['PATCH',{id,pagamento:'2026-01-02'}]]) {
    for(const [cookie,status] of [[null,401],[vendedor,403],[b,404]]) {
      const resposta=await enviar(metodo,custos,cookie,body);
      assert.equal(resposta.status,status);
      assert.equal('data' in await resposta.json(),false);
    }
    assert.equal((await enviar(metodo,outra,b,body,{versao})).status,401);
  }
  assert.equal((await enviar('PATCH',outra,b,{id,pagamento:'2026-01-02'})).status,404);
  assert.deepEqual((await (await enviar('GET',custos,a)).json()).data,dados);
});

function novoCusto() {
  return {
    chave: randomUUID(),
    descricao: 'Despesa sintética de escritório',
    valor: '123,45',
    competencia: '2026-12',
    vencimento: '2026-12-25',
    categoria: 'operacional',
    veiculo: '',
  };
}

test('sessão HttpOnly permite consultar a demonstração e perde acesso após sair', async () => {
  const cookie = await entrar();
  assert.equal((await enviar('GET', demo, cookie)).status, 200);
  const saida = await enviar('DELETE', demo, cookie);
  assert.ok(saida.ok);
  // Reutilizar o cookie antigo verifica a revogação também no servidor.
  assert.equal((await enviar('GET', custos, cookie)).status, 401);
});

test('RP-002 · consulta de custos separa sessão, permissão e vínculo com a loja', async () => {
  assert.equal((await enviar('GET', custos)).status, 401);
  for (const [perfil, loja, esperado] of [
    ['vendedor', 'A', 403],
    ['gestor', 'B', 404],
    ['gestor', 'A', 200],
  ]) {
    const cookie = await entrar(perfil, loja);
    const resposta = await enviar('GET', custos, cookie);
    assert.equal(resposta.status, esperado, perfil + ' da loja ' + loja);
  }
});

test('RP-002 · corpo inválido devolve 422 com identificação da falha e campos', async () => {
  const cookie = await entrar();
  const resposta = await enviar('POST', custos, cookie, {});
  assert.equal(resposta.status, 422);
  const erro = await resposta.json();
  assert.match(erro.trace_id, /\S/);
  assert.ok(Array.isArray(erro.errors) && erro.errors.length > 0);
});

test('criação preserva centavos e distingue repetição de conflito de conteúdo', async () => {
  const cookie = await entrar();
  const corpo = novoCusto();
  const criacao = await enviar('POST', custos, cookie, corpo);
  assert.equal(criacao.status, 201);
  const { data } = await criacao.json();
  assert.ok(data.id);
  assert.equal(data.valor, 12345);

  const repeticao = await enviar('POST', custos, cookie, corpo);
  assert.equal(repeticao.status, 200);
  assert.equal((await repeticao.json()).data.id, data.id);
  const conflito = await enviar('POST', custos, cookie, { ...corpo, valor: '123,46' });
  assert.equal(conflito.status, 409);

  const lista = await enviar('GET', custos, cookie);
  assert.equal(lista.status, 200);
  const registros = (await lista.json()).data.filter((item) => item.id === data.id);
  assert.equal(registros.length, 1);
  assert.equal(registros[0].valor, 12345);
});

test('pagamento aceita repetição da mesma data e preserva a primeira após conflito', async () => {
  const cookie = await entrar();
  const criacao = await enviar('POST', custos, cookie, novoCusto());
  assert.equal(criacao.status, 201);
  const { data: { id } } = await criacao.json();
  const pagamento = '2026-12-01';
  for (const [data, esperado] of [
    [pagamento, 200],
    [pagamento, 200],
    ['2026-12-02', 409],
  ]) {
    const resposta = await enviar('PATCH', custos, cookie, { id, pagamento: data });
    assert.equal(resposta.status, esperado);
    if (resposta.ok) assert.equal((await resposta.json()).data.pagamento, pagamento);
  }
  const lista = await enviar('GET', custos, cookie);
  assert.equal(lista.status, 200);
  const registro = (await lista.json()).data.find((item) => item.id === id);
  assert.equal(registro.pagamento, pagamento);
});

test('origem de outra porta não pode gravar nem encerrar uma sessão válida', async () => {
  const cookie = await entrar();
  const outraOrigem = { origem: 'http://127.0.0.1:43128' };
  const corpo = novoCusto();
  const negada = await enviar('POST', custos, cookie, corpo, outraOrigem);
  assert.equal(negada.status, 403);
  const saida = await enviar('DELETE', demo, cookie, undefined, outraOrigem);
  assert.equal(saida.status, 403);
  const criacao = await enviar('POST', custos, cookie, corpo);
  assert.equal(criacao.status, 201);
});

test('um custo com tipo de conteúdo diferente de JSON não é gravado', async () => {
  const cookie = await entrar();
  const corpo = novoCusto();
  const negada = await enviar('POST', custos, cookie, corpo, { tipo: 'text/plain' });
  assert.ok(negada.status >= 400 && negada.status < 500);
  const criacao = await enviar('POST', custos, cookie, corpo);
  assert.equal(criacao.status, 201);
});

test('demonstração desativada responde 404 inclusive com sessão anterior', async () => {
  const cookie = await entrar();
  delete process.env.RP_DEMO;
  try {
    assert.equal((await enviar('GET', demo, cookie)).status, 404);
    assert.equal((await enviar('GET', custos, cookie)).status, 404);
    const novo = await enviar('POST', demo, undefined, { loja: 'A', perfil: 'gestor' });
    assert.equal(novo.status, 404);
  } finally {
    process.env.RP_DEMO = 'local';
  }
});
