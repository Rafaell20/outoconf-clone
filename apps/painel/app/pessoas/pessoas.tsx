'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import * as XLSX from 'xlsx';
import {colunas,lerPlanilha,numeros,exemploPessoas} from '../../lib/pessoas-xlsx';
import {useProducao} from '../producao';
import { formatarDocumento, formatarTelefone, type PainelPessoas, type PessoaEntrada } from '../../lib/pessoas';
import { Icone } from '../icones';
import './pessoas.css';

type Pedir = (acao: string, dados?: Record<string, unknown>) => Promise<PainelPessoas>;
type Pessoa = PainelPessoas['pessoas'][number];
type Contato = PainelPessoas['contatos'][number];
type Janela = 'cadastro' | 'ficha' | 'interesse' | 'contato' | 'importacao';
const abas = ['Clientes', 'Fornecedores', 'Contatos'] as const;
type Aba = typeof abas[number];
const fornecedores = ['Preparação de veículos', 'Financeiras', 'Operadora de cartão', 'Administradora de consórcio', 'Outros'];
const origens = ['Avaliação', 'Proposta de compra', 'Proposta de venda', 'Financiamento', 'SAC', 'Facebook Lead Ads', 'WhatsApp'];
const meses = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const normalizar = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const dataBR = (v: string) => v.slice(0, 10).split('-').reverse().join('/');
const dia = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dataContato = (c: Contato) => dia.format(new Date(c.criado));
const tabela = (tipo: string) => tipo === 'Financeiras' ? 'Tabela de retorno' :
  tipo === 'Operadora de cartão' ? 'Taxas por parcela' : '';

function baixar(nome: string, valores: string[][]) {
  const folha = XLSX.utils.aoa_to_sheet(valores);
  folha['!cols'] = valores[0].map(() => ({ wch: 24 }));
  const pasta = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(pasta, folha, nome);
  XLSX.writeFile(pasta, nome + '.xlsx', { bookType: 'xlsx' });
}

