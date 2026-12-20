import { useRef, useState, type FormEvent } from 'react';
import { alterarFiltro, camposCatalogo, catalogoFicticio, exemploInicial } from '../../lib/catalogo';
import { hoje } from '../../lib/custos';
import { consultarPlaca, placaValida, validarEntrada } from '../../lib/entrada';
import { lerValor } from '../../lib/financeiro-veiculo';
import type { EntradaVeiculo, PainelEstoque, PedirEstoque } from '../../lib/estoque';
import { Icone } from '../icones';
import {useProducao} from '../producao';
import { baseEntrada, Dinheiro, Perda } from './valores';

const modalidades = {
  Compra: 'Receber um veículo próprio.',
  Troca: 'Registrar a origem de uma troca, sem concluir a negociação.',
  Consignação: 'Receber um veículo de terceiros para venda.',
};
const rotulos = { tipo: 'Tipo', marca: 'Marca', modelo: 'Modelo', anoModelo: 'Ano modelo',
  anoFabricacao: 'Ano de fabricação', versao: 'Versão' };
export const detalhes: Record<string, string> = {
  tracao: 'Tração', cabine: 'Cabine', especie: 'Espécie', categoria: 'Categoria', corSecundaria: 'Cor secundária',
  combustivel: 'Combustível', portas: 'Portas', carroceria: 'Carroceria', cambio: 'Câmbio', garantia: 'Garantia',
  vencimentoGarantia: 'Vencimento da garantia', publicado: 'Publicado em estoque',
};
const limparPlaca = (placa: string) => placa.trim().toUpperCase().replace('-', '');

type Props = { painel: PainelEstoque; pedir: PedirEstoque; cancelar: () => void; concluir: (painel: PainelEstoque) => void };
export default function Entrada(props: Props) {
  const [modalidade, escolher] = useState<EntradaVeiculo['modalidade']>();
  if (modalidade) return <Formulario modalidade={modalidade} {...props} />;
  return <div className="et-painel">
    <h3>Como o veículo entrou na loja?</h3>
    <div className="et-modalidades">
      {(Object.keys(modalidades) as EntradaVeiculo['modalidade'][]).map(m =>
        <button type="button" key={m} aria-label={m} onClick={() => escolher(m)}>
          <span>{m}<Icone nome="seta" /></span><small>{modalidades[m]}</small>
        </button>)}
    </div>
    <button type="button" onClick={props.cancelar}>Cancelar entrada</button>
  </div>;
}

