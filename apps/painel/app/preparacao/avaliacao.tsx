'use client';

import { useEffect, useRef, useState } from 'react';
import { moeda } from '../../lib/custos';
import { consultarPlaca, placaValida, erroEntrada } from '../../lib/entrada';
import { lerValor } from '../../lib/financeiro-veiculo';
import { simularCompra, type Avaliacao, type Laudo, type PainelPreparacao, type Veiculo } from '../../lib/preparacao';
import { invalidos, type OperarAvaliacao, type ErroIdentificacao } from './identificacao';
import { Icone } from '../icones';
import Fotos from '../estoque/fotos';
import { baseEntrada, Dinheiro, Perda } from '../estoque/valores';
import '../estoque/estoque.css';
import './avaliacao.css';
import {useProducao} from '../producao';

type Props = { atual: Avaliacao | null; painel: PainelPreparacao; ocupado: boolean; operar: OperarAvaliacao };
type Estimativa = { descricao: string; texto: string };
const etapas = ['Dados do veículo', 'Cliente e proprietário', 'Km e estado geral', 'Perícia e vistoria', 'Fotos',
  'Serviços necessários', 'Documentação e débitos', 'Proposta de compra', 'Aprovação'];
const curtas = ['Veículo', 'Cliente', 'Estado', 'Perícia', 'Fotos', 'Serviços', 'Débitos', 'Proposta', 'Revisão'];
const inicial: Veiculo = {
  modalidade: 'Compra', tipo: 'Carro', placa: '', chassi: '', km: 0, anoModelo: '', anoFabricacao: '',
  marca: '', modelo: '', versaoModelo: '', cor: '', compra: 0, venda: 0, canal: 'Showroom',
  semFipe: true, zeroKm: false, autopropelido: false, serie: '', motor: '', opcionais: '', detalhes: {},
};
const reais = (centavos?: number) => centavos === undefined ? '' : (centavos / 100).toFixed(2).replace('.', ',');
const titulo = (v: Veiculo) => [v.marca, v.modelo, v.placa || v.chassi].filter(Boolean).join(' · ');
const base = (v: Veiculo) => v.modalidade === 'Consignação' ? v.repasse ?? v.compra : v.compra;
const total = (itens: Estimativa[]) => itens.reduce((s, item) => s + (lerValor(item.texto) ?? 0), 0);

function conflito(painel: PainelPreparacao, entrada: string) {
  if (!placaValida(entrada)) return '';
  const placa = entrada.trim().replace('-', '').toUpperCase();
  if (painel.resumos.some(r => r.ciclo && r.placa === placa)) {
    return 'A placa ' + placa + ' já está no estoque. Abra a avaliação correspondente na lista.';
  }
  return painel.estoque.some(v => v.placa === placa) ?
    'A placa ' + placa + ' já está no estoque. Volte à lista, selecione o veículo e use Avaliar em estoque.' : '';
}

