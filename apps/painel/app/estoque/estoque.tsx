'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PainelEstoque, PedirEstoque, PedirFinanceiro, VeiculoEstoque } from '../../lib/estoque';
import { hoje, moeda } from '../../lib/custos';
import { Icone, PerfilVeiculo } from '../icones';
import Entrada, { detalhes } from './entrada';
import Fotos from './fotos';
import Financeiro from './financeiro';
import Lote from './lote';
import { baseEntrada } from './valores';
import './estoque.css';

type Props = { pedir: PedirEstoque; financeiro: PedirFinanceiro };
type Filtros = Record<string, string>;
type Veiculo = VeiculoEstoque;
const porPagina = 24;
const nomes: Filtros = { tipo: 'Tipo', busca: 'Busca', canal: 'Canal', situacao: 'Situação',
  condicao: 'Condição', negociacao: 'Negociação', tag: 'Tag', ordem: 'Ordenação' };
const normalizar = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
const identificacao = (v: Veiculo) => v.placa || v.chassi;
const propriedade = (v: Veiculo) => v.modalidade === 'Consignação' ? 'Consignado' : v.modalidade === 'Troca' ? 'Troca' : 'Próprio';
function compra(v: Veiculo, permitido: boolean) {
  const valor = v.modalidade === 'Consignação' ? v.repasse ?? v.compra : v.compra;
  return permitido && typeof valor === 'number' ? moeda(valor) : 'R$ •••';
}
const falha = (e: unknown) => e instanceof Error ? e.message : 'Não foi possível atualizar o pátio.';
const dataLocal = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });

function filtrar(veiculos: Veiculo[], f: Filtros) {
  const busca = normalizar(f.busca || '').replace(/[-\s]+/g, '');
  const resultado = veiculos.filter(v => {
    if (f.tipo && f.tipo !== v.tipo || f.canal && f.canal !== v.canal) return false;
    if (f.tag && !v.tags.includes(f.tag)) return false;
    if (f.negociacao && f.negociacao !== propriedade(v)) return false;
    if (f.condicao && f.condicao !== (v.zeroKm ? 'Zero km' : 'Seminovos')) return false;
    if (f.situacao && f.situacao !== (v.bloqueado ? 'Bloqueados' : 'Em estoque')) return false;
    return !busca || normalizar([v.placa, v.chassi, v.marca, v.modelo, v.versaoModelo].join(' ')).replace(/[-\s]+/g, '').includes(busca);
  });
  return resultado.sort((a, b) => {
    if (f.ordem === 'Menor preço') return a.venda - b.venda;
    if (f.ordem === 'Maior preço') return b.venda - a.venda;
    if (f.ordem === 'Modelo') return a.modelo.localeCompare(b.modelo, 'pt-BR');
    return b.criado.localeCompare(a.criado) || a.id.localeCompare(b.id);
  });
}

function Placa({ veiculo: v }: { veiculo: Veiculo }) {
  return v.placa ? <span className="et-placa"><span aria-hidden="true">Brasil</span>{v.placa}</span> :
    <span className="et-selo">Sem placa</span>;
}

function Capa({ veiculo: v, imagem = v.fotos[0] }: { veiculo: Veiculo; imagem?: string }) {
  const total = v.totalFotos ?? v.fotos.length;
  return <div className="et-capa">
    {imagem ? <img src={imagem} alt={'Capa de ' + identificacao(v)} /> :
      v.tipo === 'Carro' ? <PerfilVeiculo /> :
        <svg aria-hidden="true" viewBox="0 0 280 104" fill="none" stroke="currentColor" strokeWidth="2.5"
          strokeLinejoin="round" strokeLinecap="round">
          {v.tipo === 'Moto' ? <>
            <circle cx="65" cy="76" r="23" /><circle cx="214" cy="76" r="23" />
            <path d="M65 76 112 45l17 31H65Zm64 0h25l35-54m25 54-31-65h-16M112 45 59 23l42 4 18 10 20-13 27 1 14 16h-60M90 44l-51-9m143-16h20l4 14h-12M115 57h42v11h-35" />
          </> : <>
            <path d="M14 65V9h167v56Zm172 0V22h32l30 30v20h8v11h-13m-36 0H88m-35 0H14V69h182m4-40v21h36m-36 7h7M34 14v45m28-45v45m28-45v45m28-45v45m28-45v45" />
            <circle cx="70" cy="83" r="16" /><circle cx="225" cy="83" r="16" />
          </>}
        </svg>}
    <span>{total ? total + (total === 1 ? ' foto' : ' fotos') : 'Sem foto'}</span>
  </div>;
}

