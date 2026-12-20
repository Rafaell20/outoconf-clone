'use client';

import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { quadros, type Lead, type Operar, type PainelCRM, type PedirCRM, type PropsCRM, type PropsLead } from '../../lib/crm';
import { candidatos, coluna, colunas, filtrar, indicadores, minutos, proximos, resumoImportacao, telefoneBR, type Filtros } from '../../lib/crm-lista';
import { Icone } from '../icones';
import Captacao from './captacao';
import { Agenda, Atendimento } from './agenda';
import Lotes from './lotes';
import './crm.css';

const dataHora = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const quando = (iso: string) => dataHora.format(new Date(iso));
const pessoa = (p: PainelCRM, id: string | null) => id ? p.equipe.find(u => u.id === id)?.nome ?? 'Usuário anterior' : 'Na fila';
const destinatario = (l: Lead) => ({ id: l.id, versao: l.versao });
const permite = (l: Lead, acao: string) => l.acoes_permitidas.includes(acao);
const erroTexto = (e: unknown) => e instanceof Error ? e.message : 'Não foi possível concluir a ação. Tente novamente.';
const distinto = (itens: string[]) => [...new Set(itens.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
const tipoDado = 'application/x-rp-atendimento';

function Indicadores({ p }: { p: PainelCRM }) {
  const i = indicadores(p.leads, p.usuario, p.agora);
  const numeros = [
    ['Meus novos hoje', i.meus], ['Agendados hoje', i.agendamentos], ['Recontatos hoje', i.recontatos],
    ['Visitas no mês', i.visitas], ['Sucessos no mês', i.sucessos], ['Descartes no mês', i.descartes],
  ] as const;
  return <section className="cr-indicadores" aria-label="Indicadores do CRM">
    <div className={i.espera !== null && !!p.config.minutos && i.espera >= p.config.minutos ? 'cr-atraso' : ''}>
      <span><Icone nome="aberto" />Espera média</span>
      <strong>{i.espera === null ? '—' : i.espera + ' min'}</strong>
      <small>{i.pendentes === 1 ? '1 pendente' : i.pendentes + ' pendentes'}</small>
    </div>
    {numeros.map(([nome, valor]) => <div key={nome}><span>{nome}</span><strong>{valor}</strong></div>)}
  </section>;
}

function Tag({ tag, painel }: { tag: string; painel: PainelCRM }) {
  const cor = painel.config.etiquetas?.find(t => t.nome === tag)?.cor;
  return <span className="cr-tag">
    {cor && /^#[\da-f]{6}$/i.test(cor) && <i aria-hidden="true" style={{ backgroundColor: cor }} />}{tag}
  </span>;
}

function Tags({ lead, painel }: Pick<PropsLead, 'lead' | 'painel'>) {
  return <>{[...new Set(lead.tags)].map(tag => <Tag key={tag} tag={tag} painel={painel} />)}</>;
}

function proxima(l: Lead, agora: string) {
  if (l.finalizado) return 'Finalizado em ' + quando(l.finalizado);
  if (l.agenda && !l.agenda.encerrada) return l.agenda.tipo + ' · ' + quando(l.agenda.quando);
  if (l.status === 'Pendente') {
    const m = Math.floor(minutos(l.criado, agora));
    return 'Espera de ' + (m < 60 ? m + ' min' : m < 1440 ? Math.floor(m / 60) + ' h' : Math.floor(m / 1440) + ' d');
  }
  return 'Atualizado em ' + quando(l.atualizado);
}

type Mover = (lead: Lead, destino: string) => Promise<boolean>;
type Acoes = { abrir: (id: string) => void; mover: Mover };

function Cartao({ lead: l, painel: p, abrir, mover, ocupado, quadro }: PropsLead & Acoes & { quadro: boolean }) {
  const [menu, mostrar] = useState(false);
  const destinos = proximos(l);
  const arrastar = quadro && !!destinos.length && !ocupado;
  return <article className="cr-cartao" aria-label={l.nome} draggable={arrastar}
    onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(tipoDado, l.id); }}>
    <div className="cr-identidade">
      <div className="cr-chip">
        <small>#{l.numero}</small><span className="cr-status" data-status={l.status}>{l.status}</span>
        <small>{l.quadro}</small>
      </div>
      <h3>{l.nome}</h3>
      <p>{l.origem} · {pessoa(p, l.responsavel)}</p>
    </div>
    <div className="cr-interesse">
      <strong>{l.veiculo || 'Sem veículo de interesse'}{l.placa && ' · ' + l.placa}</strong>
      <small>{proxima(l, p.agora)}</small>
      {l.tags.length > 0 && <div className="cr-chip"><Tags lead={l} painel={p} /></div>}
    </div>
    <div className="cr-acoes">
      {!!destinos.length && <button type="button" disabled={ocupado} aria-label={'Mover ' + l.nome}
        aria-expanded={menu} onClick={() => mostrar(!menu)}>Mover</button>}
      <button type="button" disabled={ocupado} aria-label={'Abrir ' + l.nome} className="cr-abrir"
        onClick={() => abrir(l.id)}>Abrir <Icone nome="depois" /></button>
    </div>
    {menu && !!destinos.length && <div className="cr-mover">
      {destinos.map(destino => <button type="button" key={destino} disabled={ocupado}
        onClick={async () => { if (await mover(l, destino)) mostrar(false); }}>Mover para {destino}</button>)}
    </div>}
  </article>;
}

function Lista({ painel: p, abrir, mover, ...props }: PropsCRM & Acoes) {
  const [f, definir] = useState<Filtros>({});
  const [mais, expandir] = useState(false);
  const [quadro, trocar] = useState(false);
  const [ampla, redimensionar] = useState(false);
  const [pagina, paginar] = useState(1);
  const [destino, indicar] = useState('');
  useEffect(() => {
    const consulta = window.matchMedia('(min-width: 1024px)');
    const sincronizar = () => redimensionar(consulta.matches);
    sincronizar();
    consulta.addEventListener('change', sincronizar);
    return () => consulta.removeEventListener('change', sincronizar);
  }, []);
  const filtrados = filtrar(p.leads, { ...f, fase: '' });
  const arquivados = filtrar(p.leads, { ...f, fase: 'Arquivados' });
  const visiveis = !f.fase || quadro ? filtrados : f.fase === 'Arquivados' ? arquivados : filtrados.filter(l => coluna(l.status) === f.fase);
  const fases = [...colunas];
  if (filtrados.some(l => l.status === 'Descartado') || f.fase === 'Descartados') fases.push('Descartados');
  const filtros = {
    origem: ['Origem', distinto(p.leads.map(l => l.origem))],
    responsavel: ['Responsável', ['fila', ...p.equipe.map(u => u.id)]],
    quadro: ['Quadro de atendimento', quadros],
    tag: ['Tag', distinto(p.leads.flatMap(l => l.tags))],
  } as const;
  const chaves = Object.keys(filtros) as (keyof typeof filtros)[];
  const ativos = chaves.filter(k => f[k]);
  const selecionado = !!(ativos.length || f.busca || f.fase || f.ordem);
  const paginas = Math.max(1, Math.ceil(visiveis.length / 30));
  const atual = Math.min(paginas, pagina);
  const opcoes = (k: keyof typeof filtros, id: string) => k !== 'responsavel' ? id : pessoa(p, id === 'fila' ? null : id);
  function aplicar(dados: Filtros) { definir(dados); paginar(1); }
  function cartao(l: Lead) {
    return <Cartao key={l.id} painel={p} lead={l} abrir={abrir} mover={mover} quadro={quadro} {...props} />;
  }
  function alvo(nome: string) {
    return {
      onDragOver(e: DragEvent) {
        if (!e.dataTransfer.types.includes(tipoDado)) return;
        e.preventDefault(); e.stopPropagation(); indicar(nome);
      },
      onDragLeave() { indicar(''); },
      onDrop(e: DragEvent) {
        e.preventDefault(); e.stopPropagation(); indicar('');
        const l = visiveis.find(x => x.id === e.dataTransfer.getData(tipoDado));
        if (l) void mover(l, nome);
      },
    };
  }
  return <>
    <Indicadores p={p} />
    <section className="cr-controles" aria-label="Busca e filtros">
      <div className="cr-busca">
        <select aria-label="Buscar por" value={f.campo || 'Cliente'} onChange={e => aplicar({ ...f, campo: e.target.value })}>
          {['Cliente', 'Telefone', 'E-mail', 'Placa'].map(c => <option key={c}>{c}</option>)}
        </select>
        <label><Icone nome="busca" />
          <input type="search" aria-label="Buscar atendimento" placeholder={'Buscar por ' + (f.campo || 'cliente').toLowerCase()}
            value={f.busca || ''} onChange={e => aplicar({ ...f, busca: e.target.value })} />
        </label>
        <button type="button" aria-label="Filtros" aria-expanded={mais} onClick={() => expandir(!mais)}>
          <Icone nome="menu" />Filtros{ativos.length ? ' (' + ativos.length + ')' : ''}
        </button>
        <select aria-label="Ordenar por" value={f.ordem || ''} onChange={e => aplicar({ ...f, ordem: e.target.value })}>
          <option value="">Mais recentes</option><option>Mais antigos</option><option>Nome</option><option>Última alteração</option>
        </select>
      </div>
      {mais && <div className="cr-filtros">{chaves.map(k => <label key={k}>{filtros[k][0]}
        <select aria-label={filtros[k][0]} value={f[k] || ''} onChange={e => aplicar({ ...f, [k]: e.target.value })}>
          <option value="">Todas as opções</option>
          {filtros[k][1].map(id => <option key={id} value={id}>{opcoes(k, id)}</option>)}
        </select>
      </label>)}</div>}
      {selecionado && <div className="cr-escolhas">
        {ativos.map(k => <button key={k} type="button" aria-label={'Remover filtro ' + filtros[k][0]}
          onClick={() => aplicar({ ...f, [k]: '' })}>{opcoes(k, f[k]!)}<Icone nome="fechar" /></button>)}
        <button type="button" onClick={() => aplicar({})}>Limpar filtros</button>
      </div>}
    </section>
    <div className="cr-barra">
      <h2 aria-live="polite">{visiveis.length === 1 ? '1 atendimento' : visiveis.length + ' atendimentos'}</h2>
      <div className="cr-opcoes">{['Lista', 'Quadro'].map(m => <button type="button" key={m}
        aria-pressed={quadro === (m === 'Quadro')} onClick={() => { trocar(m === 'Quadro'); aplicar({ ...f, fase: '' }); }}>{m}</button>)}</div>
    </div>
    {!quadro && <nav className="cr-fases" aria-label="Status dos atendimentos">
      {['', ...fases, 'Arquivados'].map(nome => <button type="button" key={nome} aria-pressed={(f.fase ?? '') === nome}
        onClick={() => aplicar({ ...f, fase: nome })}>{nome || 'Todos'}
        <span>{nome === 'Arquivados' ? arquivados.length : nome ? filtrados.filter(l => coluna(l.status) === nome).length : filtrados.length}</span>
      </button>)}
    </nav>}
    {quadro && !ampla ? <div className="cr-vazio">
      <h3>O quadro precisa de uma janela com pelo menos 1024 px.</h3>
      <p>Na lista você pode abrir a ficha ou mover o atendimento por toque e teclado.</p>
      <button type="button" onClick={() => trocar(false)}>Voltar para a lista</button>
    </div> : !visiveis.length ? <div className="cr-vazio">
      <h3>{p.leads.length ? 'Nenhum atendimento com estes filtros' : 'Nenhum atendimento por enquanto'}</h3>
      {!filtrados.length && arquivados.length > 0 && f.fase !== 'Arquivados' ?
        <button type="button" onClick={() => { trocar(false); aplicar({ ...f, fase: 'Arquivados' }); }}>Ver arquivados ({arquivados.length})</button> :
        <p>{p.leads.length ? 'Experimente remover um filtro ou mudar o termo de busca.' : p.podeCaptar === false ? 'Aguarde a distribuição de novos atendimentos.' : 'Use Cadastro e filas para receber a primeira oportunidade.'}</p>}
    </div> : quadro ? <>
      <p className="nota">Arraste o cartão ou use Mover. Agendamentos, visitas e desfechos exigem os dados da ficha.</p>
      <div className="cr-quadro" onDragEnd={() => indicar('')}>
        {fases.map(nome => {
          const lista = visiveis.filter(l => coluna(l.status) === nome);
          return <section aria-label={nome} key={nome} className="cr-coluna" data-alvo={destino === nome} {...alvo(nome)}>
            <h3>{nome} <span>{lista.length}</span></h3>
            {nome === 'Em atendimento' && <div className="cr-proposta" data-alvo={destino === 'Proposta'} {...alvo('Proposta')}>Mover para proposta</div>}
            {lista.map(cartao)}
          </section>;
        })}
      </div>
    </> : <>
      <div className="cr-lista">{visiveis.slice((atual - 1) * 30, atual * 30).map(cartao)}</div>
      {paginas > 1 && <nav className="cr-paginacao" aria-label="Páginas de atendimentos">
        <button type="button" disabled={atual === 1} onClick={() => paginar(atual - 1)}>Anterior</button>
        <span aria-live="polite">{atual} de {paginas}</span>
        <button type="button" disabled={atual === paginas} onClick={() => paginar(atual + 1)}>Próxima</button>
      </nav>}
    </>}
  </>;
}

const titulos: Record<string, string> = {
  editar: 'Editar atendimento', vincular: 'Vincular cliente', desvincular: 'Desvincular cliente',
  criarCliente: 'Criar cliente', transferir: 'Transferir', consolidar: 'Consolidar atendimento',
  reabrir: 'Reabrir atendimento', recusar: 'Recusar', assumir: 'Assumir', aceitar: 'Aceitar',
  iniciar: 'Iniciar atendimento',
};
const confirmacoes: Record<string, string> = {
  editar: 'Salvar alterações', vincular: 'Confirmar vínculo', desvincular: 'Confirmar desvínculo',
  criarCliente: 'Criar e vincular', transferir: 'Confirmar transferência', consolidar: 'Confirmar consolidação',
  recusar: 'Confirmar recusa', reabrir: 'Confirmar reabertura',
};

function Acao({ lead: l, painel: p, operar, ocupado, acao, fechar }: PropsLead & { acao: string; fechar: () => void }) {
  const [ciclo, escolher] = useState(l.ciclo || '');
  const etiquetas = distinto(p.config.etiquetas?.map(t => t.nome) || []);
  const [marcadas, marcar] = useState(l.tags.filter(t => etiquetas.includes(t)));
  const [livres, digitar] = useState(l.tags.filter(t => !etiquetas.includes(t)).join(', '));
  const tags = [...new Set([...marcadas, ...livres.split(',').map(t => t.trim()).filter(Boolean)])];
  const tagsInvalidas = acao === 'editar' && (tags.length > 20 || tags.some(t => t.length > 50));
  const semClientes = acao === 'vincular' && !p.clientes.length;
  async function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (ocupado || !permite(l, acao) || tagsInvalidas || semClientes) return;
    const dados: Record<string, unknown> = Object.fromEntries(new FormData(e.currentTarget));
    if (acao === 'editar') {
      dados.tags = tags;
      if (ciclo) { dados.placa = ''; dados.veiculo = ''; }
    }
    if (acao === 'criarCliente') dados.documento = String(dados.documento).replace(/\D/g, '');
    if (acao === 'consolidar') dados.versaoOutro = p.leads.find(x => x.id === dados.outro)?.versao;
    if (await operar(acao, { ...dados, ...destinatario(l) })) fechar();
  }
  return <form className="cr-form" onSubmit={enviar} aria-label={titulos[acao]}>
    <h3>{titulos[acao]}</h3>
    {acao === 'editar' && <>
      <label>Nome do contato<input name="nome" maxLength={150} required defaultValue={l.nome} /></label>
      <small>Informe pelo menos um telefone com DDD ou um e-mail.</small>
      <div className="cr-par">
        <label>Telefone<input type="tel" name="telefone" maxLength={22} defaultValue={telefoneBR(l.telefone)} /></label>
        <label>E-mail<input type="email" name="email" maxLength={254} defaultValue={l.email} /></label>
      </div>
      <label>Veículo do estoque<select name="ciclo" value={ciclo} onChange={e => escolher(e.target.value)}>
        <option value="">Informar manualmente</option>
        {p.veiculos.map(v => <option key={v.id} value={v.id}>{v.marca} {v.modelo} · {v.placa || 'Sem placa'}</option>)}
      </select></label>
      {!ciclo && <div className="cr-par">
        <label>Veículo de interesse<input name="veiculo" maxLength={180} defaultValue={l.veiculo} /></label>
        <label>Placa<input name="placa" maxLength={8} defaultValue={l.placa} /></label>
      </div>}
      {etiquetas.length > 0 && <div className="cr-etiquetas" role="group" aria-label="Tags da loja">
        {etiquetas.map(tag => <button key={tag} type="button" aria-pressed={marcadas.includes(tag)} disabled={ocupado}
          onClick={() => marcar(marcadas.includes(tag) ? marcadas.filter(t => t !== tag) : [...marcadas, tag])}>
          <Tag tag={tag} painel={p} />
        </button>)}
      </div>}
      <label>Tags<input placeholder="Separe as tags por vírgulas" value={livres} onChange={e => digitar(e.target.value)} /></label>
      {tagsInvalidas && <p className="cr-erro" role="alert">Use até 20 tags de no máximo 50 caracteres cada.</p>}
      {p.gestor && <small>Para configurar nomes e cores, abra Cadastro e filas e escolha Distribuição, origens e tags.</small>}
    </>}
    {acao === 'transferir' && <div className="cr-par">
      <label>Responsável<select name="responsavel" defaultValue={l.responsavel ?? ''}>
        <option value="">Deixar na fila</option>
        {p.equipe.map(u => <option key={u.id} value={u.id}>{u.nome}{u.disponivel ? '' : ' · Indisponível'}</option>)}
      </select></label>
      <label>Quadro de destino<select name="quadro" defaultValue={l.quadro}>
        {quadros.map(q => <option key={q}>{q}</option>)}
      </select></label>
    </div>}
    {semClientes && <p>Não há clientes ativos disponíveis para vincular.
      {permite(l, 'criarCliente') && ' Use Criar cliente para cadastrar este contato.'}</p>}
    {acao === 'vincular' && !semClientes && <label>Cliente<select name="cliente" required defaultValue="">
      <option value="">Selecione um cliente da loja</option>
      {p.clientes.map(c => <option key={c.id} value={c.id}>{c.nome} · {c.id.slice(-6)}</option>)}
    </select></label>}
    {acao === 'desvincular' && <p>O cadastro será preservado em Pessoas. Somente o vínculo deste atendimento será removido.</p>}
    {acao === 'criarCliente' && <>
      <p>O cadastro usará o nome e o contato deste atendimento.</p>
      <div className="cr-par">
        <label>Tipo de cliente<select name="tipo"><option>PF</option><option>PJ</option></select></label>
        <label>CPF ou CNPJ<input name="documento" required inputMode="numeric" maxLength={18} /></label>
      </div>
    </>}
    {acao === 'consolidar' && <>
      <p>O atendimento #{l.numero} receberá as observações e tags da oportunidade selecionada.
        A outra ficha será arquivada e o histórico ficará disponível em Outros atendimentos.</p>
      <label>Outro atendimento<select name="outro" defaultValue="" required>
        <option value="">Selecione a oportunidade do mesmo contato</option>
        {candidatos(l, p.leads).map(x => <option key={x.id} value={x.id}>
          #{x.numero} · {x.nome} · {x.veiculo || x.origem} · {x.status}
        </option>)}
      </select></label>
    </>}
    {['recusar', 'reabrir'].includes(acao) && <label>Motivo<input name="motivo" maxLength={300}
      required={acao === 'recusar'} pattern={acao === 'recusar' ? '.*\\S.*' : undefined} /></label>}
    <div className="cr-acoes">
      <button type="button" disabled={ocupado} onClick={fechar}>Cancelar</button>
      <button className="primario" disabled={ocupado || tagsInvalidas || semClientes}>{confirmacoes[acao]}</button>
    </div>
  </form>;
}