const extras: Record<string, string> = {
  sexo: 'Sexo', rg: 'RG', estrangeiro: 'Estrangeiro', numDoc: 'Documento estrangeiro',
  responsavelNome: 'Nome do responsável', responsavelSexo: 'Sexo do responsável', responsavelCPF: 'CPF do responsável',
  responsavelEmail: 'E-mail do responsável', responsavelTelefone: 'Telefone do responsável',
  responsavelNascimento: 'Nascimento do responsável', indicadorIE: 'Indicador de IE',
  ie: 'Inscrição estadual', suframa: 'SUFRAMA', imTomador: 'Inscrição municipal do tomador',
  cep: 'CEP', logradouro: 'Logradouro', numero: 'Número', complemento: 'Complemento', uf: 'UF',
  municipioIBGE: 'Código IBGE do município', bairro: 'Bairro', observacao: 'Observação', tipoFornecedor: 'Tipo de fornecedor',
};
function CampoNumerico({nome,inicial='',tipo}: {nome:string;inicial?:string;tipo?:PessoaEntrada['tipo']}) {
  const telefone=nome==='telefone'||nome==='responsavelTelefone';
  const formatar=(v:string)=>telefone?formatarTelefone(v):formatarDocumento(v,false,tipo);
  const [valor,mudar]=useState(()=>formatar(inicial));
  return <input name={nome} type={telefone?'tel':'text'} required={nome==='documento'}
    inputMode={telefone?'tel':'numeric'} value={valor} onChange={e=>{
      const campo=e.currentTarget;
      const anterior=campo.value;
      const novo=formatar(anterior);
      const posicao=campo.selectionStart??anterior.length;
      mudar(novo);
      if(posicao<anterior.length){
        const total=anterior.slice(0,posicao).replace(/\D/g,'').length;
        let i=0,n=0;
        while(i<novo.length&&n<total){if(/\d/.test(novo[i]))n++;i++;}
        queueMicrotask(()=>campo.setSelectionRange(i,i));
      }
    }}/>;
}
function Cadastro({ fornecedor,pessoa }: { fornecedor: boolean;pessoa?:Pessoa }) {
  const d=pessoa?.detalhes??{};
  const [tipo, definir] = useState<PessoaEntrada['tipo']>(pessoa?.tipo??(fornecedor ? 'Fornecedor' : 'PF'));
  const [ramo, mudar] = useState(d.tipoFornecedor??'');
  const [estrangeiro, marcar] = useState(d.estrangeiro==='Sim');
  function campo(nome: string, type = 'text', max = 150) {
    if(nome==='sexo'||nome==='responsavelSexo'){
      const opcoes=['Feminino','Masculino','Outro','Prefiro não informar'];
      if(d[nome]&&!opcoes.includes(d[nome]))opcoes.push(d[nome]);
      return <label key={nome}>{extras[nome]}<select name={nome} defaultValue={d[nome]??''}>
        <option value="">Não informado</option>{opcoes.map(o=><option key={o}>{o}</option>)}
      </select></label>;
    }
    if(nome==='responsavelCPF'||nome==='responsavelTelefone')
      return <label key={nome}>{extras[nome]}<CampoNumerico nome={nome} tipo="PF" inicial={d[nome]}/></label>;
    return <label key={nome}>{extras[nome]}<input name={nome} type={type} maxLength={max} defaultValue={d[nome]??''}/></label>;
  }
  return <>
    <div className="ps-par">
      <label>Tipo de cadastro
        <select name="tipo" value={tipo} disabled={!!pessoa} onChange={e => { definir(e.target.value as PessoaEntrada['tipo']); mudar(''); marcar(false); }}>
          <option value="PF">Cliente · Pessoa física</option>
          <option value="PJ">Cliente · Pessoa jurídica</option>
          <option>Fornecedor</option>
        </select>
      </label>
      <label>{tipo === 'PF' ? 'CPF' : tipo === 'PJ' ? 'CNPJ' : 'CPF ou CNPJ'}
        <CampoNumerico key={tipo} nome="documento" tipo={tipo} inicial={pessoa?.documento}/>
      </label>
    </div>
    {pessoa&&<input type="hidden" name="tipo" value={pessoa.tipo}/>}
    <label>{tipo==='PF'?'Nome completo':tipo==='PJ'?'Razão social':'Nome ou razão social'}<input required name="nome" maxLength={150} defaultValue={pessoa?.nome}/></label>
    <div className="ps-par">
      <label>E-mail<input type="email" name="email" maxLength={254} defaultValue={pessoa?.email}/></label>
      <label>Telefone<CampoNumerico nome="telefone" inicial={pessoa?.telefone}/></label>
    </div>
    {tipo === 'PF' && <>
      <div className="ps-par">
        <label>Data de nascimento<input type="date" name="nascimento" max={dia.format(new Date())} defaultValue={pessoa?.nascimento??''}/></label>
        {campo('rg')}
        {campo('sexo')}
        <label>Estrangeiro
          <select name="estrangeiro" value={estrangeiro ? 'Sim' : ''} onChange={e => marcar(!!e.target.value)}>
            <option value="">Não</option><option>Sim</option>
          </select>
        </label>
      </div>
      {estrangeiro && campo('numDoc')}
    </>}
    {tipo === 'PJ' && <fieldset className="ps-par">
      <legend>Responsável pela empresa</legend>
      {campo('responsavelNome')}{campo('responsavelCPF')}{campo('responsavelTelefone', 'tel')}
      {campo('responsavelEmail', 'email')}{campo('responsavelNascimento', 'date')}{campo('responsavelSexo')}
    </fieldset>}
    {tipo === 'Fornecedor' && <>
      <label>Tipo de fornecedor
        <select required name="tipoFornecedor" value={ramo} onChange={e => mudar(e.target.value)}>
          <option value="">Selecione</option>
          {fornecedores.map(f => <option key={f}>{f}</option>)}
        </select>
      </label>
      {tabela(ramo) && <label>{tabela(ramo)}
        <textarea key={ramo} name="tabela" required rows={3} maxLength={1000} defaultValue={ramo===d.tipoFornecedor?d.tabela:''}/>
      </label>}
    </>}
    <details>
      <summary>Endereço e dados fiscais</summary>
      <div className="ps-par">
        {['cep', 'logradouro', 'numero', 'complemento', 'uf', 'municipioIBGE', 'bairro'].map(k => campo(k))}
        <label>Indicador de IE<select name="indicadorIE" defaultValue={d.indicadorIE??''}>
          <option value="">Não informado</option><option value="1">1 · Contribuinte</option>
          <option value="2">2 · Isento</option><option value="9">9 · Não contribuinte</option>
        </select></label>
        {campo('ie')}{campo('suframa')}{campo('imTomador')}
      </div>
    </details>
    <label>Observação<textarea name="observacao" maxLength={1000} rows={2} defaultValue={d.observacao??''}/></label>
  </>;
}

