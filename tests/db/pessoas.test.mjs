import test from 'node:test';
import assert from 'node:assert/strict';
import { autenticar, consultar, preparar } from '../apoio/base.mjs';
import { prepararLojas } from '../apoio/lojas.mjs';

const rpc='select public.rp_pessoas($1,$2,$3::jsonb) as painel';
const pessoas=q=>async(loja,acao='listar',dados={})=>(await q(rpc,[loja,acao,JSON.stringify(dados)]))[0].painel;
const pf={tipo:'PF',nome:'Pessoa de teste',documento:'970.000.014-10',nascimento:'1990-01-31',
  telefone:'11900000000',email:'pessoa@example.invalid',detalhes:{bairro:'Bairro fictício'}};
const pj={tipo:'PJ',nome:'Empresa de teste',documento:'77.000.014/0001-30',nascimento:null,
  telefone:'1130000000',email:'empresa@example.invalid',detalhes:{}};
const financeira={...pj,tipo:'Fornecedor',detalhes:{tipoFornecedor:'Financeiras',tabela:'Tabela fictícia'}};
const cartao={...financeira,documento:'77000015000184',detalhes:{tipoFornecedor:'Operadora de cartão',tabela:'1x 2%'}};
const ausente={code:'PT404'},invalido={code:'PT422'};
const vazio={pessoas:[],contatos:[]};

