import test from 'node:test';
import assert from 'node:assert/strict';
import {autenticar,consultar,preparar,id} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {consultarPlaca} from '../../apps/painel/lib/entrada.ts';

const foto='data:image/jpeg;base64,'+Buffer.from([255,216,255,...Array(38).fill(0),255,217]).toString('base64');
const invalido={code:'PT422'},ausente={code:'PT404'},conflito={code:'PT409'};
const fiscal={tipo:'Fornecedor',nome:'Oficina de teste',documento:'00000000007102',
  detalhes:{tipoFornecedor:'Preparação de veículos'}};
const checklist=['Chave cópia','Certificado de garantia','Itens de segurança','Manual'];

test('F4-H02 · recebimento e transições da ordem são atômicos e restritos à revenda',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const g=consultar(db,await autenticar(db,4)),b=consultar(db,await autenticar(db,2));
  const vendedor=consultar(db,await autenticar(db,3));
  for(const q of [g,b,vendedor])await q('select public.rp_entrar_conta()');
  const pessoa=async(q,loja,d)=>(await q("select public.rp_pessoas($1,'salvar',$2::jsonb) as p",
    [loja,JSON.stringify(d)]))[0].p.pessoas.find(p=>p.nome===d.nome).id;
  const cliente=await pessoa(g,'1',{tipo:'PF',nome:'Cliente de teste',documento:'97000001410',detalhes:{}});
  const fornecedor=await pessoa(g,'1',fiscal),externo=await pessoa(b,'2',fiscal);
  let atual={id:id(751),versao:0};
  const api=async(acao,d={},q=g,loja='1')=>(await q('select public.rp_preparacao($1,$2,$3::jsonb) as p',
    [loja,acao,JSON.stringify({id:atual.id,versao:atual.versao,...d})]))[0].p.atual;
  const gravar=async(acao,d)=>{atual=await api(acao,d)};
  const veiculo={...consultarPlaca('RPT1A23'),modalidade:'Compra',canal:'Showroom',zeroKm:false,
    autopropelido:false,serie:'',motor:'',detalhes:{},opcionais:'',compra:5000000,venda:6000000};
  const laudo={cliente,etapa:9,estado:'Pintura',fotos:[foto],pericia:'Conferida',documentacao:'Conferida',
    previsoes:[{descricao:'Pintura',valor:70000}],referencia:6000000};
  await gravar('salvar',{veiculo,laudo});
  const ordem={descricao:'Pintura da lateral',responsavel:'Equipe',prazo:'2028-02-29',fornecedor,
    itens:[{descricao:'Tinta',valor:40010},{descricao:'Aplicação',valor:29991}]};
  await assert.rejects(api('ordem',ordem),conflito);
  await gravar('solicitar');
  await gravar('aprovar');
  await t.test('sem execução direta, atuação de vendedor ou interação entre unidades',async()=>{
    await assert.rejects(g("select app_private.executar_servico(1,4,$1,'ordem','{}')",[atual.id]),{code:'42501'});
    for(const acao of ['receber','reabrir','ordem','iniciar','vistoriar','finalizar']){
      await assert.rejects(api(acao,{},vendedor),{code:'PT403'});
      await assert.rejects(api(acao,{},b),ausente);
    }
    for(const errado of [cliente,externo,id(972)])await assert.rejects(api('ordem',{...ordem,fornecedor:errado}),ausente);
  });
  await t.test('RP-052 · checklist parcial, repetição, fechamento e reabertura sem perda',async()=>{
    const dados={itens:checklist.slice(0,3),despachante:'Despachante de teste',observacao:'Parcial',fotos:[foto]};
    const salvar=(ajuste,fechar=false)=>api('receber',{fechar,recebimento:{...dados,...ajuste}});
    await assert.rejects(api('reabrir'),conflito);
    atual=await salvar({});
    assert.equal(atual.recebido,false);
    assert.deepEqual(atual.recebimento,{...dados,fechado:false});
    for(const ajuste of [{itens:[...dados.itens,dados.itens[0]]},{itens:['Outro']},{itens:[1]},
      {despachante:'x'.repeat(121)},{observacao:'x'.repeat(1001)},{fotos:['sem foto']},{fotos:Array(7).fill(foto)}])
      await assert.rejects(salvar(ajuste),invalido);
    await assert.rejects(salvar({},true),invalido);
    atual=await salvar({itens:checklist},true);
    assert.ok(atual.recebido);
    await assert.rejects(salvar({}),conflito);
    await gravar('reabrir');
    assert.equal(atual.recebido,false);
    assert.deepEqual(atual.recebimento.itens,checklist);
    assert.deepEqual(atual.recebimento.fotos,[foto]);
  });
  await t.test('RP-016 · valores positivos, prazo real, fornecedor ativo e autoria no servidor',async()=>{
    for(const ajuste of [{descricao:''},{responsavel:' '},{prazo:'2027-02-29'},{prazo:'2150-01-01'},
      {itens:[]},{itens:Array(21).fill(ordem.itens[0])},{itens:[{descricao:'Tinta',valor:0.5}]},
      {itens:[{descricao:'Tinta',valor:0}]},{itens:[{descricao:'Tinta',valor:99999999999},ordem.itens[1]]}])
      await assert.rejects(api('ordem',{...ordem,...ajuste}),invalido);
    await gravar('ordem',ordem);
    const [os]=atual.ordens;
    assert.equal(os.status,'A fazer');
    assert.equal(os.nomeFornecedor,fiscal.nome);
    assert.equal(os.realizado,0);
    assert.equal(atual.abertas,1);
    await assert.rejects(api('iniciar',{ordem:id(445)}),ausente);
    const d={ordem:os.id};
    await assert.rejects(api('vistoriar',{...d,aprovada:true}),conflito);
    await gravar('iniciar',d);
    await assert.rejects(api('iniciar',d),conflito);
    await assert.rejects(api('finalizar',d),conflito);
    for(const ajuste of [{motivo:'Refazer',fotos:[]},{motivo:' ',fotos:[foto]},{motivo:'Refazer',fotos:['inválida']}])
      await assert.rejects(api('vistoriar',{...d,aprovada:false,...ajuste}),invalido);
    await gravar('vistoriar',{...d,aprovada:false,motivo:'Refazer',fotos:[foto]});
    const [vistoria]=atual.ordens[0].vistorias;
    assert.equal(vistoria.autor,'Gestor de teste');
    assert.ok(vistoria.quando);
    assert.equal(atual.ordens[0].status,'Fazendo');
    await assert.rejects(api('finalizar',d),conflito);
    await assert.rejects(api('vistoriar',{...d,aprovada:true,motivo:'Conferido',fotos:[]}),invalido);
    await assert.rejects(api('vistoriar',{...d,aprovada:true,motivo:'',fotos:[foto]}),invalido);
    await gravar('vistoriar',{...d,aprovada:true,motivo:'Conferido',fotos:[foto]});
    const situacao=ativo=>g("select public.rp_pessoas('1','situacao',$1::jsonb)",[JSON.stringify({id:fornecedor,ativo})]);
    await situacao(false);
    await assert.rejects(api('finalizar',d),ausente);
    assert.deepEqual((await db.query('select id from app_private.custos')).rows,[]);
    await situacao(true);
    // A chave de um pedido de preço não pode impedir a conclusão da ordem.
    const preco={chave:os.id,id:atual.ciclo,versao:1,venda:6090000,motivo:'Preço de teste'};
    await g("select public.rp_financeiro_veiculo('1','preco',$1::jsonb)",[JSON.stringify(preco)]);
    const pedido={...d,versao:atual.versao};
    await gravar('finalizar',pedido);
    await api('finalizar',pedido);
    assert.equal(atual.abertas,0);
    assert.equal(atual.ordens[0].realizado,70001);
    assert.equal(atual.ordens[0].vistorias.length,2);
    await assert.rejects(api('iniciar',d),conflito);
    const {rows}=await db.query('select p.chave,p.fornecedor,r.ciclo,r.peso::int,c.categoria,c.descricao '+
      'from app_private.pedidos_veiculo p join app_private.rateios_veiculo r using(revenda_id,custo) '+
      'join app_private.custos c on c.revenda_id=p.revenda_id and c.id=p.custo where p.revenda_id=1');
    assert.equal(rows.length,1);
    assert.match(rows[0].descricao,/^OS /);
    assert.notEqual(rows[0].chave,os.id);
    assert.deepEqual(rows[0],{chave:rows[0].chave,fornecedor,ciclo:atual.ciclo,peso:70001,categoria:'preparacao',descricao:rows[0].descricao});
  });

  await t.test('o realizado acompanha a correção ou exclusão de custo e repetir não recria a despesa',async()=>{
    const custos=async(acao,dados={})=>(await g("select public.rp_custos_conta('1',$1,$2::jsonb) as p",
      [acao,JSON.stringify(dados)]))[0].p;
    const [titulo]=(await custos('listar')).itens;
    await custos('editar',{...titulo,valor:70555,motivo:'Correção de teste'});
    const revisada=await api('abrir');
    assert.equal(revisada.realizado,70555);
    assert.equal(revisada.ordens[0].realizado,70555);
    await custos('excluir',{id:titulo.id,versao:2,motivo:'Cancelamento de teste'});
    const cancelada=await api('finalizar',{ordem:atual.ordens[0].id,versao:1});
    assert.equal(cancelada.realizado,0);
    assert.equal(cancelada.ordens[0].status,'Finalizado');
    assert.equal(cancelada.ordens[0].realizado,0);
    assert.equal(cancelada.versao,atual.versao);
    assert.deepEqual((await custos('listar')).itens,[]);
  });
});
