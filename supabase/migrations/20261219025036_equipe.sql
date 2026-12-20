-- F1-H02. Provisionamento de gestão e cotas fica fora da API de revendas.
alter table app_private.revendas add column cota_vendedores integer not null default 0
  check (cota_vendedores >= 0);

create function app_private.catalogo_conta() returns text[]
language sql immutable security invoker set search_path = ''
as $$
  select array['viewValorCompra','viewLucroVeiculo','viewResumoFinanceiroVeiculo',
               'exportarListaVeiculos','viewCustosVeiculo','viewLeadsOutrosResponsaveis',
               'accessConversaOutrosResponsaveis']::text[];
$$;

-- Convites ainda não têm identidade e não concedem acesso. O estado dos
-- membros continua sendo determinado pelo vínculo da fundação.
create table app_private.equipe (
  id uuid primary key default gen_random_uuid(),
  revenda_id bigint not null references app_private.revendas(id),
  usuario_id bigint,
  nome text not null check (length(btrim(nome)) between 1 and 100),
  email text not null check (email=lower(btrim(email)) and length(email) between 3 and 254),
  perfil text not null check (perfil in ('Revenda','Vendedor')),
  permissoes text[] not null default '{}' check (permissoes <@ app_private.catalogo_conta()),
  criado_em timestamptz not null default clock_timestamp(),
  check (usuario_id is not null or perfil='Vendedor'),
  unique (revenda_id,id),
  unique (revenda_id,usuario_id),
  unique (revenda_id,email),
  foreign key (revenda_id,usuario_id) references app_private.usuario_revenda(revenda_id,usuario_id)
);
create index equipe_por_usuario on app_private.equipe(usuario_id,revenda_id);

-- Registro de controle para a autorização do preço. O estoque completo é da F3.
create table app_private.veiculo_conta (
  revenda_id bigint primary key references app_private.revendas(id),
  modelo text not null check (length(btrim(modelo)) between 1 and 160),
  compra_centavos bigint not null check (compra_centavos between 0 and 99999999999999)
);

create table app_private.carteira (
  revenda_id bigint not null,
  id uuid not null default gen_random_uuid(),
  tipo text not null check (tipo in ('lead','agendamento','negociacao')),
  responsavel uuid not null,
  primary key (revenda_id,id),
  foreign key (revenda_id,responsavel) references app_private.equipe(revenda_id,id)
);
create index carteira_responsavel on app_private.carteira(revenda_id,responsavel);

create table app_private.historico_carteira (
  id uuid primary key default gen_random_uuid(),
  revenda_id bigint not null,
  item_id uuid not null,
  anterior uuid not null,
  novo uuid not null check (novo<>anterior),
  autor bigint not null,
  alterado_em timestamptz not null default clock_timestamp(),
  foreign key (revenda_id,item_id) references app_private.carteira(revenda_id,id),
  foreign key (revenda_id,anterior) references app_private.equipe(revenda_id,id),
  foreign key (revenda_id,novo) references app_private.equipe(revenda_id,id),
  foreign key (revenda_id,autor) references app_private.usuario_revenda(revenda_id,usuario_id)
);
create index historico_carteira_item on app_private.historico_carteira(revenda_id,item_id);
create index historico_carteira_anterior on app_private.historico_carteira(revenda_id,anterior);
create index historico_carteira_novo on app_private.historico_carteira(revenda_id,novo);
create index historico_carteira_autor on app_private.historico_carteira(revenda_id,autor);

-- RLS sem política permissiva. Leitura e gravação exclusivamente pelo contrato de conta.
alter table app_private.equipe enable row level security;
alter table app_private.veiculo_conta enable row level security;
alter table app_private.carteira enable row level security;
alter table app_private.historico_carteira enable row level security;
revoke all on app_private.equipe,app_private.veiculo_conta,app_private.carteira,
  app_private.historico_carteira from public,anon,authenticated,service_role;

-- Operação interna da transação de conta. A função chamadora valida e bloqueia
-- a loja e a sessão antes de calcular a cota ou alterar permissões.
create function app_private.gerir_equipe(p_loja bigint,p_autor bigint,p_acao text,p_dados jsonb)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  alvo app_private.equipe%rowtype;
  substituto uuid;
  ativo boolean;
  nome_novo text;
  email_novo text;
  chaves text[];
  limite integer;
  ocupadas bigint;
