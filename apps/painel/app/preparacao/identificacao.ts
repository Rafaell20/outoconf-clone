export type CampoVeiculo='placa'|'chassi';
export type ErroIdentificacao={campo:CampoVeiculo;motivo:string};
export type OperarAvaliacao=(acao:string,dados?:Record<string,unknown>,
  indicar?:(erro:ErroIdentificacao)=>void)=>Promise<boolean>;

export const invalidos={
  placa:'Placa inválida. Use ABC1234 ou ABC1D23. Só zero km e autopropelido podem ficar sem placa.',
  chassi:'Chassi inválido. Confira os 17 caracteres e o dígito verificador.',
};
export const bloqueados={
  placa:'A placa não pode ser alterada após uma consulta. Mantenha a placa consultada.',
  chassi:'O chassi não pode ser alterado após uma consulta. Mantenha o chassi original.',
};
