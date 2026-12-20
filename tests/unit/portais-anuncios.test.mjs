import test from 'node:test';
import assert from 'node:assert/strict';
import {adaptadorPortal,simularRetorno} from '../../packages/integrations/anuncios.ts';
import {portais} from '../../apps/painel/lib/anuncios.ts';
import {resumoOfertas,selecionados} from '../../apps/painel/lib/anuncios-lista.ts';

for(const portal of portais)test('F6 · contrato local de '+portal,async()=>{
  const a=adaptadorPortal(portal,'matriz',['A','B']);
  const dados={conta:'A',id:'1',ciclo:'carro',versao:1,preco:5200000};
  assert.equal(a.autenticar('A',true),true);
  assert.throws(()=>a.autenticar('outra',true));
  assert.throws(()=>a.mapearMarcaModeloVersao('','',''));
  assert.ok(a.mapearMarcaModeloVersao('Auriva','Lume','1.0').includes('Lume'));
  await a.publicar(dados);
  await a.publicar(dados);
  await assert.rejects(a.publicar({...dados,preco:4}));
  assert.equal(a.status('A','carro').estado,'publicado');
  await a.atualizarPreco({...dados,id:'2',versao:2,preco:5400000});
  await a.atualizar({...dados,id:'3',versao:3});
  await a.destacar({...dados,id:'4',versao:4});
  assert.equal(a.status('A','carro').destaque,true);
  const evento={conta:'A',externo:'100',ciclo:'carro',contato:'simulado'};
  assert.equal(a.receberWebhook(evento),'na fila');
  assert.equal(a.receberWebhook(evento),'reentrega');
  a.autenticar('B',false);
  await assert.rejects(a.publicar({...dados,conta:'B',id:'5'}));
  a.autenticar('B',true);
  await a.publicar({...dados,conta:'B',id:'5'});
  assert.equal(a.receberWebhook({...evento,conta:'B'}),'na fila');
  await a.remover({...dados,id:'6',versao:5});
  await a.publicar(dados);
  assert.equal(a.status('A','carro').estado,'retirado');
  assert.throws(()=>a.receberWebhook({...evento,externo:'101'}));
  assert.equal(a.status('B','carro').estado,'publicado');
  assert.match(a.mapearErro('foto'),/foto/i);
});
test('F6 · RP-049 · três anúncios, dois veículos, duas contas. Retornos restritos ao simulador',()=>{
  const oferta=conta=>({estado:'Com erro',conta,ativa:false,pendente:false});
  const resumo=resumoOfertas([{id:'a',ofertas:[oferta('1'),oferta('2')]},{id:'b',ofertas:[oferta('2')]}]);
  assert.equal(resumo.erros,3);
  assert.equal(resumo.veiculos,2);
  assert.equal(resumo.contas,2);
  assert.equal(simularRetorno(undefined),'ok');
  assert.throws(()=>simularRetorno('rede'));
});

test('F6 · contagens e filtros concordam quando uma oferta ativa aguarda atualização',()=>{
  const veiculos=[{id:'a',ofertas:[{conta:'A',estado:'Desatualizado',ativa:true,pendente:true}]}];
  const r=resumoOfertas(veiculos);
  assert.equal(r.publicadas,0);
  assert.equal(r.semAnuncio,0);
  assert.equal(selecionados(veiculos,'','A','Publicado').length,r.publicadas);
  assert.equal(selecionados(veiculos,'','A','Na fila').length,1);
  assert.equal(selecionados(veiculos,'','A','Desatualizado').length,1);
});
