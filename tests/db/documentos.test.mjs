import test from 'node:test';
import assert from 'node:assert/strict';
import {autenticar,consultar,id,preparar} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {digitoChassi} from '../../apps/painel/lib/entrada.ts';

const negado={code:'PT403'},ausente={code:'PT404'},conflito={code:'PT409'},invalido={code:'PT422'};
const signatarios=[
  {nome:'Comprador de teste',email:'comprador@example.invalid',papel:'Comprador'},
  {nome:'Representante de teste',email:'representante@example.invalid',papel:'Representante'}
];
const prazo='2096-02-29';
const texto='{{loja.nome}} · {{negociacao.tipo}} {{negociacao.numero}}\n'+
  '{{cliente.nome}} · {{veiculo.placa}} · {{veiculo.modelo}}\n{{negociacao.total}}\n{{pagamentos.tabela}}';
const titulo='Minuta fictícia sem efeito jurídico';
const versao=({id,versao})=>({id,versao});
const documento=(p,d)=>p.documentos.find(x=>x.id===d.id);
const enviar=d=>({documento:d.id,prazo,signatarios});
const assinar=(d,indice=0)=>({documento:d.id,indice,resultado:'assinar'});
const cancelar=d=>({documento:d.id,motivo:'Revisão de teste'});
const venda=(n,cliente,c)=>({chave:id(30000+n),tipo:'Venda',cliente,ciclo:c.id,versaoEstoque:c.versao,
  desconto:0,servicos:0,pagamentos:[{forma:'PIX',valor:1000000,vencimento:'2027-01-02'},
    {forma:'Boleto',valor:5000000,vencimento:'2027-02-03'}]});
function entrada(n){
  const vin='9TS000000AA'+String(n).padStart(6,'0');
  return {chave:id(31000+n),modalidade:'Compra',tipo:'Carro',placa:'DOC'+String(n).padStart(4,'0'),
    chassi:vin.slice(0,8)+digitoChassi(vin)+vin.slice(9),km:21000,anoModelo:'2026',anoFabricacao:'2025',
    marca:'Auriva',modelo:'Lume',versaoModelo:'Essencial',cor:'Azul',compra:4200000,venda:6000000,
    canal:'Showroom',semFipe:true,zeroKm:false,autopropelido:false,serie:'',motor:'',opcionais:'',detalhes:{}};
}

