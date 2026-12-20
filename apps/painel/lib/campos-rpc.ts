// Apenas identificadores conhecidos podem ser exibidos pelo piloto ou pela API online.
const camposValidos=new Set(['titulo','texto','signatarios','termo','titulos','compensacao','dependencias','pagamentos','desconto','servicos','descricaoServicos','entrega','lead',
  'edicao','versaoEstoque','conta','portal','preco','semContato','revisado','regra','intervalo','evento','quadro',
  'resultado','ciclo','acessorios','pausa','vendedorAgenda','observacaoFinal','quitacao','tipoNegociacao','lote','destino','automacao','motivos','dias','meses','aceite','telefone','veiculo','configurar','acesso',
  'agenda','quando','vendedor','proposta','financiamento','negociacao','status','nota','outro','documento','nascimento','cpf',
  'ordem','responsavel','recebimento','despachante','observacao','itens',
  'fornecedor','aprovada','fechar','laudo','pericia','estado','documentacao','previsoes','protocolo','consulta',
  'cliente','repasse','comissao','prazo','contrato','anterior','acao','ids','dados','nome','email','perfil','permissoes','horarios','anoFabricacao','anoModelo',
  'bloqueado','canal','chassi','chave','detalhes','entrada','filtros','fotos','linhas','modalidade','motivo',
  'opcionais','parcelas','placa','serie','tags','tipo','total','venda','versao','km','compra','cor','modelo',
  'marca','versaoModelo','motor','descricao','valor','categoria','vencimento','competencia']);

export function campoDaRpc(detalhe:unknown):string|undefined{
  return typeof detalhe==='string'&&camposValidos.has(detalhe)?detalhe:undefined;
}
