-- F3-H01/H02. Os ciclos antigos mantêm a origem, a compra e a entrada inicial.
-- Nenhum dado comercial é inferido a partir de nome, documento ou planilha.
alter table app_private.ciclos_estoque
  add column cliente_id uuid,
  add foreign key(revenda_id,cliente_id) references app_private.pessoas(revenda_id,id),
  alter column compra drop not null,
  add check (compra is not null or (cliente_id is not null and origem='Manual'
    and entrada->>'modalidade' is not distinct from 'Consignação' and entrada ? 'repasse'));
create index ciclos_cliente on app_private.ciclos_estoque(revenda_id,cliente_id);

create table app_private.bloqueios_estoque (
  revenda_id bigint not null,
  ciclo uuid not null,
  versao integer not null check (versao>1),
  autor bigint not null,
  criado timestamptz not null default clock_timestamp(),
  bloqueado boolean not null,
  motivo text not null check (length(motivo) between 1 and 300 and motivo ~ '[^[:space:]]'
    and motivo !~ '[[:cntrl:]]'),
  primary key (revenda_id,ciclo,versao),
  foreign key (revenda_id,ciclo) references app_private.ciclos_estoque(revenda_id,id),
  foreign key (revenda_id,autor) references app_private.usuario_revenda(revenda_id,usuario_id)
);
create index bloqueios_autor on app_private.bloqueios_estoque(revenda_id,autor);
alter table app_private.bloqueios_estoque enable row level security;
revoke all on app_private.bloqueios_estoque from public,anon,authenticated,service_role;

-- A operação já detém a trava de escrita da revenda. A mesma chave sempre
-- corresponde à entrada original, mesmo depois de alterações na ficha ou preço.
create or replace function app_private.inserir_ciclo(loja bigint,autor bigint,d jsonb,fonte text)
returns void language plpgsql security invoker set search_path=''
as $$
declare
  anterior app_private.ciclos_estoque%rowtype;
  chave_nova uuid;
  cliente uuid;
  campo text;
  base jsonb:=d;
  consignado boolean:=fonte='Manual' and d->>'modalidade'='Consignação';
  troca boolean:=fonte='Manual' and d->>'modalidade'='Troca';
begin
  if troca or consignado then
    if jsonb_typeof(d->'cliente') is distinct from 'string'
      or d->>'cliente' !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      raise sqlstate 'PT422' using message='Selecione o cliente',detail='cliente';
    end if;
    cliente:=(d->>'cliente')::uuid;
    base:=d-'cliente';
  end if;
  if consignado then
    if d ? 'compra' then
      raise sqlstate 'PT422' using message='Informe apenas o repasse',detail='compra';
    end if;
    foreach campo in array array['repasse','comissao'] loop
      if jsonb_typeof(d->campo) is distinct from 'number' or d->>campo !~ '^(0|[1-9][0-9]{0,10})$'
        or (campo='repasse' and d->>campo='0') then
        raise sqlstate 'PT422' using message='Valor inválido',detail=campo;
      end if;
    end loop;
    if d ? 'contrato' and (jsonb_typeof(d->'contrato')<>'string'
      or length(d->>'contrato')>120 or d->>'contrato' ~ '[[:cntrl:]]') then
      raise sqlstate 'PT422' using message='Referência inválida',detail='contrato';
    end if;
    -- Reutilizar a validação técnica original sem gravar uma compra fictícia.
    base:=(base-array['repasse','comissao','prazo','contrato'])||jsonb_build_object('compra',d->'repasse');
  end if;
  perform app_private.validar_entrada(base);
  if troca and d->>'compra'='0' then
    raise sqlstate 'PT422' using message='Informe uma avaliação positiva',detail='compra';
  end if;
  chave_nova:=(d->>'chave')::uuid;
  select * into anterior from app_private.ciclos_estoque c
    where c.revenda_id=loja and c.chave=chave_nova;
  if found then
    if anterior.entrada=d-'chave' and anterior.origem=fonte then return; end if;
    raise sqlstate 'PT409' using message='Chave em uso',detail='chave';
  end if;
  if consignado then
    if jsonb_typeof(d->'prazo') is distinct from 'string' or d->>'prazo' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or (d->>'prazo')::date<(current_timestamp at time zone 'America/Sao_Paulo')::date then
      raise sqlstate 'PT422' using message='Prazo inválido',detail='prazo';
    end if;
  end if;
  if cliente is not null then
    perform from app_private.pessoas p where p.revenda_id=loja and p.id=cliente
      and p.ativo and not p.fornecedor for share;
    if not found then raise sqlstate 'PT404' using message='Cliente indisponível'; end if;
  end if;
  select * into anterior from app_private.ciclos_estoque c
    where c.revenda_id=loja and c.encerrado_em is null and c.chassi=d->>'chassi';
  if found then
    if fonte='Importação' and anterior.entrada=d-'chave' then return; end if;
    if anterior.placa<>'' and anterior.placa=d->>'placa' then
      raise sqlstate 'PT409' using message='Entrada anterior',detail='anterior';
    end if;
    raise sqlstate 'PT409' using message='Chassi em uso',detail='chassi';
  end if;
  if d->>'placa'<>'' and exists(select from app_private.ciclos_estoque c
    where c.revenda_id=loja and c.encerrado_em is null and c.placa=d->>'placa' and c.placa<>'') then
    raise sqlstate 'PT409' using message='Placa em uso',detail='placa';
  end if;
  insert into app_private.ciclos_estoque(revenda_id,chave,criado_por,origem,entrada,
    placa,chassi,modelo,compra,venda,opcionais,cliente_id)
    values(loja,chave_nova,autor,fonte,d-'chave',d->>'placa',d->>'chassi',d->>'modelo',
      (d->>'compra')::bigint,(d->>'venda')::bigint,d->>'opcionais',cliente)
    on conflict do nothing;
  if not found then raise sqlstate 'PT409' using message='Identificação já utilizada'; end if;