function Identificacao({ v, alterar, duplicada, erro, indicar }: {
  v: Veiculo; alterar: (novo: Veiculo) => void; duplicada: string; erro?: ErroIdentificacao;
  indicar: (erro: ErroIdentificacao) => void;
}) {
  const [aviso, informar] = useState('');
  const producao=useProducao();
  const avisoPlaca = duplicada || (erro?.campo === 'placa' ? erro.motivo : '');
  const avisoChassi = erro?.campo === 'chassi' ? erro.motivo : '';
  function buscar() {
    informar('');
    if (duplicada || !placaValida(v.placa)) return indicar({campo:'placa', motivo:duplicada || invalidos.placa});
    const dados = consultarPlaca(v.placa);
    if (!dados) { informar('Sem correspondência no catálogo de teste. Preencha os dados manualmente.'); return; }
    alterar({ ...v, ...dados, zeroKm: false, autopropelido: false, serie: '', motor: '', detalhes: {} });
    informar('Dados de teste encontrados. Confira a identificação e a quilometragem.');
  }
  function campo(nome: 'marca' | 'modelo' | 'versaoModelo' | 'anoModelo' | 'anoFabricacao' | 'cor' | 'serie' | 'motor', rotulo: string) {
    const ano = nome === 'anoModelo' || nome === 'anoFabricacao';
    return <label>{rotulo}<input value={v[nome]} maxLength={ano ? 4 : ['cor', 'serie', 'motor'].includes(nome) ? 60 : 100}
      inputMode={ano ? 'numeric' : 'text'} onChange={e => alterar({ ...v, [nome]: e.target.value,
        semFipe: v.semFipe || !['cor', 'serie', 'motor'].includes(nome) })} /></label>;
  }
  return <div className="av-grade">
    <div className="av-busca av-linha">
      <label>Placa<input id="av-placa" aria-invalid={!!avisoPlaca} aria-describedby={avisoPlaca ? 'av-erro-placa' : undefined}
        value={v.placa} placeholder={producao?'ABC1D23':'RPT1A23'} maxLength={8} onChange={e => {
        alterar({ ...v, placa: e.target.value.toUpperCase() }); informar('');
      }} /></label>
      {!producao&&<button type="button" onClick={buscar}><Icone nome="busca" />Buscar placa</button>}
      <small>{producao?'Cadastro manual · Preencha a identificação do veículo.':'Use RPT1A23 para consultar o catálogo fictício.'}</small>
    </div>
    {aviso && !avisoPlaca && !avisoChassi && <p role="status" className="av-linha av-nota">{aviso}</p>}
    {avisoPlaca && <p id="av-erro-placa" role="alert" className="av-linha et-erro">{avisoPlaca}</p>}
    <label>Chassi<input id="av-chassi" aria-invalid={!!avisoChassi} aria-describedby={avisoChassi ? 'av-erro-chassi' : undefined}
      maxLength={17} value={v.chassi} onChange={e => { informar(''); alterar({ ...v, chassi: e.target.value.toUpperCase() }); }} /></label>
    {avisoChassi && <p id="av-erro-chassi" role="alert" className="av-linha et-erro">{avisoChassi}</p>}
    <label>Tipo<select aria-label="Tipo" value={v.tipo} onChange={e => alterar({
      ...v, tipo: e.target.value as Veiculo['tipo'], semFipe: true, detalhes: {},
    })}><option>Carro</option><option>Moto</option><option>Caminhão</option></select></label>
    <label>Canal de venda<select aria-label="Canal de venda" value={v.canal}
      onChange={e => alterar({ ...v, canal: e.target.value as Veiculo['canal'] })}>
      <option>Showroom</option><option>Atacado</option>
    </select></label>
    {campo('marca', 'Marca')}{campo('modelo', 'Modelo')}{campo('versaoModelo', 'Versão')}
    {campo('anoFabricacao', 'Ano de fabricação')}{campo('anoModelo', 'Ano modelo')}{campo('cor', 'Cor principal')}
    {v.tipo === 'Caminhão' && (['tracao', 'cabine'] as const).map(k => <label key={k}>{k === 'tracao' ? 'Tração' : 'Cabine'}
      <input maxLength={120} value={v.detalhes[k] ?? ''} onChange={e => alterar({ ...v, detalhes: { ...v.detalhes, [k]: e.target.value } })} />
    </label>)}
    <div className="av-opcoes av-linha">
      <label><input type="checkbox" checked={v.zeroKm} onChange={e => alterar({ ...v, zeroKm: e.target.checked, km: e.target.checked ? 0 : v.km })} />Zero km</label>
      <label><input type="checkbox" checked={v.autopropelido} onChange={e => alterar({ ...v, autopropelido: e.target.checked,
        serie: e.target.checked ? v.serie : '', motor: e.target.checked ? v.motor : '' })} />Autopropelido</label>
      <small>{producao?'Sem consulta à FIPE':v.semFipe ? 'Cadastro livre · Sem FIPE' : 'Catálogo de teste'}</small>
    </div>
    {v.autopropelido && <>{campo('serie', 'Número de série')}{campo('motor', 'Motor')}<small>Informe a série ou o motor.</small></>}
  </div>;
}

function Servicos({ itens, alterar }: { itens: Estimativa[]; alterar: (itens: Estimativa[]) => void }) {
  function editar(indice: number, mudanca: Partial<Estimativa>) {
    alterar(itens.map((i, pos) => pos === indice ? { ...i, ...mudanca } : i));
  }
  return <>
    <p className="av-nota">Liste os reparos e o valor estimado de cada um. Uma previsão não gera despesa.</p>
    {itens.map((item, i) => <div key={i} className="av-servico">
      <label>Serviço {i + 1}<input maxLength={100} value={item.descricao} placeholder="Ex. Pintura"
        onChange={e => editar(i, { descricao: e.target.value })} /></label>
      <Dinheiro rotulo={'Valor previsto ' + (i + 1)} texto={item.texto} alterar={texto => editar(i, { texto })} />
      <button type="button" aria-label={'Remover serviço ' + (i + 1)}
        onClick={() => alterar(itens.filter((_, n) => i !== n))}><Icone nome="fechar" /></button>
    </div>)}
    <div className="av-barra">
      <button type="button" disabled={itens.length >= 20}
        onClick={() => alterar([...itens, { descricao: '', texto: '' }])}><Icone nome="mais" />Adicionar serviço</button>
      <strong aria-live="polite">{itens.some(i => lerValor(i.texto) === null) ? 'Preencha os valores' : 'Total previsto ' + moeda(total(itens))}</strong>
    </div>
  </>;
}

