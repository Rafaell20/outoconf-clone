import test from 'node:test';
import assert from 'node:assert/strict';
import {preparar,autenticar,consultar,id} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';

test('F5 · captação, distribuição e ficha por quadro',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const abrir=async n=>{
    const q=consultar(db,await autenticar(db,n));
    await q('select public.rp_entrar_conta()');
    return async (acao,d={},loja=n===2?'2':'1')=>(await q('select public.rp_crm($1,$2,$3::jsonb) p',
      [loja,acao,JSON.stringify(d)]))[0].p;
  };
  const api=await abrir(4),v=await abrir(3),b=await abrir(2);
  const dados={nome:'Teste CRM',origem:'Portal',telefone:'(11) 90000-1111',email:'um@example.invalid'};
  const pedido=n=>({...dados,chave:id(9300+n),veiculo:'Interesse '+n});
  const novo=async n=>(await api('captar',pedido(n))).leads[0];
  const chave=({id,versao})=>({id,versao});
  const configurar=disponiveis=>api('configurar',{modo:'Rodízio',disponiveis,minutos:10});
  let primeiro,segundo;
  await t.test('QA-CRM-02 e reentrega · roda, pausa, conserva interesses e aguarda na fila',async()=>{
    await assert.rejects(v('configurar',{}),{code:'PT403'});
    await configurar(['3','4']);
    primeiro=await novo(1);
    assert.equal(primeiro.responsavel,'3');
    assert.equal((await novo(1)).id,primeiro.id);
    await assert.rejects(api('captar',{...pedido(1),nome:'Outro'}),{code:'PT409'});
    segundo=await novo(2);
    assert.equal(segundo.responsavel,'4');
    assert.deepEqual(segundo.outros,[primeiro.id]);
    await configurar(['4']);
    assert.equal((await novo(3)).responsavel,'4');
    await configurar([]);
    assert.equal((await novo(4)).responsavel,null);
    assert.equal((await v('listar')).leads.length,2);
    assert.equal((await b('listar')).leads.length,0);
    await assert.rejects(b('listar',{},'1'),{code:'PT404'});
    await assert.rejects(v('assumir',chave(segundo)),{code:'PT404'});
  });
  await t.test('QA-CRM-03 e RP-018 · salto inválido e concorrência mantêm cartão e histórico',async()=>{
    await assert.rejects(api('mover',{...chave(segundo),status:'Visita'}),{code:'PT422'});
    const obter=p=>p.leads.find(l=>l.id===segundo.id);
    const l=obter(await api('iniciar',chave(segundo)));
    assert.equal(l.status,'Em atendimento');
    const proposta=obter(await api('mover',{...chave(l),status:'Proposta'}));
    assert.equal(proposta.status,'Proposta');
    assert.equal(proposta.historico.at(-1).autor,'4');
    await assert.rejects(api('mover',{...chave(l),status:'Proposta'}),{code:'PT409'});
    assert.deepEqual(obter(await api('listar')),proposta);
  });
  await t.test('QA-CRM-01 e RP-058 · homônimos e apenas vincular em Vendas',async()=>{
    for(const [i,documento] of ['00000000191','52998224725'].entries())
      await db.query("select app_private.inserir_pessoa(1,4,$1::jsonb)",[JSON.stringify({
        nome:'Homônimo',tipo:'PF',documento,email:i+'@example.invalid'})]);
    const [{id:cliente}]=(await db.query("select id from app_private.pessoas where email='0@example.invalid'")).rows;
    await api('acesso',{usuario:'3',quadro:'Vendas',acoes:['vincular']});
    assert.equal((await v('listar')).podeCaptar,false);
    const l=(await v('listar')).leads.find(l=>l.id===primeiro.id);
    assert.deepEqual(l.acoes_permitidas,['vincular']);
    const p=await v('vincular',{...chave(l),cliente});
    assert.ok(!JSON.stringify(p).includes('00000000191'));
    const vinculo=p.leads.find(x=>x.id===l.id);
    assert.equal(vinculo.cliente,cliente);
    for(const acao of ['desvincular','transferir'])await assert.rejects(v(acao,{...chave(vinculo),quadro:'Resgate'}),{code:'PT403'});
    assert.deepEqual((await db.query("select pessoa from app_private.contatos")).rows,[{pessoa:cliente}]);
  });
  await t.test('Webmotors exige aceite e a planilha é atômica',async()=>{
    const l=(await api('captar',{...pedido(5),origem:'Webmotors'})).leads[0];
    assert.ok(!l.acoes_permitidas.includes('iniciar'));
    await assert.rejects(api('iniciar',chave(l)),{code:'PT409'});
    const aceito=(await api('aceitar',chave(l))).leads[0];
    assert.ok(aceito.acoes_permitidas.includes('iniciar'));
    await assert.rejects(api('importar',{linhas:[pedido(6),{...pedido(7),nome:''}]}),{code:'PT422'});
    assert.equal((await api('listar')).leads.length,5);
    assert.equal((await api('importar',{linhas:[pedido(6),pedido(7)]})).leads.length,7);
  });
  await t.test('Prazos e restrições de canal são revistos pelo piloto sem sessão de navegador',async()=>{
    await configurar(['3','4']);
    await api('acesso',{usuario:'3',quadro:'Vendas',acoes:['iniciar']});
    const web=(await api('captar',{...pedido(8),origem:'Webmotors'})).leads[0];
    assert.equal(web.responsavel,'4');
    await assert.rejects(api('recusar',chave(web)),{code:'PT422'});
    const aberto=(await api('captar',{...pedido(9),responsavel:'4'})).leads[0];
    const {rodarCRM}=await import('../apoio/rotina.mjs');
    await rodarCRM(db);
    assert.equal((await api('listar')).leads[0].versao,aberto.versao);
    await db.query("update app_private.crm_leads set atualizado=now()-interval '11 minutes' where id=$1",[aberto.id]);
    await rodarCRM(db);
    await rodarCRM(db);
    const atual=(await api('listar')).leads[0];
    assert.equal(atual.responsavel,'3');
    assert.equal(atual.versao,aberto.versao+1);
  });
  await t.test('Edição, consolidação concorrente e novo cliente preservam a entrega e as notas',async()=>{
    const a=await novo(10),b=await novo(11);
    const nota=(await api('nota',{...chave(b),nota:'Conversa de exemplo'})).leads[0];
    await assert.rejects(api('consolidar',{...chave(a),outro:b.id,versaoOutro:b.versao}),{code:'PT409'});
    const p=await api('consolidar',{...chave(a),outro:b.id,versaoOutro:nota.versao});
    assert.equal(p.leads[0].status,'Arquivado');
    const principal=p.leads.find(x=>x.id===a.id);
    assert.deepEqual(principal.notas,['Conversa de exemplo']);
    const edicao=await api('editar',{...chave(principal),nome:'Alterado',tags:['Ligação']});
    assert.equal(edicao.leads.find(x=>x.id===a.id).nome,'Alterado');
    assert.equal((await api('captar',pedido(10))).leads.length,edicao.leads.length);
    const t=await api('captar',{...pedido(12),responsavel:'3',email:'resgate@example.invalid'});
    const editar=t.leads[0];
    const contato=await api('criarCliente',{...chave(editar),tipo:'PJ',documento:'11222333000181'});
    const cadastrado=contato.leads[0];
    assert.ok(cadastrado.cliente);
    assert.equal(JSON.stringify(cadastrado).includes('11222333000181'),false);
    assert.equal((await api('desvincular',chave(cadastrado))).leads[0].cliente,undefined);
  });
  await t.test('O piloto executa um lote confirmado em segundo plano e a rotina diária uma vez por loja',async()=>{
    const {rodarCRM}=await import('../apoio/rotina.mjs');
    const {regrasIniciais}=await import('../../apps/painel/lib/crm-lotes.ts');
    const p=await api('configurarAutomacao',{regras:{...regrasIniciais,aniversario:true}});
    const alvo=p.leads[0];
    const d={id:id(9966),itens:[chave(alvo)],filtros:{quadro:'Vendas',status:'Todos'},
      destino:{tipo:'Transferir',quadro:'Prospecção',responsavel:'4',pendente:false}};
    assert.equal((await api('lote',d)).lotes[0].estado,'Pendente');
    await rodarCRM(db);
    const r=await api('listar');
    assert.ok(r.config.automacao.ultima.quando);
    assert.equal(r.leads[0].quadro,'Prospecção');
    assert.equal(r.lotes[0].estado,'Processado');
    await rodarCRM(db);
    const fim=await api('listar');
    assert.equal(fim.config.automacao.ultima.quando,r.config.automacao.ultima.quando);
    assert.equal(fim.leads[0].versao,r.leads[0].versao);
    assert.deepEqual((await b('listar')).leads,[]);
  });
  await t.test('QA-INT-02 · o simulador reconcilia a transição e não envia dados de contato',async()=>{
    const {consumirLote}=await import('../../packages/integrations/entregas.ts');
    await api('configurar',{modo:'Fila',disponiveis:[],minutos:0,eventos:true});
    const contato={...pedido(20),origem:'Site · compra'};
    const primeiro=(await api('captar',contato)).leads[0];
    await api('captar',contato);
    await api('iniciar',chave(primeiro));
    await assert.rejects(api('iniciar',chave(primeiro)),{code:'PT409'});
    const recebidos=[];
    let tentativa;
    const parceiro={
      async enviar(entrega){
        if(!tentativa){tentativa=entrega;throw Error('Indisponibilidade simulada');}
        recebidos.push(entrega);
      },
      async consultar(){return false;}
    };
    const primeira=await consumirLote(db,parceiro,'1',10);
    assert.equal(primeira.falhas,1);
    assert.equal(primeira.confirmadas,1);
    assert.equal((await consumirLote(db,parceiro,'2',10)).reservadas,0);
    await db.query("update app_private.entregas set disponivel_em=now() where revenda_id=1 and id=$1",[tentativa.id]);
    assert.equal((await consumirLote(db,parceiro,'1',10)).confirmadas,1);
    assert.deepEqual(recebidos[1],tentativa);
    assert.deepEqual(recebidos.map(e=>e.dados.status).sort(),['Em atendimento','Pendente']);
    assert.ok(recebidos.every(e=>e.dados.atendimento===primeiro.id&&!('telefone' in e.dados)&&e.destino==='crm.simulado'));
  });
  await t.test('F5 · planilha repetida discrimina novos e preservados, sem inserir na prévia',async()=>{
    const linhas=[1,2].map(n=>({...pedido(50+n),origem:'Planilha',chave:'exemplo-0'+n,telefone:'1190051000'+n}));
    await assert.rejects(v('preverImportacao',{linhas}),{code:'PT403'});
    const antes=await api('listar');
    const previa=await api('preverImportacao',{linhas});
    assert.deepEqual(previa.importacao,{novos:2,repetidos:0});
    assert.deepEqual(previa.leads,antes.leads);
    const primeira=await api('importar',{linhas});
    assert.deepEqual(primeira.importacao,{novos:2,repetidos:0});
    const esperado={novos:0,repetidos:2};
    for(const acao of ['preverImportacao','importar']){
      const painel=await api(acao,{linhas});
      assert.deepEqual(painel.importacao,esperado);
      assert.deepEqual(painel.leads,primeira.leads);
      for(const linha of linhas)assert.equal(painel.leads.filter(l=>l.telefone===linha.telefone).length,1);
      await assert.rejects(api(acao,{linhas:[{...linhas[0],nome:'Outra pessoa'}]}),{code:'PT409'});
      await assert.rejects(api(acao,{linhas:[linhas[0],linhas[0]]}),{code:'PT422'});
    }
    const mistura=[linhas[0],{...linhas[1],chave:'outro-interesse'}];
    assert.deepEqual((await api('preverImportacao',{linhas:mistura})).importacao,{novos:1,repetidos:1});
    assert.deepEqual((await b('preverImportacao',{linhas})).importacao,{novos:2,repetidos:0});
  });
});
