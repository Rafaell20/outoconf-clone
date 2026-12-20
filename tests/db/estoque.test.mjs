import test from 'node:test';
import assert from 'node:assert/strict';
import { preparar, autenticar, consultar, id } from '../apoio/base.mjs';
import { prepararLojas } from '../apoio/lojas.mjs';
import { digitoChassi } from '../../apps/painel/lib/entrada.ts';

const rpc='select public.rp_estoque($1,$2,$3::jsonb) as painel';
const estoque=q=>async(loja,acao='listar',dados={})=>(await q(rpc,[loja,acao,JSON.stringify(dados)]))[0].painel;
const vin=n=>{
  const base='9TS000000AA'+String(n).padStart(6,'0');
  return base.slice(0,8)+digitoChassi(base)+base.slice(9);
};
const entrada=n=>({
  chave:id(300+n),modalidade:'Compra',tipo:'Carro',placa:'TST'+String(n).padStart(4,'0'),
  chassi:vin(n),km:31500,anoModelo:'2026',anoFabricacao:'2025',
  marca:'Auriva',modelo:'Lume',versaoModelo:'Essencial 1.0',cor:'Azul',compra:5123456,venda:6000000,
  canal:'Showroom',semFipe:false,zeroKm:false,autopropelido:false,serie:'',motor:'',opcionais:'Ar',
  detalhes:{combustivel:'Flex',portas:'4'},
});
// Marcadores e comentário sintéticos. A decodificação visual fica com o teste do navegador.
const foto=n=>'data:image/jpeg;base64,'+Buffer.from([255,216,255,254,0,34,...Array(32).fill(n),255,217]).toString('base64');
const negado={code:'PT403'}, ausente={code:'PT404'}, conflito={code:'PT409'}, invalido={code:'PT422'};
const ficha=(v,tags=[],fotos=[])=>({id:v.id,versao:v.versao,tags,fotos,opcionais:'Kit de teste'});

