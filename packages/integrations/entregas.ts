// Uso no servidor. A reserva deve ser confirmada no banco antes de chamar o parceiro.
export type Entrega = {
  revenda:string;
  id:string;
  destino:string;
  dados:Record<string,unknown>;
};
export type Parceiro = {
  consultar(revenda:string,id:string):Promise<boolean>;
  enviar(entrega:Entrega):Promise<void>;
};
type Banco = {
  query(sql:string,parametros:unknown[]):Promise<{rows:Record<string,unknown>[]}>;
};
type Reserva = {
  revenda_id:string|number|bigint;
  entrega_id:string;
  destino:string;
  dados:Record<string,unknown>;
  reserva:string;
  reconciliar:boolean;
};

// O parceiro precisa deduplicar por loja e UUID estável, inclusive se uma resposta
// chegar depois de vencer a reserva. A chave temporária só volta ao PostgreSQL.
export async function consumirLote(db:Banco,parceiro:Parceiro,revenda:string,limite:number){
  if(!/^[1-9]\d{0,18}$/.test(revenda)||BigInt(revenda)>9223372036854775807n)
    throw new RangeError('Revenda inválida.');
  if(!Number.isInteger(limite)||limite<1||limite>100)
    throw new RangeError('Tamanho de lote inválido.');
  const {rows}=await db.query(
    'select revenda_id::text, entrega_id, destino, dados, reserva, reconciliar from app_private.reservar($1,$2)',
    [revenda,limite]
  );
  const reservas=rows as Reserva[];
  if(reservas.some(r=>String(r.revenda_id)!==revenda))
    throw new Error('Reserva de outra revenda.');
  const resultado={reservadas:reservas.length,confirmadas:0,falhas:0,reconciliadas:0};
  for(const r of reservas){
    let aceite=false;
    let conhecido=false;
    try {
      if(r.reconciliar){
        const consulta=await parceiro.consultar(revenda,r.entrega_id);
        if(typeof consulta!=='boolean') throw new Error('Aceite indeterminado.');
        conhecido=consulta;
      }
      if(!conhecido) await parceiro.enviar({revenda,id:r.entrega_id,destino:r.destino,dados:r.dados});
      aceite=true;
    }catch{
      // Não registrar conteúdo ou mensagens do parceiro. O banco controla os
      // intervalos de repetição e guarda o resultado de cada tentativa.
      aceite=false;
    }
    const fim=await db.query('select app_private.finalizar($1,$2,$3,$4) as registrada',
      [revenda,r.entrega_id,r.reserva,aceite]);
    if(aceite && fim.rows[0]?.registrada===true){
      resultado.confirmadas++;
      if(conhecido) resultado.reconciliadas++;
    } else resultado.falhas++;
  }
  return resultado;
}
