import test from 'node:test';
import assert from 'node:assert/strict';
import {validarLote,formatarDocumento,formatarTelefone} from '../../apps/painel/lib/pessoas.ts';
import {lerPlanilha,colunas} from '../../apps/painel/lib/pessoas-xlsx.ts';
import * as XLSX from 'xlsx';

// Sequências sintéticas com zeros iniciais. Os dois últimos dígitos são verificadores.
const pf={nome:'Pessoa de teste',tipo:'PF',documento:'00000000191'};
const pj={nome:'Empresa fictícia',tipo:'PJ',documento:'00000000007102'};
const fornecedor={...pj,tipo:'Fornecedor',detalhes:{tipoFornecedor:'Outros'}};
const cadastrado=(p,i)=>({...p,id:String(i+1),ativo:true,criado:'2026-12-19'});

test('F2 · modelo XLSX identifica documento repetido, CPF inválido e nascimento impossível',async()=>{
  const pasta=XLSX.utils.book_new();
  const linha=(doc,data)=>['PF','Pessoa fictícia',doc,'','',data,'',''];
  const folha=XLSX.utils.aoa_to_sheet([colunas,linha(pf.documento,'29/02/2000'),
    linha(pf.documento,'29/02/2000'),linha('00000000199',''),linha('00000000272','31/02/2020')]);
  XLSX.utils.book_append_sheet(pasta,folha,'Pessoas');
  const arquivo=new File([XLSX.write(pasta,{type:'buffer',bookType:'xlsx'})],'modelo.xlsx');
  const previa=validarLote(await lerPlanilha(arquivo),[]).previa;
  assert.deepEqual(previa.map(p=>p.estado),['aceita','duplicada','invalida','invalida']);
  assert.match(previa[2].motivo,/CPF/i);
  assert.match(previa[3].motivo,/nascimento/i);
});

test('F2 · documentos, telefone e responsável preservam zeros e protegem CPF em consulta',()=>{
  assert.equal(formatarDocumento(pf.documento),'000.000.001-91');
  assert.equal(formatarDocumento(pf.documento,true),'***.***.*01-91');
  assert.equal(formatarDocumento(pj.documento),'00.000.000/0071-02');
  assert.equal(formatarTelefone('11900000000'),'(11) 90000-0000');
  assert.equal(formatarTelefone('551130000000'),'+55 (11) 3000-0000');
  assert.equal(validarLote([{...pj,detalhes:{responsavelCPF:'11111111111'}}],[]).aceitas.length,0);
  const {aceitas}=validarLote([{...pj,detalhes:{responsavelCPF:'000.000.001-91',responsavelTelefone:'(11) 90000-0000'}}],[]);
  assert.deepEqual(aceitas[0].detalhes,{responsavelCPF:'00000000191',responsavelTelefone:'11900000000'});
});

test('RP-008 · homônimos, data ISO, correção de documento e prévia sem efeito',()=>{
  const linhas=[
    {...pf,nome:' Pessoa de teste ',documento:'000.000.001-91',nascimento:'2000-02-29',
      email:' teste@example.invalid ',telefone:'+55 (11) 90000-0000',detalhes:{observacao:' Rascunho '}},
    {...pf,documento:'00000000272',nascimento:'1995-03-20'},
    {...pf,documento:'00000000354'}
  ];
  const copia=structuredClone(linhas);
  const pessoas=[];
  const {previa,aceitas}=validarLote(linhas,pessoas);
  assert.deepEqual(previa.map(p=>[p.linha,p.estado]),[[2,'aceita'],[3,'aceita'],[4,'invalida']]);
  assert.match(previa[2].motivo,/CPF|documento/i);
  assert.deepEqual(aceitas,[
    {...pf,nascimento:'2000-02-29',email:'teste@example.invalid',telefone:'5511900000000',detalhes:{observacao:'Rascunho'}},
    {...linhas[1],email:'',telefone:'',detalhes:{}}
  ]);
  assert.deepEqual(linhas,copia);
  assert.deepEqual(pessoas,[]);
  linhas[2].documento='00000000353';
  const corrigido=validarLote(linhas,pessoas);
  assert.equal(corrigido.aceitas.length,3);
  assert.deepEqual(corrigido.aceitas.map(p=>p.nascimento),['2000-02-29','1995-03-20',null]);
});

test('RP-008 · verifica os dois dígitos, tipo e formato sem completar zeros por inferência',()=>{
  const erros=[
    {...pf,documento:'11111111111'},{...pj,documento:'00000000000000'},
    {...pf,documento:'00000000181'},{...pf,documento:'00000000192'},
    {...pj,documento:'00000000007112'},{...pj,documento:'00000000007103'},
    {...pj,documento:pf.documento},{...pf,documento:pj.documento},
    {...pf,documento:'191'},{...pf,documento:'A'+pf.documento},{...pj,documento:''}
  ];
  const {previa,aceitas}=validarLote([...erros,{...pj,documento:'00.000.000/0071-02'}],[]);
  assert.equal(previa.length,erros.length+1);
  for(const linha of previa.slice(0,-1)){
    assert.equal(linha.estado,'invalida');
    assert.match(linha.motivo,/CPF|CNPJ|documento/i);
  }
  assert.deepEqual(aceitas,[{...pj,email:'',telefone:'',nascimento:null,detalhes:{}}]);
  const pesos=validarLote([
    {...pf,documento:'987.654.300-85'},{...pj,documento:'12.345.678/0009-42'}
  ],[]);
  assert.deepEqual(pesos.aceitas.map(p=>p.documento),['98765430085','12345678000942']);
});