test('F7-H03 · emissão, revisões e eventos simulados por loja e negociação',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const sql=async(texto,args=[])=>(await db.query(texto,args)).rows;
  const gestor=consultar(db,await autenticar(db,4)),vendedor=consultar(db,await autenticar(db,3));
  const filial=consultar(db,await autenticar(db,2));
  for(const q of [gestor,vendedor,filial])await q('select public.rp_entrar_conta()');
  const modulo=fn=>async(acao,d={},q=gestor,loja='1')=>
    (await q('select public.'+fn+'($1,$2,$3::jsonb) p',[loja,acao,JSON.stringify(d)]))[0].p;
  const pessoas=modulo('rp_pessoas'),estoque=modulo('rp_estoque'),neg=modulo('rp_negociacoes'),rpc=modulo('rp_documentos');
  const nome='Cliente {{loja.nome}}';
  const pessoa=async(nome,documento,q=gestor,loja='1')=>(await pessoas('salvar',{tipo:'PF',nome,documento,detalhes:{}},q,loja))
    .pessoas.find(x=>x.nome===nome).id;
  const cliente=await pessoa(nome,'97000001410'),externo=await pessoa(nome,'97000001410',filial,'2');
  const criar=async(n,c=cliente,d=entrada(n),q=gestor,loja='1')=>{
    const v=(await estoque('entrar',d,q,loja)).veiculos.find(x=>x.placa===d.placa);
    const pedido=venda(n,c,v);
    return (await neg('criar',pedido,q,loja)).negociacoes.find(x=>x.chave===pedido.chave);
  };
  const transicao=async(acao,n,extra={})=>(await neg(acao,{...versao(n),...extra})).negociacoes.find(x=>x.id===n.id);
  const n=await transicao('aprovar',await criar(1)),outra=await criar(2);
  const estrangeira=await criar(1,externo,entrada(1),filial,'2');
  const api=(acao='listar',d={},negociacao=n.id,q=gestor,loja='1')=>rpc(acao,{negociacao,...d},q,loja);
  const eventos=d=>sql('select acao,indice,quando,concluido from app_private.documento_eventos where revenda_id=1 and documento=$1 order by ordem',[d.id]);
  const negocio=async()=>(await neg('listar')).negociacoes.find(x=>x.id===n.id);
  const antes=await negocio();
  const modelo={chave:id(32001),titulo,texto};
  await assert.rejects(api('listar',{},n.id,consultar(db,{})),{code:'PT401'});

  await t.test('Privilégios explícitos e isolamento em cada ação, inclusive download',async()=>{
    for(const acao of ['listar','publicar','emitir','obter','enviar','cancelar','evento']){
      await assert.rejects(api(acao,{},n.id,vendedor),negado);
      await assert.rejects(api(acao,{},n.id,gestor,'2'),ausente);
      await assert.rejects(api(acao,{},n.id,filial,'2'),ausente);
    }
    for(const papel of ['anon','service_role','authenticated']){
      const q=consultar(db,{},papel);
      if(papel!=='authenticated')await assert.rejects(api('listar',{},n.id,q),{code:'42501'});
      for(const tabela of ['documento_modelos','documento_emissoes','documento_eventos']){
        await assert.rejects(q('select * from app_private.'+tabela),{code:'42501'});
        await assert.rejects(q('delete from app_private.'+tabela),{code:'42501'});
      }
    }
    assert.deepEqual(await api(),{simulacao:true,modelos:[],documentos:[]});
    await assert.rejects(api('listar',{cliente}),invalido);
  });
  await t.test('RP-029 · validação do modelo antes da publicação',async()=>{
    for(const ajuste of [{titulo:' '},{titulo:'x'.repeat(101)},{texto:' '},{texto:'x'.repeat(6001)},
      {texto:'{{cliente.cpf}}'},{texto:'{{cliente.nome}'},{texto:'título }}'},{chave:'inválida'},{html:true}])
      await assert.rejects(api('publicar',{...modelo,...ajuste}),invalido);
    assert.deepEqual((await api()).modelos,[]);
  });
  const publicado=await api('publicar',modelo),m1=publicado.modelos[0];
  const emissao={chave:id(33001),versao:n.versao,modelo:m1.id};
  await t.test('Emissão exige versão aprovada ou finalizada e usa apenas os valores do banco',async()=>{
    assert.deepEqual(await api('publicar',modelo),publicado);
    await assert.rejects(api('publicar',{...modelo,texto:'Outro texto'}),conflito);
    await assert.rejects(api('emitir',{...emissao,versao:n.versao-1}),conflito);
    await assert.rejects(api('emitir',{...emissao,versao:outra.versao},outra.id),conflito);
    await assert.rejects(api('emitir',{...emissao,total:1}),invalido);
    assert.deepEqual((await api('listar',{},estrangeira.id,filial,'2')).modelos,[]);
    assert.deepEqual((await api()).documentos,[]);
  });
  const emitido=await api('emitir',emissao),d1=emitido.documentos[0];
  await t.test('QA-NEG-01 · original imutável, sem substituição recursiva e com parcelas em reais',async()=>{
    assert.deepEqual(await api('emitir',emissao),emitido);
    await assert.rejects(api('emitir',{...emissao,chave:id(33002)}),conflito);
    assert.equal(d1.estado,'Rascunho');
    assert.equal(d1.total,6000000);
    assert.equal(d1.modelo,m1.id);
    assert.equal(d1.versaoModelo,1);
    assert.ok(d1.conteudo.includes(nome));
    for(const parte of ['Matriz','Venda','DOC0001','Lume','60.000,00','PIX','10.000,00','02/01/2027','Boleto','50.000,00','03/02/2027'])
      assert.ok(d1.conteudo.includes(parte),parte);
    const obter={documento:d1.id};
    assert.deepEqual((await api('obter',obter)).documentos,[d1]);
    await assert.rejects(api('obter',obter,outra.id),ausente);
    await assert.rejects(api('obter',obter,estrangeira.id,filial,'2'),ausente);
    await assert.rejects(api('obter',obter,n.id,vendedor),negado);
    await sql("update app_private.equipe set perfil='Vendedor' where revenda_id=1 and usuario_id=4");
    try{await assert.rejects(api('obter',obter),negado)}
    finally{await sql("update app_private.equipe set perfil='Revenda' where revenda_id=1 and usuario_id=4")}
    await gestor("select public.rp_conta('trocar',$1::jsonb)",[JSON.stringify({loja:'1',destino:'2'})]);
    try{await assert.rejects(api('obter',obter),ausente)}
    finally{await gestor("select public.rp_conta('trocar',$1::jsonb)",[JSON.stringify({loja:'2',destino:'1'})])}
  });
  await t.test('RP-030 · prazo, documento e signatários obrigatórios, distintos e completos',async()=>{
    const dados=enviar(d1),s=signatarios[0];
    for(const ajuste of [{documento:undefined},{prazo:'2020-01-01'},{prazo:'2027-02-29'},{signatarios:[]},
      {signatarios:[s,{...s,email:' '+s.email.toUpperCase()+' '}]},{signatarios:[{...s,email:'invalido'}]},
      {signatarios:[{...s,papel:' '}]},{signatarios:[{...s,nome:' '}]},{signatarios:[{...s,assinadoEm:'ontem'}]},
      {signatarios:Array.from({length:9},(_,i)=>({...s,email:i+'@example.invalid'}))}])
      await assert.rejects(api('enviar',{...dados,...ajuste}),invalido);
    await assert.rejects(api('evento',assinar(d1)),conflito);
    assert.deepEqual(await eventos(d1),[]);
    await api('enviar',dados);
    await assert.rejects(api('enviar',dados),conflito);
    await assert.rejects(api('evento',{...assinar(d1),resultado:'recusar'}),invalido);
    await assert.rejects(api('evento',assinar(d1,2)),invalido);
    const recusa=await api('evento',{...assinar(d1),resultado:'recusar',motivo:'Refazer prazo'});
    assert.equal(documento(recusa,d1).estado,'Recusado');
    assert.equal(documento(recusa,d1).motivo,'Refazer prazo');
  });
  const m2=(await api('publicar',{...modelo,chave:id(32002),anterior:m1.id,texto:'Segunda versão'})).modelos[0];
  const publicar3={...modelo,chave:id(32003),anterior:m2.id};
  await t.test('RP-029 · restaurar cria uma revisão e mantém a versão já emitida',async()=>{
    assert.equal(m2.grupo,m1.grupo);
    assert.equal(m2.versao,2);
    await assert.rejects(api('publicar',{...publicar3,anterior:m1.id}),conflito);
    await assert.rejects(api('emitir',{...emissao,chave:id(33003)}),conflito);
    const restaurado=await api('publicar',publicar3);
    assert.deepEqual(restaurado.modelos.map(m=>m.versao),[3,2,1]);
    assert.equal(restaurado.modelos[0].texto,m1.texto);
    assert.equal(documento(restaurado,d1).conteudo,d1.conteudo);
  });
  const m3=(await api()).modelos[0];
  const d2=(await api('emitir',{...emissao,chave:id(33004),modelo:m3.id})).documentos[0];
  await t.test('QA-NEG-02 e RP-030 · ignorar versão antiga e registrar duas assinaturas uma única vez',async()=>{
    assert.equal(d2.versao,2);
    assert.equal(d2.versaoModelo,3);
    assert.equal(d2.conteudo,d1.conteudo);
    const p=await api('enviar',enviar(d2));
    const progresso=p=>documento(p,d2).signatarios.filter(s=>s.assinadoEm).length;
    assert.equal(progresso(p),0);
    await assert.rejects(api('obter',{documento:d2.id},outra.id),ausente);
    assert.deepEqual((await api('listar',{},outra.id)).documentos,[]);
    assert.deepEqual((await api('listar',{},estrangeira.id,filial,'2')).documentos,[]);
    await assert.rejects(api('evento',assinar(d1)),conflito);
    const parcial=await api('evento',assinar(d2));
    assert.equal(progresso(parcial),1);
    assert.equal(documento(parcial,d2).estado,'Pendente');
    assert.deepEqual(await api('evento',assinar(d2)),parcial);
    const final=await api('evento',assinar(d2,1));
    assert.equal(progresso(final),2);
    assert.equal(documento(final,d2).estado,'Assinado');
    assert.ok(Number.isFinite(Date.parse(documento(final,d2).concluidoEm)));
    for(const i of [0,1])assert.deepEqual(await api('evento',assinar(d2,i)),final);
    await assert.rejects(api('evento',assinar(d1)),conflito);
    await assert.rejects(api('cancelar',cancelar(d2)),conflito);
    const trilha=await eventos(d2);
    assert.deepEqual(trilha.map(e=>e.acao),['enviar','assinar','assinar']);
    assert.equal(trilha.filter(e=>e.concluido).length,1);
    assert.deepEqual((await api('obter',{documento:d1.id})).documentos,[documento(final,d1)]);
    assert.deepEqual(await negocio(),antes);
    assert.deepEqual(await sql('select id from app_private.negociacao_titulos'),[]);
  });

  async function emitir(negociacao,chave,modelo=m3){
    const p=await api('emitir',{chave:id(chave),modelo:modelo.id,versao:negociacao.versao},negociacao.id);
    return p.documentos[0];
  }
  await t.test('Prazo expirado ou cancelamento impedem retornos tardios e reenvios',async()=>{
    const aprovada=await transicao('aprovar',outra);
    const acao=(op,d)=>api(op,d,aprovada.id);
    const minuta=await emitir(aprovada,33005);
    await acao('enviar',enviar(minuta));
    await sql(`update app_private.documento_eventos set prazo='2020-01-01'
      where revenda_id=1 and documento=$1 and acao='enviar'`,[minuta.id]);
    await assert.rejects(acao('evento',assinar(minuta)),conflito);
    await assert.rejects(acao('cancelar',{documento:minuta.id,motivo:'  '}),invalido);
    const p=await acao('cancelar',cancelar(minuta));
    assert.equal(documento(p,minuta).estado,'Cancelado');
    await assert.rejects(acao('evento',assinar(minuta)),conflito);
    const nova=await emitir(aprovada,33006);
    await acao('enviar',enviar(nova));
    await assert.rejects(acao('evento',assinar(minuta)),conflito);
    await transicao('cancelar',aprovada,{motivo:'Proposta encerrada'});
    await assert.rejects(acao('evento',assinar(nova)),conflito);
    assert.equal(documento(await acao('listar'),nova).estado,'Cancelado');
    assert.deepEqual((await eventos(nova)).map(e=>e.acao),['enviar','cancelar']);
  });

  await t.test('Reversão cancela envelopes abertos e conserva o documento já assinado',async()=>{
    const finalizada=await transicao('finalizar',n);
    const firmado=documento(await api(),d2);
    const modeloExtra=(await api('publicar',{...modelo,chave:id(32004),titulo:'Entrega'})).modelos[0];
    const minuta=await emitir(finalizada,33007,modeloExtra);
    await api('enviar',enviar(minuta));
    await api('evento',assinar(minuta));
    const antes=await sql('select * from app_private.negociacao_titulos where negociacao=$1 order by ordem',[n.id]);
    assert.deepEqual(antes.map(t=>t.estado),['Pendente','Pendente']);
    await transicao('reverter',finalizada,{motivo:'Conferência concluída'});
    const p=await api();
    assert.equal(documento(p,minuta).estado,'Cancelado');
    assert.deepEqual(documento(p,d2),firmado);
    assert.equal(documento(p,d1).estado,'Recusado');
    await assert.rejects(api('evento',assinar(minuta,1)),conflito);
    assert.deepEqual((await eventos(minuta)).map(e=>e.acao),['enviar','assinar','cancelar']);
    const depois=await sql('select * from app_private.negociacao_titulos where negociacao=$1 order by ordem',[n.id]);
    assert.deepEqual(depois,antes.map(t=>({...t,estado:'Cancelado'})));
  });

  await t.test('QA-NEG-05 · termo de consignação identifica o proprietário sem criar obrigação de compra',async()=>{
    const dono=await pessoa('Consignante fictício','00000000191');
    const veiculo={...entrada(3),modalidade:'Consignação',compra:undefined,repasse:4900000,
      cliente:dono,comissao:0,prazo:'2096-12-20',contrato:'Termo de teste 03'};
    const consignada=await transicao('aprovar',await criar(3,cliente,veiculo));
    const acao=(op,d)=>api(op,d,consignada.id);
    const termo={chave:id(32005),titulo:'Termo fictício',texto:
      '{{consignacao.proprietario}} · {{consignacao.prazo}} · {{consignacao.repasse}}'};
    const m=(await acao('publicar',termo)).modelos[0];
    const propria=await transicao('aprovar',await criar(4));
    await assert.rejects(emitir(propria,33008,m),{...invalido,detail:'texto'});
    const termo1=await emitir(consignada,33009,m);
    for(const campo of ['Consignante fictício','20/12/2096','49.000,00'])assert.ok(termo1.conteudo.includes(campo),campo);
    const envio=d=>({...enviar(d),signatarios:[{...signatarios[0],papel:'Proprietário'}]});
    await acao('enviar',envio(termo1));
    await acao('evento',{...assinar(termo1),resultado:'recusar',motivo:'Corrigir termo'});
    const termo2=await emitir(consignada,33010,m);
    await acao('enviar',envio(termo2));
    const p=await acao('evento',assinar(termo2));
    assert.deepEqual(p.documentos.map(d=>d.estado),['Assinado','Recusado']);
    assert.deepEqual(await sql('select cliente_id,compra from app_private.ciclos_estoque where revenda_id=1 and placa=$1',
      [veiculo.placa]),[{cliente_id:dono,compra:null}]);
    assert.deepEqual(await sql('select id from app_private.negociacao_titulos where negociacao=$1',[consignada.id]),[]);
  });

  await t.test('Mesmo uma loja sem restrição exige servidor do piloto para simular',async()=>{
    await db.exec("set rp.piloto_documentos = 'inativo'");
    try{
      const alvo=await transicao('aprovar',await criar(6));
      const acao=(op,d)=>api(op,d,alvo.id);
      assert.equal((await acao('listar',{})).simulacao,false);
      await assert.rejects(acao('enviar',{documento:id(33000)}),negado);
      await assert.rejects(acao('evento',{documento:id(33000)}),negado);
    }finally{await db.exec("set rp.piloto_documentos = 'ativo'")}
  });

  await t.test('Produção restrita disponibiliza minutas sem simular assinatura ou envio',async()=>{
    const ativa=await transicao('aprovar',await criar(5));
    await db.exec(`update app_private.usuario_revenda set acesso_producao=1 where revenda_id=1 and usuario_id=4;
      update app_private.revendas set producao_restrita=true where id=1`);
    const acao=(op,d)=>api(op,d,ativa.id);
    const publicado=await acao('publicar',{...modelo,chave:id(32006),titulo:'Produção restrita'});
    assert.equal(publicado.simulacao,false);
    const minuta=await emitir(ativa,33011,publicado.modelos[0]);
    assert.deepEqual((await acao('obter',{documento:minuta.id})).documentos,[minuta]);
    await assert.rejects(acao('enviar',enviar(minuta)),negado);
    await assert.rejects(acao('evento',assinar(minuta)),negado);
    assert.deepEqual(await eventos(minuta),[]);
    const cancelado=await acao('cancelar',cancelar(minuta));
    assert.equal(documento(cancelado,minuta).estado,'Cancelado');
  });
});
