export type LancamentoVeiculo = {
  id:string; custo:string; descricao:string; categoria:string; fornecedor:string|null;
  valor:number; cobrado:number; recebivel:string|null; vencimento:string; pagamento:string|null;
};

export type PainelFinanceiroVeiculo = {
  lancamentos:LancamentoVeiculo[];
  precos:{id:string;anterior:number;venda:number;motivo:string;quando:string}[];
  fornecedores:{id:string;nome:string}[];
};

type Simulacao = {
  venda:number; compra:number; custos:number; cobrancas?:number; extra?:number;
  desconto?:number; comissao?:number; impostos?:number; referencia?:number;
};

export function lerValor(texto:string):number|null {
  const valor=texto.trim();
  if(!/^(?:\d{1,9}|\d{1,3}(?:\.\d{3}){1,2})(?:,\d{1,2})?$/.test(valor)) return null;
  const [reais,centavos='']=valor.replaceAll('.','').split(',');
  return Number(reais)*100+Number(centavos.padEnd(2,'0'));
}

function positivoOuZero(n:number){
  if(!Number.isSafeInteger(n) || n<0) throw new RangeError('Informe um valor não negativo em centavos.');
  return n;
}

function percentual(valor:number,base:number){
  if(!base) return null;
  // Inteiros em centésimos de percentual. O arredondamento não depende do sinal.
  const centesimos=(BigInt(Math.abs(valor))*10000n+BigInt(Math.floor(base/2)))/BigInt(base);
  return Math.sign(valor)*Number(centesimos)/100;
}

export function simular({venda,compra,custos,cobrancas=0,extra=0,desconto=0,comissao=0,impostos=0,referencia=0}:Simulacao){
  [venda,compra,custos,cobrancas,extra,desconto,comissao,impostos,referencia].forEach(positivoOuZero);
  const liquida=positivoOuZero(venda-desconto);
  const receita=positivoOuZero(liquida+cobrancas+extra);
  const custo=positivoOuZero(compra+custos);
  const bruto=receita-custo;
  const liquido=bruto-positivoOuZero(impostos+comissao);
  if(!Number.isSafeInteger(liquido)) throw new RangeError('Resultado fora do limite de cálculo.');
  return {receita,custo,bruto,liquido,margemBruta:percentual(bruto,receita),
    margemLiquida:percentual(liquido,receita),percentualReferencia:percentual(venda,referencia)};
}

export function distribuir(total:number,quantidade:number){
  if(!Number.isSafeInteger(quantidade)||quantidade<1||quantidade>30||positivoOuZero(total)<quantidade)
    throw new RangeError('Use de 1 a 30 veículos com pelo menos um centavo por veículo.');
  const valor=Math.floor(total/quantidade);
  return Array.from({length:quantidade},(_,i)=>valor+Number(i<total%quantidade));
}

export function resumir(lancamentos:LancamentoVeiculo[],id:string){
  const categorias:Record<string,number>={};
  let custos=0,cobrancas=0;
  for(const l of lancamentos){
    if(l.id!==id) continue;
    custos+=l.valor;
    cobrancas+=l.cobrado;
    categorias[l.categoria]=(categorias[l.categoria]??0)+l.valor;
  }
  return {custos,cobrancas,categorias};
}
