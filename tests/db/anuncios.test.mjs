import test from 'node:test';
import assert from 'node:assert/strict';
import {preparar,consultar,autenticar,id} from '../apoio/base.mjs';
import {prepararLojas} from '../apoio/lojas.mjs';
import {consultarPlaca,digitoChassi} from '../../apps/painel/lib/entrada.ts';
import {portais,edicaoInicial} from '../../apps/painel/lib/anuncios.ts';

const invalido={code:'PT422'},ausente={code:'PT404'},negado={code:'PT403'},conflito={code:'PT409'};
// Cabeçalho SOF de teste com dimensões em big-endian.
const foto=(n,h=960)=>'data:image/jpeg;base64,'+Buffer.from([255,216,255,192,0,17,8,h>>8,h&255,5,0,3,...Array(38).fill(n),255,217]).toString('base64');
const entrada=n=>{
  const vin='9RPTEST00000000'+String(n).padStart(2,'0');
  return {...consultarPlaca('RPT1A23'),placa:'PIL1A'+String(n).padStart(2,'0'),chassi:vin.slice(0,8)+digitoChassi(vin)+vin.slice(9),
    chave:id(900+n),modalidade:'Compra',canal:'Showroom',zeroKm:false,autopropelido:false,serie:'',motor:'',
    compra:4987654,venda:6000000,opcionais:'Ar',detalhes:{}};
};
const conta=(portal,n)=>({id:id(700+n),portal,nome:portal+' teste '+n,ativa:true,publicar:true,
  receber:true,quadro:n===1?'Prospecção':'Vendas',showroom:true,minimo:1,contato:false});
const contas=[...portais,'Webmotors'].map(conta);
const [web,olx,mobi,pista,web2]=contas.map(x=>x.id);
const obter=(p,ciclo)=>p.veiculos.find(x=>x.id===ciclo);
const oferta=(p,ciclo,conta)=>obter(p,ciclo).ofertas.find(o=>o.conta===conta);

