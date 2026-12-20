import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {consultarPlaca,digitoChassi,placaValida,validarEntrada} from '../../apps/painel/lib/entrada.ts';

const base=()=>({chave:randomUUID(),modalidade:'Compra',canal:'Showroom',zeroKm:false,autopropelido:false,
  serie:'',motor:'',opcionais:'',compra:5000000,venda:6000000,detalhes:{},...consultarPlaca('rpt-1a23')});

test('RP-010 · consulta local, chassi, formatos de placa e catálogo',()=>{
  for(const placa of ['ABC1234','abc-1234','ABC1D23',' abc-1d23 '])assert.ok(placaValida(placa));
  for(const placa of ['ABC','R-PT1A23','ABC12D3','ABC-1A2','0123456',''])assert.ok(!placaValida(placa));
  assert.equal(consultarPlaca('R-PT1A23'),null);
  assert.equal(consultarPlaca('ABC1234'),null);
  assert.equal(digitoChassi('9RPTEST0000000003'),'X');
  const v=base();
  assert.equal(v.chassi,'9RPTEST0600000001');
  assert.equal(validarEntrada(v),null);
  assert.equal(validarEntrada({...v,placa:'ABC1234'}),null);
  assert.match(validarEntrada({...v,placa:'ABC1Z9'}),/placa/i);
  assert.match(validarEntrada({...v,marca:'Trevano'}),/catálogo/i);
  assert.match(validarEntrada({...v,chassi:'9RPTEST0000000001'}),/chassi/i);
  assert.match(validarEntrada({...v,km:0.1}),/quilometragem/i);
  assert.match(validarEntrada({...v,compra:-1}),/valor/i);
  assert.match(validarEntrada({...v,detalhes:{compra:'123'}}),/detalhes/i);
  assert.match(validarEntrada({...v,chave:undefined}),/identificador/i);
});

test('F3-H01 · chassi estável sem placa, caminhão livre e série do autopropelido',()=>{
  const v={...base(),autopropelido:true,placa:'',tipo:'Caminhão',semFipe:true,detalhes:{cabine:'Simples',tracao:'4x2'}};
  assert.match(validarEntrada(v),/série|motor/i);
  assert.equal(validarEntrada({...v,motor:'M-123'}),null);
  assert.match(validarEntrada({...v,serie:'S1',detalhes:{}}),/tração|cabine/i);
  assert.match(validarEntrada({...v,serie:'S1',chassi:''}),/chassi/i);
  assert.equal(validarEntrada({...base(),placa:'',zeroKm:true,km:0}),null);
});

test('F3-H01 · avaliação, cliente, repasse e prazo de consignação independem da importação antiga',()=>{
  const cliente=randomUUID(),v=base();
  const troca={...v,modalidade:'Troca',cliente};
  assert.match(validarEntrada({...v,cliente}),/cliente/i);
  assert.equal(validarEntrada(troca),null);
  assert.match(validarEntrada({...troca,compra:0}),/avaliação/i);
  assert.match(validarEntrada({...troca,cliente:''}),/cliente/i);
  assert.match(validarEntrada({...troca,repasse:100}),/consigna/i);
  const {compra,...outros}=troca;
  const consignado={...outros,modalidade:'Consignação',repasse:7000000,comissao:0,prazo:'2096-02-29'};
  assert.equal(validarEntrada(consignado),null);
  assert.match(validarEntrada({...consignado,compra}),/compra/i);
  for(const prazo of ['2097-02-29','2096-02-30','2096-00-01','2020-12-10','2096-1-2',null])
    assert.match(validarEntrada({...consignado,prazo}),/prazo/i);
  for(const repasse of [0,0.1,-1,'100',100000000000,undefined])
    assert.match(validarEntrada({...consignado,repasse}),/repasse/i);
  for(const comissao of [0.1,-1,'100',100000000000,undefined])
    assert.match(validarEntrada({...consignado,comissao}),/comissão/i);
  assert.match(validarEntrada({...consignado,contrato:'x'.repeat(121)}),/contrato/i);
  assert.equal(validarEntrada({...consignado,contrato:'x'.repeat(120)}),null);
  for(const modalidade of ['Troca','Consignação']){
    assert.match(validarEntrada({...v,modalidade}),/cliente/i);
    assert.equal(validarEntrada({...v,modalidade},'importar'),null);
  }
});
