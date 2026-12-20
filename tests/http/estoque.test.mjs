import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {preparar} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {criarIdentidade} from '../apoio/identidade.mjs';
import {atenderConta} from '../../apps/painel/lib/conta.server.ts';
import {atenderEstoque} from '../../apps/painel/lib/estoque.server.ts';
import {atenderPessoas} from '../../apps/painel/lib/pessoas.server.ts';
import {consultarPlaca} from '../../apps/painel/lib/entrada.ts';

test('F3 · permissões e vínculo ativos em toda a jornada do estoque',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const exec=criarIdentidade(db);
  const origin='http://127.0.0.1:3150';
  const req=(path,body,auth={})=>new Request(origin+path,{method:'POST',
    headers:{origin,'content-type':'application/json',...auth},body:JSON.stringify(body)});
  const conta=(body,auth)=>atenderConta(req('/api/conta',body,auth),exec);
  async function entrar(perfil){
    const r=await conta({acao:'entrar',email:perfil+'@example.invalid',senha:'teste-local'});
    assert.equal(r.status,200);
    return {cookie:r.headers.get('set-cookie').split(';')[0],'x-conta-versao':r.headers.get('x-conta-versao'),'x-rp-loja':'1'};
  }
  const a=await entrar('gestor'),v=await entrar('vendedor');
  async function chamar(acao,dados={},auth=a,status=200){
    const r=await atenderEstoque(req('/api/estoque',{acao,dados},auth),exec);
    const j=await r.json();
    assert.equal(r.status,status,acao+' '+(j.detail??''));
    if(status!==200){assert.ok(j.trace_id);assert.equal(j.data,undefined)}
    return status===200?j.data:j;
  }
  await chamar('listar',{},{},401);
  await chamar('listar',{},{cookie:a.cookie},403);
  const itens=()=>chamar('listar').then(r=>r.veiculos);
  const dados={chave:randomUUID(),modalidade:'Compra',canal:'Showroom',zeroKm:false,autopropelido:false,
    serie:'',motor:'',opcionais:'',compra:5000000,venda:6000000,detalhes:{},...consultarPlaca('RPT1A23')};
  await chamar('entrar',dados,v,403);
  await chamar('entrar',{...dados,marca:'Desconhecida'},a,422);
  await chamar('importar',{linhas:[dados,{...dados,km:-1}]},a,422);
  assert.equal((await itens()).length,0);
  const [item]=(await chamar('entrar',dados)).veiculos;
  assert.equal(item.compra,dados.compra);
  assert.equal((await chamar('entrar',dados)).veiculos.length,1);
  const outro={...dados,chave:randomUUID(),placa:'ABC1234',chassi:'1M8GDM9AXKP042788'};
  for(const [campo,variacao] of Object.entries({placa:{placa:dados.placa},chassi:{chassi:dados.chassi},
    anterior:{placa:dados.placa,chassi:dados.chassi},chave:{chave:dados.chave}})){
    const e=await chamar('entrar',{...outro,...variacao},a,409);
    assert.equal(e.errors[0].campo,campo);
    assert.doesNotMatch(JSON.stringify(e),/RPT1A23|9RPTEST06/);
  }
  assert.equal((await chamar('entrar',{...outro,placa:'ABC'},a,422)).errors[0].campo,'placa');
  const pessoa={tipo:'PF',nome:'Cliente do teste',documento:'97000001410',detalhes:{}};
  const criar=await atenderPessoas(req('/api/pessoas',{acao:'salvar',dados:pessoa},a),exec);
  assert.equal(criar.status,200);
  const {clientes:[cliente]}=await chamar('listar');
  assert.deepEqual(cliente,{id:cliente.id,nome:pessoa.nome});
  const {compra,...campos}=outro;
  const cons={...campos,modalidade:'Consignação',cliente:cliente.id,repasse:7529000,comissao:10000,prazo:'2099-12-31'};
  await chamar('entrar',{...cons,cliente:randomUUID()},a,404);
  for(const [campo,valor] of Object.entries({cliente:null,repasse:0,comissao:-1,prazo:'2099-02-30',compra})){
    const e=await chamar('entrar',{...cons,[campo]:valor},a,422);
    assert.equal(e.errors[0].campo,campo);
  }
  const [c]=(await chamar('entrar',cons)).veiculos;
  assert.equal(c.repasse,cons.repasse);
  assert.ok(!('compra' in c));
  const bloquear={id:c.id,versao:1,bloqueado:true};
  assert.equal((await chamar('bloquear',bloquear,a,422)).errors[0].campo,'motivo');
  await chamar('bloquear',{...bloquear,motivo:'Verificação interna'});
  await chamar('bloquear',{...bloquear,versao:2,bloqueado:false,motivo:'Concluída'});
  await chamar('importar',{linhas:[{...dados,chave:randomUUID(),modalidade:'Consignação',
    placa:'TST1234',chassi:'1M8GDM9A1KP042789'}]});
  const r=await chamar('listar',{},v);
  assert.ok(!('compra' in r.veiculos[0]));
  assert.equal(r.verCompra,false);
  assert.doesNotMatch(JSON.stringify(r),/cliente|Cliente do teste|Concluída|repasse|comissao|prazo/);
  await chamar('fin_listar',{},v,403);
  const invalido=await chamar('fin_preco',{id:item.id,versao:1,chave:randomUUID(),venda:-10,motivo:'Teste'},a,422);
  assert.equal(invalido.errors[0].campo,'venda');
  await chamar('ficha',{id:item.id,versao:1,fotos:['data:image/svg+xml,bad'],opcionais:'',tags:[]},a,422);
  assert.equal((await conta({acao:'trocar',loja:'1',destino:'2'},a)).status,200);
  await chamar('listar',{},a,404);
  await chamar('entrar',dados,a,404);
  await chamar('fin_listar',{},a,404);
  assert.deepEqual((await chamar('listar',{},{...a,'x-rp-loja':'2'})).veiculos,[]);
  await conta({acao:'sair'},a);
  await chamar('importar',{},a,401);
});