function Simulacao({ referencia, previsto }: { referencia: number | null; previsto: number }) {
  if (!referencia) return <p className="av-nota">Informe a referência de venda para calcular o teto com margem alvo de 15%.</p>;
  const { teto, margem } = simularCompra(referencia, previsto);
  return <div className="av-simulador" aria-live="polite">
    <p>Margem alvo de 15% <strong>{moeda(margem)}</strong></p>
    <p>Serviços previstos <strong>{moeda(previsto)}</strong></p>
    <p>Teto de compra <strong>{moeda(teto)}</strong></p>
  </div>;
}

function Revisao({ v, laudo, cliente }: { v: Veiculo; laudo: Laudo; cliente: string }) {
  const custo = base(v);
  const previsao = laudo.previsoes.reduce((s, i) => s + i.valor, 0);
  return <>
    <dl className="av-resumo">
      <div><dt>Veículo</dt><dd>{titulo(v)}</dd></div>
      <div><dt>Chassi</dt><dd>{v.chassi}</dd></div>
      <div><dt>Quilometragem</dt><dd>{v.km.toLocaleString('pt-BR')} km</dd></div>
      <div><dt>Cliente ou proprietário</dt><dd>{cliente || 'Não informado'}</dd></div>
      <div><dt>{baseEntrada(v.modalidade)}</dt><dd>{custo === undefined ? 'Não informado' : moeda(custo)}</dd></div>
      <div><dt>Venda</dt><dd>{moeda(v.venda)}</dd></div>
      <div><dt>Estado geral e avarias</dt><dd>{laudo.estado || 'Pendente'}</dd></div>
      <div><dt>Perícia</dt><dd>{laudo.pericia || 'Pendente'}</dd></div>
      <div><dt>Documentação e débitos</dt><dd>{laudo.documentacao || 'Pendente'}</dd></div>
    </dl>
    {laudo.fotos.length > 0 && <div className="av-fotos">{laudo.fotos.map((foto, i) =>
      <a key={i} href={foto} download={'avaliacao-' + (i + 1) + '.jpg'}>
        <img src={foto} alt={'Foto de avaliação ' + (i + 1)} />
      </a>)}</div>}
    <div className="av-previsoes">
      {laudo.previsoes.map((s, i) => <p key={i}>{s.descricao} <span>{moeda(s.valor)}</span></p>)}
      <p>Reparos previstos <strong>{moeda(previsao)}</strong></p>
    </div>
    {!!laudo.referencia && <Simulacao referencia={laudo.referencia} previsto={previsao} />}
  </>;
}

export default function Avaliar(props: Props) {
  const [novo] = useState(() => crypto.randomUUID());
  const id = props.atual?.id ?? novo;
  return <Rascunho key={id} id={id} {...props} />;
}