test('F3-H01, H02 e H04 · ciclo e pátio por loja',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const claims=await autenticar(db,4);
  const g=consultar(db,claims), matriz=estoque(g);
  const x=consultar(db,await autenticar(db,2)), filial=estoque(x);
  const v=consultar(db,await autenticar(db,3)), vendedor=estoque(v);
  await assert.rejects(matriz('1'),{code:'PT401'});
  for(const q of [g,x,v])await q('select public.rp_entrar_conta()');
  const entrar=dados=>matriz('1','entrar',dados);
  const importar=linhas=>matriz('1','importar',{linhas});
  const salvar=dados=>matriz('1','ficha',dados);
  const primeiro={...entrada(1),placa:'TST1A01'};

  await t.test('fronteira SQL · loja ativa, papéis e tabelas privadas',async()=>{
    for(const papel of ['anon','service_role','authenticated']){
      const q=consultar(db,claims,papel);
      if(papel!=='authenticated')await assert.rejects(estoque(q)('1'),{code:'42501'});
      for(const tabela of ['ciclos_estoque','filtros_estoque','bloqueios_estoque']){
        await assert.rejects(q('select * from app_private.'+tabela),{code:'42501'});
        await assert.rejects(q('delete from app_private.'+tabela),{code:'42501'});
      }
    }
    for(const acao of ['listar','entrar','importar','ficha','bloquear','renomear','filtro','exportar','midia','capas']){
      await assert.rejects(matriz('2',acao),ausente);
      await assert.rejects(filial('1',acao),ausente);
      if(!['listar','filtro','exportar','midia','capas'].includes(acao))
        await assert.rejects(vendedor('1',acao,{gestor:true,perfil:'Revenda'}),negado);
    }
    await assert.rejects(matriz(null),ausente);
    await assert.rejects(matriz('1','inexistente'),invalido);
    assert.deepEqual(await matriz('1'),{veiculos:[],clientes:[],filtros:{},gestor:true,exportar:true,verCompra:true});
  });

  await t.test('QA-EST-01 e RP-010 · entrada válida única e conflitos de identificação',async()=>{
    for(const ajuste of [{chave:'incorreta'},{placa:'AAA'},{placa:''},{chassi:'123'},{chassi:'I'.repeat(17)},
      {chassi:'9TS000000AA000001'},{chassi:'1M8GDM9A0KP042788'},
      {autopropelido:true},{modalidade:'Venda'},{tipo:'Outro'},{km:-1},{km:1.5},{km:10000000},
      {compra:-1},{venda:100000000000},{compra:'100'},{canal:'Site'},{cor:''},{marca:' '},
      {modelo:''},{versaoModelo:''},{anoModelo:'2027'},{anoFabricacao:'1899'},{zeroKm:'true'},
      {tipo:'Caminhão',semFipe:true,detalhes:{cabine:'Alta'}},{chassi:'0'.repeat(17)},{marca:'Marca\nTeste'},
      {detalhes:{compra:'oculto'}},{detalhes:{portas:4}},{opcionais:'x'.repeat(601)}])
      await assert.rejects(entrar({...primeiro,...ajuste}),invalido);
    const p=await entrar(primeiro);
    assert.equal(p.veiculos.length,1);
    const item=p.veiculos[0];
    const {chave,...campos}=primeiro;
    assert.deepEqual(item,{...campos,id:item.id,criado:item.criado,origem:'Manual',
      bloqueado:false,versao:1,tags:[],fotos:[],totalFotos:0});
    assert.deepEqual(await entrar(primeiro),p);
    await assert.rejects(entrar({...primeiro,venda:1}),{...conflito,detail:'chave'});
    await assert.rejects(entrar({...entrada(2),chassi:primeiro.chassi}),{...conflito,detail:'chassi'});
    await assert.rejects(entrar({...entrada(2),placa:primeiro.placa}),{...conflito,detail:'placa'});
    await assert.rejects(entrar({...primeiro,chave:id(800)}),{...conflito,detail:'anterior'});
    const outro=(await filial('2','entrar',primeiro)).veiculos[0];
    assert.notEqual(outro.id,item.id);
    await assert.rejects(salvar(ficha(outro)),ausente);
    assert.deepEqual(await matriz('1'),p);
  });

  await t.test('RP-012 e RP-051 · revalidar preços e exportação no pedido atual',async()=>{
    const painel=(await g("select public.rp_conta('painel','{}') as p"))[0].p;
    const membro=painel.equipe.find(m=>m.perfil==='Vendedor');
    const alterar=permissoes=>g("select public.rp_conta('permissoes',$1::jsonb)",
      [JSON.stringify({loja:'1',id:membro.id,permissoes})]);
    const exportar=()=>vendedor('1','exportar',{verCompra:true});
    for(const p of [await vendedor('1'),await exportar()]){
      assert.equal(p.verCompra,false);
      assert.equal(p.gestor,false);
      assert.equal(p.veiculos[0].venda,primeiro.venda);
      assert.doesNotMatch(JSON.stringify(p),/5123456|"compra"|"chave"/);
    }
    await alterar(['viewValorCompra','exportarListaVeiculos']);
    assert.equal((await exportar()).veiculos[0].compra,primeiro.compra);
    await alterar([]);
    await assert.rejects(exportar(),negado);
    assert.equal((await vendedor('1')).veiculos[0].compra,undefined);
    await alterar(['exportarListaVeiculos']);
  });

  await t.test('QA-EST-03 · ordem da capa, limites e recusa de versões antigas',async()=>{
    const item=(await matriz('1')).veiculos[0];
    const valido=ficha(item,['VIP'],[foto(1),foto(2)]);
    for(const fotos of [[foto(1),'inválida',foto(2)],['data:image/jpeg;base64,SGk='],
      ['data:image/jpeg;base64,/9j/4AADAv/Z'],[foto(1).replace('jpeg','png')],
      Array(7).fill(foto(1)),[foto(1)+'A'.repeat(300000)]])
      await assert.rejects(salvar({...valido,fotos}),invalido);
    for(const tags of [['VIP','VIP'],[' '],['x'.repeat(31)],['a,b'],[1],Array.from({length:13},(_,i)=>String(i))])
      await assert.rejects(salvar({...valido,tags}),invalido);
    const salvo=(await salvar(valido)).veiculos[0];
    assert.deepEqual(salvo.fotos,valido.fotos);
    assert.equal(salvo.versao,2);
    await assert.rejects(salvar(valido),conflito);
    const capa=(await salvar(ficha(salvo,['VIP'],[foto(2),foto(1)]))).veiculos[0];
    assert.deepEqual(capa.fotos,[foto(2),foto(1)]);
    const bloquear=versao=>matriz('1','bloquear',{id:capa.id,versao,bloqueado:true,motivo:'Manutenção'});
    await assert.rejects(bloquear(salvo.versao),conflito);
    const bloqueado=(await bloquear(capa.versao)).veiculos[0];
    assert.equal(bloqueado.bloqueado,true);
    assert.equal(bloqueado.totalFotos,2);
    assert.deepEqual(bloqueado.fotos,capa.fotos);
    await assert.rejects(entrar({...entrada(2),placa:primeiro.placa}),conflito);
    assert.equal((await entrar(primeiro)).veiculos[0].versao,4);
  });

  await t.test('RP-050 · lote migrado sem duplicação ou inclusão parcial na divergência',async()=>{
    const moto={...entrada(2),tipo:'Moto',modalidade:'Consignação',marca:'Nivori',modelo:'Brisa',
      versaoModelo:'Urbana 160',anoModelo:'2025'};
    const linhas=[moto,{...moto,chave:id(801)}];
    const lote=await importar(linhas);
    assert.equal(lote.veiculos.length,2);
    assert.equal(lote.veiculos.find(c=>c.tipo==='Moto').origem,'Importação');
    assert.deepEqual(await importar(linhas),lote);
    await assert.rejects(importar([entrada(3),{...entrada(4),placa:moto.placa}]),conflito);
    await assert.rejects(importar([entrada(3),{...entrada(4),km:0.2}]),invalido);
    await assert.rejects(importar(Array(31).fill(moto)),invalido);
    assert.deepEqual(await matriz('1'),lote);
    assert.equal((await db.query('select count(*)::int as n from app_private.custos')).rows[0].n,0);
    const pesado={...entrada(3),semFipe:true,tipo:'Caminhão',modelo:'Livre',placa:'',autopropelido:true,
      serie:'Série de teste',detalhes:{tracao:'6x2',cabine:'Alta'}};
    await entrar(pesado);
    await entrar({...entrada(4),chassi:'1M8GDM9AXKP042788',zeroKm:true,km:0,placa:''});
    assert.equal((await matriz('1')).veiculos.filter(c=>!c.placa).length,2);
  });

  await t.test('QA-EST-03 e RP-051 · carregar fotos somente na ficha ou nas capas solicitadas',async()=>{
    const {veiculos}=await matriz('1');
    const carro=veiculos.find(c=>c.placa===primeiro.placa);
    const moto=veiculos.find(c=>c.tipo==='Moto');
    const externo=(await filial('2')).veiculos[0];
    const fotos=Array.from({length:6},(_,i)=>foto(10+i));
    const edicao=await salvar(ficha(moto,[],fotos));
    assert.deepEqual(edicao.veiculos.find(c=>c.id===moto.id).fotos,fotos);
    assert.deepEqual(edicao.veiculos.find(c=>c.id===carro.id).fotos,[]);
    const bloqueio=await matriz('1','bloquear',{id:moto.id,versao:moto.versao+1,bloqueado:true,motivo:'Inspeção'});
    assert.deepEqual(bloqueio.veiculos.find(c=>c.id===moto.id).fotos,fotos);
    assert.deepEqual(bloqueio.veiculos.find(c=>c.id===carro.id).fotos,[]);
    for(const p of [await matriz('1'),await vendedor('1','exportar'),await entrar(primeiro),
      await vendedor('1','filtro',{filtros:{}})]){
      assert.ok(p.veiculos.every(c=>c.fotos.length===0));
      assert.equal(p.veiculos.find(c=>c.id===carro.id).totalFotos,2);
      assert.equal(p.veiculos.find(c=>c.id===moto.id).totalFotos,6);
      assert.doesNotMatch(JSON.stringify(p),/base64/);
    }
    const midia=await vendedor('1','midia',{id:moto.id,verCompra:true});
    assert.equal(midia.veiculos.length,1);
    assert.equal(midia.veiculos[0].id,moto.id);
    assert.deepEqual(midia.veiculos[0].fotos,fotos);
    assert.equal(midia.veiculos[0].totalFotos,6);
    const capas=await vendedor('1','capas',{ids:[carro.id,moto.id]});
    assert.equal(capas.veiculos.length,2);
    assert.deepEqual(capas.veiculos.find(c=>c.id===carro.id).fotos,[foto(2)]);
    assert.deepEqual(capas.veiculos.find(c=>c.id===moto.id).fotos,[fotos[0]]);
    assert.equal(capas.veiculos.find(c=>c.id===moto.id).totalFotos,6);
    assert.doesNotMatch(JSON.stringify([midia,capas]),/5123456|"compra"/);
    await assert.rejects(vendedor('1','midia',{id:externo.id}),ausente);
    await assert.rejects(vendedor('1','capas',{ids:[carro.id,externo.id]}),ausente);
    await assert.rejects(vendedor('1','capas',{ids:[null]}),invalido);
    await assert.rejects(vendedor('1','capas',{ids:carro.id}),invalido);
  });

  await t.test('RP-011 e RP-053 · filtros privados e renomeação em 25 de 27 ciclos',async()=>{
    const p=await importar(Array.from({length:23},(_,i)=>entrada(i+5)));
    assert.equal(p.veiculos.length,27);
    const ids=p.veiculos.map(c=>c.id);
    const capas=await matriz('1','capas',{ids:ids.slice(0,24)});
    assert.equal(capas.veiculos.length,24);
    assert.ok(capas.veiculos.every(c=>c.fotos.length<=1));
    await assert.rejects(matriz('1','capas',{ids:ids.slice(0,25)}),invalido);
    for(const item of p.veiculos.filter(c=>!c.tags.length).slice(0,24))await salvar(ficha(item,['VIP']));
    const f=(await filial('2')).veiculos[0];
    await filial('2','ficha',ficha(f,['VIP']));
    const filtros={tipo:'Moto',tag:'VIP'};
    await vendedor('1','filtro',{filtros});
    await assert.rejects(vendedor('1','filtro',{filtros:{compra:'oculto'}}),invalido);
    assert.deepEqual((await vendedor('1')).filtros,filtros);
    assert.deepEqual((await matriz('1')).filtros,{});
    const alterado=await matriz('1','renomear',{antes:'VIP',depois:'Destaque'});
    assert.equal(alterado.veiculos.filter(c=>c.tags.includes('Destaque')).length,25);
    assert.equal(alterado.veiculos.filter(c=>c.tags.includes('VIP')).length,0);
    assert.deepEqual((await vendedor('1')).filtros,{...filtros,tag:'Destaque'});
    assert.deepEqual((await filial('2')).veiculos[0].tags,['VIP']);
    await g(`select public.rp_conta('trocar','{"loja":"1","destino":"2"}')`);
    await assert.rejects(entrar(entrada(30)),ausente);
    assert.deepEqual(await matriz('2'),await filial('2'));
    await g('select public.rp_revogar($1)',[claims.session_id]);
    await assert.rejects(matriz('2'),{code:'PT401'});
  });
});

