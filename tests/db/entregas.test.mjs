import assert from 'node:assert/strict';
import test from 'node:test';
import { consultar, preparar, id } from '../apoio/base.mjs';
import { consumirLote } from '../../packages/integrations/entregas.ts';

const destino='parceiro.teste';
const dados={origem:'evento-sintetico'};
const vazio={reservadas:0,confirmadas:0,falhas:0,reconciliadas:0};
const sucesso={...vazio,reservadas:1,confirmadas:1};
const falha={...vazio,reservadas:1,falhas:1};

test('F0-H03 · retomada do consumidor com persistência, RLS e parceiro simulado',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  const executar=consultar(db,{},'service_role');
  const cliente={async query(sql,params){return {rows:await executar(sql,params)}}};
  const enviarEvento=async(revenda,numero)=>{
    const [linha]=await executar('select app_private.enfileirar($1,$2,$3,$4) as id',
      [revenda,id(numero),destino,JSON.stringify(dados)]);
    return linha.id;
  };
  // Somente o teste mexe no prazo. Consumidor e produtor usam as funções privadas.
  const disponibilizar=(revenda,entrega)=>db.query(
    "update app_private.entregas set disponivel_em=now()-interval '1 second' where revenda_id=$1 and id=$2",
    [revenda,entrega]);
  async function historico(revenda,entrega){
    const {rows}=await db.query(
      'select resultado from app_private.tentativas where revenda_id=$1 and entrega_id=$2 order by numero',
      [revenda,entrega]);
    return rows.map(r=>r.resultado);
  }

  await t.test('INF-07 · aceite interrompido em A, entrega independente em B e reconciliação sem duplicidade',async()=>{
    // PGlite serializa o SQL. A prova de concorrência em conexões distintas é separada.
    const [a,repetido,b]=await Promise.all([enviarEvento('1',201),enviarEvento('1',201),enviarEvento('2',201)]);
    assert.equal(a,repetido);
    assert.notEqual(a,b);
    const envios=[],consultas=[];
    const parceiro={
      async enviar({revenda,id,destino,dados}){envios.push({revenda,id,destino,dados})},
      async consultar(revenda,id){
        consultas.push({revenda,id});
        return envios.some(e=>e.revenda===revenda&&e.id===id);
      }
    };
    const [reserva]=await executar('select * from app_private.reservar($1,$2)',['1',10]);
    assert.equal(reserva.entrega_id,a);
    await parceiro.enviar({revenda:'1',id:a,destino:reserva.destino,dados:reserva.dados});
    // O processo para sem gravar o aceite. A reserva ainda não venceu.
    assert.deepEqual(await consumirLote(cliente,parceiro,'1',10),vazio);
    assert.deepEqual(await consumirLote(cliente,parceiro,'2',10),sucesso);
    await disponibilizar('1',a);
    assert.deepEqual(await consumirLote(cliente,parceiro,'1',10),{...sucesso,reconciliadas:1});
    assert.deepEqual(consultas,[{revenda:'1',id:a}]);
    assert.deepEqual(envios,[{revenda:'1',id:a,destino,dados},{revenda:'2',id:b,destino,dados}]);
    assert.deepEqual(await historico('1',a),['expirada','confirmada']);
    assert.deepEqual(await historico('2',b),['confirmada']);
    assert.deepEqual(await consumirLote(cliente,parceiro,'1',10),vazio);
    assert.deepEqual(await consumirLote(cliente,parceiro,'2',10),vazio);
    assert.equal(envios.length,2);
  });

  await t.test('INF-07 · falha de um envio não bloqueia o seguinte e reenvio exige consulta',async()=>{
    const a=await enviarEvento('1',202);
    const b=await enviarEvento('1',203);
    await disponibilizar('1',a);
    const passos=[];
    const parceiro={
      async enviar({id}){
        passos.push(['enviar',id]);
        if(id===a && passos.length===1)throw new Error('Parceiro temporariamente indisponível');
      },
      async consultar(revenda,id){passos.push(['consultar',revenda,id]);return false}
    };
    assert.deepEqual(await consumirLote(cliente,parceiro,'1',1),falha);
    assert.deepEqual(await historico('1',b),[]);
    assert.deepEqual(await consumirLote(cliente,parceiro,'1',10),sucesso);
    assert.deepEqual(await consumirLote(cliente,parceiro,'1',10),vazio);
    await disponibilizar('1',a);
    const retomada=await consumirLote(cliente,parceiro,'1',10);
    assert.equal(retomada.confirmadas,1);
    assert.equal(retomada.falhas,0);
    assert.deepEqual(passos,[['enviar',a],['enviar',b],['consultar','1',a],['enviar',a]]);
    assert.deepEqual(await historico('1',a),['falha','confirmada']);
    assert.deepEqual(await historico('1',b),['confirmada']);
  });

  await t.test('INF-07 · aceite incerto e consulta indisponível não disparam novo envio',async()=>{
    const a=await enviarEvento('2',204);
    let envios=0,consultas=0;
    const parceiro={
      async enviar(){envios++;throw new Error('Resposta perdida após o aceite')},
      async consultar(){
        if(++consultas===1)throw new Error('Consulta indisponível');
        return true;
      }
    };
    assert.deepEqual(await consumirLote(cliente,parceiro,'2',10),falha);
    await disponibilizar('2',a);
    const incerto=await consumirLote(cliente,parceiro,'2',10);
    assert.equal(incerto.falhas,1);
    assert.equal(incerto.confirmadas,0);
    await disponibilizar('2',a);
    assert.deepEqual(await consumirLote(cliente,parceiro,'2',10),{...sucesso,reconciliadas:1});
    assert.equal(envios,1);
    assert.equal(consultas,2);
    assert.deepEqual(await historico('2',a),['falha','falha','confirmada']);
  });

  await t.test('INF-07 · a reserva expirada durante o envio não conta como confirmação',async()=>{
    const a=await enviarEvento('1',205);
    let envios=0;
    const parceiro={
      async enviar(){envios++;await disponibilizar('1',a)},
      async consultar(revenda,id){return revenda==='1' && id===a}
    };
    const primeira=await consumirLote(cliente,parceiro,'1',10);
    assert.equal(primeira.confirmadas,0);
    assert.deepEqual(await consumirLote(cliente,parceiro,'1',10),{...sucesso,reconciliadas:1});
    assert.equal(envios,1);
    assert.deepEqual(await historico('1',a),['expirada','confirmada']);
  });
});
