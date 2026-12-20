-- Link only the caller's live Auth session. No role or user ID from the client.
alter table app_private.sessoes add column iniciada_em timestamptz not null default clock_timestamp();
create index sessoes_por_vinculo on app_private.sessoes(revenda_id,usuario_id);

create function app_private.fator_valido() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(auth.jwt()->>'aal'='aal2',false) or not exists (
    select from auth.mfa_factors f where f.user_id=(select auth.uid()) and f.status='verified'
  );
$$;

create or replace function app_private.sessao_atual()
returns table (usuario_id bigint, revenda_id bigint, gerencia_custos boolean)
language sql stable security definer set search_path = ''
as $$
  select u.id, v.revenda_id, v.gerencia_custos
    from app_private.usuarios u
    join app_private.sessoes s on s.usuario_id=u.id
    join auth.sessions a on a.id=s.id and a.user_id=u.auth_id
    join app_private.usuario_revenda v on v.usuario_id=s.usuario_id and v.revenda_id=s.revenda_id
    join app_private.revendas r on r.id=v.revenda_id
   where u.auth_id=(select auth.uid()) and s.id::text=(select auth.jwt()->>'session_id')
     and s.revogada_em is null and u.ativo and v.ativo and r.ativa
     and (select app_private.fator_valido());
$$;

-- The legacy cost entry must reject a missing second factor before binding a store.
alter function app_private.vincular_sessao() rename to vincular_custos_validada;
revoke all on function app_private.vincular_custos_validada() from public,anon,authenticated,service_role;
create function app_private.vincular_sessao() returns text
language plpgsql security definer set search_path=''
as $$
begin
  if not app_private.fator_valido() then raise sqlstate 'PT403' using message='Segundo fator necessário'; end if;
  return app_private.vincular_custos_validada();
end;
$$;
revoke all on function app_private.vincular_sessao() from public,anon,authenticated,service_role;
grant execute on function app_private.vincular_sessao() to authenticated;

create view app_private.unidades_conta with (security_invoker=true) as
  select usuario_id,revenda_id from app_private.usuario_revenda where ativo;
revoke all on app_private.unidades_conta from public,anon,authenticated,service_role;

create function app_private.entrar_conta() returns text
language plpgsql security definer set search_path=''
as $$
declare sid uuid; pessoa bigint; unidade bigint;
begin
  if not app_private.fator_valido() then
    raise sqlstate 'PT403' using message='Segundo fator necessário';
  end if;
  select a.id,u.id,v.revenda_id into sid,pessoa,unidade
    from auth.sessions a join app_private.usuarios u on u.auth_id=a.user_id and u.ativo
    join app_private.unidades_conta v on v.usuario_id=u.id
    join app_private.revendas r on r.id=v.revenda_id and r.ativa
    where a.user_id=(select auth.uid()) and a.id::text=(select auth.jwt()->>'session_id')
    order by v.revenda_id limit 1 for share of u,v,r;
  if not found then raise sqlstate 'PT403' using message='Vínculo necessário'; end if;
  insert into app_private.sessoes(id,usuario_id,revenda_id) values(sid,pessoa,unidade)
    on conflict(id) do nothing;
  select s.revenda_id into unidade from app_private.sessao_atual() s;
  if not found then raise sqlstate 'PT401' using message='Sessão inválida'; end if;
  return unidade::text;
end;
$$;

create function app_private.minhas_sessoes() returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare pessoa bigint;
begin
  select s.usuario_id into pessoa from app_private.sessao_atual() s;
  if not found then raise sqlstate 'PT401' using message='Sessão inválida'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id',s.id,'atual',s.id::text=(auth.jwt()->>'session_id'),'inicio',s.iniciada_em,
      'loja',s.revenda_id::text) order by s.iniciada_em desc),'[]'::jsonb)
    from app_private.sessoes s join auth.sessions a on a.id=s.id and a.user_id=auth.uid()
    join app_private.usuario_revenda v on v.usuario_id=s.usuario_id and v.revenda_id=s.revenda_id and v.ativo
    join app_private.revendas r on r.id=v.revenda_id and r.ativa
    where s.usuario_id=pessoa and s.revogada_em is null);
end;
$$;

create function app_private.encerrar_conta(p_id uuid) returns integer
language plpgsql security definer set search_path=''
as $$
declare total integer;
begin
  if not exists(select from app_private.sessao_atual()) then
    raise sqlstate 'PT401' using message='Sessão inválida';
  end if;
  if p_id is null then raise sqlstate 'PT403' using message='Confirme a senha'; end if;
  total:=app_private.revogar_sessoes(p_id);
  if total=0 then raise sqlstate 'PT404' using message='Sessão não encontrada'; end if;
  return total;
end;
$$;

-- Only the trusted authentication adapter may perform a global revocation
-- after a fresh password check. A recent access token is insufficient.
create function app_private.encerrar_todas() returns integer
language sql security definer set search_path=''
as $$ select app_private.revogar_sessoes(null) $$;
revoke all on function app_private.encerrar_todas() from public,anon,authenticated,service_role;
grant execute on function app_private.encerrar_todas() to service_role;

create function public.rp_entrar_conta() returns text
language sql security invoker set search_path='' as $$ select app_private.entrar_conta() $$;
create function public.rp_sessoes() returns jsonb
language sql stable security invoker set search_path='' as $$ select app_private.minhas_sessoes() $$;
create function public.rp_revogar(p_id uuid) returns integer
language sql security invoker set search_path='' as $$ select app_private.encerrar_conta(p_id) $$;

-- Keep the lower level helper private. Existing logout remains scoped to this session.
create or replace function public.rp_sair() returns integer
language sql security invoker set search_path=''
as $$ select app_private.encerrar_conta((auth.jwt()->>'session_id')::uuid)
      where auth.jwt()->>'session_id' is not null $$;

revoke all on function app_private.fator_valido(),app_private.revogar_sessoes(uuid),
  app_private.entrar_conta(),app_private.minhas_sessoes(),app_private.encerrar_conta(uuid),
  public.rp_entrar_conta(),public.rp_sessoes(),public.rp_revogar(uuid)
  from public,anon,authenticated,service_role;
grant execute on function app_private.entrar_conta(),app_private.minhas_sessoes(),
  app_private.encerrar_conta(uuid),public.rp_entrar_conta(),public.rp_sessoes(),public.rp_revogar(uuid)
  to authenticated;