function Resumo({ veiculo: v, verCompra }: { veiculo: Veiculo; verCompra: boolean }) {
  const entrada = dataLocal.format(new Date(v.criado));
  const dias = Math.max(0, Math.round((Date.parse(hoje()) - Date.parse(entrada)) / 86400000));
  return <div className="et-resumo">
    <div className="et-topo">
      <h4>{v.marca} {v.modelo}</h4>
      <Placa veiculo={v} />
    </div>
    <p>{v.versaoModelo} · {v.cor}</p>
    <p>{v.anoFabricacao}/{v.anoModelo} · {v.zeroKm ? 'Zero km' : v.km.toLocaleString('pt-BR') + ' km'}</p>
    <div className="et-selos">
      <span className="et-selo">{propriedade(v)}</span><span className="et-selo et-canal">{v.canal}</span>
      {v.bloqueado && <span className="et-selo et-alerta"><Icone nome="alerta" />Bloqueado</span>}
      {v.tags.map(tag => <span key={tag} className="et-tag">{tag}</span>)}
    </div>
    <small>{dias === 0 ? 'Entrada hoje' : dias === 1 ? '1 dia no pátio' : dias + ' dias no pátio'}</small>
    <dl className="et-valores">
      <div><dt>{baseEntrada(v.modalidade)}</dt><dd>{compra(v, verCompra)}</dd></div>
      <div><dt>Venda</dt><dd>{moeda(v.venda)}</dd></div>
    </dl>
  </div>;
}

function Grade({ itens, verCompra, pedir, acessar }: {
  itens: Veiculo[]; verCompra: boolean; pedir: PedirEstoque; acessar: (id: string) => void;
}) {
  const [capas, mostrar] = useState(new Map<string, string>());
  const [erro, avisar] = useState('');
  const [tentativa, tentar] = useState(0);
  const ids = itens.filter(v => (v.totalFotos ?? v.fotos.length) > 0).map(v => v.id).join(',');
  useEffect(() => {
    if (!ids) return;
    let ativo = true;
    avisar('');
    pedir('capas', { ids: ids.split(',') }).then(dados => {
      if (ativo) mostrar(new Map(dados.veiculos.map(v => [v.id, v.fotos[0]])));
    }).catch(e => { if (ativo) avisar(falha(e)); });
    return () => { ativo = false; };
  }, [ids, pedir, tentativa]);
  return <>
    {erro && <div className="et-espera"><p role="alert">{erro}</p>
      <button type="button" onClick={() => tentar(n => n + 1)}>Recarregar capas</button></div>}
    <div className="et-grade">
      {itens.map(v =>
        <article key={v.id} aria-label={v.marca + ' ' + v.modelo + ' ' + identificacao(v)}>
          <Capa veiculo={v} imagem={capas.get(v.id)} />
          <Resumo veiculo={v} verCompra={verCompra} />
          <button type="button" aria-label={'Ficha de ' + identificacao(v)} data-volta={v.id}
            onClick={() => acessar(v.id)}>Ver ficha <Icone nome="seta" /></button>
        </article>)}
    </div>
  </>;
}

function conferirFotos(painel: PainelEstoque, id: string) {
  const v = painel.veiculos.find(item => item.id === id);
  if (!v || (v.totalFotos !== undefined && v.totalFotos !== v.fotos.length)) {
    throw new Error('Galeria incompleta. Tente carregar a ficha novamente.');
  }
  return v;
}

