import assert from 'node:assert/strict';
import test from 'node:test';
import {simularPortais} from '../../packages/integrations/portais.ts';

const oferta={revenda:'1',destino:'conta-a',id:'evento-1',dados:{acao:'publicar',ciclo:'carro-1',versao:1,preco:6000000}};
const interesse={conta:'conta-a',externo:'pedido-1',ciclo:'carro-1',contato:'interessado-1'};

test('Contrato de portal · repetição, recusa por conta, retirada e atualização atrasada',async()=>{
  const p=simularPortais('1',['conta-a','conta-b']);
  const outra={...oferta,id:'evento-2',destino:'conta-b'};
  p.disponibilidade('conta-b',false);
  await p.enviar(oferta);await p.enviar(oferta);
  await assert.rejects(p.enviar(outra),/indisponível/);
  assert.equal(p.estado('conta-a','carro-1'),'publicado');
  assert.equal(p.estado('conta-b','carro-1'),'ausente');
  p.disponibilidade('conta-b',true);await p.enviar(outra);
  assert.equal(await p.consultar('1',outra.id),true);
  await assert.rejects(p.enviar({...oferta,revenda:'2'}),/loja/);
  await assert.rejects(p.enviar({...oferta,dados:{...oferta.dados,preco:2}}),/divergente/);
  await p.enviar({...oferta,id:'retirada',dados:{acao:'retirar',ciclo:'carro-1',versao:3}});
  await p.enviar({...oferta,id:'atrasado',dados:{...oferta.dados,versao:2}});
  assert.equal(p.estado('conta-a','carro-1'),'retirado');
  assert.equal(p.estado('conta-b','carro-1'),'publicado');
});
test('Contrato de CRM · reentrega e segundo interesse na mesma pessoa não se confundem',async()=>{
  const p=simularPortais('1',['conta-a']);
  await p.enviar(oferta);
  assert.equal(p.receber('1',interesse),'na fila');
  assert.equal(p.receber('1',interesse),'reentrega');
  assert.equal(p.receber('1',{...interesse,externo:'pedido-2'}),'na fila');
  assert.throws(()=>p.receber('1',{...interesse,contato:'outro'}),/divergente/);
  assert.throws(()=>p.receber('2',interesse),/loja/);
  assert.throws(()=>p.receber('1',{...interesse,conta:'conta-b'}),/loja/);
  assert.equal(p.pendentes(),2);
});
