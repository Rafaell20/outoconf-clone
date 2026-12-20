-- F0 only. The earlier fixture table must be empty. Existing rows stop this
-- migration instead of receiving invented dates, categories or authors.
alter table app_private.custos
  add column chave uuid not null,
  add column descricao text not null check (length(btrim(descricao)) between 1 and 100),
  add column categoria text not null check (categoria in ('operacional','pessoal','sistemas',
    'marketing','combustivel','regularizacao','preparacao','garantia','lavagem','transporte','avulsas')),
  add column competencia text not null check (competencia ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  add column vencimento date not null check (vencimento between date '2000-01-01' and date '2099-12-31'),
  add column pagamento date check (pagamento between date '2000-01-01' and date '2099-12-31'),
  add column veiculo text not null check (length(veiculo) <= 40),
  add column criado_por bigint not null,
  add column criado_em timestamptz not null default clock_timestamp(),
  add column pago_por bigint,
  add column pago_em timestamptz,
  add constraint custo_autoria check ((pagamento is null) = (pago_por is null) and (pagamento is null) = (pago_em is null)),
  add constraint custo_veiculo check (categoria not in ('regularizacao','preparacao','garantia') or btrim(veiculo) <> ''),
  add constraint custo_limite check (valor <= 999999999.99),
  add constraint custo_chave unique (revenda_id,chave);
create index custos_recente on app_private.custos(revenda_id,criado_em desc,id);
revoke all on app_private.custos from authenticated;
revoke insert (revenda_id,valor), update (valor) on app_private.custos from authenticated;
grant select, insert (revenda_id,chave,descricao,categoria,valor,competencia,vencimento,veiculo,criado_por),
  update (pagamento,pago_por,pago_em) on app_private.custos to authenticated;
create policy custos_autor on app_private.custos as restrictive for insert to authenticated
  with check (criado_por = (select usuario_id from app_private.sessao_atual()));
create policy custos_baixa on app_private.custos as restrictive for update to authenticated
  using (pagamento is null)
  with check (pagamento is not null and pago_por = (select usuario_id from app_private.sessao_atual()));

-- The only new privileged operation binds the caller's own live Auth session.
-- Never trust a profile, store ID, or session ID supplied as RPC arguments.
create function app_private.vincular_sessao() returns text
language plpgsql security definer set search_path = ''
as $$
declare
  sessao uuid;
  usuario bigint;
  loja bigint;
begin
  select a.id,u.id,min(v.revenda_id) into sessao,usuario,loja
    from auth.sessions a
    join app_private.usuarios u on u.auth_id=a.user_id and u.ativo
    join app_private.usuario_revenda v on v.usuario_id=u.id and v.ativo
    join app_private.revendas r on r.id=v.revenda_id and r.ativa
   where a.user_id=(select auth.uid()) and a.id::text=(select auth.jwt()->>'session_id')
   group by a.id,u.id
  having count(*)=1 and bool_and(v.gerencia_custos);
  if loja is null then raise sqlstate 'PT403' using message='Acesso negado'; end if;
  insert into app_private.sessoes(id,usuario_id,revenda_id) values (sessao,usuario,loja)
    on conflict (id) do nothing;
  if not exists(select from app_private.sessoes s where s.id=sessao and s.usuario_id=usuario
               and s.revenda_id=loja and s.revogada_em is null) then
    raise sqlstate 'PT403' using message='Sessão indisponível';
  end if;
  return loja::text;
end;
$$;

create function public.rp_abrir_sessao() returns text
language sql security invoker set search_path = ''
as $$ select app_private.vincular_sessao(); $$;

create function public.rp_sair() returns integer
language sql security invoker set search_path = ''
as $$ select app_private.revogar_sessoes((auth.jwt()->>'session_id')::uuid)
      where (auth.jwt()->>'session_id') is not null; $$;

create function app_private.gestor_atual(out loja bigint,out usuario bigint)
language plpgsql stable security invoker set search_path = ''
as $$
declare permitido boolean;
begin
  select s.revenda_id,s.usuario_id,s.gerencia_custos into loja,usuario,permitido
    from app_private.sessao_atual() s;
  if loja is null then raise sqlstate 'PT401' using message='Sessão inválida'; end if;
  if not permitido then raise sqlstate 'PT403' using message='Acesso negado'; end if;
end;
$$;

create function app_private.item_painel(c app_private.custos) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object('id',c.id,'descricao',c.descricao,'categoria',c.categoria,
    'valor',(c.valor*100)::bigint,'competencia',c.competencia,'veiculo',c.veiculo,
    'vencimento',c.vencimento,'pagamento',c.pagamento);
$$;

create function public.rp_custos() returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare escopo record;
begin
  select * into escopo from app_private.gestor_atual();
  return jsonb_build_object('loja',escopo.loja::text,'itens',coalesce((
    select jsonb_agg(app_private.item_painel(c) order by c.criado_em desc,c.id)
      from app_private.custos c where c.revenda_id=escopo.loja
  ),'[]'::jsonb));
end;
$$;

create function public.rp_cadastrar_custo(p_chave uuid,p_descricao text,p_categoria text,
    p_valor bigint,p_competencia text,p_vencimento date,p_veiculo text) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  escopo record;
  item app_private.custos%rowtype;
  criado boolean;
begin
  select * into escopo from app_private.gestor_atual();
  -- Serialize the count and idempotency check per store, including empty stores.
  perform pg_advisory_xact_lock(escopo.loja);
  select * into item from app_private.custos where revenda_id=escopo.loja and chave=p_chave;
  criado := not found;
  if criado then
    if (select count(*) from app_private.custos where revenda_id=escopo.loja)>=1000 then
      raise sqlstate 'PT409' using message='Limite de homologação atingido';
    end if;
    insert into app_private.custos(revenda_id,chave,descricao,categoria,valor,competencia,vencimento,veiculo,criado_por)
      values (escopo.loja,p_chave,btrim(p_descricao),p_categoria,p_valor/100.0,p_competencia,
              p_vencimento,btrim(p_veiculo),escopo.usuario) returning * into item;
  elsif (item.descricao,item.categoria,item.valor,item.competencia,item.vencimento,item.veiculo)
      is distinct from (btrim(p_descricao),p_categoria,p_valor/100.0,p_competencia,p_vencimento,btrim(p_veiculo)) then
    raise sqlstate 'PT409' using message='Chave em uso';
  end if;
  return jsonb_build_object('criado',criado,'item',app_private.item_painel(item));
exception when check_violation or not_null_violation or numeric_value_out_of_range then
  raise sqlstate 'PT422' using message='Custo inválido';
end;
$$;

create function public.rp_pagar_custo(p_id uuid,p_pagamento date) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  escopo record;
  item app_private.custos%rowtype;
begin
  select * into escopo from app_private.gestor_atual();
  if p_pagamento is null or p_pagamento not between date '2000-01-01' and date '2099-12-31' then
    raise sqlstate 'PT422' using message='Data inválida';
  end if;
  update app_private.custos set pagamento=p_pagamento,pago_por=escopo.usuario,pago_em=clock_timestamp()
   where revenda_id=escopo.loja and id=p_id and pagamento is null
   returning * into item;
  if not found then
    select * into item from app_private.custos where revenda_id=escopo.loja and id=p_id;
    if not found then raise sqlstate 'PT404' using message='Custo ausente'; end if;
    if item.pagamento is distinct from p_pagamento then
      raise sqlstate 'PT409' using message='Pagamento já registrado';
    end if;
  end if;
  return app_private.item_painel(item);
end;
$$;

revoke all on function app_private.vincular_sessao(),app_private.gestor_atual(),
  app_private.item_painel(app_private.custos),public.rp_abrir_sessao(),public.rp_sair(),public.rp_custos(),
  public.rp_cadastrar_custo(uuid,text,text,bigint,text,date,text),public.rp_pagar_custo(uuid,date)
  from public,anon,authenticated,service_role;
grant execute on function app_private.vincular_sessao(),app_private.gestor_atual(),
  app_private.item_painel(app_private.custos),public.rp_abrir_sessao(),public.rp_sair(),public.rp_custos(),
  public.rp_cadastrar_custo(uuid,text,text,bigint,text,date,text),public.rp_pagar_custo(uuid,date)
  to authenticated;