type PropsFicha = Props & { painel: PainelEstoque; veiculo: Veiculo; atualizar: (p: PainelEstoque) => void; voltar: () => void };
function Galeria(props: PropsFicha) {
  const { pedir, veiculo: { id }, voltar } = props;
  const [veiculo, mostrar] = useState<Veiculo>();
  const [erro, avisar] = useState('');
  const [tentativa, tentar] = useState(0);
  useEffect(() => {
    let ativo = true;
    avisar('');
    pedir('midia', { id }).then(dados => {
      if (ativo) mostrar(conferirFotos(dados, id));
    }).catch(e => { if (ativo) avisar(falha(e)); });
    return () => { ativo = false; };
  }, [pedir, id, tentativa]);

  if (!veiculo) return <div className="et-espera">
    {erro ? <><p role="alert">{erro}</p>
      <button type="button" onClick={() => tentar(n => n + 1)}>Tentar novamente</button></> :
      <p role="status">Carregando a ficha…</p>}
    <button type="button" onClick={voltar}>Voltar ao pátio</button>
  </div>;
  return <Ficha {...props} veiculo={veiculo} atualizar={novo => {
    const salvo = conferirFotos(novo, id);
    mostrar(salvo);
    props.atualizar({ ...novo, veiculos: novo.veiculos.map(v => v.id === id ?
      { ...v, totalFotos: v.fotos.length, fotos: [] } : v) });
  }} />;
}

function ConfirmarBloqueio({ veiculo, ocupado, erro, cancelar, confirmar }: {
  veiculo: Veiculo; ocupado: boolean; erro: string; cancelar: () => void; confirmar: (motivo: string) => void;
}) {
  const acao = veiculo.bloqueado ? 'desbloqueio' : 'bloqueio';
  const [motivo, editar] = useState('');
  const [invalido, sinalizar] = useState(false);
  const dialogo = useRef<HTMLDialogElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const janela = dialogo.current!;
    janela.showModal();
    campo.current?.focus();
    return () => janela.close();
  }, []);
  function enviar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    if (!motivo.trim()) { sinalizar(true); campo.current?.focus(); return; }
    confirmar(motivo.trim());
  }
  return <dialog ref={dialogo} aria-labelledby="et-confirmacao"
    onCancel={e => { e.preventDefault(); if (!ocupado) cancelar(); }}>
    <form onSubmit={enviar} noValidate>
      <h3 id="et-confirmacao">{veiculo.bloqueado ? 'Desbloquear' : 'Bloquear'} {identificacao(veiculo)}?</h3>
      <p>{veiculo.bloqueado ? 'O preço e os lançamentos poderão ser alterados novamente.' :
        'O bloqueio impede mudanças no preço e novos lançamentos para este veículo.'}</p>
      <label>Motivo do {acao}
        <input ref={campo} required value={motivo} maxLength={300} disabled={ocupado}
          aria-invalid={invalido} onChange={e => { editar(e.target.value); sinalizar(false); }} />
      </label>
      {(invalido || erro) && <p className="et-erro" role="alert">{invalido ? 'Informe o motivo do ' + acao + '.' : erro}</p>}
      <div className="et-acoes">
        <button type="button" disabled={ocupado} onClick={cancelar}>Cancelar</button>
        <button className="primario" disabled={ocupado}>{ocupado ? 'Confirmando…' : 'Confirmar ' + acao}</button>
      </div>
    </form>
  </dialog>;
}

