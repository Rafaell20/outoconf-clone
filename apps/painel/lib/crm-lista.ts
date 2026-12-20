import type { Lead } from './crm.ts';

const calendario = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dia = (iso?: string) => iso && Number.isFinite(Date.parse(iso)) ? calendario.format(new Date(iso)) : '';
export const minutos = (desde: string, agora: string) => Math.max(0, (Date.parse(agora) - Date.parse(desde)) / 60000);

// O DDD 55 pertence ao número nacional. Só remover o prefixo do país quando há 12 ou 13 dígitos.
function telefoneNacional(telefone: string) {
  const n = telefone.replace(/[ ().+-]/g, '');
  return /^55\d{10,11}$/.test(n) ? n.slice(2) : n;
}

export function telefoneBR(telefone: string) {
  return telefoneNacional(telefone).replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');
}

export function contatosVisiveis(leads: Lead[], telefone: string, email: string) {
  const numero = telefoneNacional(telefone);
  const completo = /^\d{10,11}$/.test(numero);
  const endereco = email.trim().toLowerCase();
  if (!completo && !endereco) return [];
  return leads.filter(l => (completo && telefoneNacional(l.telefone) === numero)
    || (endereco && l.email.trim().toLowerCase() === endereco));
}

export function resumoImportacao({ novos, repetidos }: { novos: number; repetidos: number }) {
  const existentes = repetidos === 0 ? 'nenhum já recebido' : repetidos === 1 ? '1 já recebido' : repetidos + ' já recebidos';
  if (!novos) return 'Nenhum novo atendimento. ' + existentes + '.';
  return (novos === 1 ? '1 novo atendimento' : novos + ' novos atendimentos') + ' e ' + existentes + '.';
}

export function indicadores(itens: Lead[], usuario: string, agora: string) {
  const leads = itens.filter(l => l.status !== 'Arquivado');
  const hoje = dia(agora);
  const mes = hoje.slice(0, 7);
  const pendentes = leads.filter(l => l.status === 'Pendente');
  const hojeNaAgenda = (l: Lead) => !l.agenda?.encerrada && dia(l.agenda?.quando) === hoje;
  return {
    espera: pendentes.length ? Math.round(pendentes.reduce((s, l) => s + minutos(l.criado, agora), 0) / pendentes.length) : null,
    pendentes: pendentes.length,
    meus: leads.filter(l => l.responsavel === usuario && dia(l.criado) === hoje).length,
    agendamentos: leads.filter(l => l.status === 'Agendado' && hojeNaAgenda(l)).length,
    visitas: leads.filter(l => dia(l.visita).slice(0, 7) === mes).length,
    sucessos: leads.filter(l => l.status === 'Sucesso' && dia(l.finalizado).slice(0, 7) === mes).length,
    descartes: leads.filter(l => l.status === 'Descartado' && dia(l.finalizado).slice(0, 7) === mes).length,
    recontatos: leads.filter(l => l.status === 'Recontato' && hojeNaAgenda(l)).length,
  };
}

export const colunas = ['Pendente', 'Em atendimento', 'Agendados', 'Visitas', 'Sucessos', 'Insucessos'];
const grupos: Record<string, string> = {
  Recontato: 'Em atendimento', Proposta: 'Em atendimento', Agendado: 'Agendados', Visita: 'Visitas',
  Sucesso: 'Sucessos', Insucesso: 'Insucessos', Descartado: 'Descartados', Arquivado: 'Arquivados',
};
export const coluna = (status: string) => grupos[status] ?? status;

export function candidatos(principal: Lead, itens: Lead[]) {
  if (!principal.acoes_permitidas.includes('consolidar')) return [];
  const relacionados = new Set(principal.outros);
  return itens.filter(l => relacionados.has(l.id) && ['Pendente', 'Em atendimento', 'Proposta'].includes(l.status)
    && l.aceite !== 'pendente' && (!principal.cliente || !l.cliente || principal.cliente === l.cliente));
}

// Somente transições diretas. Agenda, visita e encerramento dependem dos dados da ficha.
export function proximos(lead: Lead): string[] {
  if (lead.status === 'Pendente' && lead.acoes_permitidas.includes('iniciar')) return ['Em atendimento'];
  if (!lead.acoes_permitidas.includes('mover')) return [];
  if (lead.status === 'Em atendimento') return ['Proposta'];
  if (lead.status === 'Proposta') return ['Em atendimento'];
  return [];
}

export type Filtros = Partial<Record<'campo' | 'busca' | 'origem' | 'responsavel' | 'quadro' | 'tag' | 'fase' | 'ordem', string>>;
const normalizar = (s: string) => s.trim().normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
function normalizarBusca(s: string, campo?: string) {
  if (campo === 'Telefone') return telefoneNacional(s).replace(/\D/g, '');
  if (campo === 'Placa') return normalizar(s).replace(/[\s-]/g, '');
  return normalizar(s);
}
export function filtrar(leads: Lead[], f: Filtros) {
  const q = normalizarBusca(f.busca ?? '', f.campo);
  return leads.filter(l => {
    if ((l.status === 'Arquivado') !== (f.fase === 'Arquivados')) return false;
    if (f.responsavel && (l.responsavel ?? 'fila') !== f.responsavel) return false;
    if (f.origem && l.origem !== f.origem || f.quadro && l.quadro !== f.quadro) return false;
    if (f.fase && coluna(l.status) !== f.fase || f.tag && !l.tags.includes(f.tag)) return false;
    const texto = f.campo === 'Telefone' ? l.telefone : f.campo === 'E-mail' ? l.email : f.campo === 'Placa' ? l.placa : l.nome;
    return !f.busca?.trim() || !!q && normalizarBusca(texto || '', f.campo).includes(q);
  }).sort((a, b) => {
    if (f.ordem === 'Nome') return a.nome.localeCompare(b.nome, 'pt-BR');
    if (f.ordem === 'Mais antigos') return a.criado.localeCompare(b.criado) || a.numero - b.numero;
    if (f.ordem === 'Última alteração') return b.atualizado.localeCompare(a.atualizado);
    return b.criado.localeCompare(a.criado) || b.numero - a.numero;
  });
}
