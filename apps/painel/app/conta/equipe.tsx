import { useEffect, useRef, useState } from 'react';
import { Icone } from '../icones';
import {useProducao} from '../producao';
import type { Acesso, Membro } from './tipos';

const catalogo = {
  Estoque: [
    ['viewValorCompra', 'Ver valor de compra'],
    ['viewLucroVeiculo', 'Ver lucro do veículo'],
    ['viewResumoFinanceiroVeiculo', 'Ver resumo financeiro do veículo'],
    ['exportarListaVeiculos', 'Exportar lista de veículos'],
    ['viewCustosVeiculo', 'Ver custos do veículo'],
  ],
  CRM: [
    ['viewLeadsOutrosResponsaveis', 'Ver leads de outros responsáveis'],
    ['accessConversaOutrosResponsaveis', 'Acessar conversas de outros responsáveis'],
  ],
};
const modulos = Object.keys(catalogo) as (keyof typeof catalogo)[];
const chaves = Object.values(catalogo).flat().map(([chave]) => chave);
const normalizar = (texto: string) => texto.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

type Edicao = { acao: 'convidar' } | { acao: 'permissoes' | 'suspender' | 'cancelarConvite'; id: string };
const titulos = { convidar: 'Convidar vendedor', permissoes: 'Permissões individuais', suspender: 'Suspender acesso', cancelarConvite: 'Cancelar convite' };

function Instrucoes(){
  const [mensagem, informar] = useState('');
  const url = window.location.origin + '/';
  const texto = 'Selecione Criar conta, informe o e-mail autorizado pela loja e escolha sua própria senha. Confirme o cadastro por e-mail e volte ao painel para entrar.';
  return <div className="cl-convite">
    <h3>Compartilhe com o vendedor</h3>
    <a href={url} target="_blank" rel="noopener noreferrer">{url}</a>
    <p>{texto}</p>
    <button type="button" className="cl-copiar" onClick={async()=>{
      try{
        await navigator.clipboard.writeText(url+'\n'+texto);
        informar('Link e instruções copiados.');
      }catch{informar('Selecione o endereço e as instruções acima para copiar manualmente.')}
    }}>Copiar link e instruções</button>
    {mensagem&&<small role="status">{mensagem}</small>}
  </div>;
}

