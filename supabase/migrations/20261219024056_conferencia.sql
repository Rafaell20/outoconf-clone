-- Staging is private and deliberately disconnected from the financial ledger.
create schema conferencia;
revoke all on schema conferencia from public, anon, authenticated, service_role;

create table conferencia.lotes (
    id uuid primary key default gen_random_uuid(),
    revenda_id bigint not null references app_private.revendas (id),
    arquivo_sha256 text not null check (arquivo_sha256 ~ '^[0-9a-f]{64}$'),
    criado_por bigint not null,
    criado_em timestamptz not null default clock_timestamp(),
    unique (revenda_id, arquivo_sha256),
    unique (revenda_id, id)
);

-- Store partial dates as short text rather than inferring a day or a year.
create function conferencia.datas_validas(datas jsonb)
returns boolean language sql immutable strict set search_path = ''
as $$
    select case when jsonb_typeof(datas) <> 'object' then false
    else not exists (
        select 1 from jsonb_each(datas) as campo(chave, valor)
        where chave not in ('competencia', 'vencimento', 'pagamento', 'emissao', 'registro', 'data')
           or jsonb_typeof(valor) <> 'string'
           or length(btrim(valor #>> '{}')) not between 1 and 80
    ) end;
$$;

create function conferencia.motivos_validos(motivos text[])
returns boolean language sql immutable strict set search_path = ''
as $$
    select cardinality(motivos) <= 32 and coalesce(array_ndims(motivos), 1) = 1
        and not exists (
            select 1 from unnest(motivos) as m(motivo)
             where motivo is null or length(btrim(motivo)) not between 1 and 200
        );
$$;

-- The original file and recorded fields stay immutable after first receipt.
create table conferencia.itens (
    id uuid primary key default gen_random_uuid(),
    revenda_id bigint not null,
    lote_id uuid not null,
    chave_origem text not null check (chave_origem ~ '^[a-zA-Z0-9_.:-]{1,160}$'),
    competencia text check (competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    categoria text check (length(btrim(categoria)) between 1 and 120),
    descricao text check (length(btrim(descricao)) between 1 and 500),
    valor_centavos bigint check (valor_centavos between -99999999999999 and 99999999999999),
    vencimento date check (isfinite(vencimento)),
    pagamento date check (isfinite(pagamento)),
    veiculo text check (length(btrim(veiculo)) between 1 and 120),
    banco text check (length(btrim(banco)) between 1 and 120),
    situacao_origem text check (length(btrim(situacao_origem)) between 1 and 120),
    datas_origem jsonb not null default '{}' check (conferencia.datas_validas(datas_origem)),
    motivos text[] not null default '{}' check (conferencia.motivos_validos(motivos)),
    pagina_origem integer check (pagina_origem >= 1),
    estado text not null default 'em_revisao'
        check (estado in ('em_revisao', 'revisado', 'ignorado')),
    criado_por bigint not null,
    criado_em timestamptz not null default clock_timestamp(),
    revisado_por bigint,
    revisado_em timestamptz,
    check ((estado = 'em_revisao') = (revisado_por is null)),
    check ((estado = 'em_revisao') = (revisado_em is null)),
    foreign key (revenda_id, lote_id) references conferencia.lotes (revenda_id, id),
    unique (revenda_id, chave_origem),
    unique (revenda_id, id)
);
create index itens_por_lote on conferencia.itens (revenda_id, lote_id);
create index itens_por_estado on conferencia.itens (revenda_id, estado, criado_em, id);

-- A new file can contain a previously reviewed item on a different page.
create table conferencia.ocorrencias (
    revenda_id bigint not null,
    lote_id uuid not null,
    item_id uuid not null,
    pagina_origem integer check (pagina_origem >= 1),
    registrada_em timestamptz not null default clock_timestamp(),
    primary key (revenda_id, lote_id, item_id),
    foreign key (revenda_id, lote_id) references conferencia.lotes (revenda_id, id),
    foreign key (revenda_id, item_id) references conferencia.itens (revenda_id, id)
);
create index ocorrencias_por_item on conferencia.ocorrencias (revenda_id, item_id);

alter table conferencia.lotes enable row level security;
alter table conferencia.itens enable row level security;
alter table conferencia.ocorrencias enable row level security;
create policy lotes_leitura on conferencia.lotes for select to authenticated
    using (revenda_id = (select s.revenda_id from app_private.sessao_atual() s where s.gerencia_custos));
create policy itens_leitura on conferencia.itens for select to authenticated
    using (revenda_id = (select s.revenda_id from app_private.sessao_atual() s where s.gerencia_custos));
create policy ocorrencias_leitura on conferencia.ocorrencias for select to authenticated
    using (revenda_id = (select s.revenda_id from app_private.sessao_atual() s where s.gerencia_custos));

-- No direct write grants. Resolve both actor and store from the verified session.
create function conferencia.abrir_lote(p_arquivo_sha256 text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
    loja bigint;
    autor bigint;
    lote uuid;
begin
    select s.revenda_id, s.usuario_id into loja, autor
      from app_private.sessao_atual() s where s.gerencia_custos;
    if not found then
        raise exception 'Missing review access' using errcode = '42501';
    end if;

    insert into conferencia.lotes (revenda_id, arquivo_sha256, criado_por)
    values (loja, lower(p_arquivo_sha256), autor)
    on conflict (revenda_id, arquivo_sha256) do nothing returning id into lote;
    if lote is null then
        select l.id into strict lote from conferencia.lotes l
         where l.revenda_id = loja and l.arquivo_sha256 = lower(p_arquivo_sha256);
    end if;
    return lote;
end;
$$;

create function conferencia.registrar_item(
    p_lote uuid,
    p_chave text,
    p_competencia text default null,
    p_categoria text default null,
    p_descricao text default null,
    p_valor_centavos bigint default null,
    p_vencimento date default null,
    p_pagamento date default null,
    p_veiculo text default null,
    p_motivos text[] default '{}',
    p_pagina_origem integer default null,
    p_banco text default null,
    p_situacao_origem text default null,
    p_datas_origem jsonb default '{}'
) returns uuid language plpgsql security definer set search_path = ''
as $$
declare
    loja bigint;
    autor bigint;
    item uuid;
begin
    select s.revenda_id, s.usuario_id into loja, autor
      from app_private.sessao_atual() s
      join conferencia.lotes l on l.revenda_id = s.revenda_id
     where s.gerencia_custos and l.id = p_lote;
    if not found then
        raise exception 'Missing review access' using errcode = '42501';
    end if;

    insert into conferencia.itens (
        revenda_id, lote_id, chave_origem, competencia, categoria, descricao, valor_centavos,
        vencimento, pagamento, veiculo, motivos, pagina_origem, banco, situacao_origem,
        datas_origem, criado_por
    ) values (
        loja, p_lote, p_chave, p_competencia, p_categoria, p_descricao, p_valor_centavos,
        p_vencimento, p_pagamento, p_veiculo, p_motivos, p_pagina_origem, p_banco,
        p_situacao_origem, p_datas_origem, autor
    ) on conflict (revenda_id, chave_origem) do nothing returning id into item;

    if item is null then
        -- The same source must not silently replace or amend a previous decision.
        select i.id into item from conferencia.itens i
         where i.revenda_id = loja and i.chave_origem = p_chave
           and row(i.competencia, i.categoria, i.descricao, i.valor_centavos, i.vencimento,
                   i.pagamento, i.veiculo, i.banco, i.situacao_origem, i.datas_origem)
               is not distinct from
               row(p_competencia, p_categoria, p_descricao, p_valor_centavos, p_vencimento,
                   p_pagamento, p_veiculo, p_banco, p_situacao_origem, p_datas_origem);
        if item is null then
            raise exception 'Conflicting source data' using errcode = '22023';
        end if;
    end if;

    insert into conferencia.ocorrencias (revenda_id, lote_id, item_id, pagina_origem)
    values (loja, p_lote, item, p_pagina_origem)
    on conflict (revenda_id, lote_id, item_id) do nothing;
    return item;
end;
$$;

create function conferencia.revisar_item(p_item uuid, p_estado text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
    loja bigint;
    autor bigint;
begin
    select s.revenda_id, s.usuario_id into loja, autor
      from app_private.sessao_atual() s where s.gerencia_custos;
    if not found then
        raise exception 'Missing review access' using errcode = '42501';
    end if;
    if p_estado is null or p_estado not in ('revisado', 'ignorado') then
        raise exception 'Unsupported review decision' using errcode = '22023';
    end if;

    update conferencia.itens
       set estado = p_estado, revisado_por = autor, revisado_em = clock_timestamp()
     where revenda_id = loja and id = p_item and estado = 'em_revisao';
    return found;
end;
$$;

revoke all on all tables in schema conferencia from public, anon, authenticated, service_role;
revoke all on all functions in schema conferencia from public, anon, authenticated, service_role;
grant usage on schema conferencia to authenticated;
grant select on conferencia.lotes, conferencia.itens, conferencia.ocorrencias to authenticated;
grant execute on function conferencia.abrir_lote(text),
    conferencia.registrar_item(uuid, text, text, text, text, bigint, date, date, text, text[], integer, text, text, jsonb),
    conferencia.revisar_item(uuid, text) to authenticated;
