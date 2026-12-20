-- A adesão é opcional por revenda. Só uma reserva administrativa pode criar
-- gestor. A equipe pode autorizar vendedores, dentro da cota vigente.
alter table app_private.revendas add column cadastro_equipe boolean not null default false
  check (not cadastro_equipe or producao_restrita);
alter table app_private.usuario_revenda add column acesso_equipe boolean not null default false
  check (not acesso_equipe or (not gerencia_custos and acesso_producao is null));

create table app_private.gestores_iniciais (
  revenda_id bigint not null references app_private.revendas(id),
  acesso_producao smallint not null check (acesso_producao in (1,2)),
  nome text not null check (length(btrim(nome)) between 1 and 100),
  email text not null check (email=lower(btrim(email)) and length(email) between 3 and 254),
  usuario_id bigint,
  primary key(revenda_id,acesso_producao),
  unique(revenda_id,email),
  unique(revenda_id,usuario_id),
  foreign key(revenda_id,usuario_id) references app_private.usuario_revenda(revenda_id,usuario_id)
);
alter table app_private.gestores_iniciais enable row level security;
revoke all on app_private.gestores_iniciais from public,anon,authenticated,service_role;

-- Conta confirmada no provedor, sem autoconfirmação. Usada tanto no primeiro
-- vínculo como na revalidação de sessões das lojas que optaram por adesão.
create function app_private.email_confirmado(p_auth uuid) returns text
language plpgsql stable security invoker set search_path='' as $$
begin
  return (select lower(btrim(a.email)) from auth.users a where a.id=p_auth
    and a.deleted_at is null and a.is_anonymous is false
    and (a.banned_until is null or a.banned_until<=now())
    and a.email_confirmed_at<=now() and a.confirmation_sent_at<=a.email_confirmed_at);
end;
$$;
revoke all on function app_private.email_confirmado(uuid) from public,anon,authenticated,service_role;

create or replace view app_private.unidades_conta with (security_invoker=true) as
  select v.usuario_id,v.revenda_id from app_private.usuario_revenda v
    join app_private.equipe e using(usuario_id,revenda_id)
    join app_private.revendas r on r.id=v.revenda_id
    join app_private.usuarios u on u.id=v.usuario_id
    where v.ativo and r.ativa and r.nome_conta is not null
      and case when r.cadastro_equipe then
        app_private.email_confirmado(u.auth_id)=e.email and (
          e.perfil='Vendedor' or exists(select from app_private.gestores_iniciais g
            where g.revenda_id=v.revenda_id and g.usuario_id=v.usuario_id
              and g.acesso_producao=v.acesso_producao and g.email=e.email))
        else true end
      and (not r.producao_restrita
        or (e.perfil='Revenda' and v.gerencia_custos and v.acesso_producao is not null)
        or (r.cadastro_equipe and e.perfil='Vendedor' and v.acesso_equipe and not v.gerencia_custos));

-- Somente a identidade de uma sessão Auth viva é aceita. O e-mail, o perfil e
-- a unidade nunca vêm de metadados editáveis do JWT nem do corpo da requisição.
create function app_private.entrar_com_cadastro() returns text
language plpgsql security definer set search_path='' as $$
declare
  identidade uuid;
  endereco text;
  unidade bigint;
  usuario bigint;
  gestor app_private.gestores_iniciais%rowtype;
  convite uuid;
