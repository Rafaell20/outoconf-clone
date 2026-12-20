import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

// Execute na raiz depois de `next build apps/painel --webpack`.
assert.ok(existsSync('vercel.json'), 'Falta vercel.json na raiz do repositório.');
const { outputDirectory } = JSON.parse(readFileSync('vercel.json', 'utf8'));
assert.equal(typeof outputDirectory, 'string', 'Defina outputDirectory em vercel.json.');
assert.equal(posix.normalize(outputDirectory).replace(/\/$/, ''), 'apps/painel/.next',
  'O diretório de saída da Vercel deve apontar para o build do painel.');
assert.ok(statSync(outputDirectory).isDirectory(), 'A saída do Next deve ser um diretório.');

const ler = nome => readFileSync(join(outputDirectory, nome), 'utf8');
assert.ok(ler('BUILD_ID').trim(), 'O BUILD_ID do painel está vazio.');
const rotas = JSON.parse(ler('routes-manifest.json'));
assert.ok(rotas.dynamicRoutes?.some(rota => rota.page === '/api/[recurso]'),
  'O manifesto do Next não inclui a rota da API do painel.');
const api = statSync(join(outputDirectory, 'server/app/api/[recurso]/route.js'));
assert.ok(api.isFile() && api.size > 0, 'Falta o módulo compilado da API do painel.');
console.log('Build do painel e rota de API conferidos em ' + outputDirectory);