function Ficha({ painel, veiculo, atualizar, voltar, pedir, financeiro }: PropsFicha) {
  const [tags, editarTags] = useState(veiculo.tags.join(', '));
  const [opcionais, editar] = useState(veiculo.opcionais);
  const [fotos, imagens] = useState(veiculo.fotos);
  const [processando, processar] = useState(false);
  const [ocupado, ocupar] = useState(false);
  const [erro, avisar] = useState('');
  const [mensagem, informar] = useState('');
  const [revisao, reiniciar] = useState(0);
  const [confirmacao, confirmar] = useState(false);
  const [situacao, registrar] = useState('');
  const sujo = tags !== veiculo.tags.join(', ') || opcionais !== veiculo.opcionais ||
    fotos.length !== veiculo.fotos.length || fotos.some((foto, i) => foto !== veiculo.fotos[i]);
  const espera = processando || ocupado;
  function descartar() {
    editarTags(veiculo.tags.join(', ')); editar(veiculo.opcionais); imagens(veiculo.fotos);
    reiniciar(v => v + 1); avisar(''); informar('Alterações descartadas.');
  }
  function aceitar(resposta: PainelEstoque) {
    const salvo = conferirFotos(resposta, veiculo.id);
    atualizar(resposta);
    editarTags(salvo.tags.join(', ')); editar(salvo.opcionais); imagens(salvo.fotos);
    reiniciar(v => v + 1);
    return salvo;
  }
  const pedirFinanceiro: PedirFinanceiro = async <T,>(acao: string, dados?: Record<string, unknown>) => {
    if (acao === 'listar') return financeiro<T>(acao, dados);
    if (espera || sujo) throw new Error('Salve a ficha antes de alterar os valores.');
    ocupar(true);
    try { return await financeiro<T>(acao, dados); }
    finally { ocupar(false); }
  };
  async function recarregar() {
    ocupar(true);
    try {
      const lista = await pedir('listar');
      const atual = conferirFotos(await pedir('midia', { id: veiculo.id }), veiculo.id);
      aceitar({ ...lista, veiculos: lista.veiculos.map(v => v.id === atual.id ? atual : v) });
    } finally { ocupar(false); }
  }
  async function gravar(acao: 'ficha' | 'bloquear', motivo = '') {
    if (espera) return;
    const etiquetas = tags.split(',').map(tag => tag.trim()).filter(Boolean);
    if (acao === 'ficha' && (etiquetas.length > 12 || etiquetas.some(t => t.length > 30) ||
      new Set(etiquetas.map(t => t.toLowerCase())).size !== etiquetas.length)) {
      avisar('Use até 12 tags diferentes com no máximo 30 caracteres cada.');
      return;
    }
    ocupar(true); avisar(''); informar(''); registrar('');
    try {
      const dados = acao === 'ficha' ? { fotos, tags: etiquetas, opcionais } : { bloqueado: !veiculo.bloqueado, motivo };
      const resposta = await pedir(acao, { id: veiculo.id, versao: veiculo.versao, ...dados });
      const salvo = aceitar(resposta);
      confirmar(false);
      if (acao === 'ficha') informar('Ficha salva.');
      else registrar(salvo.bloqueado ? 'Veículo bloqueado.' : 'Veículo desbloqueado.');
    } catch (e) { avisar(falha(e)); }
    finally { ocupar(false); }
  }
  return <div className="et-ficha">
    <div className="et-dados">
      <div className="et-topo">
        <button type="button" disabled={espera} onClick={voltar}><Icone nome="antes" />Voltar ao pátio</button>
        {painel.gestor && !veiculo.bloqueado && veiculo.venda > 0 && veiculo.modalidade !== 'Consignação' &&
          <button type="button" className="primario" disabled={espera || sujo}
            onClick={() => { window.location.hash = 'negociacoes?ciclo=' + veiculo.id; }}>Iniciar saída</button>}
        {painel.gestor && <button type="button" disabled={espera || sujo}
          onClick={() => { avisar(''); informar(''); registrar(''); confirmar(true); }}>{veiculo.bloqueado ? 'Desbloquear veículo' : 'Bloquear veículo'}</button>}
      </div>
      {confirmacao && <ConfirmarBloqueio veiculo={veiculo} ocupado={espera} erro={erro}
        cancelar={() => { confirmar(false); avisar(''); }} confirmar={motivo => gravar('bloquear', motivo)} />}
      {situacao && <p className="et-sucesso" role="status">{situacao}</p>}
      <div className="et-principal">
        <Capa veiculo={veiculo} /><Resumo veiculo={veiculo} verCompra={painel.verCompra} />
      </div>
      <details className="et-tecnica">
        <summary>Ficha técnica e origem</summary>
        <dl>{Object.entries({
          Tipo: veiculo.tipo, Chassi: veiculo.chassi, Modalidade: veiculo.modalidade, Origem: veiculo.origem,
          Entrada: dataLocal.format(new Date(veiculo.criado)).split('-').reverse().join('/'),
          ...(painel.gestor && veiculo.modalidade !== 'Compra' ? {
            [veiculo.modalidade === 'Troca' ? 'Cliente da troca' : 'Proprietário']: veiculo.clienteNome || 'Não informado',
            'Prazo da consignação': veiculo.prazo?.split('-').reverse().join('/'),
            'Comissão acordada': painel.verCompra && typeof veiculo.comissao === 'number' ? moeda(veiculo.comissao) : '',
            'Referência do contrato': veiculo.contrato,
          } : {}),
          ...(painel.gestor && { [veiculo.bloqueado ? 'Motivo do bloqueio' : 'Motivo do desbloqueio']: veiculo.motivoBloqueio }),
          Catálogo: veiculo.semFipe ? 'Sem FIPE' : 'Catálogo de teste',
          Autopropelido: veiculo.autopropelido ? 'Sim' : 'Não', Série: veiculo.serie, Motor: veiculo.motor,
          ...veiculo.detalhes,
        }).filter(([, valor]) => valor).map(([k, valor]) => <div key={k}><dt>{detalhes[k] || k}</dt><dd>{valor}</dd></div>)}</dl>
      </details>
      <div className="et-painel et-edicao">
        {painel.gestor ? <>
          <label>Tags<input disabled={espera} value={tags} placeholder="Separe as tags por vírgulas"
            onChange={e => { editarTags(e.target.value); informar(''); }} /></label>
          <label>Opcionais<textarea rows={3} maxLength={600} disabled={espera} value={opcionais}
            onChange={e => { editar(e.target.value); informar(''); }} /></label>
        </> : <div><h4>Opcionais</h4><p>{veiculo.opcionais || 'Não informados'}</p></div>}
        <Fotos key={revisao} fotos={fotos} gestor={painel.gestor} ocupado={espera} processando={processar}
          atualizar={novas => { imagens(novas); informar(''); }} />
        {erro && !confirmacao && <p className="et-erro" role="alert">{erro}</p>}
        {mensagem && <p className="et-sucesso" role="status">{mensagem}</p>}
        {painel.gestor && <div className="et-acoes">
          {sujo && <small>Salve a ficha antes de sair ou editar os valores.</small>}
          <button type="button" disabled={espera || !sujo} onClick={descartar}>Descartar alterações</button>
          <button type="button" disabled={espera || !sujo} className="primario" onClick={() => gravar('ficha')}>Salvar ficha</button>
        </div>}
      </div>
    </div>
    {painel.gestor && <div inert={espera || sujo}>
      <Financeiro veiculo={veiculo} veiculos={painel.veiculos} pedir={pedirFinanceiro} recarregar={recarregar} />
    </div>}
  </div>;
}

