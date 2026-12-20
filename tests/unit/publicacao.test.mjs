import assert from 'node:assert/strict';
import test from 'node:test';
import { verificarArquivo } from '../../scripts/publicacao.mjs';

function deveBloquear(caminho, texto) {
  assert.throws(() => verificarArquivo(caminho, Buffer.from(texto)), erro => {
    assert.ok(erro instanceof Error);
    assert.ok(!erro.message.includes(texto), 'A mensagem não pode revelar o conteúdo recusado.');
    return true;
  }, caminho);
}

test('F0-H01 · INF-01 · permite código, migrações, CI e modelo de ambiente limpo', () => {
  for (const [caminho, texto] of [
    ['apps/painel/app/page.tsx', 'export default function Inicio(){ return null }'],
    ['supabase/migrations/20261219024055_fundacao.sql', 'select 1;'],
    ['.github/workflows/ci.yml', 'permissions:\n  contents: read'],
    ['.env.example', 'SUPABASE_URL=\nSUPABASE_PUBLISHABLE_KEY=\n'],
  ]) {
    assert.doesNotThrow(() => verificarArquivo(caminho, Buffer.from(texto)), caminho);
  }
});

test('F0-H01 · INF-01 · bloqueia arquivos privados mesmo quando rastreados no Git', () => {
  for (const caminho of [
    '.env', 'apps/painel/.env.production', '.env.homologacao.local',
    '.piloto/base/1/12345', 'apps/painel/public/brand/marca.png',
    'docs/anexos/notas.md', 'RP-Motors-Privado/fonte.txt',
    'custos.XLSX', 'lancamentos.csv', 'origem.pdf', 'copia.dump',
  ]) deveBloquear(caminho, 'material sintético de uso restrito');
});

test('F0-H01 · INF-01 · rejeita credencial simulada sem expor o valor no diagnóstico', () => {
  const marcador = ['sb', 'secret', 'simulado', '12345678901234567890123456789012'].join('_');
  for (const caminho of ['README.md', 'apps/painel/lib/exemplo.ts', '.env.example']) {
    const texto = 'EXEMPLO=' + marcador;
    assert.throws(() => verificarArquivo(caminho, Buffer.from(texto)), erro => {
      assert.ok(erro instanceof Error);
      assert.ok(!erro.message.includes(marcador), 'A mensagem expôs o marcador.');
      return true;
    }, caminho);
  }
});
