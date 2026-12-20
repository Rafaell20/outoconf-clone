export type Membro = {
  id: string;
  nome: string;
  email: string;
  perfil: string;
  status: string;
  permissoes: string[];
};

export type Horario = { abre: string; fecha: string } | null;
export type Veiculo = { modelo: string; compra?: number };

export type Painel = {
  loja: string;
  lojas: { id: string; nome: string }[];
  nome: string;
  gestor: boolean;
  veiculo?: Veiculo;
  permissoes: string[];
  equipe?: Membro[];
  cadastroEquipe?: boolean;
  cota?: number;
  horarios?: Horario[];
  alertas: { id: string; texto: string; lido: boolean }[];
  exportacao?: Veiculo[];
};

export type Acesso = {
  painel: Painel;
  executar: (acao: string, dados?: Record<string, unknown>) => Promise<boolean>;
  ocupado: boolean;
};
