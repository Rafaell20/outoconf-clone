'use client';

import { useRef, useState } from 'react';
import { Icone } from '../icones';
import {
  alterarFiltro, camposCatalogo, catalogoFicticio, exemploInicial,
  type Consulta, type ResultadoConsulta,
} from '../../lib/catalogo';
import './catalogo.css';

const rotulos = {
  tipo: 'Tipo', marca: 'Marca', modelo: 'Modelo', anoModelo: 'Ano modelo',
  anoFabricacao: 'Ano de fabricação', versao: 'Versão', mes: 'Mês de referência',
};
const calendario = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
function nomeMes(mes: string) {
  const nome = calendario.format(new Date(mes + '-01T00:00:00Z'));
  return nome[0].toUpperCase() + nome.slice(1);
}

export default function Catalogo() {
  const [consulta, definir] = useState<Consulta>(exemploInicial);
  const [resultado, mostrar] = useState<ResultadoConsulta | null>(() => catalogoFicticio.consultar(exemploInicial));
  const [livre, modoLivre] = useState(false);
  const painel = useRef<HTMLElement>(null);
  const pendente=camposCatalogo.find(c=>!consulta[c]);

  function editar(proxima: Consulta) {
    definir(proxima);
    mostrar(null);
  }
  function consultar(proxima: Consulta) {
    definir(proxima);
    mostrar(catalogoFicticio.consultar(proxima));
    painel.current?.focus();
  }
  function alternar(semFipe: boolean) {
    modoLivre(semFipe);
    editar(alterarFiltro(consulta, 'tipo', consulta.tipo));
  }

  return <section className="rp-catalogo" aria-label="Catálogo de veículos">
    <div className="cat-topo">
      <div>
        <h2>Catálogo de veículos</h2>
        <p>Marcas, modelos e cotações fictícios. A consulta não usa a tabela FIPE.</p>
      </div>
      <button type="button" onClick={() => { modoLivre(false); consultar(exemploInicial); }}>
        <Icone nome="atualizar" /> Restaurar exemplo
      </button>
    </div>
    <div className="cat-grade">
      <form className="cat-bloco" aria-label="Consulta de veículo" onSubmit={e => {
        e.preventDefault();
        if (!livre) consultar(consulta);
      }}>
        <div className="cat-titulo">
          <h3>Identificação</h3>
          <label className="cat-livre">
            <input type="checkbox" checked={livre} onChange={e => alternar(e.target.checked)} />Sem FIPE
          </label>
        </div>
        <div className="cat-campos">
          {camposCatalogo.map(campo => {
            const opcoes = catalogoFicticio.opcoes(campo, consulta);
            const ano = campo === 'anoModelo' || campo === 'anoFabricacao';
            return <label key={campo}>{rotulos[campo]}
              {livre && campo !== 'tipo' ?
                <input type="text" autoComplete="off" value={consulta[campo]} maxLength={ano ? 4 : 100}
                  inputMode={ano ? 'numeric' : 'text'}
                  onChange={e => editar({ ...consulta, [campo]: e.target.value })} /> :
                <select required value={consulta[campo]} disabled={!opcoes.length}
                  onChange={e => editar(alterarFiltro(consulta, campo, e.target.value))}>
                  {campo !== 'tipo' && <option value="">Selecione</option>}
                  {opcoes.map(opcao => <option key={opcao} value={opcao}>{opcao}</option>)}
                </select>}
            </label>;
          })}
        </div>
        {livre ? <p className="cat-rascunho">Identificação livre para revisão. Os campos são temporários e não serão salvos.</p> :
          <div className="cat-campos cat-enviar">
            <label>Mês de referência
              <select value={consulta.mes} onChange={e => editar({ ...consulta, mes: e.target.value })}>
                {catalogoFicticio.meses.map(mes => <option key={mes} value={mes}>{nomeMes(mes)}</option>)}
              </select>
            </label>
            <button className="primario" disabled={!!pendente} aria-describedby={pendente?'cat-pendente':undefined}>
              <Icone nome="busca" /> Consultar cotação
            </button>
            {pendente&&<p id="cat-pendente" aria-live="polite">Selecione {rotulos[pendente]} para continuar.</p>}
          </div>}
      </form>
      <section className="cat-bloco cat-resultado" aria-label="Cotação do veículo" tabIndex={-1} ref={painel}>
        <div className="cat-referencia">
          <Icone nome="grafico" /> Cotação fictícia
        </div>
        <div role="status" aria-atomic="true">
          {livre ? <>
            <h3>Cotação indisponível</h3>
            <p>O modo Sem FIPE permite apenas preencher a identificação.</p>
          </> : !resultado ? <>
            <h3>Consulta pendente</h3>
            <p>{pendente?'Preencha os campos de identificação na ordem indicada.':'Confira os dados do veículo e selecione Consultar cotação.'}</p>
          </> : resultado.estado === 'invalida' ?
            <p className="cat-erro">Confira o campo {rotulos[resultado.campo]}.</p> :
            <>
              <h3>{consulta.marca} {consulta.modelo}</h3>
              <p>{consulta.versao} · Fabricação {consulta.anoFabricacao} · Modelo {consulta.anoModelo}</p>
              <div className="cat-valor">
                <time dateTime={resultado.mes}>{nomeMes(resultado.mes)}</time>
                {resultado.estado === 'disponivel' ?
                  <strong>{moeda.format(resultado.centavos / 100)}</strong> :
                  <strong className="cat-ausente"><Icone nome="aberto" /> Cotação indisponível</strong>}
              </div>
            </>}
        </div>
        {!livre && resultado && resultado.estado !== 'invalida' &&
          <section className="cat-serie" aria-label="Histórico mensal">
            <h4>Histórico mensal</h4>
            {resultado.historico.length === 0 ? <p>Esta versão ainda não tem cotações.</p> :
              <ul>{resultado.historico.map(item => {
                const atual = item.mes === resultado.mes;
                return <li key={item.mes}>
                  <button type="button" aria-current={atual ? 'date' : undefined}
                    onClick={() => consultar({ ...consulta, mes: item.mes })}>
                    <time dateTime={item.mes}>{nomeMes(item.mes)}</time>
                    <span>{moeda.format(item.centavos / 100)}</span>
                    <Icone nome={atual ? 'pago' : 'depois'} />
                  </button>
                </li>;
              })}</ul>}
          </section>}
      </section>
    </div>
  </section>;
}
