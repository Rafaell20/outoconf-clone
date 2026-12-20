-- F7-H03. Modelos publicados, emissões e eventos são registros distintos.
-- A RPC só insere versões e eventos, nunca altera o texto de uma emissão.
create table app_private.documento_modelos (
  revenda_id bigint not null,
  id uuid not null default gen_random_uuid(),
  chave uuid not null,
  negociacao uuid not null,
  grupo uuid not null,
  anterior uuid,
  versao integer not null check(versao>0),
  titulo text not null check(length(titulo) between 1 and 100),
  texto text not null check(length(texto) between 1 and 6000),
  autor bigint not null,
  nome_autor text not null,
  quando timestamptz not null default clock_timestamp(),
  primary key(revenda_id,id),
  unique(revenda_id,chave),
  unique(revenda_id,grupo,versao),
  unique(revenda_id,id,grupo),
  check((versao=1)=(anterior is null)),
  foreign key(revenda_id,anterior,grupo) references app_private.documento_modelos(revenda_id,id,grupo),
  foreign key(revenda_id,negociacao) references app_private.negociacoes(revenda_id,id),
  foreign key(revenda_id,autor) references app_private.usuario_revenda(revenda_id,usuario_id)
);
create index documento_modelos_autor on app_private.documento_modelos(revenda_id,autor);
create index documento_modelos_negociacao on app_private.documento_modelos(revenda_id,negociacao);
create index documento_modelos_anterior on app_private.documento_modelos(revenda_id,anterior,grupo);

create table app_private.documento_emissoes (
  revenda_id bigint not null,
  id uuid not null default gen_random_uuid(),
  chave uuid not null,
  negociacao uuid not null,
  versao_negociacao integer not null check(versao_negociacao>0),
  grupo uuid not null,
  modelo uuid not null,
  versao integer not null check(versao>0),
  numero bigint not null,
  tipo text not null,
  loja text not null,
  cliente text not null,
  placa text not null,
  total bigint not null check(total between 0 and 99999999999),
  conteudo text not null check(length(conteudo) between 1 and 60000),
  autor bigint not null,
  nome_autor text not null,
  quando timestamptz not null default clock_timestamp(),
  primary key(revenda_id,id),
  unique(revenda_id,chave),
  unique(revenda_id,negociacao,grupo,versao),
  foreign key(revenda_id,modelo,grupo) references app_private.documento_modelos(revenda_id,id,grupo),
  foreign key(revenda_id,negociacao) references app_private.negociacoes(revenda_id,id),
  foreign key(revenda_id,autor) references app_private.usuario_revenda(revenda_id,usuario_id)
);
create index documento_emissoes_modelo on app_private.documento_emissoes(revenda_id,modelo,grupo);
create index documento_emissoes_autor on app_private.documento_emissoes(revenda_id,autor);

-- Os nomes e endereços dos signatários ficam apenas no evento de envio.
-- A combinação de ordem, índice e evento terminal impede completude em dobro.
create table app_private.documento_eventos (
  revenda_id bigint not null,
  id uuid not null default gen_random_uuid(),
  documento uuid not null,
  ordem integer not null check(ordem between 1 and 9),
  acao text not null check(acao in ('enviar','assinar','recusar','cancelar')),
  indice integer check(indice between 0 and 7),
  prazo date,
  signatarios jsonb,
  motivo text check(length(motivo) between 1 and 240),
  concluido boolean not null default false,
  autor bigint not null,
  quando timestamptz not null default clock_timestamp(),
  primary key(revenda_id,id),
  unique(revenda_id,documento,ordem),
  foreign key(revenda_id,documento) references app_private.documento_emissoes(revenda_id,id),
  foreign key(revenda_id,autor) references app_private.usuario_revenda(revenda_id,usuario_id),
  check((acao='enviar')=(prazo is not null)),
  check((acao='enviar')=(signatarios is not null)),
  check(acao<>'enviar' or (ordem=1 and jsonb_typeof(signatarios)='array' and jsonb_array_length(signatarios) between 1 and 8)),
  check((acao in ('recusar','assinar'))=(indice is not null)),
  check((acao in ('cancelar','recusar'))=(motivo is not null)),
  check(not concluido or acao='assinar')
);
create index documento_eventos_autor on app_private.documento_eventos(revenda_id,autor);
create unique index documento_eventos_pessoa on app_private.documento_eventos(revenda_id,documento,indice)
  where indice is not null;
