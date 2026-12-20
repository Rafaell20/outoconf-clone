export interface ConsultaVeicular {
  consultar(ativo:boolean,simularFalha:boolean):'Incerta'|'Concluída';
}
export const consultaSimulada:ConsultaVeicular={
  consultar(ativo,simularFalha){
    if(!ativo)throw new Error('Ative o simulador para consultar. Nenhum fornecedor externo está conectado.');
    return simularFalha?'Incerta':'Concluída';
  }
};