function dadosPessoa(form: FormData): PessoaEntrada {
  const texto = (k: string) => String(form.get(k) ?? '').trim();
  const detalhes = Object.fromEntries([...Object.keys(extras), 'tabela'].filter(k => texto(k)).map(k => [k, texto(k)]));
  return { tipo: texto('tipo') as PessoaEntrada['tipo'], nome: texto('nome'), documento: numeros(texto('documento')),
    email: texto('email'), telefone: numeros(texto('telefone')), nascimento: texto('nascimento') || null, detalhes };
}

function Ficha({ pessoa, contatos }: { pessoa: Pessoa; contatos: Contato[] }) {
  const interesses=contatos.filter(c=>c.veiculo);
  const detalhes={...pessoa.detalhes};
  if(detalhes.responsavelCPF)detalhes.responsavelCPF=formatarDocumento(detalhes.responsavelCPF,true);
  if(detalhes.responsavelTelefone)detalhes.responsavelTelefone=formatarTelefone(detalhes.responsavelTelefone);
  if(detalhes.responsavelNascimento)detalhes.responsavelNascimento=dataBR(detalhes.responsavelNascimento);
  return <>
    <h3>{pessoa.nome}</h3>
    <dl className="ps-ficha">{Object.entries({
      Tipo: pessoa.tipo, Documento: formatarDocumento(pessoa.documento,true), Telefone: formatarTelefone(pessoa.telefone), 'E-mail': pessoa.email,
      Nascimento: pessoa.nascimento ? dataBR(pessoa.nascimento) : '', ...detalhes,
      Situação:pessoa.ativo?'Ativo':pessoa.tipo==='Fornecedor'?'Suspenso':'Inativo',
    }).filter(([, valor]) => valor).map(([chave, valor]) =>
      <div key={chave}><dt>{chave === 'tabela' ? tabela(pessoa.detalhes.tipoFornecedor) : extras[chave] ?? chave}</dt>
        <dd>{valor}</dd></div>)}</dl>
    {pessoa.tipo !== 'Fornecedor' && <>
      <h3>Histórico de contatos</h3>
      {contatos.length ? contatos.map(c => <p key={c.id}>{dataBR(dataContato(c))} · {c.origem}</p>) :
        <p>Nenhum contato registrado.</p>}
      <h3>Histórico de interesses</h3>
      {interesses.length ? interesses.map(c => <p key={c.id}>{dataBR(dataContato(c))} · {c.ciclo?'Estoque':c.catalogo?'Catálogo':c.origem} · {c.veiculo}</p>) :
        <p>Nenhum interesse registrado.</p>}
    </>}
  </>;
}

type Lote = { linhas: PessoaEntrada[]; previa: NonNullable<PainelPessoas['previa']> };
function Previa({ lote }: { lote: Lote }) {
  const { previa, linhas } = lote;
  const aceitas = previa.filter(l => l.estado === 'aceita').length;
  const duplicadas = previa.filter(l => l.estado === 'duplicada').length;
  const invalidas = previa.length - aceitas - duplicadas;
  return <>
    <p role="status">{aceitas} para importar · {duplicadas} {duplicadas===1?'duplicada':'duplicadas'} · {invalidas} {invalidas===1?'inválida':'inválidas'}</p>
    <ol className="ps-previa">{previa.map((item, i) =>
      <li key={item.linha}>
        <div><strong>Linha {item.linha} · {linhas[i]?.nome || 'Sem nome'}</strong>
          <small>{item.motivo.includes('nascimento')?'Confira a data de nascimento. Use uma data válida em DD/MM/AAAA, até hoje.':item.motivo}</small></div>
        <span className={'ps-estado ps-' + item.estado}>
          {{ aceita: 'Aceita', invalida: 'Inválida', duplicada: 'Duplicada' }[item.estado]}
        </span>
      </li>)}</ol>
  </>;
}

