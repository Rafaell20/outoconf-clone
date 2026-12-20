import test from 'node:test';
import assert from 'node:assert/strict';
import {autenticar,consultar,id,preparar} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {digitoChassi} from '../../apps/painel/lib/entrada.ts';
import {edicaoInicial} from '../../apps/painel/lib/anuncios.ts';

const versao=({id,versao})=>({id,versao});
const motivo='Conferência das dependências concluída';
const pagar=valor=>({valor,forma:'PIX',vencimento:'2027-01-28'});
const conflito={code:'PT409'},invalido={code:'PT422'},ausente={code:'PT404'};
const nomeProprietario='Proprietário de teste';
function entrada(n){
  const vin='9TS000000AA'+String(n).padStart(6,'0');
  return {chave:id(25000+n),modalidade:'Compra',tipo:'Carro',placa:'CNS'+String(n).padStart(4,'0'),
    chassi:vin.slice(0,8)+digitoChassi(vin)+vin.slice(9),km:21000,anoModelo:'2026',anoFabricacao:'2025',
    marca:'Auriva',modelo:'Lume',versaoModelo:'Essencial',cor:'Azul',compra:4200000,venda:5200000,
    canal:'Showroom',semFipe:true,zeroKm:false,autopropelido:false,serie:'',motor:'',opcionais:'',detalhes:{}};
}

