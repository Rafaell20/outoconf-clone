import test from 'node:test';
import assert from 'node:assert/strict';
import { preparar, consultar, autenticar, id } from '../apoio/base.mjs';

const abrir = 'select public.rp_abrir_sessao() as loja';
const listar = 'select public.rp_custos() as dados';
const criar = 'select public.rp_cadastrar_custo($1,$2,$3,$4,$5,$6,$7) as dados';
const pagar = 'select public.rp_pagar_custo($1,$2) as item';
const dados = [id(20),'Oficina teste','preparacao',3299,'2026-12','2026-12-15','Carro teste'];
const entrar = async (db,n) => {
  const q = consultar(db,await autenticar(db,n));
  await q(abrir);
  return q;
};

// Comparar todas as migrações antes de criar qualquer sessão aleatória.
async function retratoInicial(db) {
  const linhas = async sql => (await db.query(sql)).rows;
  const versoes = await linhas('select arquivo from versoes_teste order by arquivo');
  assert.deepEqual(versoes.map(v=>v.arquivo),[
    '20261219024055_fundacao.sql','20261219024056_conferencia.sql','20261219024057_painel_homologacao.sql',
    '20261219025035_conta.sql','20261219025036_equipe.sql','20261219025038_lojas.sql',
    '20261219130911_sessao_contexto.sql','20261219130912_piloto_unificado.sql','20261219130913_pessoas.sql',
    '20261219133852_estoque.sql','20261219133853_financeiro_veiculo.sql',
    '20261219143947_ajustes_pessoas.sql','20261219143949_ajustes_estoque.sql',
    '20261219144018_avaliacao.sql','20261219144020_servicos.sql','20261219213107_reteste_preparacao.sql',
    '20261219213903_crm.sql','20261219213905_crm_acoes.sql','20261219213908_crm_agenda.sql','20261219213909_crm_lotes.sql',
    '20261220143236_crm_previa.sql','20261220144947_anuncios.sql',
    '20261220185019_producao_restrita.sql',
    '20261220194741_cadastro_equipe.sql','20261220220605_negociacoes.sql',
    '20261220222744_consignacao_reversao.sql','20261220230458_negociacoes_crm_titulos.sql',
    '20261220231604_documentos_negociacao.sql'
  ]);
  const lojas = await linhas(`
    select r.id::int as loja, r.ativa, count(v.usuario_id)::int as vinculos,
           count(*) filter (where u.ativo and v.ativo and v.gerencia_custos)::int as gestores,
           (select count(*)::int from app_private.custos c where c.revenda_id=r.id) as custos
      from app_private.revendas r left join app_private.usuario_revenda v on v.revenda_id=r.id
      left join app_private.usuarios u on u.id=v.usuario_id group by r.id order by r.id`);
  assert.deepEqual(lojas,[
    {loja:1,ativa:true,vinculos:3,gestores:2,custos:0},
    {loja:2,ativa:true,vinculos:2,gestores:2,custos:0},
  ]);
  const permissoes = await linhas(`
    select revenda_id,usuario_id,ativo,gerencia_custos from app_private.usuario_revenda
    order by revenda_id,usuario_id`);
  const esquemas = await linhas(`
    select nspname,nspacl::text from pg_namespace
    where nspname in ('app_private','conferencia','public') order by nspname`);
  const relacoes = await linhas(`
    select n.nspname,c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.relacl::text
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('app_private','conferencia') and c.relkind in ('r','S')
    order by 1,2`);
  const tabelas = relacoes.filter(r=>r.relkind==='r');
  assert.equal(tabelas.length,41);
  assert.deepEqual(tabelas.filter(t=>t.relname.startsWith('negociac')).map(t=>t.relname).sort(),
    ['negociacao_devolucoes','negociacao_historico','negociacao_titulos','negociacoes']);
  for(const tabela of tabelas) assert.ok(tabela.relrowsecurity,tabela.relname);
  const colunas = await linhas(`
    select n.nspname,c.relname,a.attname,format_type(a.atttypid,a.atttypmod) as tipo,
           a.attnotnull,a.attidentity,a.attacl::text,pg_get_expr(d.adbin,d.adrelid) as padrao
    from pg_attribute a join pg_class c on c.oid=a.attrelid
    join pg_namespace n on n.oid=c.relnamespace
    left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
    where n.nspname in ('app_private','conferencia') and c.relkind='r' and a.attnum>0 and not a.attisdropped
    order by 1,2,a.attnum`);
  const restricoes = await linhas(`
    select n.nspname,c.conrelid::regclass::text as tabela,c.conname,pg_get_constraintdef(c.oid) as regra
    from pg_constraint c join pg_namespace n on n.oid=c.connamespace
    where n.nspname in ('app_private','conferencia') order by 1,2,3`);
  const indices = await linhas(`
    select schemaname,tablename,indexname,indexdef from pg_indexes
    where schemaname in ('app_private','conferencia') order by 1,2,3`);
  const politicas = await linhas(`
    select schemaname,tablename,policyname,permissive,roles::text,cmd,qual,with_check from pg_policies
    where schemaname in ('app_private','conferencia') order by 1,2,3`);
  assert.equal(politicas.length,8);
  const funcoes = await linhas(`
    select n.nspname,p.proname,pg_get_functiondef(p.oid) as definicao,p.proacl::text
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('app_private','conferencia','public') and p.prokind='f' order by 1,2,3`);
  assert.equal(funcoes.filter(f=>f.nspname==='public' && f.proname.startsWith('rp_')).length,18);
  return {versoes,lojas,permissoes,esquemas,relacoes,colunas,restricoes,indices,politicas,funcoes};
}