function Rascunho({ atual, painel, ocupado, operar, id }: Props & { id: string }) {
  const producao=useProducao();
  const ciclo = !!atual?.ciclo;
  const analisar = atual?.status === 'Em aprovação';
  const [rascunho, alterar] = useState<Veiculo>(atual?.veiculo ?? inicial);
  const v = atual?.ciclo ? atual.veiculo : rascunho;
  const [km, quilometragem] = useState(String(v.km));
  const [compra, ofertar] = useState(reais(v.compra || undefined));
  const [venda, precificar] = useState(reais(v.venda || undefined));
  const [referencia, comparar] = useState(reais(atual?.laudo.referencia));
  const [laudo, preencher] = useState<Laudo>(atual?.laudo ?? { etapa: 1, fotos: [], previsoes: [] });
  const [itens, orcar] = useState<Estimativa[]>(() =>
    laudo.previsoes.map(i => ({ descricao: i.descricao, texto: reais(i.valor) })));
  const [processando, processar] = useState(false);
  const [motivo, justificar] = useState('');
  const [devolucao, devolver] = useState(false);
  const [erro, avisar] = useState('');
  const [identificacao, identificar] = useState<ErroIdentificacao>();
  const [mensagem, informar] = useState('');
  const [enviando, enviar] = useState(false);
  const trava = useRef(false);
  const cabecalho = useRef<HTMLHeadingElement>(null);
  const alerta = useRef<HTMLParagraphElement>(null);
  const campoMotivo = useRef<HTMLInputElement>(null);
  const espera = ocupado || processando || enviando;
  useEffect(() => {
    if (identificacao && !espera) document.getElementById('av-' + identificacao.campo)?.focus();
  }, [identificacao, espera]);
  const etapa = analisar ? 9 : laudo.etapa;
  const proprietario = painel.clientes.find(c => c.id === laudo.cliente);
  const clienteInativo = !!laudo.cliente && !proprietario;
  const alterouCliente = (atual?.laudo.cliente || '') !== (laudo.cliente || '');
  const duplicada = ciclo ? '' : conflito(painel, v.placa);
  const devolvido = atual?.historico.filter(h => h.motivo).at(-1)?.motivo;
  const valorCompra = lerValor(compra);
  const valorVenda = lerValor(venda);
  const mercado = lerValor(referencia);
  function limpar() { avisar(''); informar(''); }
  function falhar(texto: string) {
    avisar(texto);
    requestAnimationFrame(() => alerta.current?.focus());
  }
  function mudar(parcial: Partial<Laudo>) {
    limpar();
    preencher(antes => ({ ...antes, ...parcial }));
  }
  function indicar(erro: ErroIdentificacao) {
    mudar({etapa:1});
    identificar(erro);
  }
  async function executar(acao: string, dados?: Record<string, unknown>) {
    if (trava.current || espera) return false;
    trava.current = true;
    enviar(true); limpar();
    try { return await operar(acao, dados, acao === 'salvar' && !ciclo ? indicar : undefined); }
    finally { trava.current = false; enviar(false); }
  }
  async function salvar(destino: number) {
    if (espera || analisar) return;
    limpar();
    if (duplicada) return indicar({campo:'placa', motivo:duplicada});
    if (clienteInativo) return falhar('Desvincule o cliente inativo antes de salvar.');
    const veiculo = { ...v, placa: v.placa.trim().toUpperCase().replace('-', ''), chassi: v.chassi.trim().toUpperCase(),
      marca: v.marca.trim(), modelo: v.modelo.trim(), cor: v.cor.trim(), versaoModelo: v.versaoModelo.trim(),
      km: /^\d{1,7}$/.test(km) ? Number(km) : -1, compra: valorCompra ?? 0, venda: valorVenda ?? 0 };
    if (!ciclo) {
      if (v.placa.trim() && !placaValida(v.placa)) return indicar({campo:'placa', motivo:invalidos.placa});
      const erro = erroEntrada({ ...veiculo, chave: id },'entrar');
      if (erro?.campo === 'placa' || erro?.campo === 'chassi') return indicar({campo:erro.campo, motivo:invalidos[erro.campo]});
      if (erro) return falhar(erro.motivo);
      if ((compra && valorCompra === null) || (venda && valorVenda === null)) return falhar('Confira os valores de compra e venda.');
    }
    if (referencia && mercado === null) return falhar('Confira a referência de venda.');
    const invalido = itens.findIndex(i => !i.descricao.trim() || lerValor(i.texto) === null);
    if (invalido >= 0) return falhar('Preencha a descrição e o valor do serviço ' + (invalido + 1) + ' ou remova o item.');
    const proximo: Laudo = {
      etapa: destino, fotos: laudo.fotos, estado: laudo.estado?.trim(), pericia: laudo.pericia?.trim(),
      documentacao: laudo.documentacao?.trim(), cliente: laudo.cliente || undefined, referencia: mercado ?? undefined,
      previsoes: itens.map(i => ({ descricao: i.descricao.trim(), valor: lerValor(i.texto)! })),
    };
    const ok = await executar('salvar', {
      ...(!atual && { id, versao: 0 }), ...(!ciclo && { veiculo }), laudo: proximo,
    });
    if (!ok) return;
    if (!ciclo) alterar(veiculo);
    preencher(proximo);
    informar(destino === etapa ? 'Rascunho salvo.' : 'Alterações salvas.');
    if (destino !== etapa) requestAnimationFrame(() => cabecalho.current?.focus());
  }
  async function solicitar() {
    limpar();
    if (!laudo.estado?.trim()) return falhar('Descreva o estado geral na etapa 3.');
    if (!laudo.pericia?.trim()) return falhar('Informe o resultado da perícia na etapa 4.');
    if (!laudo.documentacao?.trim()) return falhar('Confira a documentação e os débitos na etapa 7.');
    if (!ciclo && (!valorCompra || !valorVenda)) return falhar('Informe compra e venda maiores que zero na etapa 8.');
    if (await executar('solicitar')) informar('Avaliação enviada para aprovação.');
  }
  async function revisar() {
    if (!motivo.trim()) { avisar('Informe o motivo da devolução.'); campoMotivo.current?.focus(); return; }
    if (await executar('devolver', { motivo: motivo.trim() })) {
      preencher(l => ({ ...l, etapa: 9 }));
      devolver(false); justificar(''); informar('Avaliação devolvida para revisão.');
    }
  }
  function relato(campo: 'estado' | 'pericia' | 'documentacao', rotulo: string, dica: string) {
    return <label>{rotulo}
      <textarea rows={5} maxLength={1000} placeholder={dica} value={laudo[campo] ?? ''}
        onChange={e => mudar({ [campo]: e.target.value })} />
    </label>;
  }
  return <section className="av-fluxo" aria-label="Avaliação do veículo">
    {clienteInativo&&<div className="et-erro" role="alert">
      O cliente vinculado está inativo. {analisar?'Devolva a avaliação para revisão antes de corrigir.':
      <button type="button" disabled={espera} onClick={()=>mudar({cliente:''})}>Desvincular cliente inativo</button>}
    </div>}
    <div className="av-estrutura">
      <nav aria-label="Etapas da avaliação" className="av-etapas">
        {etapas.map((nome, i) => <button type="button" key={nome} disabled={espera || analisar || etapa === i + 1}
          aria-label={'Etapa ' + (i + 1) + ' · ' + nome} aria-current={etapa === i + 1 ? 'step' : undefined}
          onClick={() => salvar(i + 1)}>
          <span>{i + 1}</span><span>{nome}</span><span>{curtas[i]}</span>
        </button>)}
      </nav>
      <div className="av-corpo" aria-busy={espera}>
        <div className="av-cabeca">
          <div className="av-barra"><span className="rotulo">Etapa {etapa} de 9</span>
            <small>{ciclo ? 'Veículo em estoque' : 'Avaliação de compra'}</small></div>
          <h3 tabIndex={-1} ref={cabecalho}>{analisar ? 'Revisar avaliação' : etapas[etapa - 1]}</h3>
          {etapa !== 1 && <p className="av-nota">{titulo(v)}</p>}
        </div>
        <fieldset disabled={espera} className="av-edicao" onInput={limpar}>
          {devolvido && !analisar && <div className="av-devolucao"><strong>Último motivo de devolução</strong><p>{devolvido}</p></div>}
          {etapa === 1 && (ciclo ? <>
            <p>Os dados de entrada e os preços são os registrados no estoque.</p>
            <dl className="av-resumo">{Object.entries({
              Veículo: titulo(v), Chassi: v.chassi, Versão: v.versaoModelo, Ano: v.anoFabricacao + '/' + v.anoModelo,
              Cor: v.cor, Modalidade: v.modalidade,
            }).map(([rotulo, valor]) => <div key={rotulo}><dt>{rotulo}</dt><dd>{valor}</dd></div>)}</dl>
          </> : <Identificacao v={v} duplicada={duplicada} erro={identificacao} indicar={indicar} alterar={novo => {
            if (identificacao && novo[identificacao.campo] !== v[identificacao.campo]) identificar(undefined);
            alterar(novo); quilometragem(String(novo.km));
          }} />)}
          {etapa === 2 && <>
            <label>Cliente ou proprietário
              <select aria-label="Cliente ou proprietário" value={laudo.cliente ?? ''} onChange={e => mudar({ cliente: e.target.value })}>
                <option value="">Sem vínculo</option>
                {painel.clientes.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </label>
            <p className="av-nota">O vínculo é opcional. A lista mostra os clientes ativos cadastrados em Pessoas nesta loja.</p>
          </>}
          {etapa === 3 && <>
            <label>Quilometragem<input inputMode="numeric" maxLength={7} readOnly={ciclo} value={km} onChange={e => quilometragem(e.target.value)} /></label>
            {relato('estado', 'Estado geral e avarias', 'Descreva danos, sinais de uso e pontos que precisam de atenção.')}
          </>}
          {etapa === 4 && <>
            {relato('pericia', 'Resultado da perícia', 'Registre o resultado da vistoria estrutural e mecânica.')}
            <p className="av-nota">Você pode salvar e continuar sem o resultado. A perícia é obrigatória para solicitar aprovação.</p>
          </>}
          {etapa === 5 && <Fotos fotos={laudo.fotos} gestor ocupado={espera} processando={processar}
            atualizar={fotos => mudar({ fotos })} />}
          {etapa === 6 && <Servicos itens={itens} alterar={novos => { limpar(); orcar(novos); }} />}
          {etapa === 7 && relato('documentacao', 'Documentação e débitos', 'Anote os documentos verificados e as pendências encontradas.')}
          {etapa === 8 && <>
            <div className="av-grade">
              <Dinheiro rotulo="Referência de venda" texto={referencia} alterar={comparar} />
              <Dinheiro rotulo={'Valor de ' + baseEntrada(v.modalidade).toLowerCase()}
                leitura={ciclo} texto={ciclo ? reais(base(v)) : compra} alterar={ofertar} />
              <Dinheiro rotulo="Valor de venda" leitura={ciclo} texto={ciclo ? reais(v.venda) : venda} alterar={precificar} />
            </div>
            <Simulacao referencia={mercado} previsto={total(itens)} />
            <p className="av-nota">{ciclo ? 'Os valores do estoque são somente para leitura.' :
              'O teto é uma sugestão. Informe a proposta e a venda para solicitar aprovação.'}</p>
            {!ciclo && <Perda modalidade={v.modalidade} base={valorCompra} venda={valorVenda} />}
          </>}
          {etapa === 9 && <>
            <Revisao v={v} laudo={laudo} cliente={proprietario?.nome ?? (laudo.cliente?'Cadastro inativo':'')} />
            <p className="av-nota">{producao?'O mesmo gestor pode solicitar e aprovar a avaliação.':'No piloto, o mesmo gestor pode solicitar e aprovar a avaliação.'} O histórico registra o autor de cada ação.</p>
            {!analisar && alterouCliente && <p className="av-devolucao" role="status">Salve o rascunho para confirmar a mudança de cliente antes de solicitar aprovação.</p>}
            {duplicada && <p role="alert" className="et-erro">{duplicada}</p>}
            <p className="av-nota">{ciclo ? 'A aprovação mantém a entrada atual no estoque.' :
              'A aprovação cria uma entrada de compra no estoque. Os serviços previstos continuam sem lançamento de despesa.'}</p>
            {devolucao && <label>Motivo da devolução<input maxLength={300} autoFocus value={motivo}
              ref={campoMotivo} aria-invalid={!!erro} aria-describedby={erro ? 'av-erro' : undefined}
              onChange={e => { justificar(e.target.value); limpar(); }} /></label>}
          </>}
        </fieldset>
        {erro && <p id="av-erro" className="et-erro" ref={alerta} tabIndex={-1} role="alert">{erro}</p>}
        {mensagem && <p className="av-sucesso" role="status">{mensagem}</p>}
        <div className="av-acoes">
          {analisar ? devolucao ? <>
            <button type="button" disabled={espera} onClick={() => { devolver(false); limpar(); }}>Cancelar</button>
            <button type="button" className="primario" disabled={espera} onClick={revisar}>Confirmar devolução</button>
          </> : <>
            <button type="button" disabled={espera} onClick={() => { devolver(true); limpar(); }}>Devolver para revisão</button>
            <button type="button" className="primario" disabled={espera || clienteInativo || !!duplicada} onClick={() => executar('aprovar')}>Aprovar avaliação</button>
          </> : <>
            {etapa > 1 && <button type="button" disabled={espera} onClick={() => salvar(etapa - 1)}><Icone nome="antes" />Anterior</button>}
            <button type="button" disabled={espera} onClick={() => salvar(etapa)}>Salvar rascunho</button>
            {etapa === 9 ? <button type="button" disabled={espera || clienteInativo || alterouCliente || !!duplicada} className="primario" onClick={solicitar}>Solicitar aprovação</button> :
              <button type="button" disabled={espera} className="primario" onClick={() => salvar(etapa + 1)}>Salvar e avançar<Icone nome="depois" /></button>}
          </>}
        </div>
      </div>
    </div>
  </section>;
}