export default function Equipe({ painel, executar, ocupado }: Acesso) {
  const producao=useProducao();
  const [busca, buscar] = useState('');
  const [perfil, filtrarPerfil] = useState('');
  const [status, filtrarStatus] = useState('');
  const [inversa, inverter] = useState(false);
  const [edicao, editar] = useState<Edicao | null>(null);
  const [aviso, avisar] = useState('');
  const { equipe, cota } = painel;
  if (!equipe || cota == null) return <p className="cl-vazio">A equipe está indisponível.</p>;
  const cadastro = painel.gestor && painel.cadastroEquipe === true && producao;
  const podeConvidar = painel.gestor && (!producao || cadastro);
  const vagas = equipe.filter(m => m.perfil === 'Vendedor' && m.status !== 'Suspenso').length;
  const limite = vagas >= cota;
  const pessoas = equipe.filter(m => (!perfil || m.perfil === perfil) && (!status || m.status === status) &&
    normalizar(m.nome + ' ' + m.email).includes(normalizar(busca)))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') * (inversa ? -1 : 1));
  const alvo = edicao && edicao.acao !== 'convidar' ? equipe.find(m => m.id === edicao.id) : undefined;
  function limpar() {
    buscar('');
    filtrarPerfil('');
    filtrarStatus('');
  }
  function abrir(opcao: Edicao) { avisar(''); editar(opcao); }
  return <>
    <div className="cl-cabecalho">
      <div>
        <h2>Equipe</h2>
        <div className="cl-cota">
          <progress aria-label="Vagas de vendedor ocupadas" value={vagas} max={cota || 1} />
          <span>{vagas} de {cota} vagas de vendedor</span>
        </div>
      </div>
      {!podeConvidar?<small>Convites indisponíveis. O acesso à loja é administrado individualmente.</small>:
        <button type="button" className="primario" disabled={ocupado || limite}
          onClick={() => abrir({ acao: 'convidar' })}><Icone nome="mais" /> Convidar vendedor</button>}
    </div>
    {cadastro&&equipe.some(m=>m.perfil==='Vendedor'&&m.status==='Pendente')&&<Instrucoes/>}
    {limite && <p className="cl-limite"><Icone nome="alerta" /> Cota de vendedores atingida. Convites pendentes também ocupam uma vaga.</p>}
    <div className="cl-filtros">
      <label><Icone nome="busca" />
        <input type="search" placeholder="Buscar nome ou e-mail" aria-label="Buscar na equipe"
          value={busca} onChange={e => buscar(e.target.value)} />
      </label>
      <select aria-label="Filtrar por perfil" value={perfil} onChange={e => filtrarPerfil(e.target.value)}>
        <option value="">Todos os perfis</option>
        {[...new Set(equipe.map(m => m.perfil))].map(p => <option key={p}>{p}</option>)}
      </select>
      <select aria-label="Filtrar por situação" value={status} onChange={e => filtrarStatus(e.target.value)}>
        <option value="">Todas as situações</option>
        {['Ativo', 'Pendente', 'Suspenso'].map(s => <option key={s}>{s}</option>)}
      </select>
      <button type="button" title="Ordenar por nome" aria-label="Ordem alfabética inversa"
        aria-pressed={inversa} onClick={() => inverter(!inversa)}>{inversa ? 'Z–A' : 'A–Z'}</button>
    </div>
    <p className="cl-retorno" role="status">{aviso}</p>
    {pessoas.length === 0 ? <div className="cl-vazio"><p>Nenhuma pessoa encontrada.</p>
      {(busca || perfil || status) && <button type="button" onClick={limpar}>Limpar filtros</button>}
    </div> : <>
      <div className="cl-pessoa cl-colunas" aria-hidden="true">
        <span>Nome e contato</span><span>Perfil</span><span>Situação</span><span>Acesso</span>
      </div>
      <ul className="cl-lista">{pessoas.map(m => {
        const ativo = m.status === 'Ativo';
        const pendente = m.status === 'Pendente';
        return <li key={m.id} className="cl-pessoa">
          <div className="cl-contato">
            <span aria-hidden="true">{m.nome.trim().split(/\s+/).slice(0, 2).map(n => n[0]).join('').toUpperCase()}</span>
            <div><strong>{m.nome}</strong><small>{m.email}</small></div>
          </div>
          <span>{m.perfil}</span>
          <span className={'cl-situacao ' + (ativo ? '' : pendente ? 'cl-pendente' : 'cl-neutra')}>
            <Icone nome={ativo ? 'pago' : pendente ? 'aberto' : 'alerta'} />{m.status}
          </span>
          <div className="cl-acoes">
            {m.perfil !== 'Vendedor' ? <small>Gestão da loja</small> : <>
              <button type="button" aria-label={'Permissões de ' + m.nome} disabled={ocupado}
                onClick={() => abrir({ acao: 'permissoes', id: m.id })}>Permissões</button>
              {pendente && cadastro && <button type="button" className="cl-suspender" aria-label={'Cancelar convite de ' + m.nome} disabled={ocupado}
                onClick={() => abrir({ acao: 'cancelarConvite', id: m.id })}>Cancelar convite</button>}
              {ativo && <button type="button" className="cl-suspender" aria-label={'Suspender ' + m.nome} disabled={ocupado}
                onClick={() => abrir({ acao: 'suspender', id: m.id })}>Suspender</button>}
              {m.status === 'Suspenso' && <button type="button" aria-label={'Reativar ' + m.nome}
                disabled={ocupado || limite} onClick={async () => {
                  avisar('');
                  if (await executar('reativar', { id: m.id })) avisar('Acesso reativado. É preciso entrar novamente.');
                }}>Reativar</button>}
            </>}
          </div>
        </li>;
      })}</ul>
    </>}
    {edicao && (edicao.acao === 'convidar' ? podeConvidar && !limite :
      alvo?.perfil === 'Vendedor' && (edicao.acao === 'permissoes' ||
        (edicao.acao==='cancelarConvite' ? cadastro && alvo.status==='Pendente' : alvo.status === 'Ativo'))) &&
      <Editor key={JSON.stringify([edicao, alvo?.permissoes])} acao={edicao.acao} alvo={alvo}
        destinos={equipe.filter(m => m.status === 'Ativo' && m.id !== alvo?.id)}
        ocupado={ocupado} fechar={() => editar(null)} salvar={async dados => {
          if (!await executar(edicao.acao, dados)) return false;
          if (edicao.acao === 'convidar') limpar();
          editar(null);
          avisar({ convidar: 'Convite pendente criado. Nenhum e-mail foi enviado.',
            cancelarConvite: 'Convite cancelado.',
            permissoes: 'Permissões salvas.', suspender: 'Acesso suspenso e carteira transferida.' }[edicao.acao]);
          return true;
        }} />}
  </>;
}

