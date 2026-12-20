-- F1-H03. Segunda a domingo. Um dia sem expediente é representado por null.
create function app_private.horarios_validos(p_horarios jsonb) returns boolean
language plpgsql immutable security invoker set search_path = ''
as $$
declare
  dia jsonb;
  formato constant text:='^([01][0-9]|2[0-3]):[0-5][0-9]$';
begin
  if jsonb_typeof(p_horarios) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_horarios)<>7 then return false; end if;
  for dia in select jsonb_array_elements(p_horarios) loop
    if dia='null'::jsonb then continue; end if;
    if jsonb_typeof(dia)<>'object' then return false; end if;
    if (dia-'abre'-'fecha')<>'{}'::jsonb
      or jsonb_typeof(dia->'abre') is distinct from 'string'
      or jsonb_typeof(dia->'fecha') is distinct from 'string'
      or (dia->>'abre') !~ formato or (dia->>'fecha') !~ formato
      or (dia->>'abre') >= (dia->>'fecha') then return false; end if;
  end loop;
  return true;
end;
$$;

alter table app_private.revendas
  add column nome_conta text check (length(btrim(nome_conta)) between 1 and 100),
  add column horarios jsonb not null default '[null,null,null,null,null,null,null]'
    check (app_private.horarios_validos(horarios));

create or replace view app_private.unidades_conta with (security_invoker=true) as
  select v.usuario_id,v.revenda_id from app_private.usuario_revenda v
    join app_private.equipe e using(usuario_id,revenda_id)
    join app_private.revendas r on r.id=v.revenda_id
    where v.ativo and r.ativa and r.nome_conta is not null;

create table app_private.alertas (
  id uuid primary key default gen_random_uuid(),
  revenda_id bigint not null references app_private.revendas(id),
  chave text not null check (length(btrim(chave)) between 1 and 120),
  texto text not null check (length(btrim(texto)) between 1 and 500),
  criado_em timestamptz not null default clock_timestamp(),
  unique (revenda_id,chave),
  unique (revenda_id,id)
);
create table app_private.leituras (
  revenda_id bigint not null,
  usuario_id bigint not null,
  alerta_id uuid not null,
  lida_em timestamptz not null default clock_timestamp(),
  primary key (revenda_id,usuario_id,alerta_id),
  foreign key (revenda_id,usuario_id) references app_private.usuario_revenda(revenda_id,usuario_id),
  foreign key (revenda_id,alerta_id) references app_private.alertas(revenda_id,id)
);
create index leituras_alerta on app_private.leituras(revenda_id,alerta_id);
alter table app_private.alertas enable row level security;
alter table app_private.leituras enable row level security;
revoke all on app_private.alertas,app_private.leituras from public,anon,authenticated,service_role;

-- Montagem reservada ao operador abaixo. O preço só entra no JSON se o papel
-- e as exceções correntes o permitirem. A exportação usa a mesma projeção.
create function app_private.painel_conta(p_loja bigint,p_usuario bigint,p_exportar boolean)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  gestor boolean;
  direitos text[];
  painel jsonb;
  veiculo jsonb;
begin
  select e.perfil='Revenda',case when e.perfil='Revenda' then app_private.catalogo_conta() else e.permissoes end
    into gestor,direitos from app_private.equipe e where e.revenda_id=p_loja and e.usuario_id=p_usuario;
  if not found then raise sqlstate 'PT403' using message='Conta indisponível'; end if;
  if p_exportar and not ('exportarListaVeiculos'=any(direitos)) then
    raise sqlstate 'PT403' using message='Exportação não permitida';
  end if;

  select jsonb_build_object('loja',r.id::text,'nome',r.nome_conta,'gestor',gestor,'permissoes',direitos,
    'lojas',(
      select jsonb_agg(jsonb_build_object('id',l.id::text,'nome',l.nome_conta) order by l.id)
        from app_private.usuario_revenda v
        join app_private.revendas l on l.id=v.revenda_id and l.ativa and l.nome_conta is not null
        join app_private.equipe e on e.revenda_id=v.revenda_id and e.usuario_id=v.usuario_id
        where v.usuario_id=p_usuario and v.ativo
    ),
    'alertas',coalesce((
      select jsonb_agg(jsonb_build_object('id',a.id,'texto',a.texto,'lido',l.alerta_id is not null)
                       order by a.criado_em desc,a.id)
        from app_private.alertas a
        left join app_private.leituras l on l.revenda_id=a.revenda_id and l.alerta_id=a.id and l.usuario_id=p_usuario
        where a.revenda_id=p_loja
    ),'[]'::jsonb)
  ) into painel from app_private.revendas r where r.id=p_loja and r.ativa and r.nome_conta is not null;
  if not found then raise sqlstate 'PT403' using message='Unidade indisponível'; end if;

  if gestor then
    select painel || jsonb_build_object('cota',r.cota_vendedores,'horarios',r.horarios,
      'equipe',(
        select jsonb_agg(jsonb_build_object('id',e.id,'nome',e.nome,'email',e.email,'perfil',e.perfil,
          'permissoes',case when e.perfil='Revenda' then app_private.catalogo_conta() else e.permissoes end,
          'status',case when e.usuario_id is null then 'Pendente' when v.ativo then 'Ativo' else 'Suspenso' end)
          order by e.nome,e.id)
          from app_private.equipe e left join app_private.usuario_revenda v
            on v.revenda_id=e.revenda_id and v.usuario_id=e.usuario_id
          where e.revenda_id=p_loja
      )
    ) into painel from app_private.revendas r where r.id=p_loja;
  end if;

  select jsonb_build_object('modelo',v.modelo) ||
    case when 'viewValorCompra'=any(direitos) then jsonb_build_object('compra',v.compra_centavos)
         else '{}'::jsonb end
    into veiculo from app_private.veiculo_conta v where v.revenda_id=p_loja;
  if veiculo is not null then painel:=painel || jsonb_build_object('veiculo',veiculo); end if;
  if p_exportar then
    painel:=painel || jsonb_build_object('exportacao',
      case when veiculo is null then '[]'::jsonb else jsonb_build_array(veiculo) end);
  end if;
  return painel;
