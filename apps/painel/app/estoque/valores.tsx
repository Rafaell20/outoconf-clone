import { useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { moeda } from '../../lib/custos';
import type { EntradaVeiculo } from '../../lib/estoque';
import { lerValor } from '../../lib/financeiro-veiculo';

type Modalidade = EntradaVeiculo['modalidade'];
export const baseEntrada = (modalidade: Modalidade) =>
  modalidade === 'Consignação' ? 'Repasse' : modalidade === 'Troca' ? 'Avaliação' : 'Compra';

type Props = {
  rotulo: string; texto: string; alterar: (v: string) => void;
  obrigatorio?: boolean; leitura?: boolean; exemplo?: string;
};
const reais = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function agrupar(texto: string) {
  if (!/^\d{1,9}(,\d{0,2})?$/.test(texto)) return texto;
  const [inteiro, fracao] = texto.split(',');
  return inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (fracao === undefined ? '' : ',' + fracao);
}

function posicao(original: string, exibido: string, indice: number) {
  const esquerda = original.slice(0, indice);
  let faltam = esquerda.replace(/[^\d,]/g, '').length;
  let i = 0;
  while (i < exibido.length && faltam > 0) {
    if (/[\d,]/.test(exibido[i])) faltam--;
    i++;
  }
  return esquerda.endsWith('.') && exibido[i] === '.' ? i + 1 : i;
}

function apagarSeparador(e: KeyboardEvent<HTMLInputElement>) {
  const campo = e.currentTarget;
  const i = campo.selectionStart;
  if (i === null || i !== campo.selectionEnd || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key === 'Backspace' && campo.value[i - 1] === '.') campo.setSelectionRange(i - 2, i);
  if (e.key === 'Delete' && campo.value[i] === '.') campo.setSelectionRange(i, i + 2);
}

export function Dinheiro({ rotulo, texto, alterar, obrigatorio, leitura, exemplo }: Props) {
  const campo = useRef<HTMLInputElement>(null);
  const [selecao, posicionar] = useState<[number, number] | null>(null);
  const quantia = lerValor(texto);
  const invalido = texto !== '' && quantia === null;
  const exibido = quantia === null || (selecao && !leitura) ? agrupar(texto) : reais.format(quantia / 100);
  useLayoutEffect(() => {
    if (selecao && campo.current === document.activeElement) campo.current?.setSelectionRange(...selecao);
  }, [selecao]);
  function editar(e: ChangeEvent<HTMLInputElement>) {
    const el = e.currentTarget;
    const original = el.value;
    const entrada = e.nativeEvent as InputEvent;
    const inicio = el.selectionStart ?? original.length;
    const fim = el.selectionEnd ?? inicio;
    const limpo = original.replace(/^\s*(?:R\$\s*)?/i, '').trimEnd();
    // Colagens podem conter o símbolo da moeda e agrupamento. Não descarte casas excedentes.
    const colagem = entrada.inputType === 'insertFromPaste' || (entrada.data?.length ?? 0) > 1;
    const pontoDecimal = /^\d+\.\d{0,2}$/.test(limpo) && colagem;
    const marcado = entrada.data === '.' && !limpo.includes(',') ?
      original.slice(0, inicio - 1) + ',' + original.slice(inicio) : limpo;
    const semGrupo = pontoDecimal ? limpo.replace('.', ',') : marcado.replaceAll('.', '');
    const novo = semGrupo.startsWith(',') ? '0' + semGrupo : semGrupo;
    const visual = agrupar(novo);
    const deslocamento = semGrupo.startsWith(',') ? 1 : 0;
    const traduzir = (n: number) => posicao(pontoDecimal ? original.replace('.', ',') : marcado === limpo ? original : marcado, visual, n) + deslocamento;
    alterar(novo);
    posicionar([traduzir(inicio), traduzir(fim)]);
  }
  return <label>{rotulo}
    <span className="et-moeda">
      <span aria-hidden="true">R$</span>
      <input ref={campo} inputMode="decimal" aria-label={rotulo} required={obrigatorio} readOnly={leitura}
        placeholder={exemplo || '0,00'} aria-invalid={invalido} value={exibido}
        onKeyDown={apagarSeparador} onChange={editar}
        onBlur={() => {
          posicionar(null);
          if (!leitura && /^\d{1,9},$/.test(texto)) alterar(texto.slice(0, -1));
        }} />
    </span>
    {invalido && !selecao && <small className="et-invalido">Use até duas casas decimais, como 1.200,50.</small>}
  </label>;
}

export function Perda({ modalidade, base, venda }: { modalidade: Modalidade; base: number | null; venda: number | null }) {
  if (base === null || venda === null || venda >= base) return null;
  const tipo = modalidade === 'Consignação' ? 'do repasse' : modalidade === 'Troca' ? 'da avaliação' : 'da compra';
  return <p role="alert" className="et-perda et-largo">
    <strong>Venda abaixo {tipo}.</strong> Perda prevista de {moeda(base - venda)} antes de despesas e receitas extras.
  </p>;
}
