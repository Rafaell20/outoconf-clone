import test from 'node:test';
import assert from 'node:assert/strict';
import {preparar,autenticar,consultar,id} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {dataAgenda,horaAgenda,intervaloAgenda,lembretes,motivosInsucesso} from '../../apps/painel/lib/crm-agenda.ts';

const rpc='select public.rp_crm($1,$2,$3::jsonb) as p';
const invalido={code:'PT422'},ausente={code:'PT404'},conflito={code:'PT409'};
const dadosProposta={tipo:'Troca',forma:'Financiado',veiculo:'Veículo fictício',valor:6000000,
  entrada:1000000,cpf:'00000000191',nascimento:'1995-01-31',parcelas:24};
const agenda={tipo:'Visita',vendedor:'3',quando:'2027-02-01T11:00:00-03:00'};
const atual=(p,lead)=>p.leads.find(l=>l.id===lead.id);
const chave=l=>({id:l.id,versao:l.versao});

test('Calendário de São Paulo · virada de dia, mês e ano',()=>{
  assert.equal(dataAgenda('2027-01-01T01:30:00Z'),'2026-12-31');
  assert.equal(horaAgenda('2027-01-01T03:30:00Z'),'00:30');
  assert.deepEqual(intervaloAgenda('2027-01-03',false),['2027-01-03']);
  assert.deepEqual(intervaloAgenda('2027-01-03',true),[
    '2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02','2027-01-03'
  ]);
});

