-- F2-H02 e H03. Documento canônico em texto preserva zeros à esquerda.
create function app_private.documento_valido(d text) returns boolean
language plpgsql immutable strict security invoker set search_path=''
as $$
declare
  soma integer;
  peso integer;
begin
  if d !~ '^([0-9]{11}|[0-9]{14})$' or d=repeat(left(d,1),length(d)) then return false; end if;
  for pos in length(d)-1..length(d) loop
    soma:=0;
    for i in 1..pos-1 loop
      peso:=pos+1-i;
      if length(d)=14 and peso>9 then peso:=peso-8; end if;
      soma:=soma+substr(d,i,1)::integer*peso;
    end loop;
    if substr(d,pos,1)::integer<>((soma*10)%11)%10 then return false; end if;
  end loop;
  return true;
end;
$$;

create table app_private.pessoas (
  id uuid primary key default gen_random_uuid(),
  revenda_id bigint not null,
  criado_por bigint not null,
  criado timestamptz not null default clock_timestamp(),
  nome text not null check (length(btrim(nome)) between 1 and 150),
  tipo text not null check (tipo in ('PF','PJ','Fornecedor')),
  fornecedor boolean generated always as (tipo='Fornecedor') stored,
  documento text not null check (app_private.documento_valido(documento)),
  email text not null,
  telefone text not null,
  nascimento date,
  detalhes jsonb not null check (jsonb_typeof(detalhes)='object'),
  ativo boolean not null default true,
  unique(revenda_id,id),
  unique(revenda_id,fornecedor,documento),
  foreign key(revenda_id,criado_por) references app_private.usuario_revenda(revenda_id,usuario_id)
);
create index pessoas_autor on app_private.pessoas(revenda_id,criado_por);

create table app_private.contatos (
  id uuid primary key default gen_random_uuid(),
  revenda_id bigint not null,
  criado_por bigint not null,
  criado timestamptz not null default clock_timestamp(),
  pessoa uuid not null,
  origem text not null,
  veiculo text not null,
  foreign key(revenda_id,pessoa) references app_private.pessoas(revenda_id,id),
  foreign key(revenda_id,criado_por) references app_private.usuario_revenda(revenda_id,usuario_id)
);
create index contatos_por_pessoa on app_private.contatos(revenda_id,pessoa);
create index contatos_autor on app_private.contatos(revenda_id,criado_por);
alter table app_private.pessoas enable row level security;
alter table app_private.contatos enable row level security;
revoke all on app_private.pessoas,app_private.contatos from public,anon,authenticated,service_role;

-- A confirmação do lote e a criação individual aplicam a mesma validação.
create function app_private.inserir_pessoa(loja bigint,autor bigint,d jsonb)
returns boolean language plpgsql security invoker set search_path=''
as $$
declare
  nome_novo text:=btrim(d->>'nome');
  tipo_novo text:=d->>'tipo';
  doc text:=btrim(d->>'documento');
  mail text:=coalesce(btrim(d->>'email'),'');
  fone text:=coalesce(btrim(d->>'telefone'),'');
  data_nasc date;
  extras jsonb:=coalesce(d->'detalhes','{}'::jsonb);
  grupo text:=extras->>'tipoFornecedor';