let referencia;
for (const rodada of [1,2]) test('F0-H05 · migrações, vínculo e persistência #' + rodada, async t => {
  const db = await preparar();
  try {
    await t.test('F0-H01 · INF-02 · reconstruir esquema, RLS, privilégios e duas lojas',async()=>{
      const atual = await retratoInicial(db);
      if(rodada===1) referencia=atual;
      else assert.deepEqual(atual,referencia);
    });
    const claims = await autenticar(db,1);
    const a = consultar(db,claims);
    const b = await entrar(db,2);
    await t.test('bloquear anônimo, vínculo ambíguo, vendedor, sessão forjada e metadados', async () => {
      for (const role of ['anon','service_role']) {
        const q = consultar(db,claims,role);
        for (const sql of [abrir,listar,'select public.rp_sair()']) await assert.rejects(q(sql),{code:'42501'});
        await assert.rejects(q(criar,dados),{code:'42501'});
        await assert.rejects(q(pagar,[id(99),dados[5]]),{code:'42501'});
      }
      const vendedor = consultar(db,{...await autenticar(db,3), user_metadata:{gerencia_custos:true}});
      await assert.rejects(vendedor(abrir),{code:'PT403'});
      await assert.rejects(vendedor(criar,dados),{code:'PT401'});
      await assert.rejects(entrar(db,4),{code:'PT403'});
      await assert.rejects(consultar(db,{...claims,sub:id(2)})(abrir),{code:'PT403'});
      await assert.rejects(a(listar),{code:'PT401'});
      assert.deepEqual(await a(abrir),[{loja:'1'}]);
      assert.deepEqual(await a(abrir),[{loja:'1'}]);
      assert.deepEqual(await a(listar),[{dados:{loja:'1',itens:[]}}]);
    });
    const [{dados:primeiro}] = await a(criar,dados);
    const item = primeiro.item;
    await t.test('mesma chave por loja, resposta mínima e conflito de conteúdo', async () => {
      assert.deepEqual(primeiro,{criado:true,item:{id:item.id,descricao:dados[1],categoria:dados[2],
        valor:dados[3],competencia:dados[4],vencimento:dados[5],veiculo:dados[6],pagamento:null}});
      assert.deepEqual(await a(criar,dados),[{dados:{criado:false,item}}]);
      await assert.rejects(a(criar,[...dados.slice(0,6),'outro']),{code:'PT409'});
      for (const [i,valor] of [[1,' '],[2,'outra'],[3,0],[4,'2026-13'],[5,'1990-10-10'],[6,'']]) {
        const invalido = [...dados]; invalido[0]=id(25); invalido[i]=valor;
        await assert.rejects(a(criar,invalido),{code:'PT422'});
      }
      const [{dados:outro}] = await b(criar,dados);
      assert.notEqual(outro.item.id,item.id);
      assert.deepEqual(await b(listar),[{dados:{loja:'2',itens:[outro.item]}}]);
      await assert.rejects(b(pagar,[item.id,dados[5]]),{code:'PT404'});
      assert.deepEqual(await b('select id from app_private.custos where revenda_id=1'),[]);
      await assert.rejects(b('delete from app_private.custos'),{code:'42501'});
      await assert.rejects(b('update app_private.custos set valor=0.01'),{code:'42501'});
    });
    await t.test('baixa única, revogação e nova entrada preservam o custo', async () => {
      const args = [item.id,dados[5]];
      await assert.rejects(a(pagar,[item.id,null]),{code:'PT422'});
      const pago = {...item,pagamento:dados[5]};
      assert.deepEqual(await a(pagar,args),[{item:pago}]);
      assert.deepEqual(await a(pagar,args),[{item:pago}]);
      await assert.rejects(a(pagar,[item.id,'2026-12-16']),{code:'PT409'});
      await a('select public.rp_sair()');
      await assert.rejects(a(listar),{code:'PT401'});
      await assert.rejects(a(abrir),{code:'PT403'});
      const nova = await entrar(db,1);
      assert.deepEqual(await nova(listar),[{dados:{loja:'1',itens:[pago]}}]);
      await db.exec('update app_private.usuario_revenda set gerencia_custos=false where usuario_id=1');
      await assert.rejects(nova(listar),{code:'PT403'});
      await assert.rejects(nova(pagar,args),{code:'PT403'});
      assert.deepEqual(await nova('select * from app_private.custos'),[]);
      assert.equal((await db.query('select * from app_private.entregas')).rows.length,0);
      assert.equal((await db.query('select * from conferencia.itens')).rows.length,0);
    });
  } finally { await db.close(); }
});
