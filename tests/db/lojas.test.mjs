import test from 'node:test';
import assert from 'node:assert/strict';
import { autenticar, consultar, preparar } from '../apoio/base.mjs';
import { prepararLojas } from '../apoio/lojas.mjs';

const rpc='select public.rp_conta($1,$2::jsonb) as painel';
async function entrar(db,n) {
  const q=consultar(db,await autenticar(db,n));
  await q('select public.rp_entrar_conta()');
  return async (acao='painel',dados={})=>(await q(rpc,[acao,JSON.stringify(dados)]))[0].painel;
}
const negado={code:'PT403'}, ausente={code:'PT404'}, invalido={code:'PT422'}, conflito={code:'PT409'};
const campo=detail=>({...invalido,detail});
const vendedor=p=>p.equipe.find(m=>m.email==='vendedor@example.invalid');

test('F1-H02 e H03 · equipe, preço e unidade no banco isolado',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  await prepararLojas(db);
  const g=await entrar(db,4), v=await entrar(db,3), x=await entrar(db,2);
  const matriz=await g(), filial=await x(), id=vendedor(matriz).id;
  assert.equal(matriz.loja,'1');
  assert.deepEqual(matriz.lojas.map(l=>l.nome),['Matriz','Filial']);
  assert.equal(filial.loja,'2');
  assert.equal(matriz.cota,2);
  assert.equal(matriz.equipe.length,3);
  assert.equal(matriz.veiculo.compra,4850000);
  assert.notEqual(filial.veiculo.compra,matriz.veiculo.compra);

  await t.test('QA-ADM-01 · perfis da matriz e da filial e permissões de gestor',async()=>{
    const recuperacao=await entrar(db,5);
    assert.deepEqual(await recuperacao(),filial);
    for(const p of [matriz,filial]){
      assert.equal(p.gestor,true);
      assert.deepEqual(p.permissoes,['viewValorCompra','viewLucroVeiculo','viewResumoFinanceiroVeiculo',
        'exportarListaVeiculos','viewCustosVeiculo','viewLeadsOutrosResponsaveis','accessConversaOutrosResponsaveis']);
      for(const m of p.equipe.filter(m=>m.perfil==='Revenda'))assert.deepEqual(m.permissoes,p.permissoes);
    }
    assert.deepEqual(filial.lojas,[{id:'2',nome:'Filial'}]);
    assert.deepEqual((await v()).lojas,[{id:'1',nome:'Matriz'}]);
    assert.deepEqual((await v()).permissoes,['exportarListaVeiculos']);
  });

  await t.test('RP-005 · sem sessão, sem privilégios diretos e sem acesso cruzado',async()=>{
    for(const role of ['anon','service_role','authenticated']){
      const q=consultar(db,{},role);
      await assert.rejects(q(rpc,['painel','{}']),{code:role==='authenticated'?'PT401':'42501'});
      for(const tabela of ['equipe','veiculo_conta','carteira','historico_carteira','alertas','leituras']){
        await assert.rejects(q('select * from app_private.'+tabela),{code:'42501'});
      }
      await assert.rejects(q("select app_private.gerir_equipe(1,3,'reativar','{}')"),{code:'42501'});
      await assert.rejects(q('select app_private.painel_conta(1,4,true)'),{code:'42501'});
    }
    for(const acao of ['painel','trocar','convidar','permissoes','suspender','reativar','salvar','ler','exportar']){
      await assert.rejects(v(acao,{loja:'2'}),ausente);
    }
    for(const acao of ['convidar','permissoes','suspender','reativar','salvar']){
      await assert.rejects(v(acao,{loja:'1',gestor:true,perfil:'Revenda'}),negado);
    }
    await assert.rejects(g('ler',{}),ausente);
    await assert.rejects(g('painel',{loja:null}),ausente);
    await assert.rejects(g('painel',{loja:1}),ausente);
    const convite={loja:'1',nome:'Pessoa',email:'nova@example.invalid',perfil:'Vendedor'};
    await assert.rejects(g('convidar',{...convite,nome:' '}),campo('nome'));
    await assert.rejects(g('convidar',{...convite,email:'sem dominio'}),campo('email'));
    await assert.rejects(g('convidar',{...convite,perfil:'Revenda'}),campo('perfil'));
    await assert.rejects(g('inexistente',{loja:'1'}),campo('acao'));
    await assert.rejects(g('permissoes',{loja:'1',id:matriz.equipe.find(m=>m.perfil==='Revenda').id,
      permissoes:[]}),negado);
    await assert.rejects(g('permissoes',{loja:'1',id:filial.equipe[0].id,permissoes:[]}),ausente);
    await db.exec("insert into app_private.revendas(nome_conta) values ('Terceira loja')");
    await assert.rejects(g('trocar',{loja:'1',destino:'3'}),ausente);
    await assert.rejects(v('trocar',{loja:'1',destino:'2'}),ausente);
    await assert.rejects(x('trocar',{loja:'2',destino:'1'}),ausente);
  });

  await t.test('RP-004 e RP-068 · revalidar direitos por ação e omitir preço na origem',async()=>{
    const definir=permissoes=>g('permissoes',{loja:'1',id,permissoes});
    const exportar=()=>v('exportar',{loja:'1',permissoes:['viewValorCompra']});
    const mascarado=async()=>{
      const p=await exportar();
      assert.deepEqual(p.exportacao,[{modelo:matriz.veiculo.modelo}]);
      assert.deepEqual(p.veiculo,p.exportacao[0]);
      assert.doesNotMatch(JSON.stringify(p),/4850000|"compra"|"equipe"|"cota"|"horarios"/);
    };
    await mascarado();
    await definir(['exportarListaVeiculos','viewValorCompra']);
    assert.equal((await exportar()).exportacao[0].compra,4850000);
    await definir(['exportarListaVeiculos','viewLeadsOutrosResponsaveis']);
    await mascarado();
    await assert.rejects(definir(['plataforma']),campo('permissoes'));
    await assert.rejects(definir(['viewValorCompra',null]),invalido);
    await assert.rejects(definir(['viewValorCompra','viewValorCompra']),invalido);
    await mascarado();
    await definir([]);
    await assert.rejects(exportar(),negado);
    assert.deepEqual((await v()).permissoes,[]);
  });

  await t.test('RP-046 · entrega única e leitura individual entre sessões',async()=>{
    const outra=await entrar(db,4);
    assert.equal(matriz.alertas.length,1);
    assert.equal(matriz.alertas[0].lido,false);
    await g('ler',{loja:'1'});
    await g('ler',{loja:'1'});
    assert.equal((await outra()).alertas[0].lido,true);
    assert.equal((await v()).alertas[0].lido,false);
    assert.equal((await x()).alertas[0].lido,false);
  });

  await t.test('RP-007 · horários por dia e troca sem dados residuais',async()=>{
    const dia={abre:'09:00',fecha:'18:00'};
    const horarios=[dia,dia,null,null,null,null,null];
    const salvar=horarios=>g('salvar',{loja:'1',nome:'Matriz Norte',horarios});
    await assert.rejects(salvar([dia]),campo('horarios'));
    await assert.rejects(salvar([{...dia,fecha:'07:00'},...horarios.slice(1)]),invalido);
    await assert.rejects(salvar([{...dia,abre:'24:00'},...horarios.slice(1)]),invalido);
    await assert.rejects(salvar([{...dia,extra:true},...horarios.slice(1)]),invalido);
    assert.deepEqual((await g()).horarios,matriz.horarios);
    assert.deepEqual((await salvar(horarios)).horarios,horarios);
    const independente=await entrar(db,4);
    const destino=await g('trocar',{loja:'1',destino:'2'});
    assert.equal((await independente()).loja,'1');
    assert.equal(destino.loja,'2');
    assert.deepEqual(destino.veiculo,filial.veiculo);
    assert.deepEqual(destino.horarios,filial.horarios);
    assert.deepEqual(destino.alertas,filial.alertas);
    assert.deepEqual(destino.equipe,filial.equipe);
    await assert.rejects(g('ler',{loja:'1'}),ausente);
    const volta=await g('trocar',{loja:'2',destino:'1'});
    assert.equal(volta.nome,'Matriz Norte');
    assert.deepEqual(volta.horarios,horarios);
  });

  await t.test('RP-006 · cota, reatribuição única, suspensão e nova autenticação',async()=>{
    const convidar=email=>g('convidar',{loja:'1',nome:'Pessoa fictícia',email,perfil:'Vendedor'});
    const outra=await entrar(db,3);
    await assert.rejects(convidar('VENDEDOR@example.invalid'),conflito);
    const convite=await convidar('novo@example.invalid');
    assert.equal(convite.equipe.filter(m=>m.status==='Pendente').length,1);
    await assert.rejects(convidar('NOVO@example.invalid'),conflito);
    await assert.rejects(convidar('terceiro@example.invalid'),conflito);
    const suspender=substituto=>g('suspender',{loja:'1',id,substituto});
    const sucessor=matriz.equipe.find(m=>m.email==='gestor@example.invalid').id;
    await assert.rejects(suspender(filial.equipe[0].id),ausente);
    await assert.rejects(suspender(id),ausente);
    await assert.rejects(suspender(convite.equipe.find(m=>m.status==='Pendente').id),ausente);
    assert.equal((await v()).loja,'1');
    assert.equal(vendedor(await suspender(sucessor)).status,'Suspenso');
    await assert.rejects(suspender(sucessor),conflito);
    await assert.rejects(v(),{code:'PT401'});
    const consulta=await db.query(`select c.tipo from app_private.carteira c join app_private.historico_carteira h
      on h.revenda_id=c.revenda_id and h.item_id=c.id and h.novo=c.responsavel
      where c.revenda_id=1 and h.anterior=$1 and h.novo=$2 order by c.tipo`,[id,sucessor]);
    assert.deepEqual(consulta.rows.map(r=>r.tipo),['agendamento','lead','negociacao']);
    const reativar=()=>g('reativar',{loja:'1',id});
    assert.equal(vendedor(await reativar()).status,'Ativo');
    await assert.rejects(v(),{code:'PT401'});
    await assert.rejects(outra(),{code:'PT401'});
    assert.equal((await (await entrar(db,3))()).loja,'1');
    await suspender(sucessor);
    await convidar('terceiro@example.invalid');
    await assert.rejects(reativar(),conflito);
    const antes=await g();
    await prepararLojas(db);
    assert.equal(vendedor(await g()).status,'Suspenso');
    assert.deepEqual(await g(),antes);
  });
});