exception when invalid_datetime_format or datetime_field_overflow then
  raise sqlstate 'PT422' using message='Prazo inválido',detail='prazo';
end;
$$;

-- Projeção compartilhada pela consulta e pela exportação. Não serializar a
-- requisição original, os controles de idempotência ou colunas de auditoria.
create or replace function app_private.item_estoque(c app_private.ciclos_estoque,ver_compra boolean,limite_fotos integer)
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
  ) || case
    when not ver_compra then '{}'::jsonb
    when c.compra is null then jsonb_build_object('repasse',c.entrada->'repasse')
    else jsonb_build_object('compra',c.compra) end;
$$;

create or replace function app_private.operar_estoque(p_loja text,p_acao text,p_dados jsonb)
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
  antes boolean;
  motivo text;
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
    select c.id,c.versao,c.bloqueado into alvo,versao_atual,antes from app_private.ciclos_estoque c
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
      motivo:=btrim(p_dados->>'motivo');
      if jsonb_typeof(p_dados->'motivo') is distinct from 'string' or length(p_dados->>'motivo')>300
        or motivo !~ '[^[:space:]]' or motivo ~ '[[:cntrl:]]' then
        raise sqlstate 'PT422' using message='Informe o motivo',detail='motivo';
      end if;
      if antes=(p_dados->>'bloqueado')::boolean then
        raise sqlstate 'PT409' using message='Situação já aplicada',detail='bloqueado';
      end if;
      update app_private.ciclos_estoque c set bloqueado=not antes,versao=c.versao+1
        where c.revenda_id=loja and c.id=alvo and c.versao=versao_atual;
      insert into app_private.bloqueios_estoque(revenda_id,ciclo,versao,autor,bloqueado,motivo)
        values(loja,alvo,versao_atual+1,autor,not antes,motivo);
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
        || case when gestor then jsonb_strip_nulls(jsonb_build_object(
          'cliente',c.cliente_id,'clienteNome',p.nome,'comissao',c.entrada->'comissao',
          'prazo',c.entrada->'prazo','contrato',c.entrada->'contrato',
          'motivoBloqueio',(select b.motivo from app_private.bloqueios_estoque b
            where b.revenda_id=loja and b.ciclo=c.id order by b.versao desc limit 1)
        )) else '{}'::jsonb end
        order by c.criado desc,c.id)
        from app_private.ciclos_estoque c
        left join app_private.pessoas p on gestor and p.revenda_id=c.revenda_id and p.id=c.cliente_id
        where c.revenda_id=loja and c.encerrado_em is null
          and (solicitados is null or c.id::text=any(solicitados))
    ),'[]'::jsonb),
    'filtros',coalesce((
      select f.filtros from app_private.filtros_estoque f where f.revenda_id=loja and f.usuario_id=autor
    ),'{}'::jsonb)
  ) || case when gestor and p_acao not in ('exportar','midia','capas') then
    jsonb_build_object('clientes',coalesce((
      select jsonb_agg(jsonb_build_object('id',p.id,'nome',p.nome) order by p.nome,p.id)
        from app_private.pessoas p where p.revenda_id=loja and p.ativo and not p.fornecedor
    ),'[]'::jsonb)) else '{}'::jsonb end;
end;
$$;
