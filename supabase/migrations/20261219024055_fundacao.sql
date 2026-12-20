-- Operational tables and routines belong outside Data API exposed schemas.
create schema app_private;
revoke all on schema app_private from public, anon, authenticated, service_role;

create table app_private.revendas (
    id bigint generated always as identity primary key,
    ativa boolean not null default true
);

create table app_private.usuarios (
    id bigint generated always as identity primary key,
    auth_id uuid not null unique references auth.users (id) on delete cascade,
    ativo boolean not null default true
);

create table app_private.usuario_revenda (
    revenda_id bigint not null references app_private.revendas (id),
    usuario_id bigint not null references app_private.usuarios (id) on delete cascade,
    ativo boolean not null default true,
    gerencia_custos boolean not null default false,
    primary key (revenda_id, usuario_id)
);
create index usuario_revenda_por_usuario on app_private.usuario_revenda (usuario_id);

-- A trusted server binds a verified Auth session to one active membership.
create table app_private.sessoes (
    id uuid primary key,
    usuario_id bigint not null,
    revenda_id bigint not null,
    revogada_em timestamptz,
    foreign key (revenda_id, usuario_id)
        references app_private.usuario_revenda (revenda_id, usuario_id) on delete cascade
);
create index sessoes_por_usuario on app_private.sessoes (usuario_id, revenda_id);

create table app_private.custos (
    id uuid primary key default gen_random_uuid(),
    revenda_id bigint not null references app_private.revendas (id),
    valor numeric(14,2) not null check (valor > 0 and valor <> 'NaN'::numeric)
);
create index custos_por_revenda on app_private.custos (revenda_id);

alter table app_private.revendas enable row level security;
alter table app_private.usuarios enable row level security;
alter table app_private.usuario_revenda enable row level security;
alter table app_private.sessoes enable row level security;
alter table app_private.custos enable row level security;

-- Read-only lookup: the caller gets no direct grants on sessions or memberships.
create function app_private.sessao_atual()
returns table (usuario_id bigint, revenda_id bigint, gerencia_custos boolean)
language sql stable security definer set search_path = ''
as $$
    select u.id, v.revenda_id, v.gerencia_custos
    from app_private.usuarios u
    join app_private.sessoes s on s.usuario_id = u.id
    join auth.sessions a on a.id = s.id and a.user_id = u.auth_id
    join app_private.usuario_revenda v
      on v.usuario_id = s.usuario_id and v.revenda_id = s.revenda_id
    join app_private.revendas r on r.id = v.revenda_id
    where u.auth_id = (select auth.uid())
      and s.id::text = (select auth.jwt() ->> 'session_id')
      and s.revogada_em is null and u.ativo and v.ativo and r.ativa;
$$;