test('F6 · contas, revisão, fila, retorno e baixa simulada',async t=>{
  const db=await preparar();t.after(()=>db.close());await prepararLojas(db);
  const claims=await autenticar(db,4),g=consultar(db,claims),b=consultar(db,await autenticar(db,2));
  const v=consultar(db,await autenticar(db,3));
  const api=async(acao='listar',d={},q=g,loja='1')=>(await q('select public.rp_anuncios($1,$2,$3::jsonb) as p',
    [loja,acao,JSON.stringify(d)]))[0].p;
  await assert.rejects(api(),{code:'PT401'});
  for(const q of [g,b,v])await q('select public.rp_entrar_conta()');
  await t.test('RP-054 · somente gestão da unidade e quatro portais simulados',async()=>{
    for(const acao of ['listar','conta','conexao','configurar','salvar','publicar','atualizar','remover',
      'destacar','processar','sincronizar','conciliar','retorno','lead','venda']){
      await assert.rejects(api(acao,{},v),negado);
      await assert.rejects(api(acao,{},g,'2'),ausente);
    }
    for(const tabela of ['anuncios_loja','anuncios_ficha'])await assert.rejects(g('select * from app_private.'+tabela),{code:'42501'});
    await assert.rejects(api('conta',{...contas[0],token:'ficticio'}),invalido);
    await assert.rejects(api('conta',{...contas[0],portal:'Outro'}),invalido);
    for(const c of contas)await api('conta',c);
    assert.equal((await api()).contas.length,6);
    assert.equal((await api('listar',{},b,'2')).contas.length,1);
    await api('conta',contas[0],b,'2');
  });
  const ids=[];
  const criar=async(n,q=g,loja='1')=>{
    const [{p}]=await q("select public.rp_estoque($1,'entrar',$2::jsonb) as p",[loja,JSON.stringify(entrada(n))]);
    const ciclo=p.veiculos.find(v=>v.placa===entrada(n).placa).id;
    await db.query('insert into app_private.avaliacoes(revenda_id,id,ciclo,veiculo,laudo,status,recebimento) '+
      "values($1,$2,$3,$4,'{}',$5,$6)",[loja,id(540+n),ciclo,JSON.stringify(entrada(n)),
        n<=2?'Aprovada':'Rascunho',JSON.stringify({fechado:n%2===1})]);
    return ciclo;
  };
  for(let i=1;i<=4;i++)ids.push(await criar(i));
  const [ciclo,outro]=ids;
  const filial=await criar(1,b,'2');
  const edicao={...edicaoInicial,revisado:true,manual:true,descricao:'Descrição de teste (11) 98888-0000',
    semContato:'Texto público',precoPortais:6100000,personalizar:true,
    regras:[{conta:web,preco:6200000,versao:'Simulada',plano:'Básico',destaque:false,opcionais:''}]};
  const dados=(x,ed=edicao)=>({ciclo:x.id,versao:x.versao,versaoEstoque:x.versaoEstoque,km:x.km,edicao:ed});
  const alvo=(p,c,cn)=>({ciclo:c,conta:cn,versao:oferta(p,c,cn).versao});
  await t.test('RP-055 · versão, política sem contato e isolamento da ficha',async()=>{
    const p=await api();
    const entrada=dados(obter(p,ciclo));
    await assert.rejects(api('salvar',{...entrada,ciclo:filial}),ausente);
    for(const ajuste of [{precoSite:0},{promocao:0.5},{tags:[1]},{acessorios:['x'.repeat(81)]},
      {revisado:'sim'},{semContato:'Ligue 98888-0000'},{semContato:'wa.me/loja'},
      {semContato:' '},{descricao:'{modelo}'},{descricao:''},{semContato:'(11) 98888-0000'},{semContato:'teste@example.invalid'},{descricao:'x'.repeat(3001)}])
      await assert.rejects(api('salvar',{...entrada,edicao:{...edicao,...ajuste}}),invalido);
    await assert.rejects(api('salvar',{...entrada,fotos:['inválida']}),invalido);
    await assert.rejects(api('salvar',{...entrada,fotos:[foto(1,720)]}),invalido);
    for(const c of ids)await api('salvar',{...dados(obter(p,c)),fotos:[foto(1)]});
    await assert.rejects(api('salvar',entrada),conflito);
    const depois=await api();
    assert.equal(oferta(depois,ciclo,web).descricao,'Texto público');
    assert.doesNotMatch(JSON.stringify(depois),/4987654|base64|criado_por/);
    const p2=await api('listar',{},b,'2');
    await api('salvar',{...dados(obter(p2,filial)),fotos:[foto(1)]},b,'2');
  });
  await t.test('RP-055 · modelo da loja não sobrescreve a edição manual e um novo texto exige revisão',async()=>{
    const p=await api();
    const modelo='{marca} {modelo} {versao} {ano} {km} {opcionais} {garantia} {loja} {telefone} {vazio}';
    await api('configurar',{...p.config,modelo,telefone:'(11) 97777-0000'});
    const semManual={...edicao,manual:false};
    await api('salvar',dados(obter(p,outro),semManual));
    const r=await api('regenerar');
    assert.deepEqual(obter(r,ciclo).edicao,edicao);
    const texto=obter(r,outro).edicao;
    assert.equal(texto.revisado,false);
    assert.ok(texto.descricao.includes(obter(p,outro).marca));
    assert.match(texto.descricao,/97777/);
    assert.doesNotMatch(texto.semContato,/97777|[{}]/);
    assert.notEqual((await api('listar',{},b,'2')).config.modelo,modelo);
    await api('salvar',dados(obter(r,outro)));
  });
  await t.test('RP-023 · somente aprovado e recebido, uma pendência por canal',async()=>{
    const p=await api('sincronizar');
    assert.deepEqual(p.veiculos.filter(x=>x.apto).map(x=>x.id),[ciclo]);
    assert.equal(obter(p,ciclo).ofertas.filter(o=>o.pendente).length,6);
    assert.ok(obter(p,outro).ofertas.every(o=>!o.pendente));
    assert.deepEqual((await api('sincronizar')).veiculos,p.veiculos);
  });
  await t.test('QA-INT-03, QA-ANU-02 · recusa isolada, conexão expirada e conciliação',async()=>{
    const original=(await api()).contas.find(c=>c.id===web);
    await api('conexao',{conta:web,ativa:false});
    const editada=await api('conta',{...original,nome:'Conta renomeada'});
    assert.equal(editada.contas.find(c=>c.id===web).ativa,false);
    await api('sincronizar',{},b,'2');
    assert.ok(oferta(await api('processar',{},b,'2'),filial,web).ativa);
    await api('processar',{conta:olx,resultado:'foto'});
    await api('processar',{conta:pista,resultado:'incerto'});
    const p=await api('processar');
    assert.equal(oferta(p,ciclo,mobi).estado,'Com erro');
    assert.match(oferta(p,ciclo,mobi).erro,/versão/i);
    assert.equal(oferta(p,ciclo,olx).estado,'Com erro');
    assert.equal(oferta(p,ciclo,pista).incerta,true);
    assert.equal(oferta(p,ciclo,web).pendente,true);
    assert.equal(oferta(p,ciclo,web2).ativa,true);
    assert.equal(oferta(p,ciclo,'site').precoPublicado,6000000);
    await api('conciliar',alvo(p,ciclo,pista));
    await api('conexao',{conta:web,ativa:true});
    const x=await api('processar');
    assert.equal(oferta(x,ciclo,web).precoPublicado,6200000);
    assert.deepEqual(oferta(x,ciclo,web2),oferta(p,ciclo,web2));
    assert.equal(oferta(x,ciclo,pista).ativa,true);
    await api('publicar',alvo(x,ciclo,olx));
    const ok=await api('processar',{conta:olx});
    assert.ok(oferta(ok,ciclo,olx).ativa);
    assert.deepEqual(oferta(ok,ciclo,web),oferta(x,ciclo,web));
  });
  await t.test('QA-ANU-01 · troca de capa no estoque desatualiza os destinos de um único ciclo',async()=>{
    const antes=await api();
    const v=obter(antes,ciclo);
    await g("select public.rp_estoque('1','ficha',$1::jsonb)",[JSON.stringify({id:ciclo,versao:v.versaoEstoque,
      tags:[],opcionais:v.opcionais,fotos:[foto(3),foto(1)]})]);
    const mudou=await api();
    assert.deepEqual(obter(mudou,outro),obter(antes,outro));
    assert.ok(obter(mudou,ciclo).ofertas.filter(o=>o.ativa).every(o=>o.estado==='Desatualizado'&&!o.pendente));
    await api('sincronizar',{ciclo});
    const publicada=await api('processar',{ciclo});
    assert.equal(oferta(publicada,ciclo,'site').precoPublicado,6000000);
    assert.equal(oferta(publicada,ciclo,web).precoPublicado,6200000);
    assert.ok(obter(publicada,ciclo).ofertas.filter(o=>o.ativa).every(o=>o.estado==='Publicado'));
  });
  await t.test('RP-024 · alterar km, personalizar preços, trocar a capa e retomar a fila',async()=>{
    const atual=await api();
    const config={...atual.config,automatico:true,pausada:true};
    await api('configurar',config);
    const ed={...edicao,personalizar:false};
    await api('salvar',{...dados(obter(atual,ciclo),ed),km:30000,fotos:[foto(2),foto(1)]});
    const pausa=await api('processar');
    assert.equal(oferta(pausa,ciclo,web).estado,'Desatualizado');
    assert.equal(oferta(pausa,ciclo,web).precoPublicado,6200000);
    const indevido=await api('retorno',alvo(pausa,ciclo,web));
    assert.deepEqual(oferta(indevido,ciclo,web),oferta(pausa,ciclo,web));
    await api('configurar',{...config,pausada:false});
    const primeira=await api('processar');
    assert.equal(oferta(primeira,ciclo,web).precoPublicado,6000000);
    await api('salvar',dados(obter(primeira,ciclo),{...edicao,regras:[...edicao.regras,{...edicao.regras[0],conta:mobi}]}));
    const pronta=await api('processar');
    assert.equal(oferta(pronta,ciclo,web).precoPublicado,6200000);
    assert.equal(oferta(pronta,ciclo,olx).precoPublicado,6100000);
    assert.equal(obter(pronta,ciclo).totalFotos,2);
  });
  await t.test('RP-025 · retorno de anúncio por conta, repetição sem avançar a distribuição',async()=>{
    const o=oferta(await api(),ciclo,web);
    const d={conta:web,externo:o.externo,evento:'EV-1',nome:'Interessado fictício',telefone:'11900000000',email:'',mensagem:'Teste'};
    await api('lead',d);await api('lead',d);
    await assert.rejects(api('lead',{...d,mensagem:'Outra'}),conflito);
    await assert.rejects(api('lead',{...d,externo:'ausente',evento:'EV-2'}),ausente);
    const [{p}]=await g("select public.rp_crm('1','listar','{}') as p");
    assert.equal(p.leads.length,1);
    assert.equal(p.leads[0].aceite,'pendente');
    assert.equal(p.leads[0].ciclo,ciclo);
  });
  await t.test('RP-025 · mesmo código externo e mesmo evento em duas contas para ciclos diferentes',async()=>{
    const p=await api();
    await api('configurar',{...p.config,automatico:false});
    await db.query("update app_private.avaliacoes set recebimento='{\"fechado\":true}' where revenda_id=1 and ciclo=$1",[outro]);
    const q=conta('OLX',81);
    await api('conta',q);
    await api('sincronizar',{ciclo:outro,conta:q.id});
    const ativos=await api('processar',{ciclo:outro,conta:q.id});
    const idRemoto=oferta(ativos,outro,q.id).externo;
    assert.equal(idRemoto,oferta(ativos,ciclo,web).externo);
    const d={conta:q.id,externo:idRemoto,evento:'EV-1',nome:'Segundo contato',telefone:'11900000001',email:'',mensagem:'Teste'};
    await api('lead',d);await api('lead',d);
    const [{p:painel}]=await g("select public.rp_crm('1','listar','{}') as p");
    assert.equal(painel.leads.length,2);
    assert.equal(painel.leads.find(l=>l.nome===d.nome).ciclo,outro);
    assert.equal(painel.leads.find(l=>l.nome===d.nome).origem,'OLX');
    await api('conta',{...q,receber:false});
    await assert.rejects(api('lead',{...d,evento:'EV-2'}),conflito);
    await api('destacar',alvo(ativos,outro,q.id));
    const destaque=await api('processar',{ciclo:outro,conta:q.id});
    assert.ok(oferta(destaque,outro,q.id).destaque);
    await api('remover',alvo(destaque,outro,q.id));
    const retirado=await api('processar',{ciclo:outro,conta:q.id});
    assert.equal(oferta(retirado,outro,q.id).ativa,false);
  });
  await t.test('RP-049 · erros de oferta não se confundem com veículos e contas',async()=>{
    const a=conta('OLX',82),b=conta('Na Pista',83);
    await api('conta',a);await api('conta',b);
    for(const [c,cn] of [[ciclo,a.id],[outro,a.id],[outro,b.id]]){
      await api('sincronizar',{ciclo:c,conta:cn});
      await api('processar',{ciclo:c,conta:cn,resultado:'foto'});
    }
    const {veiculos}=await api();
    const erros=veiculos.flatMap(v=>v.ofertas.filter(o=>o.estado==='Com erro').map(o=>[v.id,o.conta]));
    assert.equal(erros.length,3);
    assert.equal(new Set(erros.map(([c])=>c)).size,2);
    assert.equal(new Set(erros.map(([,cn])=>cn)).size,2);
  });
  await t.test('QA-ANU-03 · retirada prioritária e retorno obsoleto não reativa a oferta',async()=>{
    const p=await api();
    const antigo=alvo(p,ciclo,web);
    await api('venda',{ciclo});
    const removido=await api('processar');
    assert.ok(obter(removido,ciclo).ofertas.every(o=>!o.ativa&&!o.pendente));
    const resposta=await api('retorno',antigo);
    assert.deepEqual(obter(resposta,ciclo).ofertas,obter(removido,ciclo).ofertas);
    await assert.rejects(api('publicar',alvo(removido,ciclo,web)),conflito);
    assert.equal(oferta(await api('listar',{},b,'2'),filial,web).ativa,true);
  });
  await t.test('RF-M04-5 · ciclo periódico revalida a autorização, o intervalo e a pausa',async()=>{
    const apiB=(a,d)=>api(a,d,b,'2');
    const p=await apiB('listar',{});
    const config={...p.config,automatico:true,intervalo:15};
    await apiB('configurar',config);
    await assert.rejects(b('select app_private.anuncios_rotina()'),{code:'42501'});
    const rodar=()=>db.query('select app_private.anuncios_rotina()');
    const vencer=()=>db.exec("update app_private.anuncios_loja set ultima=now()-interval '16 minutes' where revenda_id=2");
    await rodar();
    await b("select public.rp_estoque('2','bloquear',$1::jsonb)",[JSON.stringify({id:filial,
      versao:obter(p,filial).versaoEstoque,bloqueado:true,motivo:'Ajuste de teste'})]);
    await rodar();
    assert.equal(oferta(await apiB('listar',{}),filial,web).ativa,true);
    await apiB('configurar',{...config,pausada:true});
    await vencer();await rodar();
    assert.equal(oferta(await apiB('listar',{}),filial,web).ativa,true);
    await apiB('configurar',config);
    await db.exec('update app_private.usuario_revenda set gerencia_custos=false where revenda_id=2 and usuario_id=2');
    await vencer();await rodar();
    await db.exec('update app_private.usuario_revenda set gerencia_custos=true where revenda_id=2 and usuario_id=2');
    assert.equal(oferta(await apiB('listar',{}),filial,web).ativa,true);
    await rodar();
    const o=oferta(await apiB('listar',{}),filial,web);
    assert.equal(o.ativa,false);
    assert.match(o.logs.at(-1).evento,/retir/i);
  });
  await g('select public.rp_revogar($1)',[claims.session_id]);
  await assert.rejects(api(),{code:'PT401'});
});