test('F7-H02 · consignação, compensação e reversão auditável',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const sql=async(texto,args=[])=>(await db.query(texto,args)).rows;
  const gestor=consultar(db,await autenticar(db,4)),vendedor=consultar(db,await autenticar(db,3));
  const filial=consultar(db,await autenticar(db,2));
  for(const q of [gestor,vendedor,filial])await q('select public.rp_entrar_conta()');
  const modulo=fn=>async(acao='listar',d={},q=gestor,loja='1')=>
    (await q('select public.'+fn+'($1,$2,$3::jsonb) as p',[loja,acao,JSON.stringify(d)]))[0].p;
  const api=modulo('rp_negociacoes'),estoque=modulo('rp_estoque'),crm=modulo('rp_crm');
  const pessoas=modulo('rp_pessoas'),financeiro=modulo('rp_financeiro_veiculo');
  const pessoa=async(nome,documento)=>(await pessoas('salvar',{nome,documento,tipo:'PF',detalhes:{}}))
    .pessoas.find(x=>x.nome===nome).id;
  const cliente=await pessoa('Comprador fictício','97000001410'),proprietario=await pessoa(nomeProprietario,'00000000191');
  const consignar=n=>({...entrada(n),modalidade:'Consignação',cliente:proprietario,compra:undefined,
    repasse:4900000,comissao:0,prazo:'2096-12-20',contrato:'Termo '+n});
  const receber=async d=>(await estoque('entrar',d)).veiculos.find(c=>c.placa===d.placa);
  const ativos=async()=>(await estoque()).veiculos;
  const ciclo=async id=>(await ativos()).find(c=>c.id===id);
  const localizar=(painel,n)=>painel.negociacoes.find(x=>x.chave===n.chave);
  const pedido=async(acao,d,n=d)=>localizar(await api(acao,d),n);
  const fechar=async d=>{
    const n=await pedido('criar',d);
    const aprovada=await pedido('aprovar',versao(n),n);
    return pedido('finalizar',versao(aprovada),n);
  };
  const reverter=n=>pedido('reverter',{...versao(n),motivo},n);
  const venda=(n,c)=>({tipo:'Venda',chave:id(26000+n),ciclo:c.id,versaoEstoque:c.versao,cliente,
    desconto:0,servicos:0,pagamentos:[pagar(1000000),pagar(4200000)]});
  const compra=n=>({tipo:'Compra',chave:id(27000+n),cliente,entrada:entrada(n),
    desconto:0,servicos:0,pagamentos:[pagar(4200000)]});
  const titulos=n=>sql('select * from app_private.negociacao_titulos where revenda_id=1 and negociacao=$1 order by ordem',[n.id]);
  const capturar=async n=>({
    negocio:localizar(await api(),n),titulos:await titulos(n),
    estoque:await sql('select id,versao,encerrado_em from app_private.ciclos_estoque where revenda_id=1 order by id'),
    crm:await sql('select status,versao,dados,historico from app_private.crm_leads where revenda_id=1 order by id')
  });
  const exigirBloqueio=async(n,detail)=>{
    const antes=await capturar(n);
    await assert.rejects(reverter(n),{...conflito,detail});
    assert.deepEqual(await capturar(n),antes);
  };
  const lead=async n=>{
    const nome='Comprador de teste '+n;
    const buscar=p=>p.leads.find(l=>l.nome===nome);
    const l=buscar(await crm('captar',{chave:id(28000+n),nome,origem:'Manual',responsavel:'3',telefone:'1190000000'+n}));
    const iniciado=buscar(await crm('iniciar',versao(l)));
    return buscar(await crm('recontato',{...versao(iniciado),
      agenda:{tipo:'Recontato',vendedor:'3',quando:'2027-02-01T11:00:00-03:00'}}));
  };
  const primeira=await receber(consignar(1)),segunda=await receber(consignar(2));
  const devolucao={ciclo:segunda.id,versaoEstoque:segunda.versao,motivo:'Prazo encerrado',termo:'Retorno 02'};
  assert.deepEqual((await api()).devolucoes,[]);

  await t.test('A devolução e a reversão exigem gestão da própria loja e sessão vigente',async()=>{
    for(const [acao,d] of [['devolver',devolucao],['reverter',{id:id(1),versao:3,motivo}]]){
      await assert.rejects(api(acao,d,consultar(db,{})),{code:'PT401'});
      await assert.rejects(api(acao,d,vendedor),{code:'PT403'});
      await assert.rejects(api(acao,d,gestor,'2'),ausente);
      await assert.rejects(api(acao,d,filial,'2'),ausente);
    }
    for(const papel of ['anon','service_role','authenticated']){
      const q=consultar(db,{},papel);
      await assert.rejects(q('select * from app_private.negociacao_devolucoes'),{code:'42501'});
      await assert.rejects(q('delete from app_private.negociacao_devolucoes'),{code:'42501'});
    }
  });
  await t.test('RP-027 · o consignado apresenta o proprietário e só permite venda com cobertura do repasse',async()=>{
    const c=(await api()).veiculos.find(x=>x.id===primeira.id);
    assert.equal(c.consignado,true);
    assert.equal(c.proprietario,nomeProprietario);
    assert.equal(c.repasse,4900000);
    assert.equal(c.prazo,consignar(1).prazo);
    assert.equal(c.contrato,consignar(1).contrato);
    for(const ajuste of [{cliente:proprietario},{desconto:300001,pagamentos:[pagar(4899999)]},
      {tipo:'Troca',entrada:{...entrada(31),cliente,modalidade:'Troca'},pagamentos:[pagar(1000000)]}])
      await assert.rejects(api('criar',{...venda(1,primeira),...ajuste}),{...invalido,detail:'repasse'});
    await assert.rejects(api('criar',{...venda(1,primeira),repasse:1}),invalido);
    await pessoas('situacao',{id:proprietario,ativo:false});
    try{
      await assert.rejects(api('criar',venda(1,primeira)),{...conflito,detail:'repasse'});
    }finally{await pessoas('situacao',{id:proprietario,ativo:true})}
    assert.deepEqual(await sql('select id from app_private.negociacao_titulos'),[]);
    assert.deepEqual(await sql('select id from app_private.custos'),[]);
  });
  await t.test('RP-027 · devolução registra termo uma vez, sem dinheiro e sem transferir a propriedade',async()=>{
    for(const [campo,limite] of [['motivo',240],['termo',120]])
      for(const texto of [undefined,'   ','x'.repeat(limite+1)])
        await assert.rejects(api('devolver',{...devolucao,[campo]:texto}),{...invalido,detail:campo});
    await assert.rejects(api('devolver',{...devolucao,versaoEstoque:99}),conflito);
    const p=await api('devolver',devolucao);
    const [evento]=p.devolucoes;
    assert.equal(evento.ciclo,segunda.id);
    assert.equal(evento.proprietario,nomeProprietario);
    assert.equal(evento.termo,devolucao.termo);
    assert.equal(evento.motivo,devolucao.motivo);
    assert.ok(evento.autor&&Number.isFinite(Date.parse(evento.quando)));
    assert.equal(await ciclo(segunda.id),undefined);
    await assert.rejects(api('devolver',devolucao),conflito);
    assert.deepEqual((await api()).devolucoes,[evento]);
    assert.deepEqual((await api('listar',{},filial,'2')).devolucoes,[]);
    assert.deepEqual(await sql('select id from app_private.negociacao_titulos'),[]);
  });
  await t.test('RP-027 · uma venda de 52 mil deixa uma obrigação de 49 mil ao proprietário',async()=>{
    const n=await fechar(venda(1,primeira));
    assert.equal(n.proprietario,nomeProprietario);
    assert.equal(n.repasse,4900000);
    assert.equal(n.contrato,consignar(1).contrato);
    assert.equal(n.margem,300000);
    const repetir={id:n.id,versao:n.versao-1};
    assert.deepEqual(await pedido('finalizar',repetir,n),n);
    const lista=await titulos(n);
    assert.deepEqual(lista.map(t=>[t.tipo,t.cliente,t.valor,t.estado]),[
      ['Receber',cliente,1000000,'Pendente'],['Receber',cliente,4200000,'Pendente'],['Pagar',proprietario,4900000,'Pendente']]);
    assert.equal(lista[2].forma,'Repasse');
    assert.equal(lista[2].ordem,25);
    assert.deepEqual(n.titulos,lista.map(({ordem,tipo,forma,valor,vencimento,estado})=>({
      ordem,tipo,forma,valor,vencimento:new Date(vencimento).toISOString().slice(0,10),estado})));
    const [repasse]=await sql(`select vencimento=(emitido at time zone 'America/Sao_Paulo')::date as hoje
      from app_private.negociacao_titulos where negociacao=$1 and tipo='Pagar'`,[n.id]);
    assert.equal(repasse.hoje,true);
    assert.equal(await ciclo(primeira.id),undefined);
    await assert.rejects(api('devolver',{...devolucao,ciclo:primeira.id}),conflito);
    assert.deepEqual(await sql('select id from app_private.custos'),[]);
  });

  // Até F8 a liquidação e a compensação são simuladas só pela conexão de preparação.
  const liquidar=titulo=>sql(`update app_private.negociacao_titulos set estado='Liquidado',liquidado_em=now()
    where revenda_id=1 and id=$1 and estado='Pendente'`,[titulo.id]);
  const estornar=titulo=>sql(`update app_private.negociacao_titulos set estado='Estornado',estornado_em=now()
    where revenda_id=1 and id=$1 and estado='Liquidado'`,[titulo.id]);
  await t.test('QA-NEG-06 · repasse liquidado bloqueia reversão, estorno mantém a trilha e restaura o consignado',async()=>{
    const n=(await api()).negociacoes.find(x=>x.ciclo===primeira.id);
    const repasse=(await titulos(n)).find(t=>t.tipo==='Pagar');
    await liquidar(repasse);
    assert.equal(localizar(await api(),n).titulos[2].estado,'Liquidado');
    await exigirBloqueio(n,'titulos');
    await estornar(repasse);
    const estornado=(await titulos(n))[2];
    const r=await reverter(n);
    assert.equal(r.estado,'Revertida');
    assert.equal((await ciclo(primeira.id)).repasse,4900000);
    assert.deepEqual((await titulos(n))[2],estornado);
    assert.deepEqual((await titulos(n)).map(t=>t.estado),['Cancelado','Cancelado','Estornado']);
    assert.deepEqual(r.titulos.map(t=>t.estado),['Cancelado','Cancelado','Estornado']);
  });

  await t.test('RP-028 · compensação registrada permite reverter uma vez e restaurar o atendimento sem republicar',async()=>{
    const c=await receber(entrada(3)),anuncios=modulo('rp_anuncios');
    const oferta=p=>p.veiculos.find(v=>v.id===c.id).ofertas.find(o=>o.conta==='site');
    await sql(`insert into app_private.avaliacoes(revenda_id,id,ciclo,veiculo,laudo,status,recebimento)
      values(1,$1,$2,$3,'{}','Aprovada','{"fechado":true}')`,[id(28500),c.id,JSON.stringify(entrada(3))]);
    const a=(await anuncios()).veiculos.find(x=>x.id===c.id);
    const foto='data:image/jpeg;base64,'+Buffer.from([255,216,255,192,0,17,8,3,192,5,0,3,...Array(38).fill(1),255,217]).toString('base64');
    await anuncios('salvar',{ciclo:c.id,versao:a.versao,versaoEstoque:a.versaoEstoque,km:a.km,
      edicao:{...edicaoInicial,revisado:true,manual:true,descricao:'Exemplo',semContato:'Exemplo'},fotos:[foto]});
    await anuncios('sincronizar');
    assert.equal(oferta(await anuncios('processar')).ativa,true);
    const l=await lead(1),lerLead=async()=>(await crm()).leads.find(x=>x.id===l.id);
    const n=await fechar({...venda(3,await ciclo(c.id)),lead:l.id});
    await exigirBloqueio(n,'compensacao');
    await anuncios('processar');
    const ganho=await lerLead();
    assert.equal(ganho.status,'Sucesso');
    assert.ok(!l.ciclo&&!l.veiculo&&!l.placa);
    assert.equal(ganho.ciclo,c.id);
    assert.equal(ganho.placa,c.placa);
    assert.equal(ganho.veiculo,c.marca+' '+c.modelo);
    assert.equal(ganho.negociacao,n.id);
    assert.equal(ganho.agenda.encerrada,true);
    const dados={...versao(n),motivo};
    await assert.rejects(api('reverter',dados,filial,'2'),ausente);
    await assert.rejects(api('reverter',dados,vendedor),{code:'PT403'});
    await assert.rejects(api('reverter',{...dados,versao:1}),conflito);
    for(const texto of [undefined,' ','x'.repeat(241)])
      await assert.rejects(api('reverter',{...dados,motivo:texto}),{...invalido,detail:'motivo'});
    const [sinal,saldo]=await titulos(n);
    await liquidar(sinal);
    await exigirBloqueio(n,'titulos');
    const [liquidado]=await titulos(n);
    assert.equal(liquidado.estado,'Liquidado');
    assert.ok(liquidado.liquidado_em);
    await estornar(sinal);
    const [compensacao]=await titulos(n);
    assert.equal(compensacao.estado,'Estornado');
    assert.deepEqual(compensacao.liquidado_em,liquidado.liquidado_em);
    assert.ok(compensacao.estornado_em);
    const r=await reverter(n);
    assert.equal(r.estado,'Revertida');
    assert.deepEqual(r.historico.map(h=>h.estado),['Em aprovação','Aprovada','Finalizada','Revertida']);
    assert.equal(r.historico.at(-1).motivo,motivo);
    assert.ok(r.historico.at(-1).autor);
    const [preservado,cancelado]=await titulos(n);
    assert.deepEqual(preservado,compensacao);
    assert.equal(cancelado.id,saldo.id);
    assert.equal(cancelado.estado,'Cancelado');
    const restaurado=await lerLead();
    assert.equal(restaurado.status,l.status);
    assert.equal(restaurado.responsavel,l.responsavel);
    assert.deepEqual(restaurado.agenda,l.agenda);
    assert.deepEqual(r.titulos.map(t=>t.estado),['Estornado','Cancelado']);
    for(const k of ['negociacao','tipoNegociacao','cliente','ciclo','veiculo','placa','finalizado','vendedor'])
      assert.equal(restaurado[k],l[k],k);
    assert.equal(restaurado.historico.length,ganho.historico.length+1);
    assert.equal((await ativos()).filter(x=>x.id===c.id).length,1);
    const antes=await capturar(r);
    assert.deepEqual(await reverter(n),r);
    await assert.rejects(api('reverter',{...dados,motivo:'Novo pedido'}),conflito);
    assert.deepEqual(await capturar(r),antes);
    const sincronizado=await anuncios('sincronizar');
    assert.equal(sincronizado.veiculos.find(v=>v.id===c.id).edicao.revisado,false);
    assert.equal(oferta(sincronizado).pendente,false);
    const site=oferta(await anuncios('processar'));
    assert.equal(site.ativa,false);
    assert.equal(site.pendente,false);
  });

  await t.test('Alteração posterior no CRM impede sobrescrever o atendimento ganho',async()=>{
    const l=await lead(2);
    const n=await fechar({...venda(4,await receber(entrada(4))),lead:l.id});
    await sql(`update app_private.crm_leads set versao=versao+1,
      dados=dados||'{"nota":"Contato posterior"}' where revenda_id=1 and id=$1`,[l.id]);
    await exigirBloqueio(n,'lead');
  });

  await t.test('Troca revertida preserva ambos os ciclos, reabre a saída e encerra a entrada uma única vez',async()=>{
    const c=await receber(entrada(5));
    const n=await fechar({...venda(5,c),tipo:'Troca',entrada:{...entrada(6),modalidade:'Troca',cliente},
      pagamentos:[pagar(1000000)]});
    const r=await reverter(n);
    assert.equal(r.cicloEntrada,n.cicloEntrada);
    assert.equal((await ciclo(c.id)).placa,c.placa);
    assert.equal(await ciclo(n.cicloEntrada),undefined);
    assert.deepEqual(await sql('select encerrado_em is not null as encerrado from app_private.ciclos_estoque where id=$1',
      [n.cicloEntrada]),[{encerrado:true}]);
    assert.deepEqual((await titulos(r)).map(t=>t.estado),['Cancelado']);
    assert.deepEqual(await reverter(n),r);
  });

  await t.test('Colisão de placa ou chassi na reabertura conserva a venda',async()=>{
    for(const [campo,i] of [['placa',7],['chassi',9]]){
      const c=await receber(entrada(i));
      const n=await fechar(venda(i,c));
      await receber({...entrada(i+1),[campo]:c[campo]});
      await exigirBloqueio(n,'ciclo');
    }
  });

  await t.test('Movimento, custo, preparação, interesse ou venda posterior bloqueiam desfazer uma aquisição',async()=>{
    const alterada=await fechar(compra(11)),c=await ciclo(alterada.cicloEntrada);
    await estoque('bloquear',{...versao(c),bloqueado:true,motivo:'Vistoria'});
    await exigirBloqueio(alterada,'dependencias');
    const rateada=await fechar(compra(12));
    await financeiro('ratear',{chave:id(29001),descricao:'Preparação',categoria:'preparacao',
      total:5000,competencia:'2026-12',vencimento:'2026-12-28',fornecedor:null,
      parcelas:[{id:rateada.cicloEntrada,valor:5000,cobrado:0,receber:false}]});
    await exigirBloqueio(rateada,'dependencias');
    const preparada=await fechar(compra(13));
    await sql(`insert into app_private.avaliacoes(revenda_id,id,ciclo,veiculo,laudo,status,recebimento)
      values(1,$1,$2,$3,'{}','Aprovada','{"fechado":true}')`,[id(29002),preparada.cicloEntrada,JSON.stringify(entrada(13))]);
    await exigirBloqueio(preparada,'dependencias');
    const revendida=await fechar(compra(14));
    await fechar(venda(15,await ciclo(revendida.cicloEntrada)));
    await exigirBloqueio(revendida,'dependencias');
    const vinculada=await fechar(compra(16));
    await pessoas('contato',{pessoa:cliente,origem:'WhatsApp',ciclo:vinculada.cicloEntrada});
    await exigirBloqueio(vinculada,'dependencias');
  });

  await t.test('Cancelamento anterior à finalização e reversão concluída têm efeitos diferentes',async()=>{
    const n=await pedido('criar',compra(17));
    await assert.rejects(reverter(n),conflito);
    const cancelada=await pedido('cancelar',{...versao(n),motivo},n);
    await assert.rejects(reverter(cancelada),conflito);
    assert.deepEqual(await titulos(cancelada),[]);
    const adquirida=await fechar(compra(18));
    assert.ok(await ciclo(adquirida.cicloEntrada));
    await modulo('rp_anuncios')();
    const revertida=await reverter(adquirida);
    assert.equal(revertida.estado,'Revertida');
    assert.equal(await ciclo(adquirida.cicloEntrada),undefined);
    assert.deepEqual((await titulos(adquirida)).map(t=>[t.tipo,t.estado]),[['Pagar','Cancelado']]);
  });

  await t.test('A margem exclui serviços e o repasse ocupa uma posição própria além das 24 parcelas',async()=>{
    const c=await receber(consignar(19));
    const n=await fechar({...venda(19,c),desconto:100000,servicos:60000,descricaoServicos:'Documentação',
      pagamentos:Array.from({length:24},()=>pagar(215000))});
    assert.equal(n.margem,200000);
    assert.equal(n.total,5160000);
    const lista=await titulos(n);
    assert.equal(lista.length,25);
    assert.equal(lista.filter(t=>t.tipo==='Pagar'&&t.cliente===proprietario&&t.valor===4900000).length,1);
    assert.equal(lista.filter(t=>t.tipo==='Receber').reduce((soma,t)=>soma+t.valor,0),n.total);
  });

  await t.test('Resolver a proposta em aberto é pré-requisito para devolver a consignação',async()=>{
    const c=await receber(consignar(20));
    const d={...devolucao,ciclo:c.id,versaoEstoque:c.versao,termo:'Retorno 20'};
    const n=await pedido('criar',venda(20,c));
    await assert.rejects(api('devolver',d),{...conflito,detail:'dependencias'});
    const aprovada=await pedido('aprovar',versao(n),n);
    await assert.rejects(api('devolver',d),{...conflito,detail:'dependencias'});
    await pedido('cancelar',{...versao(aprovada),motivo},n);
    const devolvida=await api('devolver',d);
    assert.equal(devolvida.devolucoes.filter(x=>x.ciclo===c.id).length,1);
    assert.deepEqual(await titulos(n),[]);
  });

  await t.test('Divergência de um centavo no título pendente exige conferência antes de reverter',async()=>{
    const n=await fechar(compra(21));
    await sql('update app_private.negociacao_titulos set valor=valor-1 where revenda_id=1 and negociacao=$1',[n.id]);
    await exigirBloqueio(n,'titulos');
  });
});