create unique index documento_eventos_fim on app_private.documento_eventos(revenda_id,documento)
  where concluido or acao in ('cancelar','recusar');

alter table app_private.documento_modelos enable row level security;
alter table app_private.documento_emissoes enable row level security;
alter table app_private.documento_eventos enable row level security;
revoke all on app_private.documento_modelos,app_private.documento_emissoes,app_private.documento_eventos
  from public,anon,authenticated,service_role;

-- A mesma transação do distrato fecha os envelopes em aberto, inclusive
-- rascunhos. Uma confirmação posterior não pode reativar o documento.
create function app_private.encerrar_documentos()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  insert into app_private.documento_eventos(revenda_id,documento,ordem,acao,motivo,autor)
    select e.revenda_id,e.id,coalesce(max(v.ordem),0)+1,'cancelar',
      case when new.estado='Revertida' then 'Negociação revertida' else 'Negociação cancelada' end,new.autor
    from app_private.documento_emissoes e left join app_private.documento_eventos v
      on v.revenda_id=e.revenda_id and v.documento=e.id
    where e.revenda_id=new.revenda_id and e.negociacao=new.negociacao
    group by e.revenda_id,e.id
    having not coalesce(bool_or(v.concluido or v.acao in ('cancelar','recusar')),false);
  return new;
end;
$$;
create trigger encerrar_documentos after insert on app_private.negociacao_historico
  for each row when (new.estado in ('Cancelada','Revertida')) execute function app_private.encerrar_documentos();

-- Repertório WinAnsi do PDF. Somente o corpo aceita tabulações e quebras
-- de linha. Recusar uma emissão incompatível preserva o cadastro de origem.
create function app_private.texto_documento(v text,limite integer,multilinha boolean default false)
returns boolean language sql immutable security invoker set search_path='' as $$
  select coalesce(length(v) between 1 and limite and replace(v,chr(160),' ') ~ '[^[:space:]]'
    and normalize(case when multilinha then translate(v,E'\r\n\t','') else v end) collate "C"
      !~ U&'[^\0020-\007E\00A0-\00FF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]',false);
$$;

create function app_private.reais_documento(v bigint)
returns text language sql immutable strict security invoker set search_path='' as $$
  select 'R$ '||translate(to_char(v::numeric/100,'FM999,999,990.00'),',.','.,');
$$;

-- Sem SQL dinâmico ou substituições sobre a saída. Os nomes de clientes,
-- por exemplo, podem conter chaves e não serão avaliados como variáveis.
create function app_private.renderizar_documento(modelo text,valores jsonb default null)
returns text language plpgsql immutable security invoker set search_path='' as $$
declare
  resto text:=modelo;
  saida text:='';
  inicio integer;
  fim integer;
  variavel text;
  trecho text;
begin
  loop
    inicio:=strpos(resto,'{{');
    trecho:=case when inicio=0 then resto else left(resto,inicio-1) end;
    if trecho ~ '[{}]' then
      raise sqlstate 'PT422' using message='Delimitador incompleto',detail='texto';
    end if;
    saida:=saida||trecho;
    exit when inicio=0;
    resto:=substr(resto,inicio+2);
    fim:=strpos(resto,'}}');
    if fim<2 then raise sqlstate 'PT422' using message='Variável incompleta',detail='texto'; end if;
    variavel:=left(resto,fim-1);
    if variavel not in ('cliente.nome','veiculo.placa','veiculo.modelo','negociacao.numero',
      'negociacao.tipo','negociacao.total','pagamentos.tabela','loja.nome','consignacao.proprietario',
      'consignacao.prazo','consignacao.repasse') then
      raise sqlstate 'PT422' using message='Variável desconhecida',detail='texto';
    end if;
    if valores is not null then
      if valores->>variavel is null then
        raise sqlstate 'PT422' using message='Campo indisponível nesta negociação',detail='texto';
      end if;
      saida:=saida||(valores->>variavel);
      if length(saida)>60000 then
        raise sqlstate 'PT422' using message='Texto emitido muito longo',detail='texto';
      end if;
    end if;
    resto:=substr(resto,fim+2);
  end loop;
  return saida;
end;
$$;

