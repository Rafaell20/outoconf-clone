'use client';

import { useState, type ReactNode } from 'react';
import { Icone, PerfilVeiculo } from '../icones';
import Equipe from './equipe';
import type { Acesso, Horario, Veiculo } from './tipos';
import './loja.css';

const secoes = ['Equipe', 'Estoque', 'Loja e horários', 'Alertas'] as const;
type Secao = typeof secoes[number];

function Simbolo({ secao }: { secao: Secao }) {
  if (secao === 'Loja e horários') return <Icone nome="loja" />;
  const desenhos = {
    Equipe: 'M15 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM16 4a3 3 0 0 1 0 6m1 3a5 5 0 0 1 5 5v2',
    Estoque: 'M3 11l3-6h12l3 6M3 11h18v7H3zM5 18v2m14-2v2M6 14h2m8 0h2',
    Alertas: 'M5 10a7 7 0 0 1 14 0v3l2 4H3l2-4zM9 20q3 3 6 0M12 2v1',
  };
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={desenhos[secao]} />
  </svg>;
}

type Opcoes = Acesso & { ativa?: Secao; patio?: ReactNode };
export default function ContaLoja(props: Opcoes) {
  const { loja, gestor, permissoes } = props.painel;
  // A troca de contexto desmonta formulários, filtros e diálogos antes de exibir a nova loja.
  const contexto = JSON.stringify([loja, gestor, [...permissoes].sort()]);
  return <Configuracoes key={contexto} {...props} />;
}

function Configuracoes(props: Opcoes) {
  const { painel, executar, ocupado } = props;
  const { gestor, loja, lojas, nome, alertas, horarios } = painel;
  const [local, navegar] = useState<Secao>(gestor ? 'Equipe' : 'Estoque');
  const secao=props.ativa??local;
  const [destino, escolher] = useState(loja);
  const [trocando, trocar] = useState(false);
  const pendentes = alertas.filter(a => !a.lido).length;

  async function mudarLoja() {
    if (ocupado || trocando || destino === loja || !lojas.some(l => l.id === destino)) return;
    trocar(true);
    try {
      if (!await executar('trocar', { destino })) escolher(loja);
    } finally {
      trocar(false);
    }
  }

  if (trocando) return <div className="cl-raiz"><p role="status">Abrindo a loja…</p></div>;
  if(secao==='Estoque'&&props.patio)return <section className="cl-estoque">
    <h2>Estoque</h2>
    {props.patio}
  </section>;
  return <div className="cl-raiz" aria-busy={ocupado}>
    <div className="cl-topo">
      <div>
        <div className="rotulo">{gestor ? 'Gestor' : 'Vendedor'} <span aria-hidden="true"> / </span> {nome}</div>
        <h1>Configurações</h1>
      </div>
      {!props.ativa && lojas.length > 1 && <div className="cl-troca">
        <label>Loja ativa
          <select value={destino} onChange={e => escolher(e.target.value)} disabled={ocupado}>
            {lojas.map(l => <option key={l.id} value={l.id}>{l.nome}</option>)}
          </select>
        </label>
        <button type="button" onClick={mudarLoja} disabled={ocupado || destino === loja}>
          <Icone nome="atualizar" /> Trocar loja
        </button>
      </div>}
    </div>
    <div className={props.ativa?'cl-direto':'cl-layout'}>
      {!props.ativa&&<nav className="cl-menu" aria-label="Configurações da conta">
        {secoes.filter(s => gestor || s === 'Estoque' || s === 'Alertas').map(s =>
          <button key={s} type="button" aria-current={secao === s ? 'page' : undefined}
            aria-label={s} disabled={ocupado} onClick={() => navegar(s)}>
            <Simbolo secao={s} />{s}
            {s === 'Alertas' && pendentes > 0 && <span className="cl-contagem"
              aria-label={pendentes === 1 ? '1 alerta não lido' : pendentes + ' alertas não lidos'}>{pendentes}</span>}
          </button>)}
      </nav>}
      <section className="cl-painel" aria-label={secao}>
        {secao === 'Equipe' && gestor && <Equipe {...props} />}
        {secao === 'Estoque' && <Estoque {...props} />}
        {secao === 'Loja e horários' && gestor && <Loja key={JSON.stringify([nome, horarios])} {...props} />}
        {secao === 'Alertas' && <Alertas {...props} />}
      </section>
    </div>
  </div>;
}

const dinheiro = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
function Estoque({ painel, executar, ocupado, patio }: Opcoes) {
  const { veiculo, exportacao, permissoes } = painel;
  const podeExportar = permissoes.includes('exportarListaVeiculos');
  const podeVer = permissoes.includes('viewValorCompra');
  function preco(item: Veiculo) {
    return podeVer && typeof item.compra === 'number' && Number.isSafeInteger(item.compra)
      ? dinheiro.format(item.compra / 100) : 'R$ •••';
  }
  return <>
    <div className="cl-cabecalho">
      {!patio&&<div><h2>Estoque</h2><p>Veículo da loja ativa.</p></div>}
      {podeExportar && veiculo && <button type="button" disabled={ocupado}
        onClick={() => executar('exportar')}><Icone nome="arquivo" /> Exportar lista</button>}
    </div>
    {veiculo ? <article className="cl-veiculo">
      <div><PerfilVeiculo /></div>
      <div><h3>{veiculo.modelo}</h3><p>Preço de compra</p><strong>{preco(veiculo)}</strong></div>
    </article> : <p className="cl-vazio">Nenhum veículo nesta loja.</p>}
    {podeExportar && exportacao && <section className="cl-exportacao" aria-label="Exportação simulada">
      <h3>Exportação simulada</h3>
      {exportacao.length === 0 && <p>Nenhum veículo para exportar.</p>}
      {exportacao.map((item, i) => <div className="cl-par" key={i}>
        <span>{item.modelo}</span>{podeVer && <strong>{preco(item)}</strong>}
      </div>)}
    </section>}
  </>;
}

