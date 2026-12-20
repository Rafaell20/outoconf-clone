export const categorias = {
  operacional: 'Operação fixa', pessoal: 'Pessoal', sistemas: 'Sistemas e plataformas',
  marketing: 'Marketing', combustivel: 'Combustível', regularizacao: 'Regularização',
  preparacao: 'Preparação', garantia: 'Pós-venda e garantia', lavagem: 'Lavagem',
  transporte: 'Transporte', avulsas: 'Despesas avulsas',
} as const;
export type Categoria = keyof typeof categorias;
export type Custo = {
  id: string; categoria: Categoria; descricao: string; valor: number;
  vencimento: string; competencia: string; veiculo: string;
  pagamento: string | null;
  versao?: number;
  excluido?: boolean;
};

export const moeda = (valor: number) =>
  (valor / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function centavos(valor: unknown) {
  if (typeof valor !== 'string' || !/^(?:\d{1,9}|\d{1,3}(?:\.\d{3}){1,2})(?:,\d{1,2})?$/.test(valor.trim())) return null;
  const [inteiro, fracao = ''] = valor.trim().replaceAll('.', '').split(',');
  const n = Number(inteiro) * 100 + Number(fracao.padEnd(2,'0'));
  return n > 0 ? n : null;
}

export function dataValida(data: unknown): data is string {
  if (typeof data !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(data)) return false;
  const d = new Date(data + 'T12:00:00Z');
  return Number.isFinite(+d) && d.toISOString().startsWith(data);
}

export const exigeVeiculo = (tipo: unknown) =>
  tipo === 'preparacao' || tipo === 'garantia' || tipo === 'regularizacao';

export function validar(item: Record<string, unknown>) {
  const erros: { campo: string; motivo: string }[] = [];
  const falha = (campo:string,motivo:string) => erros.push({campo,motivo});
  if (typeof item.descricao !== 'string' || !item.descricao.trim() || item.descricao.length > 100)
    falha('descricao','Informe uma descrição de até 100 caracteres.');
  if (centavos(item.valor) === null) falha('valor','Use um valor positivo em reais, como 125,50.');
  if (typeof item.categoria !== 'string' || !Object.hasOwn(categorias, item.categoria))
    falha('categoria','Selecione uma categoria.');
  if (!dataValida(item.vencimento)) falha('vencimento','Informe uma data válida.');
  if (typeof item.competencia !== 'string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(item.competencia))
    falha('competencia','Selecione uma competência válida.');
  if ((exigeVeiculo(item.categoria) && (typeof item.veiculo !== 'string' || !item.veiculo.trim())) ||
      (item.veiculo !== undefined && (typeof item.veiculo !== 'string' || item.veiculo.length>40)))
    falha('veiculo','Informe a referência do veículo, com até 40 caracteres.');
  return erros;
}

// Hipótese para conferência. Agrupa antes de arredondar, sem reduzir a obrigação.
export function resumo(itens: Pick<Custo, 'competencia' | 'categoria' | 'valor' | 'pagamento'>[]) {
  let integral = 0, operacional = 0, pago = 0;
  const grupos = new Map<string,number>();
  for (const {categoria,competencia,valor,pagamento} of itens) {
    integral += valor;
    if (pagamento) pago += valor;
    if (categoria === 'preparacao' || categoria === 'garantia') {
      const grupo = competencia + '/' + categoria;
      grupos.set(grupo, (grupos.get(grupo) || 0) + valor);
    } else operacional += valor;
  }
  const gerencial = operacional + [...grupos.values()].reduce((acc,n) => acc+Math.ceil(n/2),0);
  return {integral,gerencial,pago,pendente:integral-pago};
}

export function hoje() {
  const partes = new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Sao_Paulo'}).format(new Date());
  return partes;
}