export default function Pessoas({ pedir }: { pedir: Pedir }) {
  const producao=useProducao();
  const [dados, atualizar] = useState<PainelPessoas | null>(null);
  const [aba, selecionar] = useState<Aba>('Clientes');
  const [busca, buscar] = useState('');
  const [mes, filtrarMes] = useState('');
  const [tipo, filtrarTipo] = useState('');
  const [situacao, filtrarSituacao] = useState('');
  const [origem, filtrarOrigem] = useState('');
  const [de, inicio] = useState('');
  const [ate, fim] = useState('');
  const [confirmando,confirmar]=useState(false);
  const [janela, abrir] = useState<Janela | null>(null);
  const [id, escolher] = useState('');
  const [fonte, mudarFonte] = useState('');
  const [opcoes, definirOpcoes]=useState<Pick<PainelPessoas,'estoque'|'catalogo'>>({});
  const [lote, definirLote] = useState<Lote | null>(null);
  const [erro, falhar] = useState('');
  const [aviso, avisar] = useState('');
  const [ocupado, ocupar] = useState(false);
  const arquivoXlsx = useRef<HTMLInputElement>(null);
  const [nomeArquivo, indicarArquivo] = useState('');
  const dialogo = useRef<HTMLDialogElement>(null);
  const alerta = useRef<HTMLParagraphElement>(null);
  const trava = useRef(false);

  function limpar() {
    buscar(''); filtrarMes(''); filtrarTipo(''); filtrarSituacao('');
    filtrarOrigem(''); inicio(''); fim('');
  }
  function navegar(destino: Aba) {
    selecionar(destino); limpar(); avisar(''); falhar('');
  }
  function mostrar(tela: Janela | null, pessoa = '') {
    confirmar(false); escolher(pessoa); mudarFonte(producao&&tela==='interesse'?'estoque':''); indicarArquivo(''); definirLote(null); abrir(tela); falhar(''); avisar('');
  }
  async function executar(tarefa: () => Promise<void>) {
    if (trava.current) return;
    trava.current = true;
    ocupar(true); falhar(''); avisar('');
    try { await tarefa(); }
    catch (e) { falhar(e instanceof Error ? e.message : 'Não foi possível concluir a operação.'); }
    finally { trava.current = false; ocupar(false); }
  }
  function listar() {
    return executar(async () => { atualizar(await pedir('listar')); });
  }
  function novoInteresse(pessoa:string){
    void executar(async()=>{
      const {estoque,catalogo}=await pedir('opcoes');
      definirOpcoes({estoque,catalogo});
      mostrar('interesse',pessoa);
    });
  }
  // O contêiner monta uma nova instância ao trocar sessão ou loja.
  useEffect(() => { void listar(); }, []);
  useEffect(() => {
    const d = dialogo.current;
    if (!d || !janela) return;
    d.showModal();
    return () => d.close();
  }, [janela]);
  useEffect(()=>{
    if(!erro)return;
    alerta.current?.focus({preventScroll:true});
    alerta.current?.scrollIntoView({block:'nearest'});
  },[erro]);

  async function prever(arquivo: File) {
    definirLote(null);
    await executar(async () => {
      const linhas = await lerPlanilha(arquivo);
      const { previa } = await pedir('previa', { linhas });
      if (!previa || previa.length !== linhas.length || previa.some((r, i) => r.linha !== i + 2))
        throw new Error('Prévia incompleta. Selecione o arquivo novamente.');
      definirLote({ linhas, previa });
    });
  }
  const pronto = lote && lote.previa.every(r => r.estado === 'aceita' || r.estado === 'duplicada') &&
    lote.previa.some(r => r.estado === 'aceita');
  function salvar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void executar(async () => {
      let retorno: PainelPessoas;
      let destino: Aba;
      let mensagem: string;
      if (janela === 'importacao' && lote && pronto) {
        retorno = await pedir('importar', { linhas: lote.linhas });
        const total = retorno.inseridos;
        if (typeof total !== 'number') throw new Error('Confirmação incompleta. Revise o lote antes de repetir.');
        destino = lote.linhas.every(l => l.tipo === 'Fornecedor') ? 'Fornecedores' : 'Clientes';
        mensagem = total === 1 ? '1 cadastro importado.' : total + ' cadastros importados.';
      } else if (janela === 'cadastro') {
        const pessoa = dadosPessoa(form);
        retorno = pessoaAtual?await pedir('editar',{...pessoa,id:pessoaAtual.id,versao:pessoaAtual.versao})
          :await pedir('salvar', { ...pessoa });
        destino = pessoa.tipo === 'Fornecedor' ? 'Fornecedores' : 'Clientes';
        mensagem = pessoaAtual?'Cadastro atualizado.':'Cadastro salvo.';
      } else if (janela === 'interesse' || janela==='contato') {
        const interesse=janela==='interesse'?{[fonte==='estoque'?'ciclo':'catalogo']:form.get('veiculo')}:{};
        retorno = await pedir('contato', { pessoa: id||form.get('pessoa'), origem: form.get('origem'),...interesse });
        destino = 'Contatos';
        mensagem = janela==='interesse'?'Interesse registrado.':'Contato registrado.';
      } else return;
      atualizar(retorno); mostrar(null); navegar(destino); avisar(mensagem);
    });
  }
  function alterarSituacao(pessoa: Pessoa) {
    void executar(async () => {
      atualizar(await pedir('situacao', { id: pessoa.id, ativo: !pessoa.ativo }));
      confirmar(false);
      avisar(pessoa.tipo==='Fornecedor'?(pessoa.ativo ? 'Fornecedor suspenso.' : 'Fornecedor reativado.')
        :(pessoa.ativo?'Cliente inativado.':'Cliente reativado.'));
    });
  }

  if (!dados) return erro ? <div className="ps-espera">
    <p role="alert">{erro}</p><button onClick={listar}>Tentar novamente</button>
  </div> : <p className="ps-espera" role="status">Carregando pessoas…</p>;
  const pessoaAtual = dados.pessoas.find(p => p.id === id);
  const clientes = new Map(dados.pessoas.filter(p => p.tipo !== 'Fornecedor').map(p => [p.id, p]));
  const ativos=[...clientes.values()].filter(p=>p.ativo);
  const veiculos=fonte==='estoque'?opcoes.estoque:opcoes.catalogo;
  function corresponde(p: Pessoa) {
    const termo = normalizar(busca);
    const codigo = numeros(termo);
    return normalizar(p.nome + ' ' + p.email).includes(termo) ||
      (!!codigo && (p.documento.includes(codigo) || p.telefone.includes(codigo)));
  }
  const pessoas = dados.pessoas.filter(p => corresponde(p) && (!situacao || p.ativo === (situacao === 'ativo')) && (aba === 'Clientes'
    ? p.tipo !== 'Fornecedor' && (!tipo || p.tipo === tipo) && (!mes || p.nascimento?.slice(5, 7) === mes)
    : p.tipo === 'Fornecedor' && (!tipo || p.detalhes.tipoFornecedor === tipo)));
  const contatos = dados.contatos.filter(c => {
    const cliente = clientes.get(c.pessoa);
    return cliente && corresponde(cliente) && (!origem || c.origem === origem) &&
      (!de || dataContato(c) >= de) && (!ate || dataContato(c) <= ate);
  });
  function exportar() {
    baixar('Contatos', [['Nome', 'Telefone', 'E-mail', 'Data', 'Origem', 'Veículo'],
      ...contatos.map(c => {
        const p = clientes.get(c.pessoa)!;
        return [p.nome, p.telefone, p.email, dataBR(dataContato(c)), c.origem, c.veiculo];
      })]);
  }
  const quantidade = aba === 'Contatos' ? contatos.length : pessoas.length;
  const erroVisivel = erro && <p className="ps-erro" role="alert" ref={alerta} tabIndex={-1}>{erro}</p>;
  const temRegistros=aba==='Contatos'?dados.contatos.length>0:dados.pessoas.some(p=>(p.tipo==='Fornecedor')===(aba==='Fornecedores'));
  return <section className="rp-pessoas" aria-label="Pessoas" aria-busy={ocupado}>
    <div className="ps-topo">
      <h2>Pessoas</h2>
      <div className="ps-acoes">
        <button type="button" disabled={ocupado} onClick={() => mostrar('importacao')}>
          <Icone nome="arquivo" /> Importar planilha
        </button>
        <button type="button" className="primario" disabled={ocupado} onClick={() => mostrar('cadastro')}>
          <Icone nome="mais" /> Novo cadastro
        </button>
      </div>
    </div>
    <div className="ps-abas" role="group" aria-label="Listas de pessoas">
      {abas.map(a => <button key={a} type="button" disabled={ocupado}
        aria-pressed={aba === a} onClick={() => navegar(a)}>{a}</button>)}
    </div>
    {!janela && erroVisivel}
    {!janela&&aviso && <p role="status" className="ps-sucesso"><Icone nome="pago" />{aviso}</p>}
    <div className="ps-bloco">
      <div className="ps-filtros">
        <label className="ps-busca"><Icone nome="busca" />
          <input type="search" aria-label="Buscar pessoas" value={busca} onChange={e => buscar(e.target.value)}
            placeholder="Nome, CPF, CNPJ, telefone ou e-mail" />
        </label>
        {aba === 'Clientes' && <>
          <select aria-label="Tipo de cliente" value={tipo} onChange={e => filtrarTipo(e.target.value)}>
            <option value="">Todos os clientes</option><option value="PF">Pessoa física</option><option value="PJ">Pessoa jurídica</option>
          </select>
          <select aria-label="Mês de nascimento" value={mes} onChange={e => filtrarMes(e.target.value)}>
            <option value="">Mês de nascimento</option>
            {meses.map((m, i) => <option key={m} value={String(i + 1).padStart(2, '0')}>{m}</option>)}
          </select>
          <select aria-label="Situação do cliente" value={situacao} onChange={e=>filtrarSituacao(e.target.value)}>
            <option value="">Todas as situações</option><option value="ativo">Ativos</option><option value="inativo">Inativos</option>
          </select>
        </>}
        {aba === 'Fornecedores' && <>
          <select aria-label="Filtrar tipo de fornecedor" value={tipo} onChange={e => filtrarTipo(e.target.value)}>
            <option value="">Todos os tipos</option>{fornecedores.map(f => <option key={f}>{f}</option>)}
          </select>
          <select aria-label="Situação do fornecedor" value={situacao} onChange={e => filtrarSituacao(e.target.value)}>
            <option value="">Todas as situações</option><option value="ativo">Ativos</option><option value="suspenso">Suspensos</option>
          </select>
        </>}
        {aba === 'Contatos' && <>
          <select aria-label="Filtrar origem" value={origem} onChange={e => filtrarOrigem(e.target.value)}>
            <option value="">Todas as origens</option>{origens.map(o => <option key={o}>{o}</option>)}
          </select>
          <label>De<input type="date" value={de} max={ate} onChange={e => inicio(e.target.value)} /></label>
          <label>Até<input type="date" value={ate} min={de} onChange={e => fim(e.target.value)} /></label>
        </>}
      </div>
      <div className="ps-resumo">
        <span>{quantidade === 1 ? '1 registro' : quantidade + ' registros'}</span>
        {(busca || tipo || situacao || mes || origem || de || ate) &&
          <button type="button" onClick={limpar}>Limpar filtros</button>}
        {aba==='Contatos'&&ativos.length>0&&<button type="button" disabled={ocupado} onClick={()=>mostrar('contato')}>Novo contato</button>}
        {aba === 'Contatos' && <button type="button" disabled={!contatos.length} onClick={exportar}>
          <Icone nome="arquivo" /> Exportar contatos
        </button>}
      </div>
      {quantidade === 0 ? <div className="ps-vazio"><Icone nome="busca" />
        <h3>{temRegistros?'Nenhum resultado para estes filtros':aba==='Contatos'?'Nenhum contato registrado':
          aba==='Clientes'?'Nenhum cliente cadastrado':'Nenhum fornecedor cadastrado'}</h3>
        <p>{temRegistros?'Confira a busca ou limpe os filtros.':aba === 'Contatos'
          ?ativos.length?'Use Novo contato ou registre um interesse na lista de clientes.':'Cadastre ou reative um cliente para registrar o primeiro contato.'
          :'Use Novo cadastro ou importe uma planilha para começar.'}</p></div> :
        <ul className="ps-lista" aria-label={aba}>
          {aba === 'Contatos' ? contatos.map(c => {
            const p = clientes.get(c.pessoa)!;
            return <li key={c.id}>
              <div><strong>{p.nome}</strong><small>{formatarTelefone(p.telefone)}</small><small>{p.email}</small></div>
              <div><strong>{c.veiculo||'Contato sem veículo'}</strong><small>{c.origem} · {dataBR(dataContato(c))}</small></div>
              <button type="button" aria-label={'Ficha de ' + p.nome} onClick={() => mostrar('ficha', p.id)}>Ficha</button>
            </li>;
          }) : pessoas.map(p => <li key={p.id}>
            <div><strong>{p.nome}</strong><small>{p.email}</small><small>{formatarTelefone(p.telefone)}</small></div>
            <div>{p.tipo === 'Fornecedor' ? <>
              <span className={'ps-estado ' + (p.ativo ? 'ps-aceita' : 'ps-duplicada')}>
                <Icone nome={p.ativo ? 'pago' : 'aberto'} />{p.ativo ? 'Ativo' : 'Suspenso'}
              </span>
              <small>{p.detalhes.tipoFornecedor}</small>
              <small>{formatarDocumento(p.documento,true)}</small>
            </> : <>
              <span>{p.tipo} · {formatarDocumento(p.documento,true)}</span>
              {!p.ativo&&<small className="ps-estado ps-duplicada">Inativo</small>}
              {p.nascimento && <small>Nascimento em {dataBR(p.nascimento)}</small>}
            </>}</div>
            <div className="ps-acoes">
              <button type="button" aria-label={'Ficha de ' + p.nome} disabled={ocupado}
                onClick={() => mostrar('ficha', p.id)}>Ficha</button>
              {p.tipo === 'Fornecedor' ? <button type="button" disabled={ocupado}
                aria-label={(p.ativo ? 'Suspender ' : 'Reativar ') + p.nome}
                onClick={() => alterarSituacao(p)}>{p.ativo ? 'Suspender' : 'Reativar'}</button> :
                p.ativo&&<button type="button" disabled={ocupado} aria-label={'Novo interesse de ' + p.nome}
                  onClick={() => novoInteresse(p.id)}><Icone nome="mais" />Novo interesse</button>}
            </div>
          </li>)}
        </ul>}
    </div>
    {janela && <dialog ref={dialogo} aria-labelledby="ps-cabecalho"
      onCancel={e => { e.preventDefault(); if (!ocupado) mostrar(null); }}>
      <form onSubmit={salvar} autoComplete="off" onChange={()=>{if(erro)falhar('')}}>
        <h2 id="ps-cabecalho">{{ cadastro: pessoaAtual?'Editar cadastro':'Novo cadastro', interesse: 'Novo interesse',contato:'Novo contato',
          ficha: 'Ficha da pessoa', importacao: 'Importar planilha' }[janela]}</h2>
        <div className="ps-conteudo" key={janela}>
        {janela === 'cadastro' && <Cadastro fornecedor={aba === 'Fornecedores'} pessoa={pessoaAtual} />}
        {janela === 'ficha' && pessoaAtual && <>
          {confirmando?<div className="ps-comandos" role="group" aria-label="Inativar cliente">
            <p>Inativar {pessoaAtual.nome}? O histórico será preservado. O cliente deixará de aparecer nas opções de novos atendimentos.</p>
            <button type="button" autoFocus disabled={ocupado} onClick={()=>confirmar(false)}>Manter ativo</button>
            <button type="button" disabled={ocupado} onClick={()=>alterarSituacao(pessoaAtual)}>Confirmar inativação</button>
          </div>:<div className="ps-comandos">
            <button type="button" disabled={ocupado} onClick={()=>mostrar('cadastro',id)}>Editar cadastro</button>
            <button type="button" disabled={ocupado} onClick={()=>pessoaAtual.ativo&&pessoaAtual.tipo!=='Fornecedor'?confirmar(true):alterarSituacao(pessoaAtual)}>
              {pessoaAtual.tipo==='Fornecedor'?(pessoaAtual.ativo?'Suspender fornecedor':'Reativar fornecedor'):
                (pessoaAtual.ativo?'Inativar cliente':'Reativar cliente')}</button>
            {pessoaAtual.ativo&&pessoaAtual.tipo!=='Fornecedor'&&<>
              <button type="button" disabled={ocupado} onClick={()=>mostrar('contato',id)}>Novo contato</button>
              <button type="button" disabled={ocupado} onClick={()=>novoInteresse(id)}>Novo interesse</button>
            </>}
          </div>}
          {aviso&&<p role="status" className="ps-sucesso">{aviso}</p>}
          <Ficha pessoa={pessoaAtual} contatos={dados.contatos.filter(c => c.pessoa === pessoaAtual.id)} />
        </>}
        {(janela === 'interesse'||janela==='contato') && <>
          {pessoaAtual?<p>{pessoaAtual.nome} · {formatarDocumento(pessoaAtual.documento,true)}</p>:
            <label>Cliente<select required name="pessoa" defaultValue="">
              <option value="">Selecione um cliente</option>
              {ativos.map(p=><option key={p.id} value={p.id}>{p.nome} · {formatarDocumento(p.documento,true)}</option>)}
            </select></label>}
          <label>Origem do contato<select name="origem" required defaultValue="">
            <option value="">Selecione a origem</option>
            {origens.map(o => <option key={o}>{o}</option>)}
          </select></label>
          {janela==='interesse'&&<>
            {producao?<p>Selecione um veículo do estoque da loja.</p>:<label>Fonte do veículo<select required value={fonte} onChange={e=>mudarFonte(e.target.value)}>
              <option value="">Selecione a fonte</option><option value="estoque">Estoque da loja</option>
              <option value="catalogo">Catálogo de modelos</option>
            </select></label>}
            {fonte&&<label>Veículo de interesse<select key={fonte} name="veiculo" required defaultValue="">
              <option value="">Selecione um veículo</option>
              {veiculos?.map(v=><option key={v.id} value={v.id}>{v.nome}</option>)}
            </select></label>}
            {fonte&&!veiculos?.length&&<p role="status">{producao?'Nenhum veículo disponível no estoque. Para registrar somente o contato, use Novo contato.':'Nenhum veículo disponível. Escolha outra fonte.'}</p>}
          </>}
        </>}
        {janela === 'importacao' && <>
          <p>Até 30 cadastros por arquivo de 5 MB. Use PF, PJ ou Fornecedor. Mantenha o documento como texto e a data em DD/MM/AAAA.</p>
          <button type="button" disabled={ocupado} onClick={() => baixar('Pessoas', [colunas])}>
            <Icone nome="arquivo" /> Baixar modelo
          </button>
          <button type="button" disabled={ocupado} onClick={() => arquivoXlsx.current?.click()}>
            <Icone nome="arquivo" /> Selecionar planilha
          </button>
          {!producao&&[false,true].map(oficinas=><button key={String(oficinas)} type="button" disabled={ocupado} onClick={()=>{
            const arquivo=exemploPessoas(oficinas);
            indicarArquivo(arquivo.name);
            void prever(arquivo);
          }}>{oficinas?'Exemplo de oficinas':'Exemplo de clientes'}</button>)}
          <span className="ps-arquivo" aria-live="polite">{nomeArquivo || 'Nenhum arquivo selecionado'}</span>
          {!nomeArquivo&&<p id="ps-aguarda">Selecione uma planilha para conferir os cadastros antes de confirmar a importação.</p>}
          <input ref={arquivoXlsx} hidden aria-label="Planilha XLSX" type="file" accept=".xlsx" disabled={ocupado} onChange={e => {
            const arquivo = e.target.files?.[0];
            e.target.value = '';
            if (arquivo) {
              indicarArquivo(arquivo.name);
              void prever(arquivo);
            }
          }} />
          {lote && <Previa lote={lote} />}
          {lote && !pronto && <p>{lote.previa.some(r => r.estado === 'invalida')
            ? 'Corrija as linhas inválidas na planilha e selecione o arquivo novamente.'
            : 'Todos os documentos já foram cadastrados.'}</p>}
        </>}
        </div>
        <div className="ps-rodape">
          {erroVisivel}
          {ocupado && <p role="status">{janela === 'importacao' && !lote ? 'Conferindo linhas…' : 'Aguarde…'}</p>}
          <div className="ps-acoes">
          <button type="button" disabled={ocupado} onClick={() => mostrar(null)}>{janela === 'ficha' ? 'Fechar' : 'Cancelar'}</button>
          {janela !== 'ficha' && <button className="primario" aria-describedby={janela==='importacao'&&!nomeArquivo?'ps-aguarda':undefined}
            disabled={ocupado || (janela === 'importacao' && !pronto)||(janela==='interesse'&&!!fonte&&!veiculos?.length)}>
            {{ cadastro:pessoaAtual?'Salvar alterações':'Salvar cadastro', interesse: 'Registrar interesse',contato:'Registrar contato', importacao: 'Confirmar importação' }[janela]}
          </button>}
          </div>
        </div>
      </form>
    </dialog>}
  </section>;
}