function Alertas({ painel, executar, ocupado }: Acesso) {
  const { alertas } = painel;
  const pendentes = alertas.filter(a => !a.lido).length;
  return <>
    <div className="cl-cabecalho">
      <div><h2>Alertas</h2><p role="status">{pendentes === 1 ? '1 alerta não lido' : pendentes + ' alertas não lidos'}</p></div>
      {alertas.length > 0 && <button type="button" disabled={ocupado || !pendentes}
        onClick={() => executar('ler')}><Icone nome="pago" /> Marcar como lidos</button>}
    </div>
    {alertas.length === 0 ? <p className="cl-vazio">Nenhum alerta para esta loja.</p> :
      <ul className="cl-lista">{alertas.map(a =>
        <li key={a.id} className="cl-alerta">
          <span className={'cl-situacao ' + (a.lido ? 'cl-neutra' : 'cl-pendente')}>
            <Icone nome={a.lido ? 'pago' : 'aberto'} />{a.lido ? 'Lido' : 'Não lido'}
          </span>
          <p>{a.texto}</p>
        </li>)}</ul>}
  </>;
}

const dias = ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado', 'Domingo'];
function editarSemana(horarios: Horario[]) {
  return dias.map((_, i) => ({
    aberto: !!horarios[i], abre: horarios[i]?.abre ?? '09:00', fecha: horarios[i]?.fecha ?? '18:00',
  }));
}

function Loja({ painel, executar, ocupado }: Acesso) {
  if (painel.horarios?.length !== dias.length)
    return <p className="cl-vazio">Os horários desta loja estão indisponíveis.</p>;
  return <Horarios nome={painel.nome} horarios={painel.horarios} executar={executar} ocupado={ocupado} />;
}

function Horarios({ nome, horarios, executar, ocupado }: Pick<Acesso, 'executar' | 'ocupado'> & {
  nome: string; horarios: Horario[];
}) {
  const [titulo, renomear] = useState(nome);
  const [semana, atualizar] = useState(() => editarSemana(horarios));
  const [aviso, avisar] = useState('');
  const alterado = titulo !== nome || semana.some((h, i) => h.aberto
    ? h.abre !== horarios[i]?.abre || h.fecha !== horarios[i]?.fecha : !!horarios[i]);
  const invalido = (h: typeof semana[number]) => h.aberto && (!h.abre || !h.fecha || h.abre >= h.fecha);

  function editar(i: number, dados: Partial<typeof semana[number]>) {
    atualizar(atual => atual.map((h, indice) => indice === i ? { ...h, ...dados } : h));
    avisar('');
  }
  function descartar() {
    renomear(nome);
    atualizar(editarSemana(horarios));
    avisar('Alterações descartadas.');
  }
  return <form className="cl-horarios" onSubmit={async e => {
    e.preventDefault();
    if (ocupado || !alterado || !titulo.trim() || semana.some(invalido)) return;
    const ok = await executar('salvar', { nome: titulo.trim(),
      horarios: semana.map(h => h.aberto ? { abre: h.abre, fecha: h.fecha } : null) });
    if (ok) renomear(titulo.trim());
  }}>
    <div className="cl-cabecalho">
      <div><h2>Loja e horários</h2><p>Dados da loja usados no site, em contratos e na NF-e.</p></div>
    </div>
    <label className="cl-nome">Nome da loja
      <input required maxLength={100} value={titulo} disabled={ocupado} onChange={e => { renomear(e.target.value); avisar(''); }} />
    </label>
    <h3>Horário de atendimento</h3>
    {semana.map((h, i) => {
      const dia = dias[i].toLowerCase();
      const erro = invalido(h);
      const aberto = i < 5 ? 'aberta' : 'aberto';
      return <div className="cl-dia" key={dia}>
        <label className="cl-marca">
          <input type="checkbox" aria-label={dias[i] + ' ' + aberto} checked={h.aberto} disabled={ocupado}
            onChange={e => editar(i, { aberto: e.target.checked })} />{dias[i]}
        </label>
        {h.aberto ? <div className="cl-periodo">
          <label>Abertura
            <input aria-label={'Abertura de ' + dia} required type="time" value={h.abre} disabled={ocupado}
              onChange={e => editar(i, { abre: e.target.value })} />
          </label>
          <label>Fechamento
            <input aria-label={'Fechamento de ' + dia} required type="time" value={h.fecha} disabled={ocupado}
              aria-invalid={erro} aria-describedby={erro ? 'cl-hora-' + i : undefined}
              onChange={e => editar(i, { fecha: e.target.value })} />
          </label>
          {erro && <p className="cl-erro" id={'cl-hora-' + i}>Informe a abertura e um horário de fechamento posterior.</p>}
        </div> : <span className="cl-fechado">Fechado</span>}
        {i < 6 && <button type="button" className="cl-copiar" disabled={ocupado}
          onClick={() => { editar(i + 1, h); avisar('Horário copiado para ' + dias[i + 1].toLowerCase() + '.'); }}>
          <Icone nome="arquivo" /> Copiar para {dias[i + 1].toLowerCase()}
        </button>}
      </div>;
    })}
    <div className="cl-rodape">
      <small role="status">{aviso}</small>
      <button type="button" disabled={ocupado || !alterado} onClick={descartar}>Descartar</button>
      <button className="primario" disabled={ocupado || !alterado || !titulo.trim() || semana.some(invalido)}>
        Salvar alterações
      </button>
    </div>
  </form>;
}