create function app_private.publicar_modelo(n app_private.negociacoes,usuario bigint,nome text,d jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  unidade bigint:=n.revenda_id;
  chave_nova uuid:=app_private.identificador_negociacao(d,'chave');
  anterior_id uuid;
  modelo app_private.documento_modelos%rowtype;
  grupo_id uuid:=gen_random_uuid();
  proxima integer:=1;
begin
  if d ? 'anterior' then
    anterior_id:=app_private.identificador_negociacao(jsonb_build_object('modelo',d->'anterior'),'modelo');
  end if;
  if jsonb_typeof(d->'titulo') is distinct from 'string' or not app_private.texto_documento(d->>'titulo',100) then
    raise sqlstate 'PT422' using message='Título inválido',detail='titulo';
  end if;
  if jsonb_typeof(d->'texto') is distinct from 'string' or not app_private.texto_documento(d->>'texto',6000,true) then
    raise sqlstate 'PT422' using message='Texto inválido',detail='texto';
  end if;
  perform app_private.renderizar_documento(d->>'texto');
  select * into modelo from app_private.documento_modelos m where m.revenda_id=unidade and m.chave=chave_nova;
  if found then
    if modelo.autor=usuario and modelo.negociacao=n.id and modelo.anterior is not distinct from anterior_id
      and modelo.titulo=d->>'titulo' and modelo.texto=d->>'texto' then return; end if;
    raise sqlstate 'PT409' using message='Chave já utilizada',detail='chave';
  end if;
  if exists(select from app_private.documento_emissoes e where e.revenda_id=unidade and e.chave=chave_nova) then
    raise sqlstate 'PT409' using message='Chave já utilizada',detail='chave';
  end if;
  if anterior_id is not null then
    select * into modelo from app_private.documento_modelos m where m.revenda_id=unidade and m.id=anterior_id;
    if not found then raise sqlstate 'PT404' using message='Modelo indisponível',detail='modelo'; end if;
    if exists(select from app_private.documento_modelos m where m.revenda_id=unidade
      and m.grupo=modelo.grupo and m.versao>modelo.versao) then
      raise sqlstate 'PT409' using message='Versão do modelo desatualizada',detail='modelo';
    end if;
    grupo_id:=modelo.grupo;
    proxima:=modelo.versao+1;
  end if;
  insert into app_private.documento_modelos(revenda_id,chave,negociacao,grupo,anterior,versao,titulo,texto,autor,nome_autor)
    values(unidade,chave_nova,n.id,grupo_id,anterior_id,proxima,d->>'titulo',d->>'texto',usuario,nome);
end;
$$;

create function app_private.emitir_documento(n app_private.negociacoes,usuario bigint,nome text,unidade_nome text,d jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  unidade bigint:=n.revenda_id;
  chave_nova uuid:=app_private.identificador_negociacao(d,'chave');
  modelo_id uuid:=app_private.identificador_negociacao(d,'modelo');
  modelo app_private.documento_modelos%rowtype;
  anterior app_private.documento_emissoes%rowtype;
  proxima integer:=1;
  placa text;
  veiculo text;
  prazo text;
  tabela text;
  valores jsonb;
  resultado text;
begin
  if jsonb_typeof(d->'versao') is distinct from 'number' or d->>'versao' !~ '^[1-9][0-9]{0,9}$' then
    raise sqlstate 'PT422' using message='Versão inválida',detail='versao';
  end if;
  select * into anterior from app_private.documento_emissoes e where e.revenda_id=unidade and e.chave=chave_nova;
  if found then
    if anterior.autor=usuario and anterior.negociacao=n.id and anterior.modelo=modelo_id
      and anterior.versao_negociacao::text=d->>'versao' then return; end if;
    raise sqlstate 'PT409' using message='Chave já utilizada',detail='chave';
  end if;
  if exists(select from app_private.documento_modelos m where m.revenda_id=unidade and m.chave=chave_nova) then
    raise sqlstate 'PT409' using message='Chave já utilizada',detail='chave';
  end if;
  if n.versao::text<>d->>'versao' then
    raise sqlstate 'PT409' using message='Negociação alterada',detail='versao';
  end if;
  if n.estado not in ('Aprovada','Finalizada') then
    raise sqlstate 'PT409' using message='Negociação indisponível para emissão',detail='estado';
  end if;
  select * into modelo from app_private.documento_modelos m where m.revenda_id=unidade and m.id=modelo_id;
  if not found then raise sqlstate 'PT404' using message='Modelo indisponível',detail='modelo'; end if;
  if exists(select from app_private.documento_modelos m where m.revenda_id=unidade
    and m.grupo=modelo.grupo and m.versao>modelo.versao) then
    raise sqlstate 'PT409' using message='Versão do modelo desatualizada',detail='modelo';
  end if;
  select * into anterior from app_private.documento_emissoes e
    where e.revenda_id=unidade and e.negociacao=n.id and e.grupo=modelo.grupo order by e.versao desc limit 1;
  if found then
    if not exists(select from app_private.documento_eventos v where v.revenda_id=unidade
      and v.documento=anterior.id and v.acao in ('cancelar','recusar')) then
      raise sqlstate 'PT409' using message='Existe uma emissão vigente',detail='estado';
    end if;
    proxima:=anterior.versao+1;
  end if;

  if n.tipo='Compra' then
    placa:=coalesce(n.pedido#>>'{entrada,placa}','');
    veiculo:=n.pedido#>>'{entrada,modelo}';
  else
    select coalesce(c.placa,''),c.modelo,c.entrada->>'prazo' into strict placa,veiculo,prazo
      from app_private.ciclos_estoque c where c.revenda_id=unidade and c.id=n.ciclo for share;
  end if;
  -- As condições já fazem parte do acordo aprovado, antes mesmo de emitir
  -- títulos. Baixas e estornos futuros não mudam o quadro de parcelas.
  select coalesce(string_agg(format('%s. %s · %s · %s',p.pos,p.item->>'forma',
    app_private.reais_documento((p.item->>'valor')::bigint),
    to_char((p.item->>'vencimento')::date,'DD/MM/YYYY')),E'\n' order by p.pos),'') into tabela
    from jsonb_array_elements(n.pedido->'pagamentos') with ordinality p(item,pos);
  valores:=jsonb_build_object('cliente.nome',n.cliente_nome,'veiculo.placa',placa,'veiculo.modelo',veiculo,
    'negociacao.numero',n.numero,'negociacao.tipo',n.tipo,'negociacao.total',app_private.reais_documento(n.total),
    'pagamentos.tabela',tabela,'loja.nome',unidade_nome);
  if n.repasse is not null then
    valores:=valores||jsonb_build_object('consignacao.proprietario',n.nome_proprietario,
      'consignacao.prazo',to_char(prazo::date,'DD/MM/YYYY'),'consignacao.repasse',app_private.reais_documento(n.repasse));
  end if;
  resultado:=app_private.renderizar_documento(modelo.texto,valores);
  if not app_private.texto_documento(resultado,60000,true)
    or not app_private.texto_documento(n.cliente_nome,150)
    or not app_private.texto_documento(nome,100)
    or not app_private.texto_documento(unidade_nome,100) then
    raise sqlstate 'PT422' using message='Conteúdo incompatível com o PDF',detail='texto';
  end if;
  insert into app_private.documento_emissoes(revenda_id,chave,negociacao,versao_negociacao,grupo,modelo,versao,
    numero,tipo,loja,cliente,placa,total,conteudo,autor,nome_autor)
    values(unidade,chave_nova,n.id,n.versao,modelo.grupo,modelo.id,proxima,
      n.numero,n.tipo,unidade_nome,n.cliente_nome,placa,n.total,resultado,usuario,nome);
end;
$$;

create function app_private.signatarios_documento(lista jsonb)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare
  s jsonb;
  email text;
  usados text[]:='{}';
  resultado jsonb:='[]';
begin
  if jsonb_typeof(lista) is distinct from 'array' then
    raise sqlstate 'PT422' using message='Informe os signatários',detail='signatarios';
  end if;
  if jsonb_array_length(lista) not between 1 and 8 then
    raise sqlstate 'PT422' using message='Quantidade inválida',detail='signatarios';
  end if;
  for s in select value from jsonb_array_elements(lista) loop
    if jsonb_typeof(s)<>'object' then
      raise sqlstate 'PT422' using message='Signatário inválido',detail='signatarios';
    end if;
    email:=lower(btrim(s->>'email'));
    if s-array['nome','email','papel']<>'{}'
      or jsonb_typeof(s->'nome') is distinct from 'string'
      or jsonb_typeof(s->'papel') is distinct from 'string'
      or jsonb_typeof(s->'email') is distinct from 'string'
      or not app_private.texto_documento(s->>'nome',100)
      or not app_private.texto_documento(s->>'papel',50)
      or not app_private.texto_documento(s->>'email',254)
      or email !~ '^[^@[:space:]]+@[^@[:space:].]+([.][^@[:space:].]+)+$'
      or email=any(usados) then
      raise sqlstate 'PT422' using message='Confira nomes, papéis e endereços distintos',detail='signatarios';
    end if;
    usados:=array_append(usados,email);
    resultado:=resultado||jsonb_build_object('nome',btrim(s->>'nome'),'email',email,'papel',btrim(s->>'papel'));
  end loop;
  return resultado;
end;
$$;

create function app_private.movimentar_documento(n app_private.negociacoes,e app_private.documento_emissoes,
  usuario bigint,acao_pedida text,d jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  unidade bigint:=n.revenda_id;
  ultimo app_private.documento_eventos%rowtype;
  envio app_private.documento_eventos%rowtype;
  hoje date:=(clock_timestamp() at time zone 'America/Sao_Paulo')::date;
  prazo_envio date;
  posicao integer;
  resultado text;
  razao text;
  fechar boolean:=false;
begin
  if n.estado not in ('Aprovada','Finalizada') or exists(select from app_private.documento_emissoes z
      where z.revenda_id=unidade and z.negociacao=n.id and z.grupo=e.grupo and z.versao>e.versao) then
    raise sqlstate 'PT409' using message='Documento sem vigência',detail='estado';
  end if;
  select * into ultimo from app_private.documento_eventos v where v.revenda_id=unidade
    and v.documento=e.id order by v.ordem desc limit 1;
  if ultimo.acao in ('cancelar','recusar') then
    raise sqlstate 'PT409' using message='Envelope encerrado',detail='estado';
  end if;
  if acao_pedida='enviar' then
    if ultimo.id is not null then
      raise sqlstate 'PT409' using message='Documento já enviado',detail='estado';
    end if;
    if jsonb_typeof(d->'prazo') is distinct from 'string' then
      raise sqlstate 'PT422' using message='Prazo inválido',detail='prazo';
    end if;
    prazo_envio:=app_private.data_negociacao(d->>'prazo','prazo');
    if prazo_envio<hoje then
      raise sqlstate 'PT422' using message='Prazo vencido',detail='prazo';
    end if;
    insert into app_private.documento_eventos(revenda_id,documento,ordem,acao,prazo,signatarios,autor)
      values(unidade,e.id,1,'enviar',prazo_envio,app_private.signatarios_documento(d->'signatarios'),usuario);
    return;
  elsif acao_pedida='cancelar' then
    if ultimo.concluido then
      raise sqlstate 'PT409' using message='Documento já concluído',detail='estado';
    end if;
    resultado:='cancelar';
  else
    select * into envio from app_private.documento_eventos v where v.revenda_id=unidade
      and v.documento=e.id and v.acao='enviar';
    if not found then raise sqlstate 'PT409' using message='Envio ausente',detail='estado'; end if;
    if envio.prazo<hoje then
      raise sqlstate 'PT409' using message='Prazo vencido',detail='prazo';
    end if;
    resultado:=d->>'resultado';
    if resultado is null or resultado not in ('assinar','recusar')
      or jsonb_typeof(d->'indice') is distinct from 'number' or d->>'indice' !~ '^[0-7]$' then
      raise sqlstate 'PT422' using message='Evento inválido',detail='evento';
    end if;
    posicao:=(d->>'indice')::integer;
    if posicao>=jsonb_array_length(envio.signatarios) or (resultado='assinar' and d ? 'motivo') then
      raise sqlstate 'PT422' using message='Retorno inválido',detail='evento';
    end if;
    if exists(select from app_private.documento_eventos v where v.revenda_id=unidade
      and v.documento=e.id and v.indice=posicao and v.acao='assinar') then
      if resultado='assinar' then return; end if;
      raise sqlstate 'PT409' using message='Signatário já confirmou',detail='evento';
    end if;
    if ultimo.concluido then
      raise sqlstate 'PT409' using message='Documento já concluído',detail='estado';
    end if;
    if resultado='assinar' then
      select count(*)+1=jsonb_array_length(envio.signatarios) into fechar
        from app_private.documento_eventos v where v.revenda_id=unidade and v.documento=e.id and v.acao='assinar';
    end if;
  end if;
  if resultado in ('recusar','cancelar') then
    if jsonb_typeof(d->'motivo') is distinct from 'string' or not app_private.texto_documento(d->>'motivo',240,true) then
      raise sqlstate 'PT422' using message='Informe o motivo',detail='motivo';
    end if;
    razao:=btrim(d->>'motivo');
  end if;
  insert into app_private.documento_eventos(revenda_id,documento,ordem,acao,indice,motivo,concluido,autor)
    values(unidade,e.id,coalesce(ultimo.ordem,0)+1,resultado,posicao,razao,fechar,usuario);
end;
$$;

create function app_private.painel_documentos(unidade bigint,negociacao_id uuid,selecionado uuid,simulacao boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  with documentos as (
    select e.id,e.quando,jsonb_strip_nulls(jsonb_build_object(
      'id',e.id,'modelo',e.modelo,'grupo',e.grupo,'versaoModelo',m.versao,'versao',e.versao,
      'titulo',m.titulo,'conteudo',e.conteudo,'numero',e.numero,'tipo',e.tipo,'loja',e.loja,
      'cliente',e.cliente,'placa',e.placa,'total',e.total,'quando',e.quando,'autor',e.nome_autor,
      'estado',case when u.acao is null then 'Rascunho' when u.concluido then 'Assinado'
        when u.acao='cancelar' then 'Cancelado' when u.acao='recusar' then 'Recusado' else 'Pendente' end,
      'signatarios',coalesce((select jsonb_agg(s.pessoa||jsonb_build_object('assinadoEm',a.quando) order by s.pos)
        from jsonb_array_elements(envio.signatarios) with ordinality s(pessoa,pos)
        left join app_private.documento_eventos a on a.revenda_id=e.revenda_id and a.documento=e.id
          and a.acao='assinar' and a.indice=s.pos-1),'[]'),
      'prazo',envio.prazo,'motivo',u.motivo,'concluidoEm',case when u.concluido then u.quando end
    )) as item
    from app_private.documento_emissoes e
    join app_private.documento_modelos m on m.revenda_id=e.revenda_id and m.id=e.modelo
    left join app_private.documento_eventos envio on envio.revenda_id=e.revenda_id
      and envio.documento=e.id and envio.acao='enviar'
    left join lateral (select v.acao,v.concluido,v.motivo,v.quando from app_private.documento_eventos v
      where v.revenda_id=e.revenda_id and v.documento=e.id order by v.ordem desc limit 1) u on true
    where e.revenda_id=unidade and e.negociacao=negociacao_id and (selecionado is null or e.id=selecionado)
  )
  select jsonb_build_object('simulacao',simulacao,
    'modelos',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'grupo',m.grupo,'versao',m.versao,
      'titulo',m.titulo,'texto',m.texto,'quando',m.quando,'autor',m.nome_autor)
      order by m.quando desc,m.versao desc,m.id) from app_private.documento_modelos m where m.revenda_id=unidade),'[]'),
    'documentos',coalesce((select jsonb_agg(d.item order by d.quando desc,d.id) from documentos d),'[]'));
$$;

-- Mesma ordem de travas de rp_negociacoes. O vínculo, o perfil e a sessão
-- são revalidados depois de aguardar a revenda, inclusive no download.
create function app_private.operar_documentos(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  unidade bigint;
  usuario bigint;
  nome text;
  unidade_nome text;
  restrita boolean;
  d jsonb:=p_dados;
  somente_leitura boolean:=p_acao in ('listar','obter');
  negociacao_id uuid;
  documento_id uuid;
  n app_private.negociacoes%rowtype;
  e app_private.documento_emissoes%rowtype;
  campos text[];
begin
  select s.revenda_id,s.usuario_id into unidade,usuario from app_private.sessao_atual() s;
  if not found then raise sqlstate 'PT401' using message='Sessão inválida'; end if;
  if p_loja is distinct from unidade::text then
    raise sqlstate 'PT404' using message='Unidade indisponível',detail='negociacao';
  end if;
  if somente_leitura then
    select r.producao_restrita,r.nome_conta into restrita,unidade_nome
      from app_private.revendas r where r.id=unidade for share;
  else
    select r.producao_restrita,r.nome_conta into restrita,unidade_nome
      from app_private.revendas r where r.id=unidade for no key update;
  end if;
  perform from app_private.sessoes s where s.id::text=(select auth.jwt()->>'session_id')
    and s.revenda_id=unidade and s.usuario_id=usuario and s.revogada_em is null for share;
  perform from app_private.usuario_revenda v where v.revenda_id=unidade and v.usuario_id=usuario for share;
  if not exists(select from app_private.sessao_atual() s where s.revenda_id=unidade and s.usuario_id=usuario) then
    raise sqlstate 'PT401' using message='Sessão inválida';
  end if;
  select equipe.nome into nome from app_private.equipe equipe join app_private.usuario_revenda v using(revenda_id,usuario_id)
    where equipe.revenda_id=unidade and equipe.usuario_id=usuario and equipe.perfil='Revenda'
      and v.ativo and v.gerencia_custos for share of equipe;
  if not found then raise sqlstate 'PT403' using message='Documentos restritos à gestão'; end if;
  -- Uma loja sem restrição por si só não habilita os eventos de teste.
  -- O indicador é configurado na conexão do simulador local, fora do pedido.
  restrita:=restrita or current_setting('rp.piloto_documentos',true) is distinct from 'ativo';
  if restrita and p_acao in ('enviar','evento') then
    raise sqlstate 'PT403' using message='Simulação indisponível nesta loja';
  end if;
  if jsonb_typeof(d) is distinct from 'object' or octet_length(d::text)>32768 then
    raise sqlstate 'PT422' using message='Dados inválidos',detail='dados';
  end if;
  negociacao_id:=app_private.identificador_negociacao(d,'negociacao');
  if somente_leitura then
    select * into n from app_private.negociacoes x where x.revenda_id=unidade and x.id=negociacao_id for share;
  else
    select * into n from app_private.negociacoes x where x.revenda_id=unidade and x.id=negociacao_id for update;
  end if;
  if not found then raise sqlstate 'PT404' using message='Negociação ausente',detail='negociacao'; end if;
  campos:=case p_acao
    when 'listar' then array['negociacao']
    when 'publicar' then array['negociacao','chave','titulo','texto','anterior']
    when 'emitir' then array['negociacao','chave','versao','modelo']
    when 'obter' then array['negociacao','documento']
    when 'enviar' then array['negociacao','documento','prazo','signatarios']
    when 'cancelar' then array['negociacao','documento','motivo']
    when 'evento' then array['negociacao','documento','indice','resultado','motivo']
  end;
  if campos is null or d-campos<>'{}' then
    raise sqlstate 'PT422' using message='Campos inválidos',detail='dados';
  end if;
  if p_acao='publicar' then
    perform app_private.publicar_modelo(n,usuario,nome,d);
  elsif p_acao='emitir' then
    perform app_private.emitir_documento(n,usuario,nome,unidade_nome,d);
  elsif p_acao in ('obter','enviar','cancelar','evento') then
    documento_id:=app_private.identificador_negociacao(d,'documento');
    select * into e from app_private.documento_emissoes x
      where x.revenda_id=unidade and x.negociacao=n.id and x.id=documento_id for share;
    if not found then raise sqlstate 'PT404' using message='Documento ausente',detail='documento'; end if;
    if p_acao<>'obter' then
      perform app_private.movimentar_documento(n,e,usuario,p_acao,d);
      documento_id:=null;
    end if;
  end if;
  return app_private.painel_documentos(unidade,n.id,documento_id,not restrita);
end;
$$;

create function public.rp_documentos(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select app_private.operar_documentos(p_loja,p_acao,p_dados);
$$;

revoke all on function app_private.encerrar_documentos(),app_private.texto_documento(text,integer,boolean),
  app_private.reais_documento(bigint),app_private.renderizar_documento(text,jsonb),
  app_private.publicar_modelo(app_private.negociacoes,bigint,text,jsonb),
  app_private.emitir_documento(app_private.negociacoes,bigint,text,text,jsonb),
  app_private.signatarios_documento(jsonb),
  app_private.movimentar_documento(app_private.negociacoes,app_private.documento_emissoes,bigint,text,jsonb),
  app_private.painel_documentos(bigint,uuid,uuid,boolean),app_private.operar_documentos(text,text,jsonb),
  public.rp_documentos(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function app_private.operar_documentos(text,text,jsonb),public.rp_documentos(text,text,jsonb)
  to authenticated;
