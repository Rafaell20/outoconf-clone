-- F5-H01. A entrega original sobrevive às edições da ficha. Fila é responsável nulo.
create table app_private.crm_config (
  revenda_id bigint primary key references app_private.revendas(id),
  config jsonb not null default '{}',
  ultimo bigint,
  cursores jsonb not null default '{}'
);
create table app_private.crm_leads (
  revenda_id bigint not null references app_private.revendas(id),
  id uuid not null default gen_random_uuid(),
  numero bigint generated always as identity,
  quadro text not null default 'Vendas' check(quadro in ('Vendas','Prospecção','Resgate')),
  responsavel bigint,
  status text not null default 'Pendente' check(status in ('Pendente','Em atendimento','Agendado','Recontato',
    'Visita','Proposta','Sucesso','Insucesso','Descartado','Arquivado')),
  versao integer not null default 1 check(versao>0),
  criado timestamptz not null default clock_timestamp(),
  atualizado timestamptz not null default clock_timestamp(),
  dados jsonb not null default '{}',
  historico jsonb not null default '[]',
  canal text,
  chave text,
  entrega jsonb,
  primary key(revenda_id,id),
  foreign key(revenda_id,responsavel) references app_private.usuario_revenda(revenda_id,usuario_id),
  unique(revenda_id,canal,chave)
);
create index crm_fila on app_private.crm_leads(revenda_id,responsavel,status,atualizado);
create index crm_numero on app_private.crm_leads(revenda_id,numero desc);
create table app_private.crm_acessos (
  revenda_id bigint not null,
  usuario_id bigint not null,
  quadro text not null check(quadro in ('Vendas','Prospecção','Resgate')),
  acoes text[] not null,
  primary key(revenda_id,usuario_id,quadro),
  foreign key(revenda_id,usuario_id) references app_private.usuario_revenda(revenda_id,usuario_id)
);
alter table app_private.crm_config enable row level security;
alter table app_private.crm_leads enable row level security;
alter table app_private.crm_acessos enable row level security;
revoke all on app_private.crm_leads,app_private.crm_config,app_private.crm_acessos from public,anon,authenticated,service_role;
revoke all on sequence app_private.crm_leads_numero_seq from public,anon,authenticated,service_role;

create function app_private.crm_log(autor bigint,evento text) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select jsonb_build_array(jsonb_build_object('autor',autor::text,'evento',evento,'quando',clock_timestamp()));
$$;
create function app_private.crm_responsavel(loja bigint,alvo bigint) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select from app_private.equipe e join app_private.usuario_revenda v using(revenda_id,usuario_id)
    join app_private.usuarios u on u.id=v.usuario_id
    where e.revenda_id=loja and e.usuario_id=alvo and v.ativo and u.ativo);
$$;

create function app_private.crm_distribuir(loja bigint,fila text,anterior bigint,aceite boolean) returns bigint
language plpgsql security invoker set search_path='' as $$
declare
  cfg app_private.crm_config%rowtype;
  escolhido bigint;
begin
  select * into strict cfg from app_private.crm_config where revenda_id=loja for update;
  if cfg.config->>'modo' is distinct from 'Rodízio' then return null; end if;
  select e.usuario_id into escolhido from app_private.equipe e
    where e.revenda_id=loja and (cfg.config->'disponiveis') ? e.usuario_id::text
      and e.usuario_id is distinct from anterior and app_private.crm_responsavel(loja,e.usuario_id)
      and not exists(select from app_private.crm_acessos a where a.revenda_id=loja and a.usuario_id=e.usuario_id
        and a.quadro=fila and (not 'iniciar'=any(a.acoes) or (aceite and not 'aceitar'=any(a.acoes))))
    order by e.usuario_id<=coalesce((cfg.cursores->>fila)::bigint,0),e.usuario_id limit 1;
  if escolhido is not null then
    update app_private.crm_config set ultimo=escolhido,cursores=cursores||jsonb_build_object(fila,escolhido) where revenda_id=loja;
  end if;
  return escolhido;
end $$;