type FichaProps = PropsLead & Acoes & { fechar: () => void; erro: string; aviso: string };
function Ficha({ fechar, abrir, mover, erro, aviso, ...props }: FichaProps) {
  const { lead: l, painel: p, ocupado, operar } = props;
  const dialogo = useRef<HTMLDialogElement>(null);
  const [modo, selecionar] = useState('');
  const [nota, escrever] = useState('');
  const campoNota = useRef<HTMLTextAreaElement>(null);
  const focarNota = useRef(false);
  useEffect(() => {
    if (!ocupado && focarNota.current) {
      focarNota.current = false;
      if (document.activeElement === document.body || document.activeElement === dialogo.current)
        campoNota.current?.focus({ preventScroll: true });
    }
  }, [ocupado, l.versao]);
  const [copiado, informar] = useState('');
  const outros = p.leads.filter(x => l.outros.includes(x.id));
  const podeConsolidar = candidatos(l, outros).length > 0;
  const proximas = proximos(l);
  const cliente = p.clientes.find(c => c.id === l.cliente);
  useEffect(() => {
    const janela = dialogo.current!;
    janela.showModal();
    return () => janela.close();
  }, []);
  useEffect(() => {
    if (erro) dialogo.current?.querySelector<HTMLElement>('.cr-erro')?.focus();
  }, [erro]);
  useEffect(() => {
    if (modo) dialogo.current?.querySelector<HTMLElement>('.cr-form :is(input, select, button)')?.focus();
  }, [modo]);
  async function copiar() {
    try { await navigator.clipboard.writeText(l.telefone); informar('Telefone copiado.'); }
    catch { informar('Selecione o telefone e copie manualmente.'); }
  }
  async function anotar(e: FormEvent) {
    e.preventDefault();
    if (nota.trim() && await operar('nota', { ...destinatario(l), nota: nota.trim() })) {
      focarNota.current = true;
      escrever('');
    }
  }
  function cancelarFicha() {
    if (!ocupado) { if (modo) selecionar(''); else fechar(); }
  }
  return <dialog className="cr-ficha" aria-labelledby="cr-nome" ref={dialogo}
    onCancel={e => { e.preventDefault(); cancelarFicha(); }}
    onKeyDown={e => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing || e.target instanceof HTMLSelectElement) return;
      e.preventDefault();
      cancelarFicha();
    }}>
    <div className="cr-cabeca">
      <div><small>#{l.numero} · {l.quadro} · {l.status}</small><h2 id="cr-nome">{l.nome}</h2></div>
      <button type="button" disabled={ocupado} onClick={fechar} aria-label="Fechar ficha"><Icone nome="fechar" /></button>
    </div>
    <div className="cr-corpo">
      {erro && <p role="alert" className="cr-erro" tabIndex={-1}>{erro}</p>}
      {aviso && <p role="status" className="cr-ok">{aviso}</p>}
      <section aria-label="Dados do contato" className="cr-dados">
        <div className="cr-chip">
          {l.cliente && <span className="cr-status">Cliente</span>}
          {l.status === 'Sucesso' && <span className="cr-status">Venda</span>}
          <Tags lead={l} painel={p} />
        </div>
        <dl>
          <div><dt>Responsável</dt><dd>{pessoa(p, l.responsavel)}</dd></div>
          <div><dt>Origem</dt><dd>{l.origem}{p.loja && ' · ' + p.loja}</dd></div>
          <div><dt>Telefone</dt><dd><span>{telefoneBR(l.telefone) || 'Não informado'}</span>{l.telefone &&
            <button type="button" className="cr-copiar" onClick={copiar}>Copiar telefone</button>}</dd></div>
          <div><dt>E-mail</dt><dd>{l.email || 'Não informado'}</dd></div>
          <div><dt>Veículo de interesse</dt><dd>{l.veiculo || 'Não informado'}{l.placa && ' · ' + l.placa}</dd></div>
          <div><dt>Cadastro vinculado</dt><dd>{l.cliente ? (cliente?.nome || 'Indisponível') + ' · ' + l.cliente.slice(-6) : 'Sem vínculo'}</dd></div>
        </dl>
        {copiado && <small role="status">{copiado}</small>}
        {l.mensagem && <div><h3>Mensagem original</h3><p>{l.mensagem}</p></div>}
        {l.aceite === 'pendente' && <p className="cr-pendente">O portal exige aceite para iniciar o atendimento.</p>}
        <div className="cr-atalhos">
          {['assumir', 'aceitar', 'iniciar'].filter(a => permite(l, a)).map(a =>
            <button key={a} className="primario" type="button" disabled={ocupado}
              onClick={() => operar(a, destinatario(l))}>{titulos[a]}</button>)}
          {p.gestor && !l.negociacao && ['Em atendimento', 'Proposta', 'Recontato', 'Visita'].includes(l.status) &&
            <button type="button" className="primario" disabled={ocupado}
              onClick={() => { window.location.hash = 'negociacoes?lead=' + l.id; }}>Iniciar negociação</button>}
          {proximas.length > 0 && l.status !== 'Pendente' && <select aria-label="Alterar status" value={l.status}
            disabled={ocupado} onChange={e => void mover(l, e.target.value)}>
            <option>{l.status}</option>
            {proximas.map(x => <option key={x} value={x}>Mover para {x}</option>)}
          </select>}
          {['editar', 'transferir', 'vincular', 'desvincular', 'criarCliente', 'consolidar', 'recusar', 'reabrir']
            .filter(a => permite(l, a) && (a !== 'consolidar' || podeConsolidar)).map(a => <button type="button" key={a} disabled={ocupado}
              aria-expanded={modo === a} onClick={() => selecionar(modo === a ? '' : a)}>{titulos[a]}</button>)}
        </div>
        {modo && permite(l, modo) && (modo !== 'consolidar' || podeConsolidar) &&
          <Acao {...props} key={modo} acao={modo} fechar={() => selecionar('')} />}
      </section>
      <Atendimento {...props} />
      <section aria-label="Observações" className="cr-dados">
        <h3>Observações</h3>
        {l.notas.length ? l.notas.map((n, i) => <p key={i}>{n}</p>) : <small>Nenhuma observação.</small>}
        {permite(l, 'nota') && <form onSubmit={anotar} className="cr-anotar">
          <label>Nova observação<textarea ref={campoNota} rows={2} maxLength={1000} value={nota} disabled={ocupado}
            onChange={e => escrever(e.target.value)} /></label>
          <button disabled={ocupado || !nota.trim()}>Salvar observação</button>
        </form>}
      </section>
      {outros.length > 0 && <details className="cr-dados"><summary>Outros atendimentos ({outros.length})</summary>
        {outros.map(x => <button type="button" key={x.id} disabled={ocupado} onClick={() => abrir(x.id)}>
          #{x.numero} · {x.veiculo || x.origem} · {x.status}
        </button>)}
      </details>}
      <details className="cr-dados"><summary>Histórico ({l.historico.length})</summary>
        {[...l.historico].reverse().map((h, i) => <div className="cr-evento" key={i}>
          <strong>{h.evento}</strong><small>{pessoa(p, h.autor)} · {quando(h.quando)}</small>
        </div>)}
      </details>
    </div>
  </dialog>;
}