test('F3-H01 e H02 · condições de entrada, exposição comercial e histórico por revenda',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const g=consultar(db,await autenticar(db,4)),b=consultar(db,await autenticar(db,2));
  const v=consultar(db,await autenticar(db,3));
  for(const q of [g,b,v])await q('select public.rp_entrar_conta()');
  const matriz=estoque(g),filial=estoque(b),vendedor=estoque(v);
  const entrar=d=>matriz('1','entrar',d);
  const salvar=async(q,loja,d)=>(await q("select public.rp_pessoas($1,'salvar',$2::jsonb) as p",
    [loja,JSON.stringify(d)]))[0].p.pessoas.find(p=>p.nome===d.nome).id;
  const pessoa={tipo:'PF',nome:'Consignante fictício',documento:'97000001410',detalhes:{}};
  const cliente=await salvar(g,'1',pessoa);
  const externo=await salvar(b,'2',{...pessoa,nome:'Cliente externo'});
  const fornecedor=await salvar(g,'1',{tipo:'Fornecedor',nome:'Oficina fictícia',documento:'00000000007102',
    detalhes:{tipoFornecedor:'Preparação de veículos'}});
  assert.deepEqual((await matriz('1')).clientes,[{id:cliente,nome:pessoa.nome}]);
  assert.deepEqual((await filial('2')).clientes,[{id:externo,nome:'Cliente externo'}]);
  const troca={...entrada(81),modalidade:'Troca',cliente};
  const {compra,...campos}=entrada(82);
  const cons={...campos,modalidade:'Consignação',cliente,repasse:8765432,comissao:34567,
    prazo:'2096-02-29',contrato:'Referência interna'};
  await t.test('validação, nomes de cliente, vínculo ativo local e idempotência',async()=>{
    for(const d of [{...entrada(83),cliente},{...troca,compra:0},{...troca,comissao:0},{...troca,cliente:undefined},
      {...cons,cliente:1},{...cons,compra},{...cons,prazo:'2097-02-29'},{...cons,prazo:'2000-01-01'},
      {...cons,prazo:'2097-1-2'},{...cons,prazo:null},{...cons,contrato:'x'.repeat(121)},
      {...cons,repasse:0},{...cons,repasse:100000000000},{...cons,comissao:-1},{...cons,comissao:0.5}])
      await assert.rejects(entrar(d),invalido);
    for(const errado of [externo,fornecedor,id(9191)])
      await assert.rejects(entrar({...troca,cliente:errado}),ausente);
    await db.query('update app_private.pessoas set ativo=false where revenda_id=1 and id=$1',[cliente]);
    assert.deepEqual((await matriz('1')).clientes,[]);
    await assert.rejects(entrar(cons),ausente);
    await db.query('update app_private.pessoas set ativo=true where revenda_id=1 and id=$1',[cliente]);
    const [avaliado]=(await entrar(troca)).veiculos;
    assert.equal(avaliado.compra,compra);
    assert.equal(avaliado.cliente,cliente);
    assert.equal(avaliado.clienteNome,pessoa.nome);
    const p=await entrar(cons);
    assert.equal(p.veiculos.length,2);
    const c=p.veiculos.find(i=>i.placa===cons.placa);
    assert.ok(!('compra' in c));
    for(const k of ['cliente','repasse','comissao','prazo','contrato'])assert.equal(c[k],cons[k]);
    assert.deepEqual(await entrar(cons),p);
    assert.equal((await db.query('select count(*)::int as n from app_private.custos')).rows[0].n,0);
    await assert.rejects(entrar({...cons,comissao:123}),{...conflito,detail:'chave'});
    assert.equal((await filial('2','entrar',{...cons,cliente:externo})).veiculos[0].cliente,externo);
  });

  await t.test('bloqueio e liberação exigem justificativa, transição e versão',async()=>{
    const [c]=(await matriz('1')).veiculos;
    const estado=(versao,bloqueado,motivo)=>({id:c.id,versao,bloqueado,motivo});
    const mudar=(...args)=>matriz('1','bloquear',estado(...args));
    for(const motivo of [undefined,null,'  ','x'.repeat(301),'a\nb',1])
      await assert.rejects(mudar(1,true,motivo),{...invalido,detail:'motivo'});
    await assert.rejects(filial('2','bloquear',estado(1,true,'Outro')),ausente);
    await assert.rejects(vendedor('1','bloquear',estado(1,true,'Sem acesso')),negado);
    const [bloqueado]=(await mudar(1,true,'  Vistoria interna  ')).veiculos;
    assert.equal(bloqueado.motivoBloqueio,'Vistoria interna');
    await assert.rejects(mudar(1,false,'Obsoleto'),conflito);
    await assert.rejects(mudar(2,true,'Repetido'),conflito);
    await assert.rejects(mudar(2,false,''),invalido);
    const [liberado]=(await mudar(2,false,'Vistoria concluída')).veiculos;
    assert.equal(liberado.versao,3);
    assert.equal(liberado.bloqueado,false);
    assert.equal(liberado.motivoBloqueio,'Vistoria concluída');
    const {rows}=await db.query('select autor::int,bloqueado,versao,motivo from app_private.bloqueios_estoque '+
      'where revenda_id=1 and ciclo=$1 order by versao',[c.id]);
    assert.deepEqual(rows,[{autor:4,bloqueado:true,versao:2,motivo:'Vistoria interna'},
      {autor:4,bloqueado:false,versao:3,motivo:'Vistoria concluída'}]);
  });

  await t.test('gestor, vendedor e vendedor com permissão de ver a base comercial',async()=>{
    const [c]=(await matriz('1')).veiculos;
    const {equipe}=(await g("select public.rp_conta('painel','{}') as p"))[0].p;
    const membro=equipe.find(m=>m.perfil==='Vendedor');
    for(const ver of [false,true]){
      if(ver)await g("select public.rp_conta('permissoes',$1::jsonb)",[JSON.stringify({loja:'1',id:membro.id,
        permissoes:['viewValorCompra','exportarListaVeiculos']})]);
      for(const acao of ['listar','exportar','capas','midia']){
        const p=await vendedor('1',acao,{id:c.id,ids:[c.id],gestor:true,verCompra:true});
        assert.doesNotMatch(JSON.stringify(p),/cliente|Consignante|comissao|prazo|contrato|Vistoria|motivoBloqueio/);
        assert.equal(p.veiculos[0].repasse,ver?cons.repasse:undefined);
        if(!ver)assert.doesNotMatch(JSON.stringify(p),/8765432|5123456|"compra"|"repasse"/);
      }
    }
  });

  await t.test('uma passagem encerrada não conflita e um consignado legado permanece legível',async()=>{
    const [antigo]=(await matriz('1')).veiculos;
    await db.query('update app_private.ciclos_estoque set encerrado_em=now() where revenda_id=1 and id=$1',[antigo.id]);
    const [novo]=(await entrar({...cons,chave:id(990),comissao:0,contrato:undefined})).veiculos;
    assert.notEqual(novo.id,antigo.id);
    assert.equal(novo.comissao,0);
    assert.equal(novo.motivoBloqueio,undefined);
    await assert.rejects(matriz('1','midia',{id:antigo.id}),ausente);
    const legado={...entrada(99),modalidade:'Consignação'};
    const {chave,...dados}=legado;
    // Simular o formato manual anterior à migração sem enfraquecer a RPC atual.
    await db.query("insert into app_private.ciclos_estoque(revenda_id,chave,criado_por,origem,entrada,"+
      "placa,chassi,modelo,compra,venda,opcionais) values(1,$1,4,'Manual',$2,$3,$4,$5,$6,$7,$8)",
      [chave,JSON.stringify(dados),dados.placa,dados.chassi,dados.modelo,dados.compra,dados.venda,dados.opcionais]);
    const [registro]=(await matriz('1')).veiculos;
    assert.equal(registro.placa,dados.placa);
    assert.equal(registro.compra,dados.compra);
    assert.ok(!('repasse' in registro||'cliente' in registro||'comissao' in registro));
    assert.ok(!(await matriz('1','exportar')).clientes);
  });
});
