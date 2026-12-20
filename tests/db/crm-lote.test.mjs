import test from 'node:test';
import assert from 'node:assert/strict';
import {autenticar,consultar,preparar,id} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {previaLote,regrasIniciais} from '../../apps/painel/lib/crm-lotes.ts';

const negado={code:'PT403'},ausente={code:'PT404'},invalido={code:'PT422'},conflito={code:'PT409'};
const filtros={quadro:'Vendas',status:'Todos'};
const transferir={tipo:'Transferir',quadro:'Prospecção',responsavel:'4',pendente:false};

test('F5-H04 · seleção, execução, reversão, resgate e prospecção',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const g=consultar(db,await autenticar(db,4)),b=consultar(db,await autenticar(db,2)),
    v=consultar(db,await autenticar(db,3));
  for(const q of [g,b,v])await q('select public.rp_entrar_conta()');
  const api=async(acao='listar',d={},q=g,loja='1')=>(await q('select public.rp_crm($1,$2,$3::jsonb) as p',
    [loja,acao,JSON.stringify(d)]))[0].p;
  const lote=(p,n)=>p.lotes.find(x=>x.id===id(n));
  const confirmar=(p,n,qtd,destino=transferir)=>({id:id(n),filtros,destino,
    itens:previaLote(p.leads,filtros,destino).itens.slice(0,qtd)});
  const dados={nome:'Cliente de controle',telefone:'11988220000',email:'',origem:'Manual',veiculo:'Teste',
    tags:[],notas:[],mensagem:'',placa:''};
  await db.query("insert into app_private.crm_leads(revenda_id,responsavel,status,dados) "+
    "select 1,3,case when n=102 then 'Sucesso' when n%2=0 then 'Em atendimento' else 'Pendente' end,"+
    "$1::jsonb||jsonb_build_object('nome','Teste '||n,'telefone','11900'||lpad(n::text,6,'0')) from generate_series(1,102) n",
    [JSON.stringify(dados)]);
  const p=await api();
  await t.test('RP-019 · 99, 100 e 101 elegíveis com um finalizado, sem alterar a lista',async()=>{
    for(const n of [99,100,101]){
      const lista=p.leads.filter(l=>l.status!=='Sucesso').slice(0,n).concat(p.leads.find(l=>l.status==='Sucesso'));
      const a=previaLote(lista,filtros,transferir);
      assert.equal(a.filtrados,n+1);
      assert.equal(a.elegiveis,n);
      assert.equal(a.itens.length,Math.min(n,100));
      assert.deepEqual(a.itens,previaLote([...lista].reverse(),filtros,transferir).itens);
    }
    assert.equal(p.lotes.length,0);
    const d=confirmar(p,201,50);
    for(const acao of ['lote','processarLote','reverter','configurarAutomacao','executarAutomacao']){
      await assert.rejects(api(acao,d,v),negado);
      await assert.rejects(api(acao,d,g,'2'),ausente);
    }
    await assert.rejects(g('select * from app_private.crm_lotes_execucao'),{code:'42501'});
    await assert.rejects(g("select app_private.crm_lote(1,4,'lote','{}')"),{code:'42501'});
    await assert.rejects(api('lote',{...d,itens:p.leads.slice(0,101)}),invalido);
    await assert.rejects(api('lote',{...d,itens:[d.itens[0],d.itens[0]]}),invalido);
    await assert.rejects(api('lote',{...d,destino:{...transferir,responsavel:'2'}}),ausente);
    await assert.rejects(api('lote',d,b,'2'),ausente);
    const x=p.leads.find(l=>l.status==='Pendente');
    const status={tipo:'Status',status:'Descartado',motivo:'Duplicado'};
    assert.equal(previaLote([{...x,aceite:'pendente'}],filtros,status).itens.length,0);
    await db.query("update app_private.crm_leads set dados=dados||'{\"aceite\":\"pendente\"}' where revenda_id=1 and id=$1",[x.id]);
    await assert.rejects(api('lote',{...d,destino:status,itens:[{id:x.id,versao:x.versao}]}),conflito);
    await db.query("update app_private.crm_leads set dados=dados-'aceite' where revenda_id=1 and id=$1",[x.id]);
  });
  await t.test('RP-019 · confirmar e repetir sem efeito, reverter 50 e depois 49 com um conflito',async()=>{
    for(const n of [201,202]){
      const antes=await api();
      const d=confirmar(antes,n,50);
      const fila=await api('lote',d);
      assert.equal(lote(fila,n).estado,'Pendente');
      assert.equal((await api('lote',d)).lotes.length,fila.lotes.length);
      await assert.rejects(api('lote',{...d,itens:d.itens.slice(1)}),conflito);
      await assert.rejects(api('processarLote',{id:d.id},b,'2'),ausente);
      const feito=await api('processarLote',{id:d.id});
      assert.equal(lote(feito,n).processados,50);
      assert.deepEqual((await api('processarLote',{id:d.id})).leads,feito.leads);
      for(const {id:chave} of d.itens){
        const l=feito.leads.find(l=>l.id===chave);
        assert.equal(l.responsavel,'4');
        assert.equal(l.quadro,'Prospecção');
        assert.equal(l.status,antes.leads.find(x=>x.id===chave).status);
      }
      if(n===202)await db.query("update app_private.crm_leads set versao=versao+1,quadro='Resgate' "+
        'where revenda_id=1 and id=$1',[d.itens[0].id]);
      const revertido=await api('reverter',{id:d.id});
      const resultado=lote(revertido,n);
      assert.equal(resultado.revertidos,n===201?50:49);
      assert.equal(resultado.conflitos.length,n===201?0:1);
      assert.deepEqual((await api('reverter',{id:d.id})).leads,revertido.leads);
      for(const {id:chave} of d.itens){
        const l=revertido.leads.find(l=>l.id===chave);
        if(n===202&&chave===d.itens[0].id){assert.equal(l.quadro,'Resgate');continue}
        assert.equal(l.responsavel,'3');
        assert.equal(l.quadro,'Vendas');
        assert.equal(l.status,antes.leads.find(x=>x.id===chave).status);
      }
      assert.doesNotMatch(JSON.stringify(revertido.lotes),/11900|Cliente de controle|historico/);
    }
  });
  await t.test('revalidar o congelamento, preservar versão divergente e arquivar sem apagar o resultado',async()=>{
    const inicio=await api();
    const d=confirmar(inicio,203,100,{...transferir,pendente:true,responsavel:null});
    await api('lote',d);
    await db.query('update app_private.crm_leads set versao=versao+1 where revenda_id=1 and id=$1',[d.itens[0].id]);
    const depois=await api('processarLote',{id:d.id});
    assert.equal(lote(depois,203).processados,99);
    assert.equal(lote(depois,203).conflitos.length,1);
    assert.equal(depois.leads.filter(l=>l.quadro==='Prospecção'&&l.status==='Pendente'&&l.responsavel===null).length,99);
    const fim=depois.leads.find(l=>l.status==='Sucesso');
    const item={id:fim.id,versao:fim.versao};
    const pacote={id:id(204),filtros,itens:[item],destino:{tipo:'Status',status:'Arquivado'}};
    await assert.rejects(api('lote',{...pacote,destino:{tipo:'Status',status:'Descartado',motivo:'Duplicado'}}),conflito);
    await api('lote',pacote);
    const arquivado=await api('processarLote',{id:pacote.id});
    assert.equal(arquivado.leads.find(x=>x.id===fim.id).status,'Arquivado');
    assert.equal((await api('reverter',{id:pacote.id})).leads.find(x=>x.id===fim.id).status,'Sucesso');
  });
  await t.test('RP-020/022 · resgate, datas de prospecção, atraso e simulação de pós-venda',async()=>{
    const cliente=(await g("select public.rp_pessoas('1','salvar',$1::jsonb) as p",
      [JSON.stringify({tipo:'PF',nome:'Cliente controle',documento:'97000001410',nascimento:'1996-04-07',detalhes:{}})]))[0].p.pessoas[0];
    const adicionar=async(status,extras)=>(await db.query('insert into app_private.crm_leads(revenda_id,status,dados,atualizado) '+
      "values(1,$1,$2,'2026-04-07T09:00:00-03:00') returning id",[status,JSON.stringify({...dados,...extras})])).rows[0].id;
    const perdido=await adicionar('Insucesso',{motivo:'Desistiu',finalizado:'2027-04-04T09:00:00-03:00'});
    await adicionar('Insucesso',{motivo:'Outro',finalizado:'2027-04-04T09:00:00-03:00'});
    await adicionar('Sucesso',{cliente:cliente.id,finalizado:'2026-04-07T09:00:00-03:00',propostas:[{forma:'Financiado'}]});
    await adicionar('Agendado',{agenda:{quando:'2027-04-04T10:00:00-03:00'}});
    await adicionar('Agendado',{agenda:{quando:'2027-04-04T10:00:00-03:00',encerrada:true}});
    const regras={...regrasIniciais,resgate:true,dias:3,atraso:3,motivos:['Desistiu'],aniversario:true,
      compra:true,financiamento:true,prospeccao:true,meses:1,posVenda:true,aceite:true};
    for(const ajuste of [{meses:0},{meses:13},{aceite:false},{motivos:['Inexistente']},{dias:1.1}])
      await assert.rejects(api('configurarAutomacao',{regras:{...regras,...ajuste}}),invalido);
    await api('configurarAutomacao',{regras});
    const agendar=dia=>db.query('select app_private.crm_automatizar(1,4,$1::timestamptz)',[dia+'T11:00:00-03:00']);
    const gerados=async()=>(await api()).leads.filter(l=>l.automatico);
    await agendar('2027-04-06');
    assert.equal((await gerados()).length,0);
    await agendar('2027-04-07');await agendar('2027-04-07');
    await db.transaction(async tx=>{
      await tx.exec("set local time zone 'Asia/Tokyo'");
      await tx.query("select app_private.crm_automatizar(1,4,'2027-04-07T11:00:00-03:00')");
    });
    const leads=await gerados();
    assert.equal(leads.filter(l=>l.quadro==='Prospecção').length,3);
    assert.equal(leads.filter(l=>l.quadro==='Resgate').length,2);
    assert.equal(leads.filter(l=>l.resgate_de===perdido&&l.status==='Pendente').length,1);
    assert.equal((await api()).leads.find(l=>l.id===perdido).status,'Insucesso');
    await agendar('2027-05-04');
    assert.equal((await gerados()).length,6);
    await agendar('2028-04-07');
    assert.equal((await gerados()).length,9);
    assert.equal((await api('listar',{},b,'2')).leads.length,0);
    assert.equal((await db.query("select count(*)::int as n from app_private.crm_disparos where gatilho='Pós-venda'")).rows[0].n,1);
    await api('executarAutomacao');
    await assert.rejects(g('select app_private.crm_automatizar(1,4,now())'),{code:'42501'});
  });
  await t.test('situações em lote aplicam as regras da ficha e da agenda',async()=>{
    const atual=async chave=>(await api()).leads.find(l=>l.id===chave);
    const captado=await api('captar',{nome:'Contato do lote',telefone:'11900012000',origem:'Manual',email:'',
      veiculo:'Exemplo',chave:id(320),responsavel:'3'});
    const l=captado.leads.find(x=>x.nome==='Contato do lote');
    const pacote=(n,lead,destino)=>({id:id(n),filtros,itens:[{id:lead.id,versao:lead.versao}],destino:{tipo:'Status',...destino}});
    const aplicar=async d=>{await api('lote',d);await api('processarLote',{id:d.id});return atual(l.id)};
    await assert.rejects(api('lote',pacote(321,l,{status:'Insucesso'})),invalido);
    const perda=await aplicar(pacote(321,l,{status:'Insucesso',motivo:'Desistiu'}));
    assert.equal(perda.motivo,'Desistiu');
    assert.ok(perda.finalizado);
    await api('reverter',{id:id(321)});
    const inicial=await atual(l.id);
    assert.equal(inicial.motivo,undefined);
    assert.equal(inicial.status,'Pendente');
    const atendido=await aplicar(pacote(322,inicial,{status:'Em atendimento'}));
    await api('configurarAgenda',{negociacaoObrigatoria:true,motivos:[]});
    const sucesso={status:'Sucesso',vendedor:'3'};
    await assert.rejects(api('lote',pacote(323,atendido,sucesso)),invalido);
    const ganho=await aplicar(pacote(323,atendido,{...sucesso,tipoNegociacao:'Venda'}));
    assert.equal(ganho.status,'Sucesso');
    assert.equal(ganho.negociacao,'SIM-'+l.id);
    await api('reverter',{id:id(323)});
    assert.equal((await atual(l.id)).negociacao,undefined);
  });
  await t.test('revalidar gestor e destino ao retomar o processamento',async()=>{
    const d=confirmar(await api(),324,1);
    await api('lote',d);
    await db.exec('update app_private.usuario_revenda set gerencia_custos=false where revenda_id=1 and usuario_id=4');
    await assert.rejects(api('processarLote',{id:d.id}),negado);
    await db.exec('update app_private.usuario_revenda set gerencia_custos=true where revenda_id=1 and usuario_id=4');
    const r=await api('processarLote',{id:d.id});
    assert.equal(lote(r,324).processados,1);
    const habilitado=ativo=>db.query('update app_private.usuario_revenda set ativo=$1 where revenda_id=1 and usuario_id=3',[ativo]);
    const pacote=confirmar(r,325,1,{...transferir,responsavel:'3'});
    await api('lote',pacote);
    await habilitado(false);
    await assert.rejects(api('processarLote',{id:pacote.id}),ausente);
    assert.equal(lote(await api(),325).estado,'Pendente');
    await habilitado(true);
    assert.equal(lote(await api('processarLote',{id:pacote.id}),325).processados,1);
    const vendedor=await api('listar',{},v);
    assert.deepEqual(vendedor.lotes,[]);
    assert.equal(vendedor.config.automacao,undefined);
  });
});