export default function CRM({ pedir }: { pedir: PedirCRM }) {
  const [painel, mostrar] = useState<PainelCRM>();
  const [aba, navegar] = useState('Atendimentos');
  const [id, selecionar] = useState('');
  const [erro, falhar] = useState('');
  const [aviso, informar] = useState('');
  const [previa, mostrarPrevia] = useState<PainelCRM['importacao']>();
  const [resultado, mostrarResultado] = useState('');
  const [ocupado, ocupar] = useState(false);
  const [tentativa, tentar] = useState(0);
  const trava = useRef(false);
  useEffect(() => {
    let ativo = true;
    falhar('');
    pedir('listar').then(r => { if (ativo) mostrar(r); })
      .catch(e => { if (ativo) falhar(erroTexto(e)); });
    return () => { ativo = false; };
  }, [pedir, tentativa]);
  function limpar() { informar(''); falhar(''); mostrarResultado(''); }
  function abrir(alvo: string) { limpar(); selecionar(alvo); }
  const operar: Operar = async (acao, dados = {}) => {
    if (trava.current) return false;
    trava.current = true; ocupar(true); limpar();
    try {
      const novo = await pedir(acao, dados);
      mostrar(novo);
      if (id && !novo.leads.some(l => l.id === id)) selecionar('');
      if (acao === 'preverImportacao') {
        if (!novo.importacao) throw new Error('A prévia não trouxe as quantidades. Escolha novamente a planilha.');
        mostrarPrevia(novo.importacao);
      } else if (acao === 'importar') {
        mostrarPrevia(undefined);
        mostrarResultado(novo.importacao ? 'Importação concluída. ' + resumoImportacao(novo.importacao)
          : 'Importação concluída. Confira os atendimentos na lista.');
      } else informar(acao === 'captar' ? 'Atendimento registrado.' : acao === 'listar' ? 'Dados atualizados.' : 'Alterações salvas.');
      return true;
    } catch (e) { falhar(erroTexto(e)); return false; }
    finally { trava.current = false; ocupar(false); }
  };
  const mover: Mover = async (l, destino) => {
    if (!proximos(l).includes(destino)) {
      informar(''); falhar('Este movimento não está disponível. Abra a ficha para conferir as ações permitidas.');
      return false;
    }
    return l.status === 'Pendente' ? operar('iniciar', destinatario(l)) : operar('mover', { ...destinatario(l), status: destino });
  };
  if (!painel) return erro ? <div className="cr-vazio"><p className="cr-erro" role="alert">{erro}</p>
    <button onClick={() => tentar(t => t + 1)}>Tentar novamente</button></div> : <p role="status">Carregando atendimentos…</p>;
  const lead = painel.leads.find(l => l.id === id);
  const props = { painel, operar, ocupado };
  return <div className="rp-crm">
    <div className="cr-barra">
      <div><p className="rotulo">CRM</p><h1>Atendimentos</h1></div>
      <nav className="cr-abas" aria-label="Seções do CRM">
        {['Atendimentos', 'Agenda', ...(painel.gestor ? ['Lotes e automações'] : []), ...(painel.podeCaptar === false ? [] : ['Cadastro e filas'])].map(nome =>
          <button key={nome} type="button" disabled={ocupado} aria-pressed={aba === nome}
            className={nome === 'Cadastro e filas' ? 'primario' : ''} onClick={() => { limpar(); navegar(nome); }}>
            {nome === 'Cadastro e filas' && <Icone nome="mais" />}{nome}
          </button>)}
      </nav>
    </div>
    {!lead && erro && <p role="alert" className="cr-erro">{erro}</p>}
    {!lead && aviso && <p role="status" className="cr-ok">{aviso}</p>}
    {aba === 'Atendimentos' && <Lista {...props} abrir={abrir} mover={mover} />}
    {aba === 'Cadastro e filas' && painel.podeCaptar !== false && <Captacao {...props}
      abrir={abrir} previa={previa} resultado={resultado} limpar={limpar} />}
    {aba === 'Agenda' && <Agenda {...props} />}
    {aba === 'Lotes e automações' && painel.gestor && <Lotes {...props} />}
    {lead && <Ficha key={lead.id} {...props} lead={lead} mover={mover} abrir={abrir} erro={erro} aviso={aviso} fechar={() => abrir('')} />}
  </div>;
}
