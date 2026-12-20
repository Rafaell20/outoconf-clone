// Node-only offline adapter. The caller provides an authenticated transaction.
import { createHash } from 'node:crypto';
import { impedimentos, ler, type Linha } from './conferencia.ts';
import { dataValida } from './custos.ts';

if (typeof window !== 'undefined') throw new Error('Importação restrita ao servidor.');

type Transacao = {
  query(sql: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
};

export type ClienteConferencia = {
  transaction<T>(executar: (tx: Transacao) => Promise<T>): Promise<T>;
};

function chaveOrigem(fonte: string, id: string) {
  const chave = fonte + ':' + id;
  // Reserve ':' inside the ID for the digest form so both formats stay disjoint.
  if (chave.length <= 160 && /^[a-zA-Z0-9_.-]+$/.test(id)) return chave;
  return fonte + ':sha256:' + createHash('sha256').update(id, 'utf8').digest('hex');
}

function normalizar(linha: Linha, fonte: string) {
  const datas: Record<string, string> = {};
  function data(campo: 'vencimento' | 'pagamento') {
    const valor = linha[campo];
    if (!valor) return null;
    const iso = valor.split('/').reverse().join('-');
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(valor) && dataValida(iso)) return iso;
    datas[campo] = valor;
    return null;
  }

  const competencia = /^20\d\d-(0[1-9]|1[0-2])$/.test(linha.mes) ? linha.mes : null;
  if (linha.mes && !competencia) datas.competencia = linha.mes;

  // Preserve longer source notes as ordered fragments within the staging limits.
  const motivos: string[] = linha.alertas.match(/[\s\S]{1,200}/gu) ?? [];
  motivos.push(...impedimentos(linha));
  return {
    chave: chaveOrigem(fonte, linha.id),
    competencia,
    categoria: linha.grupo || null,
    descricao: linha.descricao || null,
    valor_centavos: linha.centavos,
    vencimento: data('vencimento'),
    pagamento: data('pagamento'),
    veiculo: linha.veiculo || null,
    motivos,
    pagina: linha.pagina,
    banco: linha.banco || null,
    situacao: linha.situacao || null,
    datas,
  };
}

// Only the private staging routines are callable here. Spreadsheet review labels
// and identities are intentionally absent from the SQL input contract.
const registrar = `
  select conferencia.registrar_item(
    $1, i.chave, i.competencia, i.categoria, i.descricao, i.valor_centavos,
    i.vencimento, i.pagamento, i.veiculo, i.motivos, i.pagina, i.banco,
    i.situacao, i.datas
  ) as id
  from jsonb_to_recordset($2::jsonb) as i(
    chave text, competencia text, categoria text, descricao text, valor_centavos bigint,
    vencimento date, pagamento date, veiculo text, motivos text[], pagina integer,
    banco text, situacao text, datas jsonb
  )
`;

export async function importarConferencia(db: ClienteConferencia, bytes: ArrayBuffer, namespace: string) {
  if (typeof namespace !== 'string' || !/^[a-zA-Z0-9_.-]{1,64}$/.test(namespace)) {
    throw new Error('Identificador da fonte inválido.');
  }
  const arquivoSha256 = createHash('sha256').update(new Uint8Array(bytes)).digest('hex');
  const candidatos = ler(bytes).map(linha => normalizar(linha, namespace));

  return db.transaction(async tx => {
    const lote = await tx.query('select conferencia.abrir_lote($1) as id', [arquivoSha256]);
    const loteId = lote.rows[0]?.id;
    if (typeof loteId !== 'string') throw new Error('Não foi possível abrir o lote de conferência.');
    for (let offset = 0; offset < candidatos.length; offset += 100) {
      const parte = candidatos.slice(offset, offset + 100);
      const registros = await tx.query(registrar, [loteId, JSON.stringify(parte)]);
      if (registros.rows.length !== parte.length || registros.rows.some(row => typeof row.id !== 'string')) {
        throw new Error('Lote de conferência incompleto.');
      }
    }
    return { loteId, arquivoSha256, candidatos: candidatos.length };
  });
}