test('F2-H02 e H03 · cadastro, contatos e importação por loja',async t=>{
  const db=await preparar();
  t.after(()=>db.close());
  await prepararLojas(db);
  const claims=await autenticar(db,4);
  const q=consultar(db,claims), g=pessoas(q);
  const x=consultar(db,await autenticar(db,2)), filial=pessoas(x);
  const v=consultar(db,await autenticar(db,3)), vendedor=pessoas(v);
  await assert.rejects(g('1'),{code:'PT401'});
  for(const usuario of [q,x,v])await usuario('select public.rp_entrar_conta()');
  assert.deepEqual(await g('1'),vazio);
  const salvar=d=>g('1','salvar',d);
  const importar=linhas=>g('1','importar',{linhas});

  await t.test('Revenda obrigatória, sem escrita direta ou acesso à outra unidade',async()=>{
    for(const papel of ['anon','service_role','authenticated']){
      const sessao=consultar(db,claims,papel);
      if(papel!=='authenticated')await assert.rejects(pessoas(sessao)('1'),{code:'42501'});
      for(const tabela of ['pessoas','contatos']){
        await assert.rejects(sessao('select * from app_private.'+tabela),{code:'42501'});
        await assert.rejects(sessao('delete from app_private.'+tabela),{code:'42501'});
      }
    }
    for(const acao of ['listar','salvar','editar','situacao','opcoes','contato','importar']){
      await assert.rejects(g('2',acao,pf),ausente);
      await assert.rejects(filial('1',acao,pf),ausente);
      await assert.rejects(vendedor('1',acao,{...pf,perfil:'Revenda'}),{code:'PT403'});
    }
    await assert.rejects(g(null),ausente);
    await assert.rejects(g('1','remover'),invalido);
  });

  await t.test('RP-008 · validação SQL, normalização, homônimos e documento em outra unidade',async()=>{
    for(const dados of [{...pf,nome:' '},{...pf,documento:'97000001411'},{...pf,documento:'00000000000'},
      {...pj,documento:'77000014000131'},{...pj,documento:'97000001410'},{...pf,documento:'970x00001410'},
      {...pf,nascimento:'2025-02-29'},{...pf,nascimento:'2090-12-01'},{...pf,detalhes:{extra:5}},
      {...pf,nome:'a'.repeat(151)},{...pf,telefone:'12345'},{...pf,detalhes:{tipoAnexo:'x'.repeat(1001)}},
      {...pf,detalhes:{['a'.repeat(65)]:'texto'}},{...pf,detalhes:Object.fromEntries(Array.from({length:33},(_,n)=>['campo'+n,'x']))},
      {...pf,detalhes:{constructor:'texto'}},{...pf,detalhes:{[' '+ 'x'.repeat(64)]:'texto'}},
      {...pf,email:'inválido'},{...pf,email:'erro..nome@example.invalid'},{...pf,tipo:'Usuário'}]){
      await assert.rejects(salvar(dados),invalido);
    }
    assert.deepEqual(await g('1'),vazio);
    const primeiro=(await salvar(pf)).pessoas[0];
    assert.deepEqual(primeiro,{...pf,id:primeiro.id,criado:primeiro.criado,documento:'97000001410',ativo:true,versao:1});
    assert.ok(Number.isFinite(Date.parse(primeiro.criado)));
    await assert.rejects(salvar({...pf,documento:'97000001410',nome:'Outro nome'}),{code:'PT409'});
    const outro=await salvar({...pf,documento:'97000001500',nascimento:'1991-03-10'});
    assert.equal(outro.pessoas.length,2);
    const copia=await filial('2','salvar',pf);
    assert.notEqual(copia.pessoas[0].id,primeiro.id);
    const empresa=await salvar(pj);
    assert.equal(empresa.pessoas.find(p=>p.tipo==='PJ').documento,'77000014000130');
  });

  await t.test('RP-009 · tipos condicionais e suspensão isolada e reversível',async()=>{
    for(const tipoFornecedor of ['Financeiras','Operadora de cartão','Desconhecido']){
      await assert.rejects(salvar({...financeira,detalhes:{tipoFornecedor,tabela:' '}}),invalido);
    }
    const fin=(await salvar(financeira)).pessoas.find(p=>p.tipo==='Fornecedor');
    await salvar(cartao);
    const situacao=(id,ativo)=>g('1','situacao',{id,ativo});
    await assert.rejects(situacao(fin.id,'false'),invalido);
    await assert.rejects(filial('2','situacao',{id:fin.id,ativo:false}),ausente);
    const suspensos=await situacao(fin.id,false);
    assert.deepEqual(suspensos.pessoas.filter(p=>!p.ativo),[{...fin,ativo:false,versao:2}]);
    assert.deepEqual(await situacao(fin.id,false),suspensos);
    const ativos=await situacao(fin.id,true);
    assert.deepEqual(ativos.pessoas.find(p=>p.id===fin.id),{...fin,versao:3});
    assert.deepEqual(ativos.pessoas.find(p=>p.documento===cartao.documento).detalhes,cartao.detalhes);
  });

  await t.test('RP-066 · origens de contato preservadas, vínculo local e ativo',async()=>{
    const lista=(await g('1')).pessoas;
    const pessoa=lista.find(p=>p.tipo==='PF').id;
    const opcoes=await g('1','opcoes');
    assert.ok(opcoes.catalogo.length>1);
    const dados={pessoa,origem:'Avaliação',catalogo:opcoes.catalogo[0].id};
    await assert.rejects(filial('2','contato',dados),ausente);
    await assert.rejects(g('1','contato',{...dados,pessoa:lista.find(p=>p.tipo==='Fornecedor').id}),ausente);
    await assert.rejects(g('1','contato',{...dados,origem:'Desconhecida'}),invalido);
    await assert.rejects(g('1','contato',{...dados,catalogo:'inexistente'}),invalido);
    await assert.rejects(g('1','contato',{...dados,veiculo:'Hatch fictício'}),invalido);
    await g('1','contato',dados);
    const {contatos}=await g('1','contato',{pessoa,origem:'Proposta de compra'});
    assert.equal(contatos.length,2);
    assert.ok(contatos.every(c=>c.pessoa===pessoa&&c.id&&Number.isFinite(Date.parse(c.criado))));
    assert.deepEqual(contatos.map(c=>c.origem).sort(),['Avaliação','Proposta de compra']);
    assert.deepEqual((await filial('2')).contatos,[]);
    assert.ok(contatos.some(c=>c.veiculo===opcoes.catalogo[0].nome));
    const alterar={...pf,id:pessoa,versao:1,documento:'97000001500',nome:'Novo nome'};
    await assert.rejects(filial('2','editar',alterar),ausente);
    await assert.rejects(g('1','editar',{...alterar,documento:'97000001410'}),{code:'PT409'});
    await assert.rejects(g('1','editar',{...alterar,documento:'11111111111'}),invalido);
    const alterado=(await g('1','editar',alterar)).pessoas.find(p=>p.id===pessoa);
    assert.equal(alterado.nome,alterar.nome);
    assert.equal(alterado.versao,2);
    await assert.rejects(g('1','editar',alterar),{code:'PT409'});
    await g('1','situacao',{id:pessoa,ativo:false});
    await assert.rejects(g('1','contato',dados),ausente);
    assert.deepEqual((await g('1')).contatos,contatos);
    await g('1','situacao',{id:pessoa,ativo:true});
    const entrada={chave:'00000000-0000-4000-8000-000000009712',modalidade:'Compra',tipo:'Carro',placa:'ABC1D23',
      chassi:'1M8GDM9AXKP042788',km:100,anoModelo:'2026',anoFabricacao:'2025',marca:'Auriva',modelo:'Lume',
      versaoModelo:'Essencial 1.0',cor:'Azul',compra:5000000,venda:6000000,canal:'Showroom',semFipe:false,
      zeroKm:false,autopropelido:false,serie:'',motor:'',opcionais:'',detalhes:{}};
    const estoque=async(acao,d)=>q("select public.rp_estoque('1',$1,$2::jsonb)",[acao,JSON.stringify(d)]);
    await estoque('entrar',entrada);
    const {estoque:[item]}=await g('1','opcoes');
    assert.deepEqual(Object.keys(item).sort(),['id','nome']);
    assert.match(item.nome,/ABC1D23/);
    const contato={pessoa,origem:'WhatsApp',ciclo:item.id};
    await assert.rejects(g('1','contato',{...contato,catalogo:dados.catalogo}),invalido);
    await assert.rejects(filial('2','contato',{...contato,pessoa:(await filial('2')).pessoas[0].id}),ausente);
    assert.equal((await g('1','contato',contato)).contatos[0].veiculo,item.nome);
    await estoque('bloquear',{id:item.id,versao:1,bloqueado:true,motivo:'Revisão de teste'});
    assert.deepEqual((await g('1','opcoes')).estoque,[]);
    await assert.rejects(g('1','contato',contato),ausente);
  });

  await t.test('RP-069 · lote atômico, repetição e duplicação dentro do arquivo',async()=>{
    const nova={...pf,documento:'97000001682'};
    const antes=await g('1');
    await assert.rejects(importar([nova,{...pf,documento:'0'}]),invalido);
    await assert.rejects(importar(Array(31).fill(nova)),invalido);
    assert.deepEqual(await g('1'),antes);
    const linhas=[pf,financeira,nova,{...nova,nome:'Não sobrescrever'}];
    const primeira=await importar(linhas);
    assert.equal(primeira.inseridos,1);
    assert.equal(primeira.pessoas.length,antes.pessoas.length+1);
    assert.equal(primeira.pessoas.find(p=>p.documento===nova.documento).nome,nova.nome);
    assert.deepEqual(await importar(linhas),{...primeira,inseridos:0});
    assert.equal((await importar(Array(30).fill(nova))).inseridos,0);
  });

  await t.test('troca e revogação impedem acesso pela aba antiga',async()=>{
    await q(`select public.rp_conta('trocar','{"loja":"1","destino":"2"}')`);
    await assert.rejects(importar([pf]),ausente);
    assert.deepEqual(await g('2'),await filial('2'));
    await q('select public.rp_revogar($1)',[claims.session_id]);
    await assert.rejects(g('2'),{code:'PT401'});
  });
});