begin
  if tipo_novo is null or tipo_novo not in ('PF','PJ','Fornecedor') then
    raise sqlstate 'PT422' using message='Tipo inválido',detail='tipo';
  end if;
  if jsonb_typeof(d->'nome') is distinct from 'string' or length(nome_novo) not between 1 and 150
    or nome_novo ~ '[[:cntrl:]]' then
    raise sqlstate 'PT422' using message='Nome inválido',detail='nome';
  end if;
  if jsonb_typeof(d->'documento') is distinct from 'string' or doc !~ '^[0-9./ -]{11,24}$' then
    raise sqlstate 'PT422' using message='Documento inválido',detail='documento';
  end if;
  doc:=translate(doc,'./ -','');
  if not app_private.documento_valido(doc) or (tipo_novo='PF' and length(doc)<>11)
    or (tipo_novo='PJ' and length(doc)<>14) then
    raise sqlstate 'PT422' using message='Documento inválido',detail='documento';
  end if;
  if (d ? 'email' and jsonb_typeof(d->'email')<>'string') or length(mail)>254
    or (mail<>'' and mail !~ '^[^[:space:]@.]+([.][^[:space:]@.]+)*@[^[:space:]@.]+([.][^[:space:]@.]+)+$') then
    raise sqlstate 'PT422' using message='E-mail inválido',detail='email';
  end if;
  if (d ? 'telefone' and jsonb_typeof(d->'telefone')<>'string') or (fone<>'' and fone !~ '^[0-9]{10,13}$') then
    raise sqlstate 'PT422' using message='Telefone inválido',detail='telefone';
  end if;
  if d->>'nascimento' is not null then
    if d->>'nascimento' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise sqlstate 'PT422' using message='Nascimento inválido',detail='nascimento';
    end if;
    data_nasc:=(d->>'nascimento')::date;
    if data_nasc>(current_timestamp at time zone 'America/Sao_Paulo')::date then
      raise sqlstate 'PT422' using message='Nascimento inválido',detail='nascimento';
    end if;
  end if;
  if jsonb_typeof(extras)<>'object' then
    raise sqlstate 'PT422' using message='Detalhes inválidos',detail='detalhes';
  end if;
  if (select count(*) from jsonb_object_keys(extras))>32 or exists (
    select from jsonb_each(extras) x where length(x.key)>64 or btrim(x.key)='' or x.key ~ '[[:cntrl:]]'
      or x.key in ('__proto__','constructor','prototype')
      or jsonb_typeof(x.value)<>'string' or length(x.value#>>'{}')>1000
  ) then raise sqlstate 'PT422' using message='Detalhes inválidos',detail='detalhes'; end if;
  if tipo_novo='Fornecedor' then
    if grupo is null or grupo not in ('Preparação de veículos','Financeiras','Operadora de cartão',
      'Administradora de consórcio','Outros') then
      raise sqlstate 'PT422' using message='Tipo de fornecedor inválido',detail='tipoFornecedor';
    end if;
    if grupo in ('Financeiras','Operadora de cartão') and coalesce(extras->>'tabela','') !~ '[^[:space:]]' then
      raise sqlstate 'PT422' using message='Tabela obrigatória',detail='tabela';
    end if;
  end if;

  insert into app_private.pessoas(revenda_id,criado_por,nome,tipo,documento,email,telefone,nascimento,detalhes)
    values(loja,autor,nome_novo,tipo_novo,doc,mail,fone,data_nasc,extras)
    on conflict(revenda_id,fornecedor,documento) do nothing;
  return found;
exception when invalid_datetime_format or datetime_field_overflow then
  raise sqlstate 'PT422' using message='Nascimento inválido',detail='nascimento';
end;
$$;

create function app_private.operar_pessoas(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  loja bigint;
  autor bigint;
  linha jsonb;
  inseridos integer:=0;
  cliente uuid;
  canal text;
  modelo text;
  painel jsonb;
begin
  select s.revenda_id,s.usuario_id into loja,autor from app_private.sessao_atual() s;
  if not found then raise sqlstate 'PT401' using message='Sessão inválida'; end if;
  if p_loja is distinct from loja::text then raise sqlstate 'PT404' using message='Unidade ausente'; end if;

  -- Ordem de bloqueio da conta. Lotes simultâneos da mesma loja são serializados.
  if p_acao='listar' then
    perform from app_private.revendas r where r.id=loja for share;
  else
    perform from app_private.revendas r where r.id=loja for no key update;
  end if;
  perform from app_private.sessoes s where s.id::text=(select auth.jwt()->>'session_id')
    and s.usuario_id=autor and s.revenda_id=loja and s.revogada_em is null for share;
  if not exists(select from app_private.sessao_atual()) then
    raise sqlstate 'PT401' using message='Sessão inválida';
  end if;
  if not found or not exists(select from app_private.sessao_atual() s where s.revenda_id=loja and s.usuario_id=autor) then
    raise sqlstate 'PT404' using message='Unidade ausente';
  end if;
  perform from app_private.equipe e join app_private.usuario_revenda v
    on v.revenda_id=e.revenda_id and v.usuario_id=e.usuario_id
    where e.revenda_id=loja and e.usuario_id=autor and e.perfil='Revenda' and v.ativo for share;
  if not found then raise sqlstate 'PT403' using message='Cadastro restrito'; end if;
  if jsonb_typeof(p_dados) is distinct from 'object' or p_acao is null then
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;

  if p_acao='salvar' then
    if not app_private.inserir_pessoa(loja,autor,p_dados) then
      raise sqlstate 'PT409' using message='Documento já cadastrado';
    end if;
  elsif p_acao='importar' then
    if jsonb_typeof(p_dados->'linhas') is distinct from 'array' then
      raise sqlstate 'PT422' using message='Lote inválido',detail='linhas';
    end if;
    if jsonb_array_length(p_dados->'linhas') not between 1 and 30 then
      raise sqlstate 'PT422' using message='Lote inválido',detail='linhas';
    end if;
    for linha in select jsonb_array_elements(p_dados->'linhas') loop
      if app_private.inserir_pessoa(loja,autor,linha) then inseridos:=inseridos+1; end if;
    end loop;
  elsif p_acao='situacao' then
    if jsonb_typeof(p_dados->'ativo') is distinct from 'boolean' then
      raise sqlstate 'PT422' using message='Situação inválida',detail='ativo';
    end if;
    update app_private.pessoas p set ativo=(p_dados->>'ativo')::boolean
      where p.revenda_id=loja and p.id::text=p_dados->>'id' and p.fornecedor;
    if not found then raise sqlstate 'PT404' using message='Fornecedor ausente'; end if;
  elsif p_acao='contato' then
    select p.id into cliente from app_private.pessoas p where p.revenda_id=loja
      and p.id::text=p_dados->>'pessoa' and p.ativo and not p.fornecedor for share;
    if not found then raise sqlstate 'PT404' using message='Cliente ausente'; end if;
    canal:=p_dados->>'origem';
    modelo:=coalesce(btrim(p_dados->>'veiculo'),'');
    if canal is null or canal not in ('Avaliação','Proposta de compra','Proposta de venda',
      'Financiamento','SAC','Facebook Lead Ads','WhatsApp') then
      raise sqlstate 'PT422' using message='Origem inválida',detail='origem';
    end if;
    if (p_dados ? 'veiculo' and jsonb_typeof(p_dados->'veiculo')<>'string') or length(modelo)>150 then
      raise sqlstate 'PT422' using message='Veículo inválido',detail='veiculo';
    end if;
    insert into app_private.contatos(revenda_id,criado_por,pessoa,origem,veiculo)
      values(loja,autor,cliente,canal,modelo);
  elsif p_acao<>'listar' then
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;

  painel:=jsonb_build_object(
    'pessoas',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'nome',p.nome,'tipo',p.tipo,
      'documento',p.documento,'email',p.email,'telefone',p.telefone,'nascimento',p.nascimento,
      'detalhes',p.detalhes,'ativo',p.ativo,'criado',p.criado) order by p.criado desc,p.id)
      from app_private.pessoas p where p.revenda_id=loja),'[]'::jsonb),
    'contatos',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'pessoa',c.pessoa,
      'origem',c.origem,'veiculo',c.veiculo,'criado',c.criado) order by c.criado desc,c.id)
      from app_private.contatos c where c.revenda_id=loja),'[]'::jsonb)
  );
  if p_acao='importar' then painel:=painel || jsonb_build_object('inseridos',inseridos); end if;
  return painel;
end;
$$;

create function public.rp_pessoas(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language sql security invoker set search_path=''
as $$ select app_private.operar_pessoas(p_loja,p_acao,p_dados) $$;

revoke all on function app_private.documento_valido(text),app_private.inserir_pessoa(bigint,bigint,jsonb),
  app_private.operar_pessoas(text,text,jsonb),public.rp_pessoas(text,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function app_private.operar_pessoas(text,text,jsonb),
  public.rp_pessoas(text,text,jsonb) to authenticated;
