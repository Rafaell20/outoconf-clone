// Exclusivo do piloto persistente. Nenhum processo acessa canais externos.
export async function rodarCRM(db){
  const {rows}=await db.query(`select c.revenda_id from app_private.crm_config c
    join app_private.revendas r on r.id=c.revenda_id where r.ativa
    and ((c.config->>'minutos')::int>0 or c.automatizado_por is not null or exists (
      select from app_private.crm_lotes_execucao x where x.revenda_id=r.id and x.processado is null))`);
  for(const {revenda_id} of rows){
    await db.transaction(async tx=>{
      const {rows:ativas}=await tx.query('select id from app_private.revendas where ativa and id=$1 for no key update',[revenda_id]);
      if(!ativas.length)return;
      await tx.query("select app_private.crm_configurar($1,'redistribuir','{}')",[revenda_id]);
      const {rows:pendentes}=await tx.query(`select x.id,x.autor from app_private.crm_lotes_execucao x
        join app_private.usuario_revenda v on v.revenda_id=x.revenda_id and v.usuario_id=x.autor
        join app_private.equipe e on e.revenda_id=x.revenda_id and e.usuario_id=x.autor
        where x.revenda_id=$1 and x.processado is null and v.gerencia_custos and e.perfil='Revenda'
        and app_private.crm_responsavel(x.revenda_id,x.autor) order by x.criado limit 5`,[revenda_id]);
      for(const {id,autor} of pendentes)
        await tx.query("select app_private.crm_lote($1,$2,'processarLote',jsonb_build_object('id',$3::uuid))",[revenda_id,autor,id]);
      await tx.query(`select app_private.crm_automatizar(c.revenda_id,c.automatizado_por,now())
        from app_private.crm_config c join app_private.usuario_revenda v
          on v.revenda_id=c.revenda_id and v.usuario_id=c.automatizado_por
        join app_private.equipe e on e.revenda_id=c.revenda_id and e.usuario_id=c.automatizado_por
        where c.revenda_id=$1 and v.gerencia_custos and e.perfil='Revenda'
          and app_private.crm_responsavel(c.revenda_id,c.automatizado_por)
          and coalesce((c.config#>>'{automacao,ultima,quando}')::timestamptz,'-infinity') <
            date_trunc('day',now(),'America/Sao_Paulo')`,[revenda_id]);
    });
  }
}

export function iniciarRotina(db){
  let atual;
  const ciclo=()=>{
    if(!atual)atual=Promise.allSettled([rodarCRM(db),db.query('select app_private.anuncios_rotina()')]).then(resultados=>{
      if(resultados.some(r=>r.status==='rejected'))throw Error('Falha em rotina local.');
    }).catch(()=>console.error('Falha ao processar a fila local. Nova tentativa em um minuto.'))
      .finally(()=>{atual=undefined;});
  };
  const timer=setInterval(ciclo,60000);
  timer.unref();
  ciclo();
  return async()=>{clearInterval(timer);await atual;};
}