-- A NULL argument explicitly revokes all sessions of the current identity.
create function app_private.revogar_sessoes(p_sessao uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
    alteradas integer;
begin
    update app_private.sessoes s
       set revogada_em = clock_timestamp()
     where s.usuario_id = (select a.usuario_id from app_private.sessao_atual() a)
       and s.revogada_em is null
       and (p_sessao is null or s.id = p_sessao);
    get diagnostics alteradas = row_count;
    return alteradas;
end;
$$;

create policy custos_gestao on app_private.custos
for all to authenticated
using (revenda_id = (select a.revenda_id from app_private.sessao_atual() a where a.gerencia_custos))
with check (revenda_id = (select a.revenda_id from app_private.sessao_atual() a where a.gerencia_custos));

-- A delivery UUID stays stable across retries. A lease UUID never does.
create table app_private.entregas (
    id uuid primary key default gen_random_uuid(),
    revenda_id bigint not null references app_private.revendas (id),
    evento_id uuid not null,
    destino text not null check (destino ~ '^[a-z0-9][a-z0-9_.-]{0,95}$'),
    dados jsonb not null check (jsonb_typeof(dados) = 'object'),
    criada_em timestamptz not null default clock_timestamp(),
    disponivel_em timestamptz not null default clock_timestamp(),
    tentativas integer not null default 0 check (tentativas >= 0),
    reserva uuid,
    confirmada_em timestamptz,
    check (confirmada_em is null or reserva is null),
    unique (revenda_id, evento_id, destino),
    unique (revenda_id, id)
);
create index entregas_disponiveis on app_private.entregas (revenda_id, disponivel_em, id)
    where confirmada_em is null;

create table app_private.tentativas (
    revenda_id bigint not null,
    entrega_id uuid not null,
    numero integer not null check (numero > 0),
    iniciada_em timestamptz not null default clock_timestamp(),
    encerrada_em timestamptz,
    resultado text not null default 'reservada'
        check (resultado in ('reservada', 'expirada', 'falha', 'confirmada')),
    check ((resultado = 'reservada') = (encerrada_em is null)),
    primary key (revenda_id, entrega_id, numero),
    foreign key (revenda_id, entrega_id) references app_private.entregas (revenda_id, id)
);

alter table app_private.entregas enable row level security;
alter table app_private.tentativas enable row level security;

-- The server is the only producer. Enqueue alongside the business transaction.
create function app_private.enfileirar(
    p_revenda bigint, p_evento uuid, p_destino text, p_dados jsonb
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    entrega uuid;
begin
    if not exists (select 1 from app_private.revendas r where r.id = p_revenda and r.ativa) then
        raise exception 'Inactive delivery scope' using errcode = '22023';
    end if;

    insert into app_private.entregas (revenda_id, evento_id, destino, dados)
    values (p_revenda, p_evento, p_destino, p_dados)
    on conflict (revenda_id, evento_id, destino) do nothing
    returning id into entrega;

    if entrega is null then
        select e.id into entrega from app_private.entregas e
         where e.revenda_id = p_revenda and e.evento_id = p_evento
           and e.destino = p_destino and e.dados = p_dados;
        if entrega is null then
            raise exception 'Conflicting delivery data' using errcode = '22023';
        end if;
    end if;
    return entrega;
end;
$$;

-- Commit the reservation before I/O. Reconcile with the partner on every retry.
create function app_private.reservar(p_revenda bigint, p_limite integer)
returns table (
    entrega_id uuid, revenda_id bigint, evento_id uuid, destino text, dados jsonb,
    reserva uuid, tentativa integer, reconciliar boolean
)
language plpgsql security definer set search_path = ''
as $$
declare
    linha app_private.entregas%rowtype;
begin
    if p_limite is null or p_limite not between 1 and 100 then
        raise exception 'Invalid batch size' using errcode = '22023';
    end if;

    for linha in
        select e.* from app_private.entregas e
        join app_private.revendas r on r.id = e.revenda_id and r.ativa
        where e.revenda_id = p_revenda and e.confirmada_em is null
          and e.disponivel_em <= statement_timestamp()
        order by e.disponivel_em, e.id
        limit p_limite for update of e skip locked
    loop
        if linha.reserva is not null then
            update app_private.tentativas t
               set resultado = 'expirada', encerrada_em = clock_timestamp()
             where t.revenda_id = p_revenda and t.entrega_id = linha.id
               and t.numero = linha.tentativas;
        end if;

        -- Exhausted leases also need manual review, even if no worker reported failure.
        if linha.tentativas >= 5 then
            update app_private.entregas e
               set disponivel_em = 'infinity', reserva = null
             where e.revenda_id = p_revenda and e.id = linha.id;
            continue;
        end if;

        update app_private.entregas e
           set reserva = gen_random_uuid(), tentativas = e.tentativas + 1,
               disponivel_em = clock_timestamp() + interval '90 seconds'
         where e.revenda_id = p_revenda and e.id = linha.id
         returning e.* into linha;

        insert into app_private.tentativas (revenda_id, entrega_id, numero)
        values (p_revenda, linha.id, linha.tentativas);

        return query select linha.id, linha.revenda_id, linha.evento_id, linha.destino,
            linha.dados, linha.reserva, linha.tentativas, linha.tentativas > 1;
    end loop;
end;
$$;

create function app_private.finalizar(
    p_revenda bigint, p_entrega uuid, p_reserva uuid, p_aceita boolean
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
    numero_atual integer;
    agora timestamptz;
begin
    if p_aceita is null then
        raise exception 'Missing delivery result' using errcode = '22023';
    end if;

    select e.tentativas into numero_atual
      from app_private.entregas e
     where e.revenda_id = p_revenda and e.id = p_entrega
       and e.reserva = p_reserva and e.confirmada_em is null
     for update;
    if not found then
        return false;
    end if;

    agora := clock_timestamp();
    update app_private.entregas e
       set reserva = null,
           confirmada_em = case when p_aceita then agora end,
           disponivel_em = case
               when p_aceita or numero_atual >= 5 then 'infinity'::timestamptz
               else agora + make_interval(mins => (array[1, 5, 15, 60])[numero_atual])
           end
     where e.revenda_id = p_revenda and e.id = p_entrega and e.disponivel_em > agora;
    if not found then
        return false;
    end if;

    update app_private.tentativas t
       set resultado = case when p_aceita then 'confirmada' else 'falha' end,
           encerrada_em = agora
     where t.revenda_id = p_revenda and t.entrega_id = p_entrega and t.numero = numero_atual;
    return true;
end;
$$;

-- Remove inherited defaults before granting access to this private schema.
revoke all on all tables in schema app_private from public, anon, authenticated, service_role;
revoke all on all sequences in schema app_private from public, anon, authenticated, service_role;
revoke all on all functions in schema app_private from public, anon, authenticated, service_role;
grant usage on schema app_private to authenticated, service_role;
grant execute on function app_private.sessao_atual(),
    app_private.revogar_sessoes(uuid) to authenticated;
grant select, insert (revenda_id, valor), update (valor), delete
    on app_private.custos to authenticated;
grant execute on function app_private.enfileirar(bigint, uuid, text, jsonb),
    app_private.reservar(bigint, integer),
    app_private.finalizar(bigint, uuid, uuid, boolean) to service_role;
