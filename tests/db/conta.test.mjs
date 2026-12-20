import test from 'node:test';
import assert from 'node:assert/strict';
import {autenticar, consultar, preparar, id} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';

test('F1-H01 · sessão própria, revogação e segundo fator na fronteira SQL',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const abrir='select public.rp_entrar_conta() as loja';
  const listar='select public.rp_sessoes() as lista';
  const revogar='select public.rp_revogar($1) as total';
  const [a,b,c]=await Promise.all([autenticar(db,4),autenticar(db,4),autenticar(db,3)]);
  const g=consultar(db,a), outra=consultar(db,b), v=consultar(db,c);
  for(const papel of ['anon','service_role'])for(const sql of [abrir,listar,'select public.rp_revogar(null)']){
    await assert.rejects(consultar(db,a,papel)(sql),{code:'42501'});
  }
  await assert.rejects(consultar(db,{...a,sub:c.sub})(abrir),{code:'PT403'});
  for(const q of [g,outra,v])assert.equal((await q(abrir))[0].loja,'1');
  const lista=(await g(listar))[0].lista;
  assert.equal(lista.length,2);
  assert.equal(lista.filter(s=>s.atual).length,1);
  assert.ok(!JSON.stringify(lista).includes(c.session_id));
  await assert.rejects(v(revogar,[b.session_id]),{code:'PT404'});
  await assert.rejects(g(revogar,[null]),{code:'PT403'});
  assert.equal((await g(revogar,[b.session_id]))[0].total,1);
  await assert.rejects(outra(listar),{code:'PT401'});
  await assert.rejects(outra(abrir),{code:'PT401'});
  assert.equal((await g(listar))[0].lista.length,1);
  await db.query("insert into auth.mfa_factors(user_id,status) values ($1,'verified')",[id(4)]);
  await assert.rejects(g(listar),{code:'PT401'});
  await assert.rejects(consultar(db,await autenticar(db,4))(abrir),{code:'PT403'});
  const forte=consultar(db,{...a,aal:'aal2',amr:[{method:'password',timestamp:Math.floor(Date.now()/1000)}]});
  assert.equal((await forte(listar))[0].lista.length,1);
  await assert.rejects(forte(revogar,[null]),{code:'PT403'});
  const todas='select app_private.encerrar_todas() as total';
  await assert.rejects(forte(todas),{code:'42501'});
  assert.equal((await consultar(db,{...a,aal:'aal2'},'service_role')(todas))[0].total,1);
  await assert.rejects(forte(listar),{code:'PT401'});
  assert.equal((await v(listar))[0].lista.length,1);
  const usuario=await autenticar(db,1);
  await db.query("insert into auth.mfa_factors(user_id,status) values ($1,'verified')",[id(1)]);
  for(const sql of [abrir,'select public.rp_abrir_sessao()']){
    await assert.rejects(consultar(db,usuario)(sql),{code:'PT403'});
  }
  assert.equal((await db.query('select from app_private.sessoes where id=$1',[usuario.session_id])).rows.length,0);
  await db.query('delete from app_private.equipe where usuario_id=4 and revenda_id=1');
  const filial=consultar(db,{...await autenticar(db,4),aal:'aal2'});
  assert.equal((await filial(abrir))[0].loja,'2');
});
