export const camposCatalogo = Object.freeze(['tipo', 'marca', 'modelo', 'anoModelo', 'anoFabricacao', 'versao'] as const);
export type CampoCatalogo = typeof camposCatalogo[number];
export type Consulta = Readonly<Record<CampoCatalogo | 'mes', string>>;
type Identificacao = Omit<Consulta, 'mes'> & { readonly tipo: 'Carro' | 'Moto' | 'Caminhão' };
type Cotacao = Readonly<{ mes: string; centavos: number }>;
type Ficha = Identificacao & { readonly serie: readonly Cotacao[] };

export interface FonteCatalogo {
  listar(): readonly Ficha[];
}

export type ResultadoConsulta =
  | { readonly estado: 'invalida'; readonly campo: keyof Consulta }
  | { readonly estado: 'indisponivel'; readonly mes: string; readonly historico: readonly Cotacao[] }
  | { readonly estado: 'disponivel'; readonly mes: string; readonly centavos: number; readonly historico: readonly Cotacao[] };

const mesValido = (mes: string) => typeof mes === 'string' && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(mes);

export function alterarFiltro(consulta: Consulta, campo: CampoCatalogo, valor: string): Consulta {
  const proxima = { ...consulta, [campo]: valor };
  for (const dependente of camposCatalogo.slice(camposCatalogo.indexOf(campo) + 1)) proxima[dependente] = '';
  return proxima;
}

function copiarSerie(serie: readonly Cotacao[]) {
  const meses = new Set<string>();
  const copia = serie.map(({ mes, centavos }) => {
    if (!mesValido(mes) || meses.has(mes) || !Number.isSafeInteger(centavos) || centavos < 0)
      throw new RangeError('Mês ou valor inválido na série de cotações.');
    meses.add(mes);
    return Object.freeze({ mes, centavos });
  });
  return Object.freeze(copia.sort((a, b) => b.mes.localeCompare(a.mes)));
}

export function criarCatalogo(fonte: FonteCatalogo) {
  const combinacoes = new Set<string>();
  const fichas = fonte.listar().map(ficha => {
    const valores = camposCatalogo.map(c => ficha[c]);
    const chave = JSON.stringify(valores);
    if (combinacoes.has(chave) || valores.some(v => typeof v !== 'string' || !v.trim()) ||
        !['Carro', 'Moto', 'Caminhão'].includes(ficha.tipo) ||
        ![ficha.anoModelo, ficha.anoFabricacao].every(a => /^[1-9]\d{3}$/.test(a)))
      throw new RangeError('Identificação inválida ou repetida no catálogo.');
    combinacoes.add(chave);
    return { ...ficha, serie: copiarSerie(ficha.serie) };
  });

  // Oferecer também meses sem registro, inclusive quando a fonte recebe um novo ano.
  const anos = new Set(fichas.flatMap(f => f.serie.map(c => c.mes.slice(0, 4))));
  const meses = Object.freeze([...anos].sort().reverse().flatMap(ano =>
    Array.from({ length: 12 }, (_, i) => ano + '-' + String(12 - i).padStart(2, '0'))));

  function opcoes(campo: CampoCatalogo, selecao: Consulta) {
    const anteriores = camposCatalogo.slice(0, camposCatalogo.indexOf(campo));
    const validas = fichas.filter(f => anteriores.every(c => f[c] === selecao[c]));
    return [...new Set(validas.map(f => f[campo]))];
  }

  function consultar(consulta: Consulta): ResultadoConsulta {
    let possiveis = fichas;
    for (const campo of camposCatalogo) {
      possiveis = possiveis.filter(f => f[campo] === consulta[campo]);
      if (!possiveis.length) return { estado: 'invalida', campo };
    }
    const mes = consulta.mes;
    if (!mesValido(mes)) return { estado: 'invalida', campo: 'mes' };
    const historico = possiveis[0].serie;
    const registro = historico.find(h => h.mes === mes);
    return registro
      ? { estado: 'disponivel', mes, centavos: registro.centavos, historico }
      : { estado: 'indisponivel', mes, historico };
  }

  return { opcoes, consultar, meses };
}

// Exemplos sintéticos do piloto. Novembro foi omitido para exercitar a lacuna na série.
function serie(setembro: number, outubro: number, dezembro: number): Cotacao[] {
  return [
    { mes: '2026-09', centavos: setembro },
    { mes: '2026-10', centavos: outubro },
    { mes: '2026-12', centavos: dezembro },
  ];
}
const lume = { tipo: 'Carro', marca: 'Auriva', modelo: 'Lume', versao: 'Essencial 1.0',
  anoModelo: '2026', anoFabricacao: '2025' } as const;
export const exemploInicial: Consulta = Object.freeze({ ...lume, mes: '2026-12' });

const fonteFicticia: FonteCatalogo = {
  listar: () => [
    { ...lume, serie: serie(7_935_000, 7_890_000, 7_765_000) },
    { ...lume, versao: 'Plus 1.4', serie: serie(8_630_000, 8_485_000, 8_510_000) },
    { ...lume, anoFabricacao: '2026', serie: serie(8_065_000, 8_020_000, 7_940_000) },
    { ...lume, anoModelo: '2025', serie: serie(7_310_000, 7_205_000, 7_180_000) },
    { ...lume, modelo: 'Vereda', versao: 'Tour 1.6', serie: serie(9_440_000, 9_235_000, 9_275_000) },
    { ...lume, marca: 'Trevano', modelo: 'Cais', versao: 'Tour 2.0', serie: serie(12_240_000, 12_060_000, 11_985_000) },
    { tipo: 'Moto', marca: 'Nivori', modelo: 'Brisa', versao: 'Urbana 160',
      anoModelo: '2025', anoFabricacao: '2025', serie: serie(1_750_000, 1_730_000, 1_690_000) },
    { tipo: 'Moto', marca: 'Nivori', modelo: 'Brisa', versao: 'Trilha 250',
      anoModelo: '2025', anoFabricacao: '2025', serie: [] },
    { tipo: 'Caminhão', marca: 'Rodalva', modelo: 'Carga', versao: 'Cabine alta 6x2',
      anoModelo: '2024', anoFabricacao: '2023', serie: serie(36_840_000, 36_720_000, 36_510_000) },
  ],
};
export const catalogoFicticio = criarCatalogo(fonteFicticia);
