import test from 'node:test';
import assert from 'node:assert/strict';
import {autenticar,consultar,id,preparar} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {digitoChassi} from '../../apps/painel/lib/entrada.ts';
import {edicaoInicial} from '../../apps/painel/lib/anuncios.ts';

const negado={code:'PT403'},ausente={code:'PT404'},conflito={code:'PT409'},invalido={code:'PT422'};
const versao=({id,versao})=>({id,versao});
const pagamento=(valor,forma='PIX')=>({forma,valor,vencimento:'2027-02-15'});
const ficha=(p,n)=>p.negociacoes.find(x=>x.chave===n.chave);
const etapas=n=>n.historico.map(h=>h.estado);
function veiculo(n,compra=5000000,venda=6000000){
  const vin='9TS000000AA'+String(n).padStart(6,'0');
  return {chave:id(15000+n),modalidade:'Compra',tipo:'Carro',placa:'TST'+String(n).padStart(4,'0'),
    chassi:vin.slice(0,8)+digitoChassi(vin)+vin.slice(9),km:35000,anoModelo:'2026',anoFabricacao:'2025',
    marca:'Auriva',modelo:'Lume',versaoModelo:'Essencial',cor:'Azul',compra,venda,canal:'Showroom',
    semFipe:false,zeroKm:false,autopropelido:false,serie:'',motor:'',opcionais:'Ar',detalhes:{}};
}

