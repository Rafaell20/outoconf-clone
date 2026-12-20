import { id } from './base.mjs';

// Exclusivo do piloto de conta sobre preparar(). Preserva ações de sessões anteriores.
export async function prepararLojas(db) {
  await db.transaction(async tx=>{
    await tx.query('insert into auth.users(id) values ($1) on conflict do nothing',[id(5)]);
    await tx.query(`
      insert into app_private.usuarios(auth_id)
        select $1 where not exists (select from app_private.usuarios where auth_id=$1)
        on conflict do nothing
    `,[id(5)]);
    await tx.query(`
      insert into app_private.usuario_revenda(revenda_id,usuario_id,gerencia_custos)
        select 2,u.id,true from app_private.usuarios u where u.auth_id=$1
        on conflict do nothing
    `,[id(5)]);
    await tx.exec(`
      update app_private.revendas set nome_conta='Matriz', cota_vendedores=2,
        horarios='[{"abre":"08:00","fecha":"17:00"},{"abre":"08:30","fecha":"17:30"},
          {"abre":"08:00","fecha":"17:00"},{"abre":"08:00","fecha":"17:00"},
          {"abre":"08:00","fecha":"17:00"},null,null]'
        where id=1 and nome_conta is null;
      update app_private.revendas set nome_conta='Filial', cota_vendedores=2,
        horarios='[null,{"abre":"10:00","fecha":"19:00"},{"abre":"10:00","fecha":"19:00"},
          {"abre":"10:00","fecha":"19:00"},{"abre":"10:00","fecha":"19:00"},
          {"abre":"10:00","fecha":"13:00"},null]'
        where id=2 and nome_conta is null;
      insert into app_private.veiculo_conta(revenda_id,modelo,compra_centavos)
        values (1,'Hatch de teste',4850000),(2,'Sedã de teste',6920000)
        on conflict do nothing;
      insert into app_private.alertas(revenda_id,chave,texto)
        values (1,'inicial','Novo agendamento na Matriz.'),(2,'inicial','Nova negociação na Filial.')
        on conflict (revenda_id,chave) do nothing;
    `);
    for(const [loja,n,nome,email] of [
      [1,1,'MFA de teste','mfa'],[1,3,'Vendedor de teste','vendedor'],[1,4,'Gestor de teste','gestor'],
      [2,2,'Gestor da filial','gestor-b'],[2,4,'Gestor de teste','gestor'],[2,5,'Recuperação de teste','recuperar']
    ]){
      const vendedor=n===3;
      await tx.query(`
        insert into app_private.equipe(revenda_id,usuario_id,nome,email,perfil,permissoes)
          select $1,u.id,$3,$4,$5,$6 from app_private.usuarios u where u.auth_id=$2
          on conflict (revenda_id,usuario_id) do nothing
      `,[loja,id(n),nome,email+'@example.invalid',vendedor?'Vendedor':'Revenda',
          vendedor?['exportarListaVeiculos']:[]]);
    }
    for(const [i,tipo] of ['lead','agendamento','negociacao'].entries()){
      await tx.query(`
        insert into app_private.carteira(revenda_id,id,tipo,responsavel)
          select e.revenda_id,$1,$2,e.id from app_private.equipe e
          where e.revenda_id=1 and e.usuario_id=3
          on conflict (revenda_id,id) do nothing
      `,[id(100+i),tipo]);
    }
  });
}