begin
  if not exists (
    select from app_private.equipe e join app_private.sessao_atual() s
      on s.revenda_id=e.revenda_id and s.usuario_id=e.usuario_id
      where e.revenda_id=p_loja and e.usuario_id=p_autor and e.perfil='Revenda'
  ) then raise sqlstate 'PT403' using message='Gestão de equipe restrita'; end if;

  if p_acao='convidar' then
    nome_novo:=btrim(p_dados->>'nome');
    email_novo:=lower(btrim(p_dados->>'email'));
    if jsonb_typeof(p_dados->'nome') is distinct from 'string' or length(nome_novo) not between 1 and 100
      or nome_novo ~ '[[:cntrl:]]' then
      raise sqlstate 'PT422' using message='Nome inválido',detail='nome';
    end if;
    if jsonb_typeof(p_dados->'email') is distinct from 'string' or length(email_novo)>254
      or email_novo ~ '[[:cntrl:]]' or email_novo !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
      raise sqlstate 'PT422' using message='E-mail inválido',detail='email';
    end if;
    if p_dados->>'perfil' is distinct from 'Vendedor' then
      raise sqlstate 'PT422' using message='Perfil inválido',detail='perfil';
    end if;
  else
    select * into alvo from app_private.equipe e where e.revenda_id=p_loja and e.id::text=p_dados->>'id';
    if not found then raise sqlstate 'PT404' using message='Membro não encontrado'; end if;
    if alvo.perfil<>'Vendedor' then raise sqlstate 'PT403' using message='Perfil protegido'; end if;
    if p_acao='permissoes' then
      if jsonb_typeof(p_dados->'permissoes') is distinct from 'array' then
        raise sqlstate 'PT422' using message='Informe a lista de permissões',detail='permissoes';
      end if;
      select array(select jsonb_array_elements_text(p_dados->'permissoes')) into chaves;
      if not (chaves <@ app_private.catalogo_conta()) or
         cardinality(chaves)<>(select count(distinct x) from unnest(chaves) x) then
        raise sqlstate 'PT422' using message='Permissão desconhecida ou repetida',detail='permissoes';
      end if;
      update app_private.equipe set permissoes=chaves where revenda_id=p_loja and id=alvo.id;
      return;
    end if;
    if alvo.usuario_id is null then raise sqlstate 'PT409' using message='Convite pendente'; end if;
    select v.ativo into ativo from app_private.usuario_revenda v
      where v.revenda_id=p_loja and v.usuario_id=alvo.usuario_id for update;
    if (p_acao='suspender' and not ativo) or (p_acao='reativar' and ativo) then
      raise sqlstate 'PT409' using message='Estado já aplicado';
    end if;
  end if;

  if p_acao in ('convidar','reativar') then
    select r.cota_vendedores into limite from app_private.revendas r where r.id=p_loja;
    select count(*) into ocupadas from app_private.equipe e
      left join app_private.usuario_revenda v on v.revenda_id=e.revenda_id and v.usuario_id=e.usuario_id
      where e.revenda_id=p_loja and e.perfil='Vendedor' and (e.usuario_id is null or v.ativo);
    if ocupadas>=limite then raise sqlstate 'PT409' using message='Cota de vendedores atingida'; end if;
    if p_acao='convidar' then
      insert into app_private.equipe(revenda_id,nome,email,perfil)
        values (p_loja,nome_novo,email_novo,'Vendedor') on conflict (revenda_id,email) do nothing;
      if not found then raise sqlstate 'PT409' using message='E-mail já cadastrado'; end if;
    else
      update app_private.usuario_revenda set ativo=true where revenda_id=p_loja and usuario_id=alvo.usuario_id;
    end if;
  elsif p_acao='suspender' then
    select e.id into substituto from app_private.equipe e
      join app_private.usuario_revenda v on v.revenda_id=e.revenda_id and v.usuario_id=e.usuario_id
      join app_private.usuarios u on u.id=e.usuario_id
      where e.revenda_id=p_loja and e.id::text=p_dados->>'substituto' and e.id<>alvo.id and v.ativo and u.ativo;
    if not found then raise sqlstate 'PT404' using message='Substituto não encontrado'; end if;
    with transferidos as (
      update app_private.carteira set responsavel=substituto
        where revenda_id=p_loja and responsavel=alvo.id returning id
    )
    insert into app_private.historico_carteira(revenda_id,item_id,anterior,novo,autor)
      select p_loja,id,alvo.id,substituto,p_autor from transferidos;
    update app_private.usuario_revenda set ativo=false where revenda_id=p_loja and usuario_id=alvo.usuario_id;
    update app_private.sessoes set revogada_em=clock_timestamp()
      where revenda_id=p_loja and usuario_id=alvo.usuario_id and revogada_em is null;
  else
    raise sqlstate 'PT422' using message='Operação de equipe inválida',detail='acao';
  end if;
end;
$$;

revoke all on function app_private.gerir_equipe(bigint,bigint,text,jsonb),app_private.catalogo_conta()
  from public,anon,authenticated,service_role;
