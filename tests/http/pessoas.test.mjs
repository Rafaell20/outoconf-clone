import test from 'node:test';
import assert from 'node:assert/strict';
import {preparar} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {criarIdentidade} from '../apoio/identidade.mjs';
import {atenderConta} from '../../apps/painel/lib/conta.server.ts';
import {atenderPessoas} from '../../apps/painel/lib/pessoas.server.ts';

test('F2 · prévia sem gravação, lote atômico, acesso e isolamento da filial',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const exec=criarIdentidade(db);
  const origin='http://127.0.0.1:3150';
  const enviar=(conta,dados,auth)=>(conta?atenderConta:atenderPessoas)(new Request(origin+(conta?'/api/conta':'/api/pessoas'),
    {headers:{origin,'content-type':'application/json',...auth},method:'POST',body:JSON.stringify(dados)}),exec);
  async function entrar(login){
    const r=await enviar(true,{acao:'entrar',email:login+'@example.invalid',senha:'teste-local'});
    assert.equal(r.status,200);
    return {cookie:r.headers.get('set-cookie').split(';')[0],'x-conta-versao':r.headers.get('x-conta-versao'),'x-rp-loja':'1'};
  }
  const gestor=await entrar('gestor');
  const vendedor=await entrar('vendedor');
  async function fazer(acao,dados={},acesso=gestor,status=200){
    const r=await enviar(false,{acao,dados},acesso);
    const json=await r.json();
    assert.equal(r.status,status,acao+' '+(json.title||''));
    if(status!==200){assert.ok(json.trace_id);assert.equal(json.data,undefined)}
    return json.data;
  }
  await fazer('listar',{},{},401);
  await fazer('listar',{},{cookie:gestor.cookie},403);
  await fazer('listar',{},vendedor,403);
  const cliente={tipo:'PF',nome:'Cliente fictício',documento:'97000001410',nascimento:'1990-01-31',email:'',telefone:'',detalhes:{}};
  const linhas=[cliente,{...cliente,documento:'11111111111'}];
  const previa=await fazer('previa',{linhas});
  assert.deepEqual(Object.keys(previa),['previa']);
  assert.deepEqual(previa.previa.map(p=>p.estado),['aceita','invalida']);
  await fazer('importar',{linhas},gestor,422);
  assert.equal((await fazer('listar')).pessoas.length,0);
  const lote={linhas:[cliente,cliente]};
  assert.equal((await fazer('importar',lote)).inseridos,1);
  assert.equal((await fazer('importar',lote)).inseridos,0);
  await fazer('salvar',cliente,gestor,409);
  const [atual]=(await fazer('listar')).pessoas;
  const edicao={...cliente,id:atual.id,versao:atual.versao,nome:'Alterado'};
  for(const acao of ['editar','opcoes','contato','situacao']){
    const negada=await enviar(false,{acao,dados:edicao},vendedor);
    assert.equal(negada.status,403);
    assert.doesNotMatch(await negada.text(),/97000001410|Cliente fictício/);
  }
  assert.equal((await fazer('editar',edicao)).pessoas[0].nome,'Alterado');
  await fazer('editar',edicao,gestor,409);
  const {catalogo}=await fazer('opcoes');
  await fazer('contato',{pessoa:atual.id,origem:'',catalogo:catalogo[0].id},gestor,422);
  await fazer('contato',{pessoa:atual.id,origem:'SAC',catalogo:catalogo[0].id});
  await fazer('situacao',{id:atual.id,ativo:false});
  await fazer('contato',{pessoa:atual.id,origem:'SAC'},gestor,404);
  assert.equal((await enviar(true,{acao:'trocar',loja:'1',destino:'2'},gestor)).status,200);
  await fazer('listar',{},gestor,404);
  assert.deepEqual((await fazer('listar',{},{...gestor,'x-rp-loja':'2'})).pessoas,[]);
  await fazer('previa',{linhas:Array(31).fill(cliente)},{...gestor,'x-rp-loja':'2'},422);
  assert.equal((await enviar(true,{acao:'sair'},gestor)).status,200);
  await fazer('salvar',{},gestor,401);
  await fazer('salvar',{},{cookie:gestor.cookie},401);
});