function Seletor({ filtro, opcoes, valor, mudar, rotulo, veiculos }: {
  filtro: string; opcoes: string[]; valor: Filtros; mudar: (f: Filtros) => void; rotulo?: string; veiculos: Veiculo[];
}) {
  return <label>{rotulo || nomes[filtro]}
    <select aria-label={rotulo || nomes[filtro]} value={valor[filtro] || ''} onChange={e => mudar({ ...valor, [filtro]: e.target.value })}>
      <option value="">{filtro === 'ordem' ? 'Mais recentes' : 'Todas as opções'}</option>
      {opcoes.map(opcao => <option key={opcao} value={opcao}>
        {opcao}{filtro !== 'ordem' ? ' (' + filtrar(veiculos, { ...valor, [filtro]: opcao }).length + ')' : ''}
      </option>)}
    </select>
  </label>;
}

function Avancados({ painel, filtros, aplicar, fechar, pedir, atualizar }: {
  painel: PainelEstoque; filtros: Filtros; aplicar: (f: Filtros) => void; fechar: () => void;
  pedir: PedirEstoque; atualizar: (p: PainelEstoque) => void;
}) {
  const [rascunho, mudar] = useState(filtros);
  const [depois, digitar] = useState('');
  const [ocupado, ocupar] = useState(false);
  const [erro, falhar] = useState('');
  const janela = useRef<HTMLDialogElement>(null);
  const tags = [...new Set(painel.veiculos.flatMap(v => v.tags))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const props = { valor: rascunho, mudar, veiculos: painel.veiculos };
  useEffect(() => {
    const dialogo = janela.current!;
    dialogo.showModal();
    return () => dialogo.close();
  }, []);
  async function renomear() {
    if (ocupado || !rascunho.tag || !depois.trim()) return;
    ocupar(true); falhar('');
    try {
      const novo = depois.trim();
      atualizar(await pedir('renomear', { antes: rascunho.tag, depois: novo }));
      aplicar({ ...rascunho, tag: novo });
    } catch (e) { falhar(falha(e)); }
    finally { ocupar(false); }
  }
  return <dialog ref={janela} aria-labelledby="et-filtros"
    onCancel={e => { e.preventDefault(); if (!ocupado) fechar(); }}>
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); if (!ocupado) aplicar(rascunho); }}>
      <h3 id="et-filtros">Filtros do pátio</h3>
      <Seletor {...props} filtro="condicao" opcoes={['Zero km', 'Seminovos']} />
      <Seletor {...props} filtro="canal" opcoes={['Showroom', 'Atacado']} />
      <Seletor {...props} filtro="situacao" opcoes={['Em estoque', 'Bloqueados']} />
      <Seletor {...props} filtro="tag" opcoes={tags} mudar={f => { mudar(f); digitar(''); falhar(''); }} />
      {painel.gestor && rascunho.tag && <details key={rascunho.tag}>
        <summary>Renomear tag</summary>
        <p>A mudança afeta todos os veículos com esta tag na loja ativa.</p>
        <label>Novo nome da tag<input value={depois} maxLength={30} onChange={e => digitar(e.target.value)} /></label>
        <button type="button" disabled={ocupado || !depois.trim() || depois.includes(',')}
          onClick={renomear}>Confirmar novo nome</button>
      </details>}
      {erro && <p role="alert" className="et-erro">{erro}</p>}
      <div className="et-acoes">
        <button type="button" disabled={ocupado} onClick={fechar}>Cancelar</button>
        <button disabled={ocupado} className="primario">Aplicar filtros</button>
      </div>
    </form>
  </dialog>;
}