begin
  if not exists(select from app_private.revendas where cadastro_equipe and ativa) then
    return app_private.entrar_conta();
  end if;
  if not app_private.fator_valido() then raise sqlstate 'PT403' using message='Segundo fator necessário'; end if;
  select a.id,app_private.email_confirmado(a.id) into identidade,endereco
    from auth.users a join auth.sessions s on s.user_id=a.id
    where a.id=(select auth.uid()) and s.id::text=(select auth.jwt()->>'session_id')
    for share of a;
  if not found or nullif(endereco,'') is null then
    -- Lojas sem adesão mantêm o contrato de ingresso anterior.
    return app_private.entrar_conta();
  end if;

  -- Serializa a primeira entrada com outro login, criação ou cancelamento.
  -- Releitura sob bloqueio impede usar convite retirado no intervalo.
  for unidade in
    select r.id from app_private.revendas r where r.ativa and r.cadastro_equipe and (
      exists (select from app_private.gestores_iniciais g where g.revenda_id=r.id
        and g.email=endereco and g.usuario_id is null)
      or exists (select from app_private.equipe e where e.revenda_id=r.id
        and e.email=endereco and e.perfil='Vendedor' and e.usuario_id is null))
      order by r.id for update of r
  loop
    select * into gestor from app_private.gestores_iniciais g
      where g.revenda_id=unidade and g.email=endereco and g.usuario_id is null for update;
    select e.id into convite from app_private.equipe e where e.revenda_id=unidade
      and e.email=endereco and e.perfil='Vendedor' and e.usuario_id is null for update;
    if gestor.acesso_producao is null and convite is null then continue; end if;
    if gestor.acesso_producao is not null and convite is not null then
      raise sqlstate 'PT409' using message='Autorizações divergentes';
    end if;

    insert into app_private.usuarios(auth_id) values(identidade) on conflict(auth_id) do nothing;
    select u.id into usuario from app_private.usuarios u where u.auth_id=identidade and u.ativo for share;
    if not found or exists(select from app_private.usuario_revenda v
        where v.revenda_id=unidade and v.usuario_id=usuario) then
      raise sqlstate 'PT403' using message='Vínculo indisponível';
    end if;
    insert into app_private.usuario_revenda(revenda_id,usuario_id,gerencia_custos,acesso_producao,acesso_equipe)
      values(unidade,usuario,gestor.acesso_producao is not null,gestor.acesso_producao,convite is not null);
    if gestor.acesso_producao is not null then
      insert into app_private.equipe(revenda_id,usuario_id,nome,email,perfil)
        values(unidade,usuario,gestor.nome,endereco,'Revenda');
      update app_private.gestores_iniciais set usuario_id=usuario
        where revenda_id=unidade and acesso_producao=gestor.acesso_producao;
    else
      update app_private.equipe set usuario_id=usuario where revenda_id=unidade and id=convite;
    end if;
  end loop;
  return app_private.entrar_conta();
end;
$$;

create function app_private.conta_com_cadastro(p_acao text,p_dados jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  unidade bigint;
  autor bigint;
  restrita boolean;
  cadastro boolean;
  resultado jsonb;
  operacao text:=p_acao;
begin
  if p_acao in ('convidar','cancelarConvite') then
    select s.revenda_id,s.usuario_id,r.producao_restrita,r.cadastro_equipe
      into unidade,autor,restrita,cadastro from app_private.sessao_atual() s
      join app_private.revendas r on r.id=s.revenda_id for update of r;
    if not found then raise sqlstate 'PT401' using message='Sessão inválida'; end if;
    if (p_dados->'loja') is distinct from to_jsonb(unidade::text) then
      raise sqlstate 'PT404' using message='Unidade ausente';
    end if;
    if (not cadastro and (restrita or p_acao='cancelarConvite')) or not exists (
      select from app_private.equipe e where e.usuario_id=autor and e.revenda_id=unidade and e.perfil='Revenda'
    ) then raise sqlstate 'PT403' using message='Gestão de equipe restrita'; end if;
    if p_acao='cancelarConvite' then
      delete from app_private.equipe e where e.revenda_id=unidade and e.id::text=p_dados->>'id'
        and e.perfil='Vendedor' and e.usuario_id is null;
      if not found then
        if exists(select from app_private.equipe e where e.revenda_id=unidade and e.id::text=p_dados->>'id') then
          raise sqlstate 'PT409' using message='Acesso já ativado';
        end if;
        raise sqlstate 'PT404' using message='Convite ausente';
      end if;
      operacao:='painel';
    elsif exists(select from app_private.gestores_iniciais g
        where g.revenda_id=unidade and g.email=lower(btrim(p_dados->>'email'))) then
      raise sqlstate 'PT409' using message='Endereço reservado';
    end if;
  end if;

  -- O contrato de conta revalida sessão e unidade dentro da mesma transação.
  resultado:=app_private.operar_conta(operacao,p_dados);
  select r.producao_restrita,r.cadastro_equipe into restrita,cadastro
    from app_private.sessao_atual() s join app_private.revendas r on r.id=s.revenda_id;
  if not found then raise sqlstate 'PT401' using message='Sessão inválida'; end if;
  if restrita then resultado:=resultado || '{"producaoRestrita":true}'::jsonb; end if;
  if cadastro then resultado:=resultado || '{"cadastroEquipe":true}'::jsonb; end if;
  return resultado;
end;
$$;
revoke all on function app_private.entrar_com_cadastro(),app_private.conta_com_cadastro(text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function app_private.entrar_com_cadastro(),app_private.conta_com_cadastro(text,jsonb) to authenticated;

create or replace function public.rp_entrar_conta() returns text
language sql security invoker set search_path='' as $$ select app_private.entrar_com_cadastro() $$;
create or replace function public.rp_conta(p_acao text,p_dados jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select app_private.conta_com_cadastro(p_acao,p_dados) $$;
revoke execute on function app_private.entrar_conta(),app_private.operar_conta(text,jsonb) from authenticated;
