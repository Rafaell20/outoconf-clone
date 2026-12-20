-- F3-H01, H02 e H04. Cada passagem tem uma identidade própria. A entrada
-- confirmada é imutável para conferir repetições após editar a ficha ou o preço.
-- Mesma regra de dígito na nona posição de entrada.ts, inclusive para lotes.
create function app_private.chassi_estoque_valido(vin text) returns boolean
language plpgsql immutable strict security invoker set search_path=''
as $$
declare
  pesos constant integer[]:=array[8,7,6,5,4,3,2,10,0,9,8,7,6,5,4,3,2];
  digitos text;
  soma integer:=0;
begin
  if vin !~ '^[A-HJ-NPR-Z0-9]{17}$' or vin=repeat(left(vin,1),17) then return false; end if;
  digitos:=translate(vin,'ABCDEFGHJKLMNPRSTUVWXYZ','12345678123457923456789');
  for i in 1..17 loop
    soma:=soma+pesos[i]*substr(digitos,i,1)::integer;
  end loop;
  return substr(vin,9,1)=substr('0123456789X',1+soma%11,1);
end;
$$;
revoke all on function app_private.chassi_estoque_valido(text) from public,anon,authenticated,service_role;

create table app_private.ciclos_estoque (
  revenda_id bigint not null,
  id uuid not null default gen_random_uuid(),
  chave uuid not null,
  criado_por bigint not null,
  criado timestamptz not null default clock_timestamp(),
  encerrado_em timestamptz,
  origem text not null check (origem in ('Manual','Importação')),
  entrada jsonb not null check (jsonb_typeof(entrada)='object'),
  placa text not null check (placa='' or placa ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'),
  chassi text not null check (app_private.chassi_estoque_valido(chassi)),
  modelo text not null check (length(btrim(modelo)) between 1 and 100),
  compra bigint not null check (compra between 0 and 99999999999),
  venda bigint not null check (venda between 0 and 99999999999),
  opcionais text not null check (length(opcionais)<=600),
  tags text[] not null default '{}' check (cardinality(tags)<=12),
  fotos text[] not null default '{}' check (cardinality(fotos)<=6),
  total_fotos integer generated always as (cardinality(fotos)) stored,
  bloqueado boolean not null default false,
  versao integer not null default 1 check (versao>0),
  primary key (revenda_id,id),
  unique (revenda_id,chave),
  foreign key (revenda_id,criado_por) references app_private.usuario_revenda(revenda_id,usuario_id)
);
create index ciclos_estoque_autor on app_private.ciclos_estoque(revenda_id,criado_por);
create unique index ciclos_chassi_ativo on app_private.ciclos_estoque(revenda_id,chassi)
  where encerrado_em is null;
create unique index ciclos_placa_ativa on app_private.ciclos_estoque(revenda_id,placa)
  where encerrado_em is null and placa<>'';

create table app_private.filtros_estoque (
  revenda_id bigint not null,
  usuario_id bigint not null,
  filtros jsonb not null check (jsonb_typeof(filtros)='object'),
  primary key (revenda_id,usuario_id),
  foreign key (revenda_id,usuario_id) references app_private.usuario_revenda(revenda_id,usuario_id)
);
alter table app_private.ciclos_estoque enable row level security;
alter table app_private.filtros_estoque enable row level security;
revoke all on app_private.ciclos_estoque,app_private.filtros_estoque from public,anon,authenticated,service_role;

-- Apenas campos de apresentação conhecidos e valores textuais limitados.
create function app_private.mapa_estoque(d jsonb,chaves text[]) returns boolean
language plpgsql immutable security invoker set search_path=''
as $$
begin
  if jsonb_typeof(d) is distinct from 'object' then return false; end if;
  return not exists(select from jsonb_each(d) x where not x.key=any(chaves)
    or jsonb_typeof(x.value)<>'string' or length(x.value#>>'{}')>120 or (x.value#>>'{}') ~ '[[:cntrl:]]');
end;
$$;

create function app_private.validar_entrada(d jsonb) returns void
language plpgsql stable security invoker set search_path=''
as $$
declare
  campo text;
  limite integer;
  ano integer;
begin
  if jsonb_typeof(d) is distinct from 'object' then
    raise sqlstate 'PT422' using message='Entrada inválida',detail='entrada';
  end if;
  if (d-array['chave','modalidade','tipo','placa','chassi','km','anoModelo','anoFabricacao',
    'marca','modelo','versaoModelo','cor','compra','venda','canal','semFipe','zeroKm',
    'autopropelido','serie','motor','opcionais','detalhes'])<>'{}'::jsonb then
    raise sqlstate 'PT422' using message='Campo desconhecido',detail='entrada';
  end if;
  foreach campo in array array['chave','modalidade','tipo','placa','chassi','anoModelo','anoFabricacao',
    'marca','modelo','versaoModelo','cor','canal','serie','motor','opcionais'] loop
    limite:=case when campo='opcionais' then 600 when campo in ('cor','serie','motor') then 60 else 100 end;
    if jsonb_typeof(d->campo) is distinct from 'string' or length(d->>campo)>limite
      or (campo<>'opcionais' and d->>campo ~ '[[:cntrl:]]')
      or (campo not in ('placa','serie','motor','opcionais') and d->>campo !~ '[^[:space:]]') then
      raise sqlstate 'PT422' using message='Texto inválido',detail=campo;
    end if;
  end loop;
  foreach campo in array array['semFipe','zeroKm','autopropelido'] loop
    if jsonb_typeof(d->campo) is distinct from 'boolean' then
      raise sqlstate 'PT422' using message='Indicador inválido',detail=campo;
    end if;
  end loop;
  foreach campo in array array['compra','venda','km'] loop
    if jsonb_typeof(d->campo) is distinct from 'number' or d->>campo !~ '^(0|[1-9][0-9]{0,10})$'
      or (campo='km' and length(d->>campo)>7) then
      raise sqlstate 'PT422' using message='Número inválido',detail=campo;
    end if;
  end loop;
  if d->>'chave' !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    raise sqlstate 'PT422' using message='Chave inválida',detail='chave';
  end if;
  if d->>'modalidade' not in ('Compra','Troca','Consignação') then
    raise sqlstate 'PT422' using message='Modalidade inválida',detail='modalidade';
  end if;
  if d->>'tipo' not in ('Carro','Moto','Caminhão') then
    raise sqlstate 'PT422' using message='Tipo inválido',detail='tipo';
  end if;
  if d->>'canal' not in ('Showroom','Atacado') then
    raise sqlstate 'PT422' using message='Canal inválido',detail='canal';
  end if;
  if d->>'placa' !~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'
    and not (d->>'placa'='' and (d->'zeroKm'='true'::jsonb or d->'autopropelido'='true'::jsonb)) then
    raise sqlstate 'PT422' using message='Placa inválida',detail='placa';
  end if;
  if not app_private.chassi_estoque_valido(d->>'chassi') then
    raise sqlstate 'PT422' using message='Chassi inválido',detail='chassi';
  end if;
  if d->'autopropelido'='true'::jsonb and ((d->>'serie')||(d->>'motor')) !~ '[^[:space:]]' then
    raise sqlstate 'PT422' using message='Informe série ou motor',detail='serie';
  end if;
  if d->>'anoFabricacao' !~ '^[0-9]{4}$' or d->>'anoModelo' !~ '^[0-9]{4}$' then
    raise sqlstate 'PT422' using message='Ano inválido',detail='anoModelo';
  end if;
  ano:=(d->>'anoFabricacao')::integer;
  if ano not between 1900 and extract(year from current_date)+1 then
    raise sqlstate 'PT422' using message='Ano inválido',detail='anoFabricacao';
  end if;
  if (d->>'anoModelo')::integer not between ano and ano+1 then
    raise sqlstate 'PT422' using message='Ano incompatível',detail='anoModelo';
  end if;
  if not app_private.mapa_estoque(d->'detalhes',array['tracao','cabine','especie','categoria',
    'corSecundaria','combustivel','portas','carroceria','cambio','garantia','vencimentoGarantia','publicado']) then
    raise sqlstate 'PT422' using message='Detalhes inválidos',detail='detalhes';
  end if;
  if d->>'tipo'='Caminhão' and (coalesce(d#>>'{detalhes,tracao}','') !~ '[^[:space:]]'
      or coalesce(d#>>'{detalhes,cabine}','') !~ '[^[:space:]]') then
    raise sqlstate 'PT422' using message='Informe tração e cabine',detail='detalhes';
  end if;
end;
$$;

-- Inclusão manual e importação compartilham o mesmo controle de identidade.
create function app_private.inserir_ciclo(loja bigint,autor bigint,d jsonb,fonte text)
returns void language plpgsql security invoker set search_path=''
as $$
declare
  anterior app_private.ciclos_estoque%rowtype;
  chave_nova uuid;
begin
  perform app_private.validar_entrada(d);
  chave_nova:=(d->>'chave')::uuid;
  select * into anterior from app_private.ciclos_estoque c
    where c.revenda_id=loja and c.chave=chave_nova;
  if found then
    if anterior.entrada=d-'chave' and anterior.origem=fonte then return; end if;
    raise sqlstate 'PT409' using message='Chave em uso';
  end if;
  if fonte='Importação' and exists (
    select from app_private.ciclos_estoque c where c.revenda_id=loja and c.encerrado_em is null
      and c.chassi=d->>'chassi' and c.entrada=d-'chave'
  ) then return; end if;
  insert into app_private.ciclos_estoque(revenda_id,chave,criado_por,origem,entrada,
    placa,chassi,modelo,compra,venda,opcionais)
    values(loja,chave_nova,autor,fonte,d-'chave',d->>'placa',d->>'chassi',d->>'modelo',
      (d->>'compra')::bigint,(d->>'venda')::bigint,d->>'opcionais')
    on conflict do nothing;
  if not found then raise sqlstate 'PT409' using message='Identificação já utilizada'; end if;
end;
$$;

revoke all on function app_private.mapa_estoque(jsonb,text[]),app_private.validar_entrada(jsonb),
  app_private.inserir_ciclo(bigint,bigint,jsonb,text) from public,anon,authenticated,service_role;

create function app_private.tags_estoque(d jsonb) returns text[]
language plpgsql immutable security invoker set search_path=''
as $$
declare resultado text[];
begin
  if jsonb_typeof(d) is distinct from 'array' then
    raise sqlstate 'PT422' using message='Etiquetas inválidas',detail='tags';
  end if;
  if jsonb_array_length(d)>12 or exists (
    select from jsonb_array_elements(d) x where jsonb_typeof(x)<>'string'
      or length(btrim(x#>>'{}')) not between 1 and 30 or (x#>>'{}') ~ '[,[:cntrl:]]'
  ) then raise sqlstate 'PT422' using message='Etiquetas inválidas',detail='tags'; end if;
  resultado:=array(select btrim(x) from jsonb_array_elements_text(d) x);
  if cardinality(resultado)<>(select count(distinct lower(x)) from unnest(resultado) x) then
    raise sqlstate 'PT422' using message='Etiquetas repetidas',detail='tags';
  end if;
  return resultado;
end;
$$;

-- O navegador reduz as imagens. Validar novamente o formato, o tamanho e os
-- marcadores de início e de fim do JPEG sem confiar apenas no prefixo.
create function app_private.fotos_estoque(d jsonb) returns text[]
language plpgsql immutable security invoker set search_path=''
as $$
declare
  foto text;
  bytes bytea;
  resultado text[]:='{}';
begin
  if jsonb_typeof(d) is distinct from 'array' then
    raise sqlstate 'PT422' using message='Fotos inválidas',detail='fotos';
  end if;
  if jsonb_array_length(d)>6 then
    raise sqlstate 'PT422' using message='Máximo de seis fotos',detail='fotos';
  end if;
  for foto in select jsonb_array_elements_text(d) loop
    if foto is null or length(foto)>300000 or foto !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$' then
      raise sqlstate 'PT422' using message='Foto inválida',detail='fotos';
    end if;
    bytes:=decode(split_part(foto,',',2),'base64');
    if length(bytes)<=30 or substr(bytes,1,3)<>decode('ffd8ff','hex')
      or substr(bytes,length(bytes)-1,2)<>decode('ffd9','hex') then
      raise sqlstate 'PT422' using message='JPEG inválido',detail='fotos';
    end if;
    resultado:=array_append(resultado,foto);
  end loop;
  return resultado;
exception when invalid_parameter_value then
  raise sqlstate 'PT422' using message='Foto inválida',detail='fotos';
end;
$$;

-- Projeção compartilhada pela consulta e pela exportação. Não serializar a
-- requisição original, os controles de idempotência ou colunas de auditoria.
create function app_private.item_estoque(c app_private.ciclos_estoque,ver_compra boolean,limite_fotos integer)
returns jsonb language sql stable security invoker set search_path=''
as $$
  select jsonb_build_object(
    'id',c.id,'versao',c.versao,'origem',c.origem,'criado',c.criado,'bloqueado',c.bloqueado,
    'modalidade',c.entrada->'modalidade','tipo',c.entrada->'tipo','placa',c.placa,'chassi',c.chassi,
    'km',c.entrada->'km','anoModelo',c.entrada->'anoModelo','anoFabricacao',c.entrada->'anoFabricacao',
    'marca',c.entrada->'marca','modelo',c.modelo,'versaoModelo',c.entrada->'versaoModelo',
    'cor',c.entrada->'cor','venda',c.venda,'canal',c.entrada->'canal','semFipe',c.entrada->'semFipe',
    'zeroKm',c.entrada->'zeroKm','autopropelido',c.entrada->'autopropelido',
    'serie',c.entrada->'serie','motor',c.entrada->'motor','detalhes',c.entrada->'detalhes',
    'opcionais',c.opcionais,'tags',c.tags,'totalFotos',c.total_fotos,
    'fotos',case limite_fotos when 6 then c.fotos when 1 then c.fotos[1:1] else '{}'::text[] end
  ) || case when ver_compra then jsonb_build_object('compra',c.compra) else '{}'::jsonb end;
$$;

create function app_private.operar_estoque(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  loja bigint;
  autor bigint;
  gestor boolean;
  direitos text[];
  ver_compra boolean;
  exportar boolean;
  linha jsonb;
  alvo uuid;
  versao_atual integer;
  nomes text[];
  fotos_novas text[];
  solicitados text[];
begin
  select s.revenda_id,s.usuario_id into loja,autor from app_private.sessao_atual() s;
  if not found then raise sqlstate 'PT401' using message='Sessão inválida'; end if;
  if p_loja is distinct from loja::text then raise sqlstate 'PT404' using message='Unidade ausente'; end if;

  -- Ordem de bloqueio comum à conta e ao estoque. O lote é confirmado em
  -- uma única transação e concorrentes da mesma loja revalidam após a espera.
  if p_acao in ('listar','exportar','midia','capas') then
    perform from app_private.revendas r where r.id=loja for share;
  else
    perform from app_private.revendas r where r.id=loja for no key update;
  end if;
  perform from app_private.sessoes s where s.id::text=(select auth.jwt()->>'session_id')
    and s.revenda_id=loja and s.usuario_id=autor and s.revogada_em is null for share;
  if not exists(select from app_private.sessao_atual()) then
    raise sqlstate 'PT401' using message='Sessão inválida';
  end if;
  if not found or not exists(select from app_private.sessao_atual() s where s.revenda_id=loja and s.usuario_id=autor) then
    raise sqlstate 'PT404' using message='Unidade ausente';
  end if;
  select e.perfil='Revenda',e.permissoes into gestor,direitos
    from app_private.equipe e join app_private.usuario_revenda v
      on v.revenda_id=e.revenda_id and v.usuario_id=e.usuario_id
    where e.revenda_id=loja and e.usuario_id=autor and v.ativo for share;
  if not found then raise sqlstate 'PT403' using message='Estoque restrito'; end if;
  ver_compra:=gestor or 'viewValorCompra'=any(direitos);
  exportar:=gestor or 'exportarListaVeiculos'=any(direitos);
  if (not gestor and p_acao in ('entrar','importar','ficha','bloquear','renomear'))
    or (p_acao='exportar' and not exportar) then
    raise sqlstate 'PT403' using message='Ação restrita';
  end if;
  if jsonb_typeof(p_dados) is distinct from 'object' or p_acao is null then
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;

  if p_acao in ('midia','capas') then
    if p_acao='midia' then
      solicitados:=array[p_dados->>'id'];
    else
      if jsonb_typeof(p_dados->'ids') is distinct from 'array' then
        raise sqlstate 'PT422' using message='Informe os ciclos',detail='ids';
      end if;
      if jsonb_array_length(p_dados->'ids')>24 or exists (
        select from jsonb_array_elements(p_dados->'ids') x where jsonb_typeof(x)<>'string'
      ) then raise sqlstate 'PT422' using message='Informe até 24 ciclos',detail='ids'; end if;
      solicitados:=array(select distinct jsonb_array_elements_text(p_dados->'ids'));
    end if;
    -- Recusar a página inteira quando qualquer ciclo pertencer a outro contexto.
    if cardinality(solicitados)<>(select count(*) from app_private.ciclos_estoque c
      where c.revenda_id=loja and c.encerrado_em is null and c.id::text=any(solicitados)) then
      raise sqlstate 'PT404' using message='Ciclo ausente';
    end if;
  elsif p_acao='entrar' then
    perform app_private.inserir_ciclo(loja,autor,p_dados,'Manual');
  elsif p_acao='importar' then
    if jsonb_typeof(p_dados->'linhas') is distinct from 'array' then
      raise sqlstate 'PT422' using message='Lote inválido',detail='linhas';
    end if;
    if jsonb_array_length(p_dados->'linhas') not between 1 and 30 then
      raise sqlstate 'PT422' using message='Lote inválido',detail='linhas';
    end if;
    for linha in select jsonb_array_elements(p_dados->'linhas') loop
      perform app_private.inserir_ciclo(loja,autor,linha,'Importação');
    end loop;
  elsif p_acao in ('ficha','bloquear') then
    select c.id,c.versao into alvo,versao_atual from app_private.ciclos_estoque c
      where c.revenda_id=loja and c.id::text=p_dados->>'id' and c.encerrado_em is null for update;
    if not found then raise sqlstate 'PT404' using message='Ciclo ausente'; end if;
    if jsonb_typeof(p_dados->'versao') is distinct from 'number' or p_dados->>'versao' !~ '^[1-9][0-9]*$' then
      raise sqlstate 'PT422' using message='Versão inválida',detail='versao';
    end if;
    if versao_atual::text<>p_dados->>'versao' then
      raise sqlstate 'PT409' using message='Atualize a ficha';
    end if;
    if p_acao='bloquear' then
      if jsonb_typeof(p_dados->'bloqueado') is distinct from 'boolean' then
        raise sqlstate 'PT422' using message='Situação inválida',detail='bloqueado';
      end if;
      update app_private.ciclos_estoque c set bloqueado=(p_dados->>'bloqueado')::boolean,versao=c.versao+1
        where c.revenda_id=loja and c.id=alvo and c.versao=versao_atual;
    else
      if jsonb_typeof(p_dados->'opcionais') is distinct from 'string' or length(p_dados->>'opcionais')>600 then
        raise sqlstate 'PT422' using message='Opcionais inválidos',detail='opcionais';
      end if;
      nomes:=app_private.tags_estoque(p_dados->'tags');
      fotos_novas:=app_private.fotos_estoque(p_dados->'fotos');
      update app_private.ciclos_estoque c set tags=nomes,fotos=fotos_novas,
        opcionais=p_dados->>'opcionais',versao=c.versao+1
        where c.revenda_id=loja and c.id=alvo and c.versao=versao_atual;
    end if;
  elsif p_acao='renomear' then
    nomes:=app_private.tags_estoque(jsonb_build_array(p_dados->'antes',p_dados->'depois'));
    if exists(select from app_private.ciclos_estoque c,unnest(c.tags) t
      where c.revenda_id=loja and c.encerrado_em is null and lower(t)=lower(nomes[2])) then
      raise sqlstate 'PT409' using message='Etiqueta já utilizada';
    end if;
    update app_private.ciclos_estoque c set tags=array_replace(c.tags,nomes[1],nomes[2]),versao=c.versao+1
      where c.revenda_id=loja and c.encerrado_em is null and nomes[1]=any(c.tags);
    if not found then raise sqlstate 'PT404' using message='Etiqueta ausente'; end if;
    update app_private.filtros_estoque f set filtros=jsonb_set(f.filtros,'{tag}',to_jsonb(nomes[2]))
      where f.revenda_id=loja and f.filtros->>'tag'=nomes[1];
  elsif p_acao='filtro' then
    if not app_private.mapa_estoque(p_dados->'filtros',array['busca','tipo','condicao','canal',
      'situacao','negociacao','tag','ordem']) then
      raise sqlstate 'PT422' using message='Filtros inválidos',detail='filtros';
    end if;
    insert into app_private.filtros_estoque(revenda_id,usuario_id,filtros) values(loja,autor,p_dados->'filtros')
      on conflict(revenda_id,usuario_id) do update set filtros=excluded.filtros;
  elsif p_acao not in ('listar','exportar') then
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;

  return jsonb_build_object('gestor',gestor,'exportar',exportar,'verCompra',ver_compra,
    'veiculos',coalesce((
      select jsonb_agg(app_private.item_estoque(c,ver_compra,
        case when p_acao='capas' then 1 when p_acao='midia' or c.id=alvo then 6 else 0 end)
        order by c.criado desc,c.id)
        from app_private.ciclos_estoque c where c.revenda_id=loja and c.encerrado_em is null
          and (solicitados is null or c.id::text=any(solicitados))
    ),'[]'::jsonb),
    'filtros',coalesce((
      select f.filtros from app_private.filtros_estoque f where f.revenda_id=loja and f.usuario_id=autor
    ),'{}'::jsonb)
  );
end;
$$;

create function public.rp_estoque(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language sql security invoker set search_path=''
as $$ select app_private.operar_estoque(p_loja,p_acao,p_dados) $$;

revoke all on function app_private.tags_estoque(jsonb),app_private.fotos_estoque(jsonb),
  app_private.item_estoque(app_private.ciclos_estoque,boolean,integer),
  app_private.operar_estoque(text,text,jsonb),public.rp_estoque(text,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function app_private.operar_estoque(text,text,jsonb),
  public.rp_estoque(text,text,jsonb) to authenticated;