create function app_private.crm_contato(loja bigint,d jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare nome text:=btrim(d->>'nome'); tel text:=translate(coalesce(d->>'telefone',''),' ().-+','');
  mail text:=lower(btrim(coalesce(d->>'email',''))); carro text:=btrim(coalesce(d->>'veiculo',''));
  placa text:=upper(translate(coalesce(d->>'placa',''),'- ','')); ciclo uuid;
begin
  if length(tel) in (12,13) and left(tel,2)='55' then tel:=substr(tel,3); end if;
  if jsonb_typeof(d->'nome') is distinct from 'string' or length(nome) not between 1 and 150 or nome ~ '[[:cntrl:]]' then
    raise sqlstate 'PT422' using message='Nome inválido',detail='nome';
  end if;
  if (tel='' and mail='') or (tel<>'' and tel !~ '^[0-9]{10,11}$') then
    raise sqlstate 'PT422' using message='Contato inválido',detail='telefone';
  end if;
  if length(mail)>254 or (mail<>'' and mail !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') then
    raise sqlstate 'PT422' using message='E-mail inválido',detail='email';
  end if;
  if length(carro)>180 or (placa<>'' and placa !~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$') then
    raise sqlstate 'PT422' using message='Veículo inválido',detail='veiculo';
  end if;
  if nullif(d->>'ciclo','') is not null then
    select c.id,coalesce(c.placa,''),concat_ws(' ',c.entrada->>'marca',c.modelo) into ciclo,placa,carro
      from app_private.ciclos_estoque c where c.revenda_id=loja and c.id::text=d->>'ciclo'
      and c.encerrado_em is null and not c.bloqueado;
    if not found then raise sqlstate 'PT404' using message='Veículo indisponível'; end if;
  end if;
  return jsonb_strip_nulls(jsonb_build_object('nome',nome,'telefone',tel,'email',mail,'veiculo',carro,'placa',placa,'ciclo',ciclo));
end $$;

create function app_private.crm_captar(loja bigint,autor bigint,gestor boolean,d jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare
  origem text:=btrim(d->>'origem'); chave_externa text:=btrim(d->>'chave'); mensagem text:=coalesce(d->>'mensagem','');
  anterior jsonb; atendente bigint; dados jsonb; fila text:=coalesce(d->>'quadro','Vendas');
begin
  if jsonb_typeof(d) is distinct from 'object' or d-array['nome','telefone','email','origem','chave','mensagem',
    'veiculo','placa','ciclo','quadro','responsavel']<>'{}' or coalesce(length(chave_externa),0) not between 1 and 160
    or coalesce(length(origem),0) not between 1 and 80 or length(mensagem)>2000 or fila not in ('Vendas','Prospecção','Resgate') then
    raise sqlstate 'PT422' using message='Entrega inválida',detail='dados';
  end if;
  if not gestor and (fila<>'Vendas' or origem<>'Manual' or coalesce(nullif(d->>'responsavel',''),autor::text)<>autor::text
    or exists(select from app_private.crm_acessos where revenda_id=loja and usuario_id=autor and quadro=fila and not 'captar'=any(acoes))) then
    raise sqlstate 'PT403' using message='Captação restrita';
  end if;
  select l.entrega into anterior from app_private.crm_leads l
    where l.revenda_id=loja and l.canal=origem and l.chave=chave_externa;
  if found then
    if anterior<>d then raise sqlstate 'PT409' using message='Entrega divergente',detail='chave'; end if;
    return;
  end if;
  dados:=app_private.crm_contato(loja,d)||jsonb_build_object('origem',origem,'mensagem',mensagem,'tags','[]'::jsonb,'notas','[]'::jsonb);
  if origem='Webmotors' then dados:=dados||'{"aceite":"pendente"}'::jsonb; end if;
  if not gestor then atendente:=autor;
  elsif nullif(d->>'responsavel','') is not null then
    atendente:=(d->>'responsavel')::bigint;
    if not app_private.crm_responsavel(loja,atendente) then raise sqlstate 'PT404' using message='Equipe inválida'; end if;
  else atendente:=app_private.crm_distribuir(loja,fila,null,origem='Webmotors');
  end if;
  insert into app_private.crm_leads(revenda_id,quadro,responsavel,dados,historico,canal,chave,entrega)
    values(loja,fila,atendente,dados,app_private.crm_log(autor,'Recebido · '||origem||' · '||
      coalesce('responsável '||atendente::text,'fila '||fila)),origem,chave_externa,d);
end $$;
revoke all on function app_private.crm_log(bigint,text),app_private.crm_responsavel(bigint,bigint),
  app_private.crm_distribuir(bigint,text,bigint,boolean),app_private.crm_contato(bigint,jsonb),
  app_private.crm_captar(bigint,bigint,boolean,jsonb) from public,anon,authenticated,service_role;
