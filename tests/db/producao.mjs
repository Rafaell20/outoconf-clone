import test from 'node:test';
import assert from 'node:assert/strict';
import {preparar,autenticar,consultar,id} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {regrasIniciais} from '../../apps/painel/lib/crm-lotes.ts';

test('F6-H06 · proteção de produção nas RPCs da loja ativa',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  assert.deepEqual((await db.query('select producao_restrita from app_private.revendas order by id')).rows,
    [{producao_restrita:false},{producao_restrita:false}]);
  await db.exec('update app_private.revendas set producao_restrita=true where id=1');
  const vaga=(usuario,numero)=>db.query(
    'update app_private.usuario_revenda set acesso_producao=$1 where revenda_id=1 and usuario_id=$2',
    [numero,usuario]);
  await vaga(4,1);
  const q=consultar(db,await autenticar(db,4));
  const api=async(modulo,acao,dados={},loja='1')=>{
    const sql=modulo==='conta'?'select public.rp_conta($1,$2::jsonb) p':
      'select public.rp_'+modulo+'($1,$2,$3::jsonb) p';
    const args=modulo==='conta'?[acao,JSON.stringify({...dados,loja})]:[loja,acao,JSON.stringify(dados)];
    return (await q(sql,args))[0].p;
  };
  const convite={perfil:'Vendedor',nome:'Convite fictício',email:'convite@example.invalid'};
  const portal={id:id(870),portal:'Webmotors',nome:'Portal fictício',ativa:true,publicar:true,
    receber:true,quadro:'Vendas',showroom:true,minimo:1,contato:false};
  const lead={chave:id(871),nome:'Contato de controle',origem:'Webmotors',email:'contato@example.invalid'};
  const manual={...lead,origem:'Manual',chave:id(878)};
  const config={modo:'Fila',minutos:0,disponiveis:[],eventos:true};
  const consulta={id:id(873),versao:1,ativo:true,autorizado:true,tipo:'Histórico',
    protocolo:id(874),resultado:'Concluída'};
  const negado={code:'PT403'};
  const restritas=[
    ['conta','convidar',convite],['anuncios','conta',portal],['anuncios','publicar',{ciclo:id(872)}],
    ...['conexao','atualizar','destacar','remover','sincronizar','processar','conciliar','retorno','venda','lead']
      .map(acao=>['anuncios',acao,{}]),
    ['preparacao','consultar',consulta],
    ['preparacao','conciliar',{id:id(873),versao:1,protocolo:id(874)}],
    ['pessoas','contato',{pessoa:id(875),origem:'SAC',catalogo:'lume-10-2526'}],
    ['crm','captar',lead],['crm','importar',{linhas:[manual,lead]}],['crm','preverImportacao',{linhas:[manual,lead]}],
    ['crm','configurar',config],
    ['crm','configurarAgenda',{negociacaoObrigatoria:true}],
    ['crm','configurarAutomacao',{regras:{...regrasIniciais,posVenda:true,aceite:true}}],
    ['crm','finalizar',{id:id(876),versao:1,status:'Sucesso',vendedor:'4',negociacao:'SIM-'+id(876),tipoNegociacao:'Venda'}],
    ['crm','lote',{id:id(877),itens:[{id:id(876),versao:1}],filtros:{quadro:'Vendas',status:'Todos'},
      destino:{tipo:'Status',status:'Sucesso',vendedor:'4',tipoNegociacao:'Venda'}}],
  ];
  await t.test('sem sessão local não revela a política ou os dados da unidade',async()=>{
    for(const [modulo,acao,dados] of restritas){
      await assert.rejects(api(modulo,acao,dados),{code:'PT401'},modulo+' '+acao);
    }
  });
  await t.test('apenas dois gestores vinculados podem acessar a unidade restrita',async()=>{
    const abrir='select public.rp_entrar_conta() loja';
    const vendedor=consultar(db,await autenticar(db,3));
    const outro=consultar(db,await autenticar(db,1));
    for(const pessoa of [vendedor,outro]){
      await assert.rejects(pessoa(abrir),negado);
      await assert.rejects(pessoa('select public.rp_abrir_sessao()'),negado);
      await assert.rejects(pessoa("select public.rp_estoque('1','listar','{}')"),{code:'PT401'});
      await assert.rejects(pessoa("select public.rp_crm('1','listar','{}')"),{code:'PT401'});
    }
    await assert.rejects(vaga(3,2),{code:'23514'});
    await assert.rejects(vaga(1,3),{code:'23514'});
    await assert.rejects(vaga(1,1),{code:'23505'});
    await vaga(1,2);
    assert.equal((await outro(abrir))[0].loja,'1');
    assert.equal((await outro("select public.rp_conta('painel','{}') p"))[0].p.gestor,true);
    assert.deepEqual((await outro("select public.rp_custos_conta('1','listar','{}') p"))[0].p.itens,[]);
    await vaga(1,null);
    for(const sql of ["select public.rp_conta('painel','{}')","select public.rp_estoque('1','listar','{}')",
      "select public.rp_custos_conta('1','listar','{}')","select public.rp_crm('1','listar','{}')",
      "select public.rp_custos()"]){
      await assert.rejects(outro(sql),{code:'PT401'});
    }
    await assert.rejects(outro(abrir),negado);
    await assert.rejects(outro('select public.rp_abrir_sessao()'),negado);
    await vaga(1,2);
    await assert.rejects(outro(abrir),{code:'PT401'});
    await assert.rejects(outro("select public.rp_conta('painel','{}')"),{code:'PT401'});
    await assert.rejects(outro('select public.rp_abrir_sessao()'),negado);
    const nova=consultar(db,await autenticar(db,1));
    assert.equal((await nova(abrir))[0].loja,'1');
    assert.equal((await nova("select public.rp_conta('painel','{}') p"))[0].p.producaoRestrita,true);
  });
  assert.equal((await q('select public.rp_entrar_conta() loja'))[0].loja,'1');
  await t.test('gestor mantém os cadastros, rascunhos e lançamentos da unidade',async()=>{
    const painel=await api('conta','painel');
    assert.equal(painel.gestor,true);
    assert.equal(painel.producaoRestrita,true);
    assert.deepEqual((await api('anuncios','listar')).veiculos,[]);
    assert.deepEqual((await api('preparacao','listar')).resumos,[]);
    assert.deepEqual((await api('estoque','listar')).veiculos,[]);
    assert.deepEqual((await api('pessoas','listar')).pessoas,[]);
    assert.deepEqual((await api('pessoas','opcoes')).catalogo,[]);
    assert.deepEqual((await api('custos_conta','listar')).itens,[]);
    assert.deepEqual((await api('crm','listar')).leads,[]);
    assert.equal((await api('crm','preverImportacao',{linhas:[manual]})).importacao.novos,1);
    await api('crm','configurarAutomacao',{regras:regrasIniciais});
    assert.deepEqual((await api('crm','executarAutomacao')).leads,[]);
  });
  await t.test('a proteção é aplicada também nas chamadas diretas ao banco',async()=>{
    for(const [modulo,acao,dados] of restritas){
      await assert.rejects(api(modulo,acao,dados),negado,modulo+' '+acao);
    }
    await assert.rejects(api('crm','captar',lead,'2'),{code:'PT404'});
    await assert.rejects(q('update app_private.revendas set producao_restrita=false where id=1'),{code:'42501'});
  });
  await t.test('troca de loja mantém as simulações restritas à filial de teste',async()=>{
    assert.equal((await api('conta','trocar',{destino:'2'})).loja,'2');
    assert.notEqual((await api('conta','painel',{},'2')).producaoRestrita,true);
    assert.ok((await api('pessoas','opcoes',{},'2')).catalogo.length);
    assert.ok((await api('conta','convidar',convite,'2')).equipe.some(e=>e.email===convite.email));
    assert.ok((await api('anuncios','conta',portal,'2')).contas.some(c=>c.id===portal.id));
    const veiculo={placa:'PIL1A99',chassi:'9RPTEST0600000001',marca:'Teste',modelo:'Controle',
      versaoModelo:'Livre',cor:'Prata',tipo:'Carro',km:0,anoFabricacao:'2025',anoModelo:'2025',semFipe:true,
      modalidade:'Compra',canal:'Showroom',zeroKm:false,autopropelido:false,serie:'',motor:'',detalhes:{},
      opcionais:'',compra:5000000,venda:6000000};
    const {atual}=await api('preparacao','salvar',{id:consulta.id,versao:0,veiculo,
      laudo:{etapa:1,fotos:[],previsoes:[]}},'2');
    await api('preparacao','consultar',{...consulta,versao:atual.versao},'2');
    assert.equal((await api('custos_conta','listar',{},'2')).itens[0].valor,1200);
    await api('crm','configurar',config,'2');
    assert.equal((await api('crm','captar',lead,'2')).leads[0].aceite,'pendente');
    assert.equal((await db.query('select 1 from app_private.entregas where revenda_id=2')).rows.length,1);
    const voltou=await api('conta','trocar',{destino:'1'},'2');
    assert.equal(voltou.loja,'1');
    assert.equal(voltou.producaoRestrita,true);
    await assert.rejects(api('crm','captar',lead),negado);
    assert.deepEqual((await api('pessoas','opcoes')).catalogo,[]);
  });
  await t.test('recusas não criam clientes, custos, disparos, entregas ou convites',async()=>{
    for(const tabela of ['pessoas','contatos','custos','avaliacoes','crm_leads','crm_lotes_execucao',
      'crm_disparos','crm_financiamentos','entregas','anuncios_ficha']){
      assert.equal((await db.query('select 1 from app_private.'+tabela+' where revenda_id=1')).rows.length,0,tabela);
    }
    assert.deepEqual((await db.query('select 1 from app_private.equipe where revenda_id=1 and usuario_id is null')).rows,[]);
    assert.deepEqual((await api('crm','listar')).leads,[]);
  });
});