export default function Estoque({ pedir, financeiro }: Props) {
  const [painel, atualizar] = useState<PainelEstoque | null>(null);
  const [filtros, definir] = useState<Filtros>({});
  const [pagina, paginar] = useState(1);
  const [entrada, cadastrar] = useState(false);
  const [selecionado, selecionar] = useState('');
  const [avancados, abrir] = useState(false);
  const [ocupado, ocupar] = useState(false);
  const [erro, avisar] = useState('');
  const [mensagem, informar] = useState('');
  const raiz = useRef<HTMLElement>(null);
  const posicao = useRef(0);
  const volta = useRef('');
  const [tentativa, tentar] = useState(0);
  useEffect(() => {
    let ativo = true;
    avisar('');
    pedir('listar').then(dados => {
      if (!ativo) return;
      definir(dados.filtros); atualizar(dados);
    }).catch(e => { if (ativo) avisar(falha(e)); });
    return () => { ativo = false; };
  }, [pedir, tentativa]);

  function topo() {
    raiz.current?.focus({ preventScroll: true });
    raiz.current?.scrollIntoView({ block: 'start' });
  }
  useEffect(() => {
    if (entrada || selecionado) { topo(); return; }
    if (!volta.current) return;
    const origem = Array.from(raiz.current?.querySelectorAll<HTMLButtonElement>('[data-volta]') ?? [])
      .find(b => b.dataset.volta === volta.current);
    origem?.focus({ preventScroll: true });
    window.scrollTo(0, posicao.current);
    volta.current = '';
  }, [entrada, selecionado]);

  function aplicar(f: Filtros) {
    definir(Object.fromEntries(Object.entries(f).filter(([k, v]) => Object.hasOwn(nomes, k) && !!v)));
    paginar(1); abrir(false); informar(''); avisar('');
  }
  async function salvarFiltros() {
    if (ocupado) return;
    ocupar(true); informar(''); avisar('');
    try {
      atualizar(await pedir('filtro', { filtros }));
      informar('Filtros salvos.');
    } catch (e) { avisar(falha(e)); }
    finally { ocupar(false); }
  }
  function acessar(id: string) {
    informar(''); avisar(''); posicao.current = window.scrollY; volta.current = id;
    if (id === 'novo') cadastrar(true);
    else selecionar(id);
  }

  if (!painel) return erro ? <div className="et-espera"><p role="alert">{erro}</p>
    <button onClick={() => tentar(n => n + 1)}>Tentar novamente</button></div> :
    <p role="status" className="et-espera">Carregando o pátio…</p>;
  const veiculo = painel.veiculos.find(v => v.id === selecionado);
  const filtrados = filtrar(painel.veiculos, filtros);
  const paginas = Math.max(1, Math.ceil(filtrados.length / porPagina));
  const atual = Math.min(pagina, paginas);
  const itens = filtrados.slice((atual - 1) * porPagina, atual * porPagina);
  const props = { valor: filtros, mudar: aplicar, veiculos: painel.veiculos };
  return <section className="rp-estoque" ref={raiz} tabIndex={-1} aria-label="Pátio de veículos">
    {entrada && painel.gestor ? <Entrada painel={painel} pedir={pedir} cancelar={() => {
      cadastrar(false); informar('Entrada cancelada.');
    }} concluir={novo => {
      atualizar(novo); aplicar({}); cadastrar(false); informar('Entrada confirmada.'); volta.current = '';
    }} /> : veiculo ? <Galeria key={veiculo.id} painel={painel} veiculo={veiculo} pedir={pedir} atualizar={atualizar}
      voltar={() => selecionar('')} financeiro={financeiro} /> : <>
      <div className="et-topo">
        <h3>{filtrados.length === 1 ? '1 veículo' : filtrados.length + ' veículos'}</h3>
        <div className="et-acoes">
          <Lote painel={painel} visiveis={filtrados} pedir={pedir} atualizar={atualizar} />
          {painel.gestor && <button className="primario" type="button" data-volta="novo"
            disabled={ocupado} onClick={() => acessar('novo')}><Icone nome="mais" />Nova entrada</button>}
        </div>
      </div>
      <div className="et-painel et-consulta">
        <div className="et-controles">
          <label className="et-busca">Buscar veículo
            <span><Icone nome="busca" /><input type="search" value={filtros.busca || ''} maxLength={120}
              placeholder="Placa, marca ou modelo" onChange={e => aplicar({ ...filtros, busca: e.target.value })} /></span>
          </label>
          <Seletor {...props} filtro="tipo" rotulo="Filtrar tipo" opcoes={['Carro', 'Moto', 'Caminhão']} />
          <Seletor {...props} filtro="negociacao" opcoes={['Próprio', 'Troca', 'Consignado']} />
          <Seletor {...props} filtro="ordem" opcoes={['Modelo', 'Menor preço', 'Maior preço']} />
          <button type="button" onClick={() => abrir(true)}><Icone nome="menu" />Filtros</button>
        </div>
        <div className="et-topo">
          <div className="et-selos">
            {Object.entries(filtros).filter(([k, v]) => nomes[k] && v).map(([k, v]) =>
              <button type="button" key={k} aria-label={'Remover filtro ' + nomes[k]}
                onClick={() => aplicar({ ...filtros, [k]: '' })}>{nomes[k]} · {v}<Icone nome="fechar" /></button>)}
          </div>
          <div className="et-acoes">
            <button type="button" onClick={() => {
              aplicar({}); informar(Object.keys(filtros).length ? 'Filtros removidos.' : 'Nenhum filtro aplicado.');
            }}>Limpar filtros</button>
            <button type="button" disabled={ocupado} onClick={salvarFiltros}>Salvar filtros</button>
          </div>
        </div>
      </div>
      {avancados && <Avancados painel={painel} filtros={filtros} aplicar={f => { aplicar(f); informar('Filtros aplicados.'); }}
        fechar={() => abrir(false)} pedir={pedir} atualizar={atualizar} />}
      {erro && <p className="et-erro" role="alert">{erro}</p>}
      {mensagem && <p className="et-sucesso" role="status">{mensagem}</p>}
      {filtrados.length === 0 ? <div className="et-vazio">
        <Icone nome="busca" /><h4>{painel.veiculos.length ? 'Nenhum veículo encontrado' : 'Pátio vazio'}</h4>
        <p>{painel.veiculos.length ? 'Revise a busca ou limpe os filtros.' :
          painel.gestor ? 'Use Nova entrada para receber o primeiro veículo.' : 'Esta loja ainda não tem veículos no pátio.'}</p>
      </div> : <Grade key={itens.map(v => v.id + '-' + v.versao).join(',')}
        itens={itens} pedir={pedir} verCompra={painel.verCompra} acessar={acessar} />}
      {paginas > 1 && <nav className="et-paginas" aria-label="Páginas do pátio">
        <button type="button" aria-label="Página anterior" disabled={atual <= 1}
          onClick={() => { paginar(atual - 1); topo(); }}><Icone nome="antes" /></button>
        <span role="status">Página {atual} de {paginas}</span>
        <button type="button" aria-label="Próxima página" disabled={atual >= paginas}
          onClick={() => { paginar(atual + 1); topo(); }}><Icone nome="depois" /></button>
      </nav>}
    </>}
  </section>;
}