test('F7-H01 · compra, venda e troca por ciclo, loja e sessão',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const a=consultar(db,await autenticar(db,4)),b=consultar(db,await autenticar(db,1));
  const filial=consultar(db,await autenticar(db,2)),vendedor=consultar(db,await autenticar(db,3));
  for(const q of [a,b,filial,vendedor])await q('select public.rp_entrar_conta()');
  const modulo=fn=>async(acao='listar',dados={},q=a,loja='1')=>
    (await q('select public.'+fn+'($1,$2,$3::jsonb) as p',[loja,acao,JSON.stringify(dados)]))[0].p;
  const pessoas=modulo('rp_pessoas'),estoque=modulo('rp_estoque'),crm=modulo('rp_crm');
  const criarCliente=async(n,q=a,loja='1')=>{
    const nome='Comprador fictício '+n;
    const p=await pessoas('salvar',{tipo:'PF',nome,documento:n===1?'97000001410':'00000000191',
      nascimento:'1990-01-20',telefone:'1190000000'+n,email:'teste'+n+'@example.invalid',detalhes:{}},q,loja);
    return p.pessoas.find(x=>x.nome===nome).id;
  };
  const cliente=await criarCliente(1),segundo=await criarCliente(2),externo=await criarCliente(1,filial,'2');
  const criarCiclo=async(n,q=a,loja='1')=>{
    const d=veiculo(n);
    const p=await estoque('entrar',d,q,loja);
    return p.veiculos.find(x=>x.placa===d.placa).id;
  };
  const saida=await criarCiclo(1),outro=await criarCiclo(2),alheio=await criarCiclo(1,filial,'2');
  const captado=(await crm('captar',{nome:'Comprador fictício 1',chave:id(17001),telefone:'11900000001',
    email:'teste1@example.invalid',origem:'Manual',veiculo:veiculo(1).placa,responsavel:'3'})).leads[0];
  const atendimento=(await crm('iniciar',versao(captado))).leads[0];
  const lead=(await crm('vincular',{...versao(atendimento),cliente})).leads[0];
  assert.equal(lead.cliente,cliente);
  const anuncios=modulo('rp_anuncios'),api=modulo('rp_negociacoes');
  const consultarSite=async()=>(await db.query("select ofertas->'site' as oferta from app_private.anuncios_ficha where revenda_id=1 and ciclo=$1",[saida])).rows[0].oferta;
  await db.query(`insert into app_private.avaliacoes(revenda_id,id,ciclo,veiculo,laudo,status,recebimento)
    values(1,$1,$2,$3,'{}','Aprovada','{"fechado":true}')`,[id(18001),saida,JSON.stringify(veiculo(1))]);
  const anuncio=(await anuncios()).veiculos.find(x=>x.id===saida);
  const foto='data:image/jpeg;base64,'+Buffer.from([255,216,255,192,0,17,8,3,192,5,0,3,...Array(38).fill(1),255,217]).toString('base64');
  await anuncios('salvar',{ciclo:saida,versao:anuncio.versao,versaoEstoque:anuncio.versaoEstoque,km:anuncio.km,
    edicao:{...edicaoInicial,revisado:true,manual:true,descricao:'Exemplo',semContato:'Exemplo'},fotos:[foto]});
  await anuncios('sincronizar');
  await anuncios('processar');
  assert.equal((await consultarSite()).ativa,true);
  const patio=async()=>(await estoque()).veiculos;
  const versaoEstoque=async ciclo=>(await patio()).find(x=>x.id===ciclo).versao;
  const titulos=async()=>(await db.query(`select negociacao,tipo,forma,valor,estado,liquidado_em
    from app_private.negociacao_titulos where revenda_id=1 order by negociacao,ordem`)).rows;
  const ciclos=async()=>(await db.query(`select id,placa,compra,encerrado_em from app_private.ciclos_estoque
    where revenda_id=1 order by placa`)).rows;
  const venda={chave:id(19001),tipo:'Venda',cliente,ciclo:saida,versaoEstoque:await versaoEstoque(saida),
    desconto:0,servicos:0,pagamentos:[pagamento(6000000)]};
  const entrada={...veiculo(3,2000000,2600000),modalidade:'Troca',cliente};
  const troca={...venda,chave:id(19002),tipo:'Troca',entrada,lead:lead.id,pagamentos:[pagamento(4000000)]};
  const compra={chave:id(19003),tipo:'Compra',cliente,entrada:veiculo(4,3200000,3900000),
    desconto:0,servicos:0,pagamentos:[pagamento(3200000,'TED')]};
  const criar=async(d,q=a)=>ficha(await api('criar',d,q),d);
  const agir=async(acao,n,q=a,extra={})=>ficha(await api(acao,{...versao(n),...extra},q),n);
  const aprovar=(n,q)=>agir('aprovar',n,q);
  const finalizar=(n,q)=>agir('finalizar',n,q);
  const cancelar=n=>agir('cancelar',n,a,{motivo:'Cliente desistiu'});
  const inicial=await ciclos();
  await assert.rejects(api('listar',{},consultar(db,{})),{code:'PT401'});

  await t.test('Apenas gestores da loja ativa conseguem consultar e operar',async()=>{
    for(const acao of ['listar','criar','aprovar','cancelar','finalizar']){
      await assert.rejects(api(acao,{},a,'2'),ausente);
      await assert.rejects(api(acao,{},filial,'1'),ausente);
      await assert.rejects(api(acao,{gestor:true},vendedor),negado);
    }
    for(const papel of ['anon','service_role','authenticated']){
      const q=consultar(db,{},papel);
      if(papel!=='authenticated')await assert.rejects(api('listar',{},q),{code:'42501'});
      for(const tabela of ['negociacoes','negociacao_historico','negociacao_titulos']){
        await assert.rejects(q('select * from app_private.'+tabela),{code:'42501'});
        await assert.rejects(q('delete from app_private.'+tabela),{code:'42501'});
      }
    }
    const p=await api();
    assert.deepEqual(p.negociacoes,[]);
    assert.deepEqual(p.clientes.map(c=>c.id).sort(),[cliente,segundo].sort());
    assert.deepEqual(p.veiculos.map(c=>c.id).sort(),[saida,outro].sort());
    assert.equal(p.leads.find(l=>l.id===lead.id).cliente,cliente);
    assert.doesNotMatch(JSON.stringify(p),/97000001410|base64|@example\.invalid/);
    for(const campo of [{cliente:externo},{ciclo:alheio},{lead:id(19501)}])
      await assert.rejects(criar({...venda,...campo}),ausente);
  });

  await t.test('RP-026 · valores, partes, versão e campos adicionais inválidos não deixam efeitos',async()=>{
    for(const ajuste of [{preco:1},{total:1},{desconto:-1},{servicos:1,pagamentos:[pagamento(6000001)]},
      {tipo:'Troca'},{entrada},{pagamentos:[]},{pagamentos:[pagamento(0)]},
      {pagamentos:[pagamento(6000000,'A definir')]},{pagamentos:[{...pagamento(6000000),vencimento:'2027-02-29'}]},
      {pagamentos:[pagamento(5999999)]},{pagamentos:[pagamento(6000001)]},{pagamentos:Array(25).fill(pagamento(240000))}])
      await assert.rejects(criar({...venda,...ajuste}),invalido);
    await assert.rejects(criar({...compra,desconto:1}),invalido);
    await assert.rejects(criar({...venda,versaoEstoque:venda.versaoEstoque+1}),conflito);
    assert.deepEqual((await api()).negociacoes,[]);
    assert.deepEqual(await ciclos(),inicial);
    assert.deepEqual(await titulos(),[]);
  });

  await t.test('QA-NEG-04 · troca cancelada não recebe veículo, não baixa a saída e não gera títulos',async()=>{
    const n=await criar(troca);
    assert.equal(n.estado,'Em aprovação');
    assert.equal(n.total,4000000);
    assert.deepEqual(await criar(troca),n);
    await assert.rejects(criar({...troca,observacao:'Outra proposta'}),conflito);
    await assert.rejects(finalizar(n),conflito);
    await assert.rejects(agir('cancelar',n,a,{motivo:' '}),invalido);
    await assert.rejects(api('aprovar',versao(n),filial,'2'),ausente);
    const cancelada=await cancelar(n);
    assert.deepEqual(etapas(cancelada),['Em aprovação','Cancelada']);
    assert.equal(cancelada.historico.at(-1).motivo,'Cliente desistiu');
    await assert.rejects(aprovar(cancelada),conflito);
    await assert.rejects(finalizar(cancelada),conflito);
    assert.deepEqual(await ciclos(),inicial);
    assert.deepEqual(await titulos(),[]);
    assert.equal((await crm()).leads[0].status,lead.status);
    assert.equal((await consultarSite()).ativa,true);
  });

  const documentos=async n=>(await titulos()).filter(x=>x.negociacao===n.id);
  const conferirTitulos=async(n,tipo,pagamentos)=>{
    assert.deepEqual(await documentos(n),
      pagamentos.map(({forma,valor})=>({negociacao:n.id,tipo,forma,valor,estado:'Pendente',liquidado_em:null})));
    const previstos=pagamentos.map((p,i)=>({...p,ordem:i+1,tipo,estado:'Pendente'}));
    assert.deepEqual(n.titulos,previstos);
    assert.deepEqual(ficha(await api(),n).titulos,previstos);
  };
  await t.test('RP-026, QA-NEG-04 · troca paga apenas a diferença e vincula uma única entrada ao negócio',async()=>{
    const proposta={...troca,chave:id(19004),desconto:50000,servicos:25000,descricaoServicos:'Transferência',
      pagamentos:[pagamento(975000),pagamento(3000000,'Boleto')]};
    await assert.rejects(criar({...proposta,pagamentos:[pagamento(975000),pagamento(2999999,'Boleto')]}),invalido);
    const n=await criar(proposta);
    assert.equal(n.preco,6000000);
    assert.equal(n.total,3975000);
    assert.equal(n.estado,'Em aprovação');
    const aprovada=await aprovar(n);
    assert.equal(aprovada.estado,'Aprovada');
    assert.deepEqual(aprovada.titulos??[],[]);
    assert.ok(aprovada.versao>n.versao);
    await assert.rejects(finalizar(n),conflito);
    await assert.rejects(finalizar(aprovada,vendedor),negado);
    assert.deepEqual(await ciclos(),inicial);
    assert.deepEqual(await titulos(),[]);
    assert.equal((await crm()).leads[0].status,lead.status);
    assert.equal((await consultarSite()).pendente,false);
    const finalizada=await finalizar(aprovada);
    assert.equal(finalizada.estado,'Finalizada');
    assert.deepEqual(await finalizar(aprovada),finalizada);
    assert.deepEqual(etapas(finalizada),['Em aprovação','Aprovada','Finalizada']);
    assert.ok(finalizada.historico.every(h=>h.autor&&Number.isFinite(Date.parse(h.quando))));
    await assert.rejects(cancelar(finalizada),conflito);
    const registrados=await ciclos();
    assert.equal(registrados.length,3);
    assert.deepEqual(registrados.filter(x=>x.encerrado_em).map(x=>x.id),[saida]);
    assert.deepEqual(registrados.filter(x=>x.placa===entrada.placa),
      [{id:finalizada.cicloEntrada,placa:entrada.placa,compra:entrada.compra,encerrado_em:null}]);
    const ativos=await patio();
    assert.ok(!ativos.some(x=>x.id===saida));
    assert.equal(ativos.find(x=>x.id===finalizada.cicloEntrada).cliente,cliente);
    await conferirTitulos(finalizada,'Receber',proposta.pagamentos);
    assert.equal((await titulos()).length,2);
    const ganho=(await crm()).leads.find(l=>l.id===lead.id);
    assert.equal(ganho.status,'Sucesso');
    assert.equal(ganho.ciclo,saida);
    assert.equal(ganho.veiculo,lead.veiculo);
    assert.equal(ganho.negociacao,finalizada.id);
    assert.equal(ganho.tipoNegociacao,'Troca');
    const p=await api();
    assert.ok(!p.leads.some(l=>l.id===lead.id));
    assert.ok(!p.veiculos.some(c=>c.id===saida));
    const painelFilial=await api('listar',{},filial,'2');
    assert.deepEqual(painelFilial.negociacoes,[]);
    assert.deepEqual(painelFilial.veiculos.map(c=>c.id),[alheio]);
  });

  await t.test('QA-ANU-03 · a baixa deixa retirada na fila e o processamento não republica o vendido',async()=>{
    const oferta=await consultarSite();
    assert.equal(oferta.acao,'remover');
    assert.equal(oferta.pendente,true);
    assert.equal(oferta.estado,'Na fila');
    await anuncios('processar');
    const retirada=await consultarSite();
    assert.equal(retirada.ativa,false);
    assert.equal(retirada.estado,'Não publicado');
    await anuncios('sincronizar');
    await anuncios('processar');
    assert.equal((await consultarSite()).ativa,false);
  });

  await t.test('QA-NEG-03 · duas sessões disputam uma saída e repetir a confirmação não duplica os títulos',async()=>{
    const dados={...venda,ciclo:outro,versaoEstoque:await versaoEstoque(outro),pagamentos:[
      pagamento(1000000),pagamento(5000000,'Boleto')]};
    const ofertas=[await aprovar(await criar(dados)),
      await aprovar(await criar({...dados,chave:id(19005),cliente:segundo},b),b)];
    // O PGlite serializa as transações. Os dois pedidos partem da mesma versão em sessões distintas.
    const resultados=await Promise.allSettled([finalizar(ofertas[0],a),finalizar(ofertas[1],b)]);
    const i=resultados.findIndex(r=>r.status==='fulfilled');
    assert.notEqual(i,-1);
    assert.equal(resultados[1-i].status,'rejected');
    assert.equal(resultados[1-i].reason.code,'PT409');
    const vencedora=resultados[i].value;
    assert.deepEqual(await finalizar(ofertas[i],[a,b][i]),vencedora);
    assert.equal(vencedora.estado,'Finalizada');
    assert.equal(vencedora.cliente,ofertas[i].cliente);
    const vendas=(await api()).negociacoes.filter(n=>n.ciclo===outro&&n.estado==='Finalizada');
    assert.deepEqual(vendas.map(n=>n.id),[vencedora.id]);
    assert.equal((await ciclos()).filter(c=>c.id===outro&&c.encerrado_em).length,1);
    await conferirTitulos(vencedora,'Receber',dados.pagamentos);
    assert.deepEqual(await documentos(ofertas[1-i]),[]);
  });

  await t.test('Compra gera um ciclo próprio e um título a pagar apenas após aprovação e conclusão',async()=>{
    const antes=await ciclos();
    const n=await criar(compra);
    assert.equal(n.preco,compra.entrada.compra);
    assert.equal(n.total,compra.entrada.compra);
    const aprovada=await aprovar(n);
    assert.deepEqual(await ciclos(),antes);
    assert.deepEqual(await documentos(n),[]);
    const finalizada=await finalizar(aprovada);
    assert.deepEqual(await finalizar(aprovada),finalizada);
    assert.equal(finalizada.estado,'Finalizada');
    assert.deepEqual((await ciclos()).filter(c=>c.placa===compra.entrada.placa),
      [{id:finalizada.cicloEntrada,placa:compra.entrada.placa,compra:compra.entrada.compra,encerrado_em:null}]);
    await conferirTitulos(finalizada,'Pagar',compra.pagamentos);
  });

  await t.test('Entrada duplicada após a aprovação impede todos os efeitos do fechamento',async()=>{
    const ciclo=await criarCiclo(5);
    const troca={...venda,chave:id(19006),tipo:'Troca',ciclo,versaoEstoque:await versaoEstoque(ciclo),
      entrada:{...veiculo(6,2000000),modalidade:'Troca',cliente},pagamentos:[pagamento(4000000)]};
    const aprovada=await aprovar(await criar(troca));
    await estoque('entrar',{...veiculo(7),placa:troca.entrada.placa});
    const antes=await ciclos();
    await assert.rejects(finalizar(aprovada),conflito);
    assert.deepEqual(await ciclos(),antes);
    assert.deepEqual(await documentos(aprovada),[]);
    assert.deepEqual(ficha(await api(),troca),aprovada);
    assert.equal((await cancelar(aprovada)).estado,'Cancelada');
  });

  await t.test('Troca de valores iguais fecha sem cobrança ou título fictício',async()=>{
    const ciclo=await criarCiclo(8);
    const troca={...venda,chave:id(19007),tipo:'Troca',ciclo,versaoEstoque:await versaoEstoque(ciclo),
      entrada:{...veiculo(9,6000000),modalidade:'Troca',cliente},pagamentos:[]};
    const n=await finalizar(await aprovar(await criar(troca)));
    assert.equal(n.total,0);
    assert.equal(n.estado,'Finalizada');
    assert.deepEqual(await documentos(n),[]);
    assert.deepEqual(n.titulos??[],[]);
    const ativos=await patio();
    assert.ok(!ativos.some(x=>x.id===ciclo));
    assert.ok(ativos.some(x=>x.id===n.cicloEntrada));
  });

  await t.test('Produção restrita requer cadastro manual, sem expor documento do cliente',async()=>{
    await db.exec(`update app_private.usuario_revenda set acesso_producao=1 where revenda_id=1 and usuario_id=4;
      update app_private.revendas set producao_restrita=true where id=1`);
    await assert.rejects(api('listar',{},b),{code:'PT401'});
    const pedido={...compra,chave:id(19008),entrada:veiculo(10,3200000,3900000)};
    await assert.rejects(criar(pedido),{...invalido,detail:'entrada'});
    const manual=await criar({...pedido,entrada:{...pedido.entrada,semFipe:true}});
    const n=await finalizar(await aprovar(manual));
    assert.equal(n.estado,'Finalizada');
    assert.equal((await patio()).find(x=>x.id===n.cicloEntrada).semFipe,true);
    await conferirTitulos(n,'Pagar',pedido.pagamentos);
    assert.doesNotMatch(JSON.stringify(await api()),/97000001410|documento|@example\.invalid/);
  });
});