end;
$$;

create function app_private.operar_conta(p_acao text,p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  loja bigint;
  usuario bigint;
  destino bigint;
  sessao uuid;
  gestor boolean;
  nome_novo text;
begin
  select s.revenda_id,s.usuario_id into loja,usuario from app_private.sessao_atual() s;
  if not found then raise sqlstate 'PT401' using message='Sessão inválida'; end if;
  if jsonb_typeof(p_dados) is distinct from 'object' or p_acao is null then
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;
  if (p_acao<>'painel' or p_dados ? 'loja') and (p_dados->'loja') is distinct from to_jsonb(loja::text) then
    raise sqlstate 'PT404' using message='Unidade não encontrada';
  end if;

  if p_acao='trocar' then
    select r.id into destino from app_private.revendas r
      join app_private.usuario_revenda v on v.revenda_id=r.id and v.ativo
      join app_private.equipe e on e.revenda_id=r.id and e.usuario_id=v.usuario_id
      where v.usuario_id=usuario and r.ativa and r.nome_conta is not null
        and to_jsonb(r.id::text)=p_dados->'destino';
    if not found then raise sqlstate 'PT404' using message='Unidade não encontrada'; end if;
  end if;

  -- Ordem de bloqueio constante. O cálculo da cota e as permissões são
  -- reavaliados após a transação anterior, inclusive em trocas de unidade.
  if p_acao in ('painel','exportar','trocar') then
    perform r.id from app_private.revendas r where r.id in (loja,destino) order by r.id for share;
  else
    perform r.id from app_private.revendas r where r.id=loja for update;
  end if;
  select s.id into sessao from app_private.sessoes s
    where s.id::text=(select auth.jwt()->>'session_id') and s.usuario_id=usuario
      and s.revenda_id=loja and s.revogada_em is null for update;
  if not found or not exists (select from app_private.sessao_atual() s
    where s.revenda_id=loja and s.usuario_id=usuario) then
    raise sqlstate 'PT401' using message='Sessão inválida';
  end if;
  select e.perfil='Revenda' into gestor from app_private.equipe e
    where e.revenda_id=loja and e.usuario_id=usuario;
  if not found then raise sqlstate 'PT403' using message='Conta indisponível'; end if;

  if p_acao='trocar' then
    update app_private.sessoes set revenda_id=destino
      where id=sessao and revenda_id=loja and usuario_id=usuario and revogada_em is null;
    if not found or not exists (select from app_private.sessao_atual() s where s.revenda_id=destino and s.usuario_id=usuario) then
      raise sqlstate 'PT404' using message='Unidade não encontrada';
    end if;
    loja:=destino;
  elsif p_acao in ('convidar','permissoes','suspender','reativar') then
    perform app_private.gerir_equipe(loja,usuario,p_acao,p_dados);
  elsif p_acao='salvar' then
    if not gestor then raise sqlstate 'PT403' using message='Configuração restrita'; end if;
    nome_novo:=btrim(p_dados->>'nome');
    if jsonb_typeof(p_dados->'nome') is distinct from 'string'
      or length(nome_novo) not between 1 and 100 or nome_novo ~ '[[:cntrl:]]' then
      raise sqlstate 'PT422' using message='Nome inválido',detail='nome';
    end if;
    if not app_private.horarios_validos(p_dados->'horarios') then
      raise sqlstate 'PT422' using message='Horários inválidos',detail='horarios';
    end if;
    update app_private.revendas set nome_conta=nome_novo,horarios=p_dados->'horarios' where id=loja;
  elsif p_acao='ler' then
    insert into app_private.leituras(revenda_id,usuario_id,alerta_id)
      select loja,usuario,a.id from app_private.alertas a where a.revenda_id=loja
      on conflict do nothing;
  elsif p_acao not in ('painel','exportar') then
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;
  return app_private.painel_conta(loja,usuario,p_acao='exportar');
end;
$$;

create function public.rp_conta(p_acao text,p_dados jsonb) returns jsonb
language sql security invoker set search_path = ''
as $$ select app_private.operar_conta(p_acao,p_dados); $$;

revoke all on function app_private.horarios_validos(jsonb),app_private.painel_conta(bigint,bigint,boolean),
  app_private.operar_conta(text,jsonb),public.rp_conta(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function app_private.operar_conta(text,jsonb),public.rp_conta(text,jsonb) to authenticated;
