-- Valida apenas novas decisões. Laudos anteriores permanecem no histórico.
create function app_private.conferir_preparacao() returns trigger
language plpgsql security invoker set search_path=''
as $$
declare o jsonb; parecer jsonb;
begin
  if new.ciclo is null then
    if new.veiculo->>'placa'<>'' and exists(select from app_private.ciclos_estoque c
      where c.revenda_id=new.revenda_id and c.encerrado_em is null and c.placa=new.veiculo->>'placa') then
      raise sqlstate 'PT409' using message='Placa em estoque',detail='placa';
    end if;
    if exists(select from app_private.ciclos_estoque c
      where c.revenda_id=new.revenda_id and c.encerrado_em is null and c.chassi=new.veiculo->>'chassi') then
      raise sqlstate 'PT409' using message='Chassi em estoque',detail='chassi';
    end if;
  end if;
  if tg_op='UPDATE' and old.ordens is distinct from new.ordens then
    for o in select * from jsonb_array_elements(new.ordens) loop
      if exists(select from jsonb_array_elements(old.ordens) anterior where anterior->>'id'=o->>'id'
        and jsonb_array_length(anterior->'vistorias')<jsonb_array_length(o->'vistorias')) then
        parecer:=o->'vistorias'->-1;
        if coalesce(parecer->>'motivo','') !~ '[^[:space:]]' then
          raise sqlstate 'PT422' using message='Informe o parecer',detail='motivo';
        end if;
        if coalesce(jsonb_array_length(parecer->'fotos'),0)=0 then
          raise sqlstate 'PT422' using message='Anexe foto da vistoria',detail='fotos';
        end if;
      end if;
    end loop;
  end if;
  if tg_op='UPDATE' and new.status='Aprovada' and old.status='Em aprovação' and new.cliente is not null then
    insert into app_private.contatos(revenda_id,criado_por,pessoa,origem,veiculo,ciclo)
      select new.revenda_id,s.usuario_id,new.cliente,'Avaliação',
        concat_ws(' · ',nullif(new.veiculo->>'placa',''),new.veiculo->>'modelo'),new.ciclo
      from app_private.sessao_atual() s where s.revenda_id=new.revenda_id;
  end if;
  return new;
end;
$$;
revoke all on function app_private.conferir_preparacao() from public,anon,authenticated,service_role;
create trigger conferir_preparacao before insert or update of veiculo,laudo,status,ordens
on app_private.avaliacoes for each row execute function app_private.conferir_preparacao();
