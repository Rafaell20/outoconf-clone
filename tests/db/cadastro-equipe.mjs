import test from 'node:test';
import assert from 'node:assert/strict';
import {autenticar,consultar,id,preparar} from '../apoio/base.mjs';

const ausente={code:'PT404'},negado={code:'PT403'},conflito={code:'PT409'},semSessao={code:'PT401'};
const abrir='select public.rp_entrar_conta() as loja';
const email=n=>'pessoa'+n+'@example.invalid';
const vendedor=n=>({loja:'1',nome:'Pessoa '+n,email:email(n),perfil:'Vendedor'});
const conta=q=>async(acao='painel',dados={})=>
  (await q('select public.rp_conta($1,$2::jsonb) as p',[acao,JSON.stringify(dados)]))[0].p;
const membro=(p,n)=>p.equipe.find(e=>e.email===email(n));

test('F6-H07 · adesão por identidade confirmada e reserva de gestão ou convite individual',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await db.exec(`
    alter table auth.users add column if not exists email text,
      add column if not exists confirmation_sent_at timestamptz,
      add column if not exists email_confirmed_at timestamptz,
      add column if not exists banned_until timestamptz,
      add column if not exists deleted_at timestamptz,
      add column if not exists is_anonymous boolean default false;
  `);
  const executar=(sql,args=[])=>db.query(sql,args).then(r=>r.rows);
  const usuario=async n=>consultar(db,await autenticar(db,n));
  const entrar=async n=>{
    const q=await usuario(n);
    assert.equal((await q(abrir))[0].loja,'1');
    return q;
  };
  const negar=async n=>assert.rejects((await usuario(n))(abrir),negado);
  const pessoas=async()=>executar(`select e.email,e.perfil,e.usuario_id is not null as vinculado,
      v.acesso_producao,v.gerencia_custos,v.ativo
    from app_private.equipe e left join app_private.usuario_revenda v using(revenda_id,usuario_id)
    where e.revenda_id=1 order by e.email`);
  const semUsuario=async n=>assert.deepEqual(await executar('select 1 from app_private.usuarios where auth_id=$1',[id(n)]),[]);
  const verificarAuth=async n=>{
    for(const alteracao of ['confirmation_sent_at=null','email_confirmed_at=null',
      "banned_until=now()+interval '1 hour'",'deleted_at=now()','is_anonymous=true']){
      await executar('update auth.users set '+alteracao+' where id=$1',[id(n)]);
      await negar(n);
      await semUsuario(n);
      await executar(`update auth.users set confirmation_sent_at=now()-interval '1 minute',
        email_confirmed_at=now(),banned_until=null,deleted_at=null,is_anonymous=false where id=$1`,[id(n)]);
    }
  };
  assert.deepEqual(await executar('select cadastro_equipe from app_private.revendas order by id'),
    [{cadastro_equipe:false},{cadastro_equipe:false}]);
  await assert.rejects(executar('update app_private.revendas set cadastro_equipe=true where id=2'),{code:'23514'});
  // A conta antiga na Filial é confirmada, sem o registro de envio exigido para a adesão da Matriz.
  await executar('update auth.users set email=$1,email_confirmed_at=now() where id=$2',[email(2),id(2)]);
  await executar("update app_private.revendas set nome_conta='Filial' where id=2");
  await executar(`insert into app_private.equipe(revenda_id,usuario_id,nome,email,perfil)
    values (2,2,'Gestão da filial',$1,'Revenda')`,[email(2)]);
  const filial=await usuario(2);
  assert.equal((await filial(abrir))[0].loja,'2');
  await db.exec(`update app_private.revendas set nome_conta='RP Motors',producao_restrita=true,
    cadastro_equipe=true,cota_vendedores=2 where id=1`);
  for(const n of [11,12,13,14,15,16,17]){
    await executar("insert into auth.users(id,email,confirmation_sent_at,email_confirmed_at) values ($1,$2,now()-interval '1 minute',now())",
      [id(n),[11,13].includes(n)?email(n).toUpperCase():email(n)]);
  }
  for(const n of [11,12])await executar(`insert into app_private.gestores_iniciais(revenda_id,acesso_producao,nome,email)
    values (1,$1,$2,$3)`,[n-10,'Gestão '+n,email(n)]);
  await t.test('habilitar a Matriz preserva a sessão e os novos logins na Filial sem adesão',async()=>{
    assert.equal((await conta(filial)()).loja,'2');
    const nova=await usuario(2);
    assert.equal((await nova(abrir))[0].loja,'2');
    const p=await conta(nova)();
    assert.equal(p.gestor,true);
    assert.notEqual(p.cadastroEquipe,true);
    assert.deepEqual(p.lojas.map(l=>l.id),['2']);
  });
  await t.test('Auth isolado e dados do cliente não concedem acesso ou leitura das reservas',async()=>{
    for(const papel of ['anon','authenticated','service_role']){
      const q=consultar(db,{},papel);
      await assert.rejects(q('select * from app_private.gestores_iniciais'),{code:'42501'});
      await assert.rejects(q('update app_private.gestores_iniciais set usuario_id=null'),{code:'42501'});
    }
    await negar(16);
    await semUsuario(16);
    const credencial=await autenticar(db,16);
    await assert.rejects(consultar(db,{...credencial,email:email(11),gestor:true})(abrir),negado);
    await verificarAuth(11);
    assert.deepEqual(await pessoas(),[]);
  });

  const g=await entrar(11),gestor=conta(g);
  await t.test('a primeira reserva ativa exatamente uma vez, sem consumir cota de vendedor',async()=>{
    assert.equal((await g(abrir))[0].loja,'1');
    await entrar(11);
    const p=await gestor();
    assert.equal(p.cadastroEquipe,true);
    assert.equal(p.producaoRestrita,true);
    assert.equal(p.gestor,true);
    assert.equal(p.cota,2);
    assert.equal(membro(p,11).nome,'Gestão 11');
    assert.deepEqual(await pessoas(),[{email:email(11),perfil:'Revenda',vinculado:true,
      acesso_producao:1,gerencia_custos:true,ativo:true}]);
    const reserva=await executar(`select r.acesso_producao,u.auth_id from app_private.gestores_iniciais r
      left join app_private.usuarios u on u.id=r.usuario_id order by r.acesso_producao`);
    assert.deepEqual(reserva,[{acesso_producao:1,auth_id:id(11)},{acesso_producao:2,auth_id:null}]);
    await assert.rejects(g('select * from app_private.gestores_iniciais'),{code:'42501'});
    await assert.rejects(gestor('convidar',{...vendedor(12),email:email(12).toUpperCase()}),conflito);
    await assert.rejects(gestor('convidar',{...vendedor(13),perfil:'Revenda'}),{code:'PT422'});
    await assert.rejects(gestor('convidar',{...vendedor(13),loja:'2'}),ausente);
  });

  const segundo=conta(await entrar(12));
  await t.test('convites individuais pendentes ocupam vaga, cancelamento libera sem conceder acesso',async()=>{
    assert.equal((await segundo()).gestor,true);
    let p=await gestor('convidar',{...vendedor(13),email:' '+email(13).toUpperCase()+' ',
      gestor:true,gerencia_custos:true,acesso_producao:1});
    assert.equal(membro(p,13).status,'Pendente');
    assert.equal(membro(p,13).perfil,'Vendedor');
    await assert.rejects(segundo('convidar',vendedor(13)),conflito);
    p=await segundo('convidar',vendedor(14));
    const convite=membro(p,14).id;
    await assert.rejects(gestor('convidar',vendedor(15)),conflito);
    await negar(15);
    await assert.rejects(gestor('cancelarConvite',{loja:'2',id:convite}),ausente);
    p=await gestor('cancelarConvite',{loja:'1',id:convite});
    assert.equal(membro(p,14),undefined);
    await assert.rejects(gestor('cancelarConvite',{loja:'1',id:convite}),ausente);
    await negar(14);
    await semUsuario(14);
    assert.equal(membro(await segundo('convidar',vendedor(15)),15).status,'Pendente');
    await verificarAuth(13);
    assert.equal(membro(await gestor(),13).status,'Pendente');
  });

  const v=await entrar(13),venda=conta(v);
  const ativo=membro(await gestor(),13).id;
  await t.test('adesão do vendedor mantém o perfil restrito e não admite promoção nem cancelamento após ativação',async()=>{
    assert.equal((await v(abrir))[0].loja,'1');
    await entrar(13);
    const p=await venda();
    assert.equal(p.gestor,false);
    assert.equal(p.equipe,undefined);
    assert.equal(p.producaoRestrita,true);
    assert.equal(p.cadastroEquipe,true);
    assert.equal(membro(await gestor(),13).status,'Ativo');
    const registros=await pessoas();
    assert.deepEqual(registros.filter(m=>m.email===email(13)),[{email:email(13),perfil:'Vendedor',
      vinculado:true,acesso_producao:null,gerencia_custos:false,ativo:true}]);
    assert.deepEqual(registros.filter(m=>m.perfil==='Revenda').map(m=>m.acesso_producao),[1,2]);
    await assert.rejects(v("select public.rp_custos_conta('1','listar','{}')"),negado);
    await assert.rejects(v("select public.rp_financeiro_veiculo('1','listar','{}')"),negado);
    await v("select public.rp_estoque('1','listar','{}')");
    await assert.rejects(venda('convidar',{...vendedor(16),gestor:true}),negado);
    await assert.rejects(venda('cancelarConvite',{loja:'1',id:membro(await gestor(),15).id}),negado);
    await assert.rejects(gestor('cancelarConvite',{loja:'1',id:ativo}),e=>['PT403','PT409'].includes(e.code));
    await assert.rejects(gestor('convidar',vendedor(16)),conflito);
    await negar(16);
    await semUsuario(16);
  });

  await t.test('suspensão encerra o acesso, reativação respeita a cota e exige sessão nova',async()=>{
    const dados={loja:'1',id:ativo};
    const p=await gestor('suspender',{...dados,substituto:membro(await gestor(),11).id});
    assert.equal(membro(p,13).status,'Suspenso');
    await assert.rejects(venda(),semSessao);
    await negar(13);
    const novo=membro(await gestor('convidar',vendedor(16)),16);
    await assert.rejects(segundo('reativar',dados),conflito);
    await segundo('cancelarConvite',{loja:'1',id:novo.id});
    assert.equal(membro(await gestor('reativar',dados),13).status,'Ativo');
    await assert.rejects(venda(),semSessao);
    const retomada=conta(await entrar(13));
    assert.equal((await retomada()).gestor,false);
    await negar(16);
  });

  await t.test('mudança de e-mail ou suspensão no Auth recusa o acesso do gestor já conectado',async()=>{
    for(const mudanca of ['email=$2',"banned_until=now()+interval '1 hour'"]){
      const q=await entrar(11);
      assert.equal((await conta(q)()).loja,'1');
      await executar('update auth.users set '+mudanca+' where id=$1',mudanca==='email=$2'?[id(11),email(50)]:[id(11)]);
      try{
        await assert.rejects(conta(q)(),semSessao);
        await assert.rejects(q("select public.rp_custos_conta('1','listar','{}')"),semSessao);
        await assert.rejects(q("select public.rp_estoque('1','listar','{}')"),semSessao);
        await negar(11);
        assert.equal((await segundo()).gestor,true);
      }finally{
        await executar('update auth.users set email=$2,banned_until=null where id=$1',[id(11),email(11)]);
      }
    }
  });
});