function Editor({ acao, alvo, destinos, ocupado, fechar, salvar }: {
  acao: Edicao['acao']; alvo?: Membro; destinos: Membro[]; ocupado: boolean;
  fechar: () => void; salvar: (dados: Record<string, unknown>) => Promise<boolean>;
}) {
  const producao=useProducao();
  const dialogo = useRef<HTMLDialogElement>(null);
  const [acesso, atualizar] = useState(() => chaves.filter(chave => alvo?.permissoes.includes(chave)));
  const [falhou, falhar] = useState(false);
  useEffect(() => {
    const janela = dialogo.current!;
    janela.showModal();
    return () => janela.close();
  }, []);
  return <dialog ref={dialogo} className="cl-editor" aria-labelledby="cl-titulo"
    onCancel={e => { e.preventDefault(); if (!ocupado) fechar(); }}>
    <form onSubmit={async e => {
      e.preventDefault();
      if (ocupado) return;
      const campos = new FormData(e.currentTarget);
      const dados = acao === 'convidar' ? {
        nome: String(campos.get('nome')).trim(), email: String(campos.get('email')).trim(), perfil: 'Vendedor',
      } : acao === 'permissoes' ? { id: alvo?.id, permissoes: acesso }
        : acao === 'cancelarConvite' ? { id: alvo?.id }
        : { id: alvo?.id, substituto: campos.get('substituto') };
      falhar(false);
      if (!await salvar(dados)) falhar(true);
    }}>
      <div className="cl-par">
        <h2 id="cl-titulo">{titulos[acao]}</h2>
        <button type="button" aria-label="Fechar" disabled={ocupado} onClick={fechar}><Icone nome="fechar" /></button>
      </div>
      {alvo && <p><strong>{alvo.nome}</strong> · {alvo.perfil}</p>}
      {acao === 'convidar' && <>
        <p>O convite reserva uma vaga de vendedor e fica pendente. Nenhum e-mail será enviado.</p>
        {producao&&<p>Confira o endereço antes de autorizar o acesso. Compartilhe o link do painel com o vendedor para que ele crie a própria senha e confirme o e-mail.</p>}
        <label>Nome do vendedor<input required name="nome" maxLength={100} autoComplete="off" disabled={ocupado} /></label>
        <label>E-mail do vendedor<input required type="email" name="email" maxLength={254} autoComplete="off" disabled={ocupado} /></label>
      </>}
      {acao === 'cancelarConvite' && <p>O e-mail <strong>{alvo?.email}</strong> perderá a autorização deste convite e a vaga ficará disponível.</p>}
      {acao === 'suspender' && <>
        <p>O acesso será encerrado. Transfira os leads, agendamentos e negociações pendentes para uma pessoa ativa desta loja.</p>
        <label>Transferir para
          <select name="substituto" required defaultValue="" disabled={ocupado}>
            <option value="" disabled>Selecione uma pessoa</option>
            {destinos.map(m => <option key={m.id} value={m.id}>{m.nome}</option>)}
          </select>
        </label>
      </>}
      {acao === 'permissoes' && <Permissoes acesso={acesso} atualizar={atualizar} ocupado={ocupado} />}
      {falhou && <p role="alert" className="cl-erro">A alteração não foi salva. Confira os dados e tente novamente.</p>}
      <div className="cl-rodape">
        <button type="button" disabled={ocupado} onClick={fechar}>{acao==='cancelarConvite'?'Manter convite':'Cancelar'}</button>
        <button className="primario" disabled={ocupado || (acao === 'suspender' && !destinos.length)}>
          {ocupado ? 'Salvando…' : { convidar: 'Criar convite', permissoes: 'Salvar permissões',
            suspender: 'Confirmar suspensão', cancelarConvite:'Confirmar cancelamento' }[acao]}
        </button>
      </div>
    </form>
  </dialog>;
}

function Permissoes({ acesso, atualizar, ocupado }: {
  acesso: string[]; atualizar: (acesso: string[]) => void; ocupado: boolean;
}) {
  const [modulo, selecionar] = useState<keyof typeof catalogo>('Estoque');
  const [busca, buscar] = useState('');
  const itens = catalogo[modulo].filter(([, texto]) => normalizar(texto).includes(normalizar(busca)));
  const selecionadas = itens.filter(([chave]) => acesso.includes(chave)).length;
  function marcar(conjunto: string[], incluir: boolean) {
    atualizar(incluir ? [...new Set([...acesso, ...conjunto])] : acesso.filter(c => !conjunto.includes(c)));
  }
  return <div className="cl-permissoes">
    <div className="cl-par">
      <div className="cl-modulos">{modulos.map(m =>
        <button type="button" key={m} aria-pressed={modulo === m} onClick={() => { selecionar(m); buscar(''); }}>
          {m}
        </button>)}</div>
      <small role="status">{acesso.length} de {chaves.length} selecionadas</small>
    </div>
    <input type="search" aria-label="Buscar permissão" placeholder="Buscar neste módulo"
      value={busca} onChange={e => buscar(e.target.value)} />
    {!itens.length ? <p>Nenhuma permissão encontrada.</p> : <details key={modulo} open>
      <summary>{modulo} · {selecionadas} de {itens.length} selecionadas</summary>
      <label className="cl-marca">
        <input type="checkbox" checked={selecionadas === itens.length} disabled={ocupado}
          ref={el => { if (el) el.indeterminate = selecionadas > 0 && selecionadas < itens.length; }}
          onChange={e => marcar(itens.map(([chave]) => chave), e.target.checked)} />
        {normalizar(busca) ? 'Selecionar resultados da busca' : 'Selecionar todas de ' + modulo}
      </label>
      {itens.map(([chave, texto]) => <label className="cl-marca" key={chave}>
        <input type="checkbox" checked={acesso.includes(chave)} disabled={ocupado}
          onChange={e => marcar([chave], e.target.checked)} />{texto}
      </label>)}
    </details>}
  </div>;
}