test('F5-H03 · compromissos, proposta financiada e encerramento por loja',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const g=consultar(db,await autenticar(db,4)),b=consultar(db,await autenticar(db,2)),
    v=consultar(db,await autenticar(db,3));
  for(const q of [g,b,v])await q('select public.rp_entrar_conta()');
  const api=async(acao,d={},q=g,loja='1')=>(await q(rpc,[loja,acao,JSON.stringify(d)]))[0].p;
  const fazer=async(l,acao,d={})=>atual(await api(acao,{...chave(l),...d}),l);
  const captar=async n=>{
    const nome='Atendimento de agenda '+n;
    const p=await api('captar',{nome,chave:id(9700+n),telefone:'1190097000'+n,email:'',
      origem:'Manual',veiculo:'Exemplo de agenda',responsavel:'3'});
    return p.leads.find(l=>l.nome===nome);
  };
  const iniciar=async n=>fazer(await captar(n),'iniciar');
  let l=await iniciar(1);
  const controle=await captar(2);
  const config={negociacaoObrigatoria:true,motivos:['Mudou de cidade']};
  await t.test('Titularidade, vendedor ativo, permissões e configuração',async()=>{
    await assert.rejects(g('select * from app_private.crm_financiamentos'),{code:'42501'});
    await assert.rejects(g("select app_private.crm_agenda(1,4,'visita','{}')"),{code:'42501'});
    await assert.rejects(api('agendar',{...chave(l),agenda},consultar(db,{})),{code:'PT401'});
    await assert.rejects(api('configurarAgenda',config,v),{code:'PT403'});
    await assert.rejects(api('agendar',{...chave(l),agenda},b,'2'),ausente);
    await assert.rejects(api('agendar',{...chave(l),agenda},g,'2'),ausente);
    await assert.rejects(fazer(l,'agendar',{agenda:{...agenda,vendedor:'2'}}),ausente);
    await assert.rejects(fazer(l,'agendar',{agenda:{...agenda,quando:'2027-02-29T18:00:00-03:00'}}),invalido);
    await assert.rejects(fazer(l,'agendar',{agenda:{...agenda,quando:'2027-02-01T18:00:00'}}),invalido);
    await assert.rejects(fazer(l,'agendar',{agenda:{...agenda,tipo:'Outro'}}),invalido);
    await assert.rejects(fazer(l,'agendar',{agenda,versao:l.versao+10}),conflito);
    assert.deepEqual(atual(await api('listar'),l),l);
    await assert.rejects(api('configurarAgenda',{...config,motivos:['Mudou','mudou']}),invalido);
    await assert.rejects(api('configurarAgenda',{...config,motivos:['desistiu']}),invalido);
    const p=await api('configurarAgenda',config);
    assert.equal(p.config.negociacaoObrigatoria,true);
    assert.deepEqual(p.config.motivos,config.motivos);
    const motivos=(await db.query('select app_private.crm_motivos(1) as lista')).rows[0].lista;
    assert.deepEqual(motivos,[...motivosInsucesso,...config.motivos]);
  });
  await t.test('Vendedor só age nas fichas visíveis e nas operações liberadas pelo quadro',async()=>{
    await api('acesso',{usuario:'3',quadro:'Vendas',acoes:['agendar']});
    const proprio=await iniciar(6);
    assert.deepEqual(atual(await api('listar',{},v),proprio).acoes_permitidas,['agendar']);
    await assert.rejects(api('proposta',{...chave(proprio),proposta:dadosProposta},v),{code:'PT403'});
    const agendado=atual(await api('agendar',{...chave(proprio),agenda},v),proprio);
    assert.equal(agendado.agenda.vendedor,'3');
    const outro=await fazer(agendado,'transferir',{responsavel:'4'});
    assert.equal(outro.agenda.vendedor,'4');
    assert.equal(atual(await api('listar',{},v),outro),undefined);
    await assert.rejects(api('agendar',{...chave(outro),agenda},v),ausente);
    await db.exec('update app_private.usuario_revenda set ativo=false where revenda_id=1 and usuario_id=3');
    try{
      await assert.rejects(fazer(l,'agendar',{agenda}),ausente);
      await assert.rejects(fazer(l,'finalizar',{status:'Sucesso',vendedor:'3',tipoNegociacao:'Venda',negociacao:'SIM-'+l.id}),ausente);
      assert.deepEqual(atual(await api('listar'),l),l);
    }finally{
      await db.exec('update app_private.usuario_revenda set ativo=true where revenda_id=1 and usuario_id=3');
    }
  });
  await t.test('Vendedor do evento acompanha o responsável, inclusive em lote e reversão',async()=>{
    const inicial=await iniciar(7);
    await assert.rejects(fazer(inicial,'agendar',{agenda:{...agenda,vendedor:'4'}}),
      {code:'PT422',detail:'vendedorAgenda'});
    assert.deepEqual(atual(await api('listar'),inicial),inicial);
    const fila=await fazer(inicial,'transferir',{responsavel:''});
    assert.equal(fila.responsavel,null);
    const agendado=await fazer(fila,'recontato',{agenda:{...agenda,tipo:'Recontato'}});
    assert.equal(agendado.responsavel,'3');
    assert.equal(atual(await api('listar',{},v),agendado).agenda.vendedor,'3');
    const pedido={id:id(9850),filtros:{quadro:'Vendas',status:'Recontato'},
      destino:{tipo:'Transferir',quadro:'Vendas',responsavel:'4',pendente:false},itens:[chave(agendado)]};
    await api('lote',pedido);
    const movido=atual(await api('processarLote',{id:pedido.id}),agendado);
    assert.equal(movido.responsavel,'4');
    assert.deepEqual(movido.agenda,{...agendado.agenda,vendedor:'4'});
    assert.equal(atual(await api('listar',{},v),movido),undefined);
    const restaurado=atual(await api('reverter',{id:pedido.id}),movido);
    assert.equal(restaurado.responsavel,'3');
    assert.deepEqual(restaurado.agenda,agendado.agenda);
    const semResponsavel=await fazer(restaurado,'transferir',{responsavel:''});
    assert.equal(semResponsavel.responsavel,null);
    assert.equal(semResponsavel.agenda.vendedor,'3');
    const remarcado=await fazer(semResponsavel,'agendar',{agenda:{...agenda,vendedor:'4'}});
    assert.equal(remarcado.responsavel,'4');
    const visita=await fazer(remarcado,'visita');
    const final=await fazer(visita,'transferir',{responsavel:'3'});
    assert.equal(final.responsavel,'3');
    assert.equal(final.agenda.vendedor,'4');
  });
  await t.test('QA-CRM-04 · remarcar substitui lembrete e concluir encerra',async()=>{
    const onze={...agenda,tipo:'Recontato'};
    const doze={...onze,quando:'2027-02-01T12:00:00-03:00'};
    l=await fazer(l,'recontato',{agenda:onze});
    const anterior=l;
    l=await fazer(l,'recontato',{agenda:doze});
    await assert.rejects(fazer(anterior,'recontato',{agenda:onze}),conflito);
    assert.equal(l.status,'Recontato');
    assert.equal(lembretes([l,controle],onze.quando).length,0);
    for(let i=0;i<2;i++)assert.deepEqual(lembretes([l,controle],doze.quando).map(x=>x.id),[l.id]);
    assert.match(JSON.stringify(l.historico),/11:00/);
    l=await fazer(l,'concluirAgenda');
    assert.equal(l.status,'Em atendimento');
    assert.equal(lembretes([l],doze.quando).length,0);
    await assert.rejects(fazer(l,'concluirAgenda'),conflito);
  });
  await t.test('QA-CON-02 · visita preserva interesse, responsável e demais fichas',async()=>{
    l=await fazer(l,'agendar',{agenda});
    const t0=Date.parse(l.agenda.quando);
    l=await fazer(l,'prorrogar');
    assert.equal(Date.parse(l.agenda.quando)-t0,7*86400000);
    assert.equal(l.agenda.prorrogada,true);
    await assert.rejects(fazer(l,'prorrogar'),conflito);
    await assert.rejects(fazer(l,'finalizar',{status:'Sucesso',vendedor:'3'}),conflito);
    l=await fazer(l,'visita');
    assert.equal(l.status,'Visita');
    assert.ok(l.visita&&l.agenda.confirmada&&l.agenda.encerrada);
    assert.equal(l.veiculo,'Exemplo de agenda');
    assert.equal(l.responsavel,'3');
    await assert.rejects(fazer(l,'visita'),conflito);
    assert.deepEqual(atual(await api('listar'),controle),controle);
  });
  await t.test('QA-SIM-01 · proposta mantém principal em centavos e documentos restritos',async()=>{
    for(const falha of [{cpf:'11111111111'},{nascimento:'2000-02-30'},{nascimento:'2999-01-01'},
      {parcelas:0},{parcelas:1.5},{entrada:6100000},{valor:-1},{forma:'Inválida'},{tipo:'Inválido'}])
      await assert.rejects(fazer(l,'proposta',{proposta:{...dadosProposta,...falha}}),invalido);
    l=await fazer(l,'proposta',{proposta:dadosProposta});
    assert.equal(l.status,'Visita');
    assert.equal(l.propostas[0].principal,5000000);
    assert.equal(l.propostas[0].parcelas,24);
    assert.doesNotMatch(JSON.stringify(await api('listar')),/00000000191|1995-01-31/);
    assert.equal((await db.query('select count(*)::int n from app_private.crm_financiamentos where revenda_id=1')).rows[0].n,1);
    assert.equal((await db.query('select count(*)::int n from app_private.custos')).rows[0].n,0);
  });
  await t.test('RP-021 · vínculo obrigatório e registro único de Ganho',async()=>{
    const sucesso={status:'Sucesso',vendedor:'3',tipoNegociacao:'Troca',negociacao:'SIM-'+l.id};
    await assert.rejects(fazer(l,'finalizar',{...sucesso,vendedor:''}),invalido);
    await assert.rejects(fazer(l,'finalizar',{...sucesso,vendedor:'2'}),ausente);
    await assert.rejects(fazer(l,'finalizar',{...sucesso,negociacao:''}),invalido);
    await assert.rejects(fazer(l,'finalizar',{...sucesso,negociacao:'SIM-'+controle.id}),ausente);
    assert.deepEqual(atual(await api('listar'),l),l);
    const ganho=await fazer(l,'finalizar',sucesso);
    assert.equal(ganho.status,'Sucesso');
    assert.equal(ganho.negociacao,sucesso.negociacao);
    assert.equal(ganho.lojaOrigem,'1');
    assert.equal(ganho.vendedor,'3');
    assert.match(ganho.historico.map(h=>h.evento).join(' '),/Visita confirmada.*Proposta.*Ganho/);
    await assert.rejects(fazer(l,'finalizar',sucesso),conflito);
    await assert.rejects(fazer(ganho,'descartar',{motivo:'Inválido'}),conflito);
    assert.equal(atual(await api('listar'),l).historico.filter(e=>e.evento.includes('Ganho')).length,1);
  });
  await t.test('Perda padrão ou personalizada, descarte distinto e vínculo opcional',async()=>{
    await assert.rejects(fazer(controle,'finalizar',{status:'Insucesso',motivo:'Outro inventado'}),invalido);
    const perda=await fazer(controle,'finalizar',{status:'Insucesso',motivo:config.motivos[0],observacaoFinal:'Revisar em março'});
    assert.equal(perda.motivo,config.motivos[0]);
    assert.equal(perda.observacaoFinal,'Revisar em março');
    const padrao=await fazer(await captar(3),'finalizar',{status:'Insucesso',motivo:'Não respondeu'});
    assert.equal(padrao.status,'Insucesso');
    assert.equal((await fazer(await captar(4),'descartar',{motivo:'Duplicado'})).status,'Descartado');
    await api('configurarAgenda',{negociacaoObrigatoria:false,motivos:[]});
    let livre=await iniciar(5);
    for(const tipo of ['Venda','Compra','Consignação','Financiamento']){
      const proposta=tipo==='Financiamento'?{...dadosProposta,tipo}:{tipo,veiculo:'Veículo teste',valor:1000000,
        ...(tipo==='Venda'?{forma:'Carta de crédito',entrada:0}:{}),...(tipo==='Compra'?{quitacao:120000,financiamento:'Teste'}:{})};
      livre=await fazer(livre,'proposta',{proposta});
    }
    assert.equal(livre.propostas.length,4);
    assert.equal((await fazer(livre,'finalizar',{status:'Sucesso',vendedor:'3'})).status,'Sucesso');
  });
});