test('RP-009 · cada fornecedor preserva os campos do tipo e só os dois tipos financeiros exigem tabela',()=>{
  for(const tipoFornecedor of ['Preparação de veículos','Financeiras','Operadora de cartão','Administradora de consórcio','Outros']){
    const exigeTabela=['Financeiras','Operadora de cartão'].includes(tipoFornecedor);
    const detalhes=exigeTabela?{tipoFornecedor,tabela:'1x 2,5% · 2x 3%'}:{tipoFornecedor};
    const {aceitas}=validarLote([{...fornecedor,detalhes}],[]);
    assert.deepEqual(aceitas[0]?.detalhes,detalhes);
    if(exigeTabela){
      for(const tabela of ['', '   ', 10]){
        const {previa}=validarLote([{...fornecedor,detalhes:{tipoFornecedor,tabela}}],[]);
        assert.equal(previa[0].estado,'invalida');
        assert.match(previa[0].motivo,/tabela/i);
      }
    }
  }
  for(const detalhes of [{},{tipoFornecedor:'Outra opção'}]){
    const {previa}=validarLote([{...fornecedor,detalhes}],[]);
    assert.equal(previa[0].estado,'invalida');
    assert.match(previa[0].motivo,/tipo.*fornecedor/i);
  }
});

test('RP-069 · duplicidade por documento e segmento inclui suspensos, repetição do lote e retomada parcial',()=>{
  const linhas=[
    {...pf,nome:' '},pf,{...pf,documento:'000.000.001-91',nome:'Outra pessoa'},
    pj,fornecedor,{...fornecedor,documento:'00.000.000/0071-02'},
    {...fornecedor,documento:pf.documento}
  ];
  const resultado=validarLote(linhas,[]);
  assert.deepEqual(resultado.previa.map(p=>p.estado),[
    'invalida','aceita','duplicada','aceita','aceita','duplicada','aceita'
  ]);
  const existentes=resultado.aceitas.map(cadastrado);
  existentes[0]={...existentes[0],ativo:false,documento:'000.000.001-91'};
  const retomada=validarLote(linhas,existentes.slice(0,2));
  assert.deepEqual(retomada.aceitas,resultado.aceitas.slice(2));
  const repeticao=validarLote(linhas,existentes);
  assert.equal(repeticao.aceitas.length,0);
  assert.equal(repeticao.previa.filter(p=>p.estado==='duplicada').length,6);
  assert.equal(repeticao.previa[0].estado,'invalida');
  assert.doesNotMatch(JSON.stringify(repeticao.previa),/00000000191|Pessoa de teste/);
});

test('RP-069 · uma decisão por linha, valores opcionais e indicação do campo incorreto',()=>{
  const casos=[
    [null,/linha/i], [[],/linha/i], [123,/linha/i], [{...pf,tipo:'X'},/tipo/i],
    [{...pf,nome:' '},/nome/i],[{...pf,nome:'a'.repeat(151)},/nome/i],
    [{...pf,email:'pessoa@'},/e-mail/i],[{...pf,email:'x'.repeat(250)+'@example.invalid'},/e-mail/i],
    [{...pf,telefone:'123'},/telefone/i],[{...pf,telefone:'11 90000-AB0000'},/telefone/i],
    [{...pf,telefone:'9'.repeat(14)},/telefone/i],
    [{...pf,nascimento:'2025-02-29'},/nascimento/i],[{...pf,nascimento:'31/12/2000'},/nascimento/i],
    [{...pf,nascimento:'2999-01-01'},/nascimento/i],
    [{...pf,detalhes:[]},/detalhes/i],[{...pf,detalhes:{rg:{a:1}}},/rg/i],
    [{...pf,detalhes:{['__proto__']:'texto'}},/detalhes/i],
    [{...pf,detalhes:{endereco:'x'.repeat(1001)}},/endereco/i],
    [{...pf,detalhes:Object.fromEntries(Array.from({length:33},(_,i)=>['item'+i,'x']))},/detalhes/i],
    [{...pf,detalhes:{['a'.repeat(65)]:'x'}},/detalhes/i]
  ];
  const {previa,aceitas}=validarLote(casos.map(([valor])=>valor),[]);
  assert.equal(previa.length,casos.length);
  assert.deepEqual(aceitas,[]);
  previa.forEach((p,i)=>{
    assert.equal(p.linha,i+2);
    assert.equal(p.estado,'invalida');
    assert.match(p.motivo,casos[i][1]);
  });
  assert.deepEqual(validarLote([],[]),{previa:[],aceitas:[]});
});

test('RP-069 · normaliza apenas campos de entrada e aceita limites exatos',()=>{
  const detalhes={observacao:'x'.repeat(1000)};
  const campos={...pf,nome:'A'.repeat(150),email:'',telefone:'(11) 0000-0000',nascimento:'',detalhes};
  const {aceitas}=validarLote([{...campos,ativo:true,id:'externo',revenda_id:'2'}],[]);
  assert.deepEqual(aceitas,[{...campos,telefone:'1100000000',nascimento:null}]);
  assert.notEqual(aceitas[0].detalhes,detalhes);
});

test('RP-069 · a prévia recusa caracteres de controle internos como a confirmação',()=>{
  const {previa,aceitas}=validarLote(['\n','\t','\x7f'].map(c=>({...pf,nome:'A'+c+'B'})),[]);
  assert.equal(aceitas.length,0);
  assert.ok(previa.every(l=>l.estado==='invalida'&&/nome/i.test(l.motivo)));
});