function Formulario({ modalidade, painel, pedir, cancelar, concluir }: Props & { modalidade: EntradaVeiculo['modalidade'] }) {
  const [base, definir] = useState(() => ({
    ...exemploInicial, placa: '', chassi: '', marca: '', modelo: '', anoModelo: '', anoFabricacao: '',
    versao: '', cor: '', km: '', tipo: 'Carro' as EntradaVeiculo['tipo'],
  }));
  const producao=useProducao();
  const [livre, modoLivre] = useState(producao);
  const [zero, zeroKm] = useState(false);
  const [auto, autopropelido] = useState(false);
  const [garantia, garantir] = useState(false);
  const [clientes, atualizarClientes] = useState(painel.clientes ?? []);
  const [statusClientes, informarClientes] = useState('');
  const [valor, alterarValor] = useState('');
  const [venda, alterarVenda] = useState('');
  const [comissao, alterarComissao] = useState('');
  const [erroPlaca, alertarPlaca] = useState('');
  const consignado = modalidade === 'Consignação';
  const custo = lerValor(valor);
  const preco = lerValor(venda);
  const rotuloCliente = consignado ? 'Proprietário' : 'Cliente da troca';
  const placaExistente = (placa: string) => !!placa && painel.veiculos.some(v => v.placa === placa);
  const chassiExistente = (chassi: string) => painel.veiculos.some(v => v.chassi === chassi);
  const avisoPlaca = 'Placa já cadastrada no pátio desta loja. Confira o veículo existente.';
  const avisoChassi = 'Chassi já cadastrado no pátio desta loja. Confira o veículo existente.';
  const [aviso, avisar] = useState('');
  const [erro, falhar] = useState('');
  const [ocupado, ocupar] = useState(false);
  const [chave] = useState(() => crypto.randomUUID());
  const trava = useRef(false);
  const alerta = useRef<HTMLParagraphElement>(null);

  function erroEntrada(mensagem: string) {
    falhar(mensagem);
    requestAnimationFrame(() => alerta.current?.focus());
  }
  function buscarPlaca() {
    const placa = limparPlaca(base.placa);
    falhar(''); avisar(''); alertarPlaca('');
    if (!placaValida(base.placa.trim())) { alertarPlaca('Confira a placa. Use ABC1234 ou ABC1D23.'); return; }
    if (placaExistente(placa)) { alertarPlaca(avisoPlaca); return; }
    const v = consultarPlaca(placa);
    if (!v) { avisar('Sem correspondência no catálogo de placas de teste. Confira os dados manualmente.'); return; }
    if (v.chassi && chassiExistente(v.chassi)) { alertarPlaca(avisoChassi); return; }
    definir({ ...base, tipo: v.tipo!, placa: v.placa!, chassi: v.chassi!, marca: v.marca!, modelo: v.modelo!,
      anoModelo: v.anoModelo!, anoFabricacao: v.anoFabricacao!, versao: v.versaoModelo!, cor: v.cor!, km: String(v.km) });
    modoLivre(false); zeroKm(false); autopropelido(false); falhar('');
    avisar('Dados fictícios encontrados. Confira a identificação antes de confirmar.');
  }
  async function buscarClientes() {
    ocupar(true); informarClientes('Atualizando clientes…');
    try {
      const lista = await pedir('listar');
      atualizarClientes(lista.clientes ?? []);
      informarClientes('Lista de clientes atualizada.');
    } catch { informarClientes('Não foi possível consultar os clientes. Tente de novo.'); }
    finally { ocupar(false); }
  }
  function extra(k: string, obrigatorio = false) {
    return <label key={k}>{detalhes[k]}<input name={k} required={obrigatorio} maxLength={120} /></label>;
  }
  async function salvar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (trava.current) return;
    const form = new FormData(e.currentTarget);
    const ler = (nome: string) => String(form.get(nome) ?? '').trim();
    const placa = limparPlaca(base.placa);
    const chassi = base.chassi.trim().toUpperCase();
    alertarPlaca('');
    if (placa && !placaValida(base.placa.trim())) { erroEntrada('Confira a placa. Use ABC1234 ou ABC1D23.'); return; }
    if (placaExistente(placa)) { erroEntrada(avisoPlaca); return; }
    if (chassiExistente(chassi)) { erroEntrada(avisoChassi); return; }
    if (custo === null || preco === null || (consignado && lerValor(comissao) === null)) {
      erroEntrada('Confira os valores em reais. Use até duas casas decimais.'); return;
    }
    const dados: EntradaVeiculo = {
      chave, modalidade, placa, chassi,
      tipo: base.tipo, marca: base.marca.trim(), modelo: base.modelo.trim(), versaoModelo: base.versao.trim(),
      anoModelo: base.anoModelo, anoFabricacao: base.anoFabricacao, cor: base.cor.trim(),
      km: /^\d{1,7}$/.test(base.km) ? Number(base.km) : -1,
      venda: preco, canal: ler('canal') as EntradaVeiculo['canal'],
      ...(modalidade !== 'Compra' && { cliente: ler('cliente') }),
      ...(consignado ? { repasse: custo, comissao: lerValor(comissao)!, prazo: ler('prazo'),
        ...(ler('contrato') && { contrato: ler('contrato') }) } : { compra: custo }),
      zeroKm: zero, semFipe: livre, autopropelido: auto,
      serie: ler('serie'), motor: ler('motor'), opcionais: ler('opcionais'),
      detalhes: Object.fromEntries(Object.keys(detalhes).filter(k => ler(k)).map(k => [k, ler(k)])),
    };
    const problema = validarEntrada(dados);
    if (problema) { erroEntrada(problema); return; }
    falhar(''); trava.current = true; ocupar(true);
    try { concluir(await pedir('entrar', { ...dados })); }
    catch (e) { erroEntrada(e instanceof Error ? e.message : 'Não foi possível confirmar a entrada.'); }
    finally { ocupar(false); trava.current = false; }
  }
  return <form className="et-painel et-entrada" onSubmit={salvar} autoComplete="off"
    onInput={() => { if (erro) falhar(''); }}>
    <div className="et-topo"><h3>Entrada por {modalidade.toLowerCase()}</h3>
      <small>{producao?'Cadastro manual · Confira os dados antes de confirmar.':'Rascunho local · Dados fictícios'}</small></div>
    {modalidade !== 'Compra' && <fieldset className="et-campos" disabled={ocupado}>
      <legend>{consignado ? 'Condições da consignação' : 'Origem da troca'}</legend>
      <div className="et-cliente et-largo">
        <label>{rotuloCliente}
          <select aria-label={rotuloCliente} name="cliente" required defaultValue="">
            <option value="">Selecione um cliente da loja</option>
            {clientes.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </label>
        <button type="button" onClick={buscarClientes}>Atualizar clientes</button>
      </div>
      {!clientes.length && <small className="et-largo">Cadastre o cliente em Pessoas e atualize a lista antes de confirmar.</small>}
      {statusClientes && <small className="et-largo" role="status">{statusClientes}</small>}
      {consignado && <>
        <Dinheiro rotulo="Comissão acordada" obrigatorio texto={comissao} alterar={alterarComissao} />
        <label>Prazo da consignação<input type="date" name="prazo" required min={hoje()} /></label>
        <label>Referência do contrato<input name="contrato" placeholder="Opcional" maxLength={120} /></label>
      </>}
    </fieldset>}
    <fieldset disabled={ocupado} className="et-campos">
      <legend>Identificação</legend>
      <div className="et-opcoes">
        <label><input type="checkbox" checked={zero} onChange={e => {
          zeroKm(e.target.checked);
          if (e.target.checked) definir({ ...base, km: '0' });
        }} />Zero km</label>
        <label><input type="checkbox" checked={auto} onChange={e => autopropelido(e.target.checked)} />Autopropelido</label>
        {!producao&&<label><input type="checkbox" checked={livre} onChange={e => {
          modoLivre(e.target.checked); avisar('');
          definir({ ...base, marca: '', modelo: '', anoModelo: '', anoFabricacao: '', versao: '' });
        }} />Sem FIPE</label>}
      </div>
      <div className="et-placa-busca">
        <label>Placa<input value={base.placa} placeholder="ABC1D23" maxLength={8} required={!zero && !auto}
          onChange={e => { definir({ ...base, placa: e.target.value.toUpperCase() }); avisar(''); alertarPlaca(''); }} /></label>
        {!producao&&<button type="button" aria-label="Buscar placa" disabled={!base.placa.trim()} onClick={buscarPlaca}>
          <Icone nome="busca" />Buscar
        </button>}
      </div>
      <label>Chassi<input value={base.chassi} required minLength={17} maxLength={17}
        onChange={e => definir({ ...base, chassi: e.target.value.toUpperCase() })} /></label>
      <label>Quilometragem<input inputMode="numeric" value={base.km} required maxLength={7}
        onChange={e => definir({ ...base, km: e.target.value })} /></label>
      {erroPlaca ? <p className="et-largo et-erro" role="alert">{erroPlaca}</p> :
        <small className="et-largo" role="status">{producao?'Consulta por placa indisponível. Preencha a identificação manualmente.':aviso || 'Use RPT1A23 para testar a busca de placa.'}</small>}
      {auto && <>
        <label>Número de série<input name="serie" maxLength={60} /></label>
        <label>Motor<input name="motor" maxLength={60} /></label>
        <small>Informe pelo menos a série ou o motor.</small>
      </>}
    </fieldset>
    <fieldset disabled={ocupado} className="et-campos">
      <legend>{livre ? 'Dados livres para revisão' : 'Catálogo de teste'}</legend>
      {camposCatalogo.map(c => {
        const itens = producao ? ['Carro','Moto','Caminhão'] : catalogoFicticio.opcoes(c, base);
        const ano = c === 'anoModelo' || c === 'anoFabricacao';
        return <label key={c}>{rotulos[c]}
          {livre && c !== 'tipo' ? <input required maxLength={ano ? 4 : 100} inputMode={ano ? 'numeric' : 'text'}
            value={base[c]} onChange={e => definir({ ...base, [c]: e.target.value })} /> :
            <select required aria-label={rotulos[c]} disabled={!itens.length} value={base[c]} onChange={e => {
              const proxima = alterarFiltro(base, c, e.target.value);
              definir({ ...base, ...proxima, tipo: proxima.tipo as EntradaVeiculo['tipo'] });
              avisar('');
            }}>
              {c !== 'tipo' && <option value="">Selecione</option>}
              {itens.map(opcao => <option key={opcao}>{opcao}</option>)}
            </select>}
        </label>;
      })}
      <label>Cor principal<input required maxLength={60} value={base.cor}
        onChange={e => definir({ ...base, cor: e.target.value })} /></label>
      {extra('corSecundaria')}{extra('categoria')}
      {base.tipo === 'Caminhão' && <>{extra('tracao', true)}{extra('cabine', true)}{extra('especie')}</>}
      {extra('combustivel')}{base.tipo !== 'Moto' && extra('portas')}
      <label>Carroceria<select name="carroceria" key={base.tipo}><option value="">Não informada</option>
        {({ Carro: ['Hatch', 'Sedã', 'SUV', 'Picape'], Moto: ['Urbana', 'Trilha', 'Esportiva'],
          Caminhão: ['Baú', 'Plataforma', 'Caçamba', 'Tanque'] }[base.tipo]).map(item => <option key={item}>{item}</option>)}
        <option>Outra</option>
      </select></label>
      {extra('cambio')}
      <div className="et-opcoes">
        <label><input type="checkbox" name="garantia" value="Sim" checked={garantia} onChange={e => garantir(e.target.checked)} />Garantia</label>
        <label><input type="checkbox" name="publicado" value="Sim" />Publicado em estoque</label>
      </div>
      {garantia && <label>Vencimento da garantia<input required type="month" name="vencimentoGarantia" /></label>}
      <label className="et-largo">Opcionais<textarea rows={2} maxLength={600} name="opcionais" /></label>
    </fieldset>
    <fieldset className="et-campos" disabled={ocupado}>
      <legend>Valores e canal de venda</legend>
      <Dinheiro rotulo={'Valor de ' + baseEntrada(modalidade).toLowerCase()} obrigatorio texto={valor} alterar={alterarValor} />
      <Dinheiro rotulo="Valor de venda" obrigatorio texto={venda} alterar={alterarVenda} />
      <label>Canal de venda<select name="canal"><option>Showroom</option><option>Atacado</option></select></label>
      <Perda modalidade={modalidade} base={custo} venda={preco} />
    </fieldset>
    {erro && <p ref={alerta} tabIndex={-1} role="alert" className="et-erro">{erro}</p>}
    <div className="et-acoes">
      <button type="button" disabled={ocupado} onClick={cancelar}>Cancelar entrada</button>
      <button className="primario" disabled={ocupado}>{ocupado ? 'Confirmando…' : 'Confirmar entrada'}</button>
    </div>
  </form>;
}
