-- F6. Destinos simulados por loja. Sem chaves de acesso ou tráfego externo.
create table app_private.anuncios_loja (
  revenda_id bigint primary key references app_private.revendas(id),
  autorizador bigint,
  ultima timestamptz,
  config jsonb not null default '{"automatico":false,"pausada":false,"intervalo":15,"modelo":"{marca} {modelo} {versao} · {ano} · {km} km","telefone":""}',
  contas jsonb not null default '{"site":{"id":"site","portal":"Site","nome":"Site da loja","ativa":true,"publicar":true,"receber":false,"quadro":"Vendas","showroom":true,"minimo":1,"contato":true}}'
);
create table app_private.anuncios_ficha (
  revenda_id bigint not null,
  ciclo uuid not null,
  versao integer not null default 0,
  km integer check(km between 0 and 9999999),
  vendido boolean not null default false,
  edicao jsonb not null default '{"acessorios":[],"tags":[],"site":"Normal","garantia":"","precoSite":null,"promocao":null,"personalizar":false,"precoPortais":null,"descricao":"","semContato":"","manual":false,"revisado":false,"regras":[]}',
  ofertas jsonb not null default '{}',
  primary key(revenda_id,ciclo),
  foreign key(revenda_id,ciclo) references app_private.ciclos_estoque(revenda_id,id)
);
alter table app_private.anuncios_loja enable row level security;
alter table app_private.anuncios_ficha enable row level security;
revoke all on app_private.anuncios_loja,app_private.anuncios_ficha from public,anon,authenticated,service_role;

-- Lê as dimensões declaradas no cabeçalho JPEG, incluindo fotos vindas do estoque.
create function app_private.fotos_anuncio(fotos text[])
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare
  foto text; cab bytea; i int; marcador int; tamanho int; largura int; altura int;
begin
  foreach foto in array fotos loop
    cab:=decode(substr(foto,24,87380),'base64');
    if length(cab)<12 or get_byte(cab,0)<>255 or get_byte(cab,1)<>216 then return false; end if;
    i:=2;
    loop
      if i+9>=length(cab) or get_byte(cab,i)<>255 then return false; end if;
      marcador:=get_byte(cab,i+1);
      tamanho:=256*get_byte(cab,i+2)+get_byte(cab,i+3);
      if tamanho<2 then return false; end if;
      if marcador in (192,193,194) then
        altura:=256*get_byte(cab,i+5)+get_byte(cab,i+6);
        largura:=256*get_byte(cab,i+7)+get_byte(cab,i+8);
        if tamanho<8 or largura<1280 or altura<960 or largura*3<>altura*4 then return false; end if;
        exit;
      end if;
      i:=i+2+tamanho;
    end loop;
  end loop;
  return true;
exception when data_exception then return false;
end;
$$;

create function app_private.validar_anuncio(ed jsonb,contas jsonb)
returns void language plpgsql immutable security invoker set search_path='' as $$
declare campo text; r jsonb; ids text[]:='{}';
begin
  if jsonb_typeof(ed) is distinct from 'object' then
    raise sqlstate 'PT422' using message='Ficha inválida',detail='edicao';
  end if;
  if ed-array['acessorios','tags','site','garantia','precoSite','promocao','personalizar','precoPortais',
    'descricao','semContato','manual','revisado','regras']<>'{}'
    or coalesce(ed->>'site','') not in ('Alta','Normal','Não publicar') then
    raise sqlstate 'PT422' using message='Exibição inválida',detail='edicao';
  end if;
  foreach campo in array array['personalizar','manual','revisado'] loop
    if jsonb_typeof(ed->campo) is distinct from 'boolean' then
      raise sqlstate 'PT422' using message='Confira a opção',detail=campo;
    end if;
  end loop;
  foreach campo in array array['garantia','descricao','semContato'] loop
    if jsonb_typeof(ed->campo) is distinct from 'string'
      or length(ed->>campo)>(case when campo='garantia' then 120 else 3000 end) then
      raise sqlstate 'PT422' using message='Texto inválido',detail=campo;
    end if;
  end loop;
  if ed->'revisado'='true' then
    foreach campo in array array['descricao','semContato'] loop
      if ed->>campo !~ '[^[:space:]]' or ed->>campo ~ '[{][^{}]*[}]' then
        raise sqlstate 'PT422' using message='Revise as descrições',detail=campo;
      end if;
    end loop;
  end if;
  -- Distinguir o DDD e os grupos de telefone de sequências como versão, ano e km.
  if ed->>'semContato' ~* '(@|www[.]|https?://|[a-z0-9-]+[.](com|net|me|br|link|org|io)([^a-z0-9]|$)|(^|[^0-9])[2-9][0-9]{3,4}[-.]?[0-9]{4}([^0-9]|$)|(^|[^0-9])([+]?55[ .-]*)?[(]?[0-9]{2}[)]?[ .-]*[0-9]{4,5}[ .-]*[0-9]{4}([^0-9]|$))' then
    raise sqlstate 'PT422' using message='Retire o contato deste texto',detail='semContato';
  end if;
  foreach campo in array array['precoSite','promocao','precoPortais'] loop
    if not ed ? campo or (ed->campo<>'null'::jsonb and
      (jsonb_typeof(ed->campo)<>'number' or ed->>campo !~ '^[1-9][0-9]{0,10}$')) then
      raise sqlstate 'PT422' using message='Preço inválido',detail='preco';
    end if;
  end loop;
  foreach campo in array array['acessorios','tags'] loop
    if jsonb_typeof(ed->campo) is distinct from 'array' then
      raise sqlstate 'PT422' using message='Lista inválida',detail=campo;
    end if;
    if jsonb_array_length(ed->campo)>(case when campo='tags' then 16 else 109 end)
      or exists(select from jsonb_array_elements(ed->campo) x where jsonb_typeof(x)<>'string'
        or length(btrim(x#>>'{}')) not between 1 and 80 or x#>>'{}' ~ '[[:cntrl:]]')
      or jsonb_array_length(ed->campo)<>(select count(distinct lower(x)) from jsonb_array_elements_text(ed->campo) x) then
      raise sqlstate 'PT422' using message='Confira as opções',detail=campo;
    end if;
  end loop;
  if jsonb_typeof(ed->'regras') is distinct from 'array' then
    raise sqlstate 'PT422' using message='Regras inválidas',detail='regra';
  end if;
  for r in select jsonb_array_elements(ed->'regras') loop
    if jsonb_typeof(r) is distinct from 'object' then raise sqlstate 'PT422' using message='Regra inválida',detail='regra'; end if;
    if r-array['conta','preco','versao','plano','destaque','opcionais']<>'{}' or r->>'conta'='site'
      or (r->>'conta')=any(ids) or jsonb_typeof(r->'destaque') is distinct from 'boolean'
      or jsonb_typeof(r->'versao') is distinct from 'string' or length(r->>'versao')>100
      or jsonb_typeof(r->'plano') is distinct from 'string' or length(r->>'plano')>100
      or jsonb_typeof(r->'opcionais') is distinct from 'string' or length(r->>'opcionais')>600 then
      raise sqlstate 'PT422' using message='Regra inválida',detail='regra';
    end if;
    if not (contas ? coalesce(r->>'conta','')) then raise sqlstate 'PT404' using message='Conta indisponível'; end if;
    if not r ? 'preco' or (r->'preco'<>'null'::jsonb and
      (jsonb_typeof(r->'preco')<>'number' or r->>'preco' !~ '^[1-9][0-9]{0,10}$')) then
      raise sqlstate 'PT422' using message='Preço inválido',detail='preco';
    end if;
    ids:=array_append(ids,r->>'conta');
  end loop;
end;
$$;

-- O consumidor interno compartilha as mesmas regras, sem forjar sessão de usuário.
create function app_private.painel_anuncios(loja bigint,p_acao text,d jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
<<painel>>
declare
  nome_loja text;
  minimo integer;
  agora timestamptz:=clock_timestamp();
  cfg jsonb;
  contas jsonb;
  conta text:=d->>'conta';
  ciclo text:=d->>'ciclo';
  destino jsonb;
  campo text;
  parametros jsonb;
  valor text;
  n integer;
  x record;
  canal record;
  ed jsonb;
  regra jsonb;
  texto text;
  base text;
  preco bigint;
  dados jsonb;
  evento text;
  veiculos jsonb:='[]';
  ofertas jsonb;
  visiveis jsonb;
  o jsonb;
  versao integer;
  acao text;
  erro text;
  acionar boolean;
  selecionado boolean;
  retirar boolean;
  mudou boolean;
  executar boolean;
  apto boolean;
  pendencias text[];
  externo text;
  resultado text:=coalesce(d->>'resultado','ok');
  inicial constant jsonb:='{"estado":"Não publicado","versao":0,"externo":null,"ativa":false,"pendente":false,"incerta":false,"acao":"","erro":"","precoPublicado":null,"destaque":false,"logs":[]}';
begin
  select coalesce(r.nome_conta,'Loja'),r.minimo_fotos,al.config,al.contas
    into nome_loja,minimo,cfg,contas from app_private.revendas r
    join app_private.anuncios_loja al on al.revenda_id=r.id where r.id=loja;
  acionar:=p_acao in ('publicar','atualizar','remover','destacar','conciliar','retorno');
  for x in
    select c.id,c.placa,c.modelo,c.entrada,c.versao estoque,c.opcionais,c.total_fotos,app_private.fotos_anuncio(c.fotos) fotos_aptas,c.bloqueado,c.venda,
      c.encerrado_em is not null encerrado,f.edicao,f.versao,f.ofertas,f.vendido,
      coalesce(f.km,(c.entrada->>'km')::integer) km,a.status,a.recebimento,
      exists(select from jsonb_array_elements(a.ordens) i where i->>'status'<>'Finalizado') servicos
      from app_private.anuncios_ficha f
      join app_private.ciclos_estoque c on c.revenda_id=f.revenda_id and c.id=f.ciclo
      left join app_private.avaliacoes a on a.revenda_id=f.revenda_id and a.ciclo=f.ciclo
      where f.revenda_id=loja order by (f.vendido or c.bloqueado or c.encerrado_em is not null) desc,c.criado desc,c.id
  loop
    ed:=x.edicao;
    ofertas:=x.ofertas;
    visiveis:='[]';
    if p_acao='regenerar' and ed->'manual'='false' and not x.vendido and not x.encerrado
      and (ciclo is null or ciclo=x.id::text) then
      parametros:=jsonb_build_object('marca',x.entrada->>'marca','modelo',x.modelo,'versao',x.entrada->>'versaoModelo',
        'ano',x.entrada->>'anoModelo','km',x.km,'opcionais',x.opcionais,'garantia',ed->>'garantia','loja',nome_loja);
      texto:=cfg->>'modelo';
      for campo,valor in select key,value from jsonb_each_text(parametros) loop
        texto:=replace(texto,'{'||campo||'}',coalesce(valor,''));
      end loop;
      texto:=regexp_replace(texto,'[{](?!telefone[}])[^{}]*[}]','','g');
      base:=btrim(replace(texto,'{telefone}',''));
      texto:=btrim(replace(texto,'{telefone}',cfg->>'telefone'));
      ed:=ed||jsonb_build_object('descricao',texto,'semContato',base,'revisado',false);
      perform app_private.validar_anuncio(ed,contas);
      if ed<>x.edicao then
        update app_private.anuncios_ficha f set edicao=ed,versao=f.versao+1
          where f.revenda_id=loja and f.ciclo=x.id returning f.versao into x.versao;
      end if;
    end if;
    pendencias:='{}';
    if x.status is distinct from 'Aprovada' then pendencias:=array_append(pendencias,'Avaliação'); end if;
    if x.recebimento->'fechado' is distinct from 'true'::jsonb then pendencias:=array_append(pendencias,'Recebimento'); end if;
    if x.servicos then pendencias:=array_append(pendencias,'Serviços'); end if;
    if x.bloqueado then pendencias:=array_append(pendencias,'Bloqueio'); end if;
    if x.vendido or x.encerrado then pendencias:=array_append(pendencias,'Venda'); end if;
    if x.venda<=0 then pendencias:=array_append(pendencias,'Precificação'); end if;
    if x.total_fotos<minimo then pendencias:=array_append(pendencias,'Fotos'); end if;
    if not x.fotos_aptas then pendencias:=array_append(pendencias,'Fotos em 4:3 de pelo menos 1280 × 960 px'); end if;
    if ed->'revisado'<>'true' then pendencias:=array_append(pendencias,'Revisão'); end if;
    apto:=cardinality(pendencias)=0;

    for canal in select key,value from jsonb_each(contas)
      order by (ofertas->key->>'acao'='remover' and ofertas->key->>'pendente'='true') desc nulls last,key
    loop
      destino:=canal.value;
      selecionado:=(ciclo is null or ciclo=x.id::text) and (conta is null or conta=canal.key);
      select i into regra from jsonb_array_elements(ed->'regras') i where i->>'conta'=canal.key;
      preco:=case when canal.key='site' then coalesce((ed->>'promocao')::bigint,(ed->>'precoSite')::bigint,x.venda)
        when ed->'personalizar'='true' then coalesce((regra->>'preco')::bigint,(ed->>'precoPortais')::bigint,x.venda)
        else x.venda end;
      texto:=case when destino->'contato'='true' then ed->>'descricao' else ed->>'semContato' end;
      dados:=jsonb_build_object('preco',preco,'descricao',texto,'km',x.km,'estoque',x.estoque,'versao',regra->>'versao',
        'plano',regra->>'plano','opcionais',regra->>'opcionais','tags',ed->'tags','acessorios',ed->'acessorios',
        'garantia',ed->'garantia','site',case when canal.key='site' then ed->'site' end,
        'destaque',coalesce(regra->'destaque','false'::jsonb));
      o:=coalesce(ofertas->canal.key,inicial);
      versao:=(o->>'versao')::int;
      retirar:=x.encerrado or x.vendido or x.bloqueado or destino->'publicar'<>'true'
        or (canal.key='site' and ed->>'site'='Não publicar')
        or (destino->'showroom'='true' and x.entrada->>'canal'<>'Showroom');
      mudou:=o->'alvo' is distinct from dados;
      evento:=null;
      acao:=null;
      if selecionado and acionar and p_acao<>'retorno' and d->'versao' is distinct from to_jsonb(versao) then
        raise sqlstate 'PT409' using message='Oferta alterada',detail='versao';
      end if;
      if retirar then
        if selecionado and p_acao in ('publicar','atualizar','destacar') then
          raise sqlstate 'PT409' using message='Oferta indisponível',detail='ciclo';
        end if;
        if (o->'ativa'='true' or o->'pendente'='true') and o->>'acao'<>'remover' then acao:='remover'; end if;
      elsif selecionado and p_acao in ('publicar','atualizar','remover','destacar') then
        if p_acao<>'remover' and not apto then
          raise sqlstate 'PT422' using message='Revise as pendências da ficha',detail='revisado';
        end if;
        if p_acao in ('atualizar','destacar') and o->'ativa'<>'true'::jsonb then
          raise sqlstate 'PT409' using message='Publique primeiro',detail='ciclo';
        end if;
        if o->'incerta'='true' and p_acao<>'remover' then
          raise sqlstate 'PT409' using message='Concilie o envio',detail='resultado';
        end if;
        if p_acao<>'remover' or o->'ativa'='true' or o->'pendente'='true' then acao:=p_acao; end if;
      elsif o->>'acao'='remover' then
        null; -- A retirada explícita impede republicação automática.
      elsif o->'incerta'<>'true'::jsonb and apto and
        ((selecionado and p_acao='sincronizar') or cfg->'automatico'='true'::jsonb) and
        (mudou or (o->>'estado'='Com erro' and selecionado and p_acao='sincronizar')) then
        acao:=case when o->'ativa'='true' then 'atualizar' else 'publicar' end;
      elsif mudou and o->'ativa'='true' and o->'pendente'<>'true'::jsonb and o->>'estado'<>'Com erro' then
        o:=o||jsonb_build_object('estado','Desatualizado');
      end if;
      if acao is not null and not (o->'pendente'='true' and o->>'acao'=acao and not mudou) then
        versao:=versao+1;
        o:=o||jsonb_build_object('versao',versao,'acao',acao,'alvo',dados,'pendente',true,'incerta',false,
          'estado',case when acao='atualizar' and mudou then 'Desatualizado' else 'Na fila' end,'erro','');
        evento:=case when acao='remover' then 'Retirada prioritária na fila' else 'Na fila · '||acao end;
      end if;

      executar:=selecionado and o->'pendente'='true' and destino->'ativa'='true' and (
        (p_acao='processar' and cfg->'pausada'='false' and o->'incerta'='false')
        or (p_acao in ('conciliar','retorno') and o->'incerta'='true' and d->'versao'=to_jsonb(versao)));
      if selecionado and p_acao='conciliar' and o->'incerta'<>'true'::jsonb then
        raise sqlstate 'PT409' using message='Sem confirmação pendente',detail='resultado';
      end if;
      if executar then
        erro:=null;
        if o->>'acao'='remover' then
          o:=o||'{"ativa":false,"estado":"Não publicado","pendente":false,"incerta":false,"destaque":false,"erro":""}'::jsonb;
          evento:='Retirada confirmada';
        else
          if not apto then erro:='Confira as pendências de preparação e revisão.';
          elsif o->'alvo' is distinct from dados and o->'incerta'='false' then erro:='Dados alterados. Revise e atualize.';
          elsif x.total_fotos<(destino->>'minimo')::int or resultado='foto' then erro:='Confira as fotos da oferta.';
          elsif destino->>'portal'='Mobiauto' and btrim(coalesce(regra->>'versao',''))='' then erro:='Informe a versão do portal.';
          elsif texto !~ '[^[:space:]]' then erro:='Revise a descrição deste destino.';
          end if;
          if erro is not null then
            o:=o||jsonb_build_object('estado','Com erro','erro',erro,'pendente',false,'incerta',false);
            evento:=erro;
          else
            externo:=o->>'externo';
            if externo is null then
              select count(*)+1 into n from app_private.anuncios_ficha f
                where f.revenda_id=loja and f.ofertas->canal.key->>'externo' is not null;
              externo:='A-'||n;
            end if;
            if resultado='incerto' and p_acao='processar' then
              o:=o||jsonb_build_object('externo',externo,'estado','Na fila','incerta',true);
              evento:='Aguardando conciliação';
            else
              o:=o||jsonb_build_object('ativa',true,'externo',externo,'pendente',false,'incerta',false,
                'estado',case when o->'alvo'=dados then 'Publicado' else 'Desatualizado' end,
                'precoPublicado',o#>'{alvo,preco}','erro','',
                'destaque',o->>'acao'='destacar' or o#>'{alvo,destaque}'='true');
              evento:=case when p_acao in ('conciliar','retorno') then 'Confirmação conciliada'
                when o->>'acao'='destacar' then 'Destaque confirmado'
                when o->>'acao'='atualizar' then 'Atualização confirmada' else 'Publicação confirmada' end;
            end if;
          end if;
        end if;
      end if;
      if evento is not null then
        o:=jsonb_set(o,'{logs}',(o->'logs')||jsonb_build_array(jsonb_build_object(
          'quando',agora,'evento',evento,'versao',versao)));
      end if;
      if o<>inicial then ofertas:=jsonb_set(ofertas,array[canal.key],o); end if;
      visiveis:=visiveis||jsonb_build_array((o-'alvo')||jsonb_build_object(
        'conta',canal.key,'preco',preco,'descricao',texto));
    end loop;
    if ofertas<>x.ofertas then
      update app_private.anuncios_ficha f set ofertas=painel.ofertas where f.revenda_id=loja and f.ciclo=x.id;
    end if;
    if not x.encerrado then
      veiculos:=veiculos||jsonb_build_array(jsonb_build_object(
        'id',x.id,'placa',x.placa,'marca',x.entrada->'marca','modelo',x.modelo,'versaoModelo',x.entrada->'versaoModelo',
        'anoModelo',x.entrada->'anoModelo','cor',x.entrada->'cor','canal',x.entrada->'canal','km',x.km,
        'venda',x.venda,'opcionais',x.opcionais,'totalFotos',x.total_fotos,'bloqueado',x.bloqueado,
        'vendido',x.vendido,'apto',apto,'pendencias',pendencias,'versao',x.versao,'versaoEstoque',x.estoque,
        'edicao',ed,'ofertas',(select jsonb_agg(i order by i->>'conta') from jsonb_array_elements(visiveis) i)));
    end if;
  end loop;
  return jsonb_build_object('loja',nome_loja,'agora',agora,'config',cfg,
    'contas',(select jsonb_agg(value order by key) from jsonb_each(contas)),'veiculos',veiculos);
end;
$$;

create function app_private.operar_anuncios(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
<<interno>>
declare
  escopo record;
  loja bigint;
  autor bigint;
  nome_loja text;
  minimo integer;
  agora timestamptz:=clock_timestamp();
  d jsonb:=p_dados;
  cfg jsonb;
  contas jsonb;
  conta text:=d->>'conta';
  ciclo uuid;
  destino jsonb;
  campo text;
  fotos text[];
  alvo app_private.ciclos_estoque%rowtype;
  ficha app_private.anuncios_ficha%rowtype;
  entrega jsonb;
  chave text;
  anterior jsonb;
  acionar boolean;
  resultado text:=coalesce(d->>'resultado','ok');
begin
  select * into escopo from app_private.gestor_atual();
  loja:=escopo.loja;
  autor:=escopo.usuario;
  if p_loja is distinct from loja::text then raise sqlstate 'PT404' using message='Unidade ausente'; end if;
  -- A fila e a conciliação usam a mesma ordem de travas das outras operações da conta.
  select r.nome_conta,r.minimo_fotos into nome_loja,minimo from app_private.revendas r where r.id=loja for no key update;
  perform from app_private.sessoes s where s.id::text=(select auth.jwt()->>'session_id')
    and s.usuario_id=autor and s.revenda_id=loja for share;
  perform from app_private.usuario_revenda u where u.usuario_id=autor and u.revenda_id=loja for share;
  select * into escopo from app_private.gestor_atual();
  if escopo.loja<>loja or escopo.usuario<>autor then raise sqlstate 'PT404' using message='Unidade ausente'; end if;
  perform from app_private.equipe e where e.usuario_id=autor and e.revenda_id=loja and e.perfil='Revenda' for share;
  if not found then raise sqlstate 'PT403' using message='Anúncios restritos à gestão'; end if;
  if jsonb_typeof(d) is distinct from 'object' or p_acao is null or p_acao not in
    ('listar','conta','conexao','configurar','salvar','publicar','atualizar','remover','destacar',
      'sincronizar','processar','conciliar','retorno','venda','lead','regenerar') then
    raise sqlstate 'PT422' using message='Operação inválida',detail='acao';
  end if;
  insert into app_private.anuncios_loja(revenda_id) values(loja) on conflict do nothing;
  select al.config,al.contas into cfg,contas from app_private.anuncios_loja al where al.revenda_id=loja;
  insert into app_private.anuncios_ficha(revenda_id,ciclo)
    select loja,c.id from app_private.ciclos_estoque c where c.revenda_id=loja and c.encerrado_em is null
    on conflict do nothing;
  acionar:=p_acao in ('publicar','atualizar','remover','destacar','conciliar','retorno');
  if acionar or p_acao in ('conexao','lead') or d ? 'conta' then
    destino:=contas->conta;
    if destino is null then raise sqlstate 'PT404' using message='Conta indisponível'; end if;
  end if;
  if acionar or p_acao in ('salvar','venda') or d ? 'ciclo' then
    select * into alvo from app_private.ciclos_estoque c
      where c.revenda_id=loja and c.id::text=d->>'ciclo' and c.encerrado_em is null for update;
    if not found then raise sqlstate 'PT404' using message='Ciclo indisponível'; end if;
    ciclo:=alvo.id;
    select * into strict ficha from app_private.anuncios_ficha f
      where f.revenda_id=loja and f.ciclo=alvo.id for update;
  end if;

  if p_acao='conta' then
    if d-array['id','portal','nome','ativa','publicar','receber','quadro','showroom','minimo','contato']<>'{}'
      or coalesce(d->>'id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or jsonb_typeof(d->'nome') is distinct from 'string' or length(btrim(d->>'nome')) not between 1 and 80
      or d->>'nome' ~ '[[:cntrl:]]' or jsonb_typeof(d->'minimo') is distinct from 'number' or d->>'minimo' !~ '^[1-6]$' then
      raise sqlstate 'PT422' using message='Conta inválida',detail='conta';
    end if;
    foreach campo in array array['ativa','publicar','receber','showroom','contato'] loop
      if jsonb_typeof(d->campo) is distinct from 'boolean' then raise sqlstate 'PT422' using message='Regra inválida',detail='conta'; end if;
    end loop;
    if coalesce(d->>'portal','') not in ('Webmotors','OLX','Mobiauto','Na Pista') then
      raise sqlstate 'PT422' using message='Portal inválido',detail='portal';
    end if;
    if coalesce(d->>'quadro','') not in ('Vendas','Prospecção','Resgate') then
      raise sqlstate 'PT422' using message='Quadro inválido',detail='quadro';
    end if;
    if contas ? (d->>'id') and contas->(d->>'id')->>'portal'<>d->>'portal' then
      raise sqlstate 'PT409' using message='A conta já pertence a outro portal',detail='portal';
    end if;
    if contas ? (d->>'id') then
      d:=jsonb_set(d,'{ativa}',contas->(d->>'id')->'ativa');
    end if;
    contas:=jsonb_set(contas,array[d->>'id'],d);
  elsif p_acao='conexao' then
    if conta='site' or jsonb_typeof(d->'ativa') is distinct from 'boolean' then
      raise sqlstate 'PT422' using message='Conexão inválida',detail='conta';
    end if;
    contas:=jsonb_set(contas,array[conta,'ativa'],d->'ativa');
  elsif p_acao='configurar' then
    if d-array['automatico','pausada','intervalo','modelo','telefone']<>'{}'
      or jsonb_typeof(d->'automatico') is distinct from 'boolean' or jsonb_typeof(d->'pausada') is distinct from 'boolean'
      or jsonb_typeof(d->'intervalo') is distinct from 'number' or d->>'intervalo' !~ '^[1-9][0-9]{0,3}$'
      or (d->>'intervalo')::int>1440 then
      raise sqlstate 'PT422' using message='Confira o intervalo',detail='intervalo';
    end if;
    if jsonb_typeof(d->'telefone') is distinct from 'string' or length(d->>'telefone')>30
      or d->>'telefone' ~ '[[:cntrl:]]' then raise sqlstate 'PT422' using message='Telefone inválido',detail='telefone'; end if;
    if jsonb_typeof(d->'modelo') is distinct from 'string' or length(d->>'modelo')>2000 then
      raise sqlstate 'PT422' using message='Modelo inválido',detail='modelo';
    end if;
    cfg:=d;
  elsif p_acao='salvar' then
    if ficha.vendido then raise sqlstate 'PT409' using message='Venda já simulada',detail='ciclo'; end if;
    if d->'versao' is distinct from to_jsonb(ficha.versao) then
      raise sqlstate 'PT409' using message='Ficha alterada',detail='versao';
    end if;
    if d->'versaoEstoque' is distinct from to_jsonb(alvo.versao) then
      raise sqlstate 'PT409' using message='Estoque alterado',detail='versaoEstoque';
    end if;
    if jsonb_typeof(d->'km') is distinct from 'number' or d->>'km' !~ '^(0|[1-9][0-9]{0,6})$' then
      raise sqlstate 'PT422' using message='Quilometragem inválida',detail='km';
    end if;
    perform app_private.validar_anuncio(d->'edicao',contas);
    if d ? 'fotos' then
      fotos:=app_private.fotos_estoque(d->'fotos');
      if not app_private.fotos_anuncio(fotos) then
        raise sqlstate 'PT422' using message='Confira a proporção e as dimensões das fotos',detail='fotos';
      end if;
      update app_private.ciclos_estoque c set fotos=interno.fotos,versao=c.versao+1
        where c.revenda_id=loja and c.id=alvo.id and c.fotos is distinct from interno.fotos;
    end if;
    update app_private.anuncios_ficha f set edicao=d->'edicao',km=(d->>'km')::integer,versao=f.versao+1
      where f.revenda_id=loja and f.ciclo=alvo.id;
  elsif p_acao='venda' then
    update app_private.anuncios_ficha f set vendido=true,versao=f.versao+1
      where f.revenda_id=loja and f.ciclo=alvo.id and not f.vendido;
  elsif p_acao='processar' and resultado not in ('ok','foto','incerto') then
    raise sqlstate 'PT422' using message='Resultado inválido',detail='resultado';
  elsif p_acao='lead' then
    if not (destino->>'receber')::boolean or not (destino->>'ativa')::boolean then
      raise sqlstate 'PT409' using message='Captação desabilitada',detail='conta';
    end if;
    if d-array['conta','externo','evento','nome','telefone','email','mensagem']<>'{}'
      or jsonb_typeof(d->'evento') is distinct from 'string' or length(btrim(d->>'evento')) not between 1 and 100
      or d->>'evento' ~ '[[:cntrl:]]' then raise sqlstate 'PT422' using message='Evento inválido',detail='evento'; end if;
    chave:='anuncio:'||conta||':'||btrim(d->>'evento');
    select cl.entrega into anterior from app_private.crm_leads cl where cl.revenda_id=loja
      and cl.canal=destino->>'portal' and cl.chave=interno.chave;
    if found then
      select f.ciclo into ciclo from app_private.anuncios_ficha f where f.revenda_id=loja
        and f.ciclo::text=anterior->>'ciclo' and f.ofertas->conta->>'externo'=d->>'externo';
      if not found then raise sqlstate 'PT409' using message='Evento divergente',detail='evento'; end if;
    else
      select f.ciclo into ciclo from app_private.anuncios_ficha f join app_private.ciclos_estoque c
        on c.revenda_id=f.revenda_id and c.id=f.ciclo where f.revenda_id=loja
        and f.ofertas->conta->>'externo'=d->>'externo' and f.ofertas->conta->>'ativa'='true'
        and not f.vendido and not c.bloqueado and c.encerrado_em is null;
      if not found then raise sqlstate 'PT404' using message='Oferta ausente'; end if;
    end if;
    entrega:=(d-array['conta','externo','evento'])||jsonb_build_object('chave',chave,
      'origem',destino->>'portal','quadro',coalesce(anterior->>'quadro',destino->>'quadro'),'ciclo',ciclo);
    insert into app_private.crm_config(revenda_id) values(loja) on conflict do nothing;
    perform app_private.crm_captar(loja,autor,true,entrega);
    if anterior is null then
      update app_private.crm_leads cl set dados=cl.dados||jsonb_build_object('origemIntegrador','origem-'||conta,
        'conta',conta,'externo',d->>'externo') where cl.revenda_id=loja and cl.canal=destino->>'portal'
          and cl.chave=interno.chave;
    end if;
  end if;
  if p_acao in ('conta','conexao','configurar') then
    update app_private.anuncios_loja al set config=cfg,contas=interno.contas where al.revenda_id=loja;
  end if;
  if p_acao='configurar' then
    update app_private.anuncios_loja al set autorizador=autor,ultima=null where al.revenda_id=loja;
  end if;
  return app_private.painel_anuncios(loja,p_acao,d);
end;
$$;

-- O relógio é do banco. Revalidar quem habilitou a rotina mesmo sem sessão interativa.
create function app_private.anuncios_rotina() returns void
language plpgsql security invoker set search_path='' as $$
declare unidade bigint;
begin
  for unidade in select r.id from app_private.revendas r
    join app_private.anuncios_loja al on al.revenda_id=r.id
    where r.ativa and al.config->'automatico'='true' and al.config->'pausada'='false'
      and (al.ultima is null or al.ultima+make_interval(mins=>(al.config->>'intervalo')::int)<=clock_timestamp())
    order by r.id for no key update of r skip locked
  loop
    perform from app_private.anuncios_loja al
      join app_private.equipe e on e.revenda_id=al.revenda_id and e.usuario_id=al.autorizador
      join app_private.usuario_revenda u on u.revenda_id=e.revenda_id and u.usuario_id=e.usuario_id
      join app_private.usuarios p on p.id=u.usuario_id
      where al.revenda_id=unidade and e.perfil='Revenda' and u.gerencia_custos and u.ativo and p.ativo for share;
    if not found then continue; end if;
    perform app_private.painel_anuncios(unidade,'processar','{}');
    update app_private.anuncios_loja set ultima=clock_timestamp() where revenda_id=unidade;
  end loop;
end;
$$;

create function public.rp_anuncios(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language sql security invoker set search_path=''
as $$ select app_private.operar_anuncios(p_loja,p_acao,p_dados) $$;

revoke all on function app_private.fotos_anuncio(text[]),app_private.validar_anuncio(jsonb,jsonb),app_private.anuncios_rotina(),
  app_private.painel_anuncios(bigint,text,jsonb),app_private.operar_anuncios(text,text,jsonb),
  public.rp_anuncios(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function app_private.operar_anuncios(text,text,jsonb),public.rp_anuncios(text,text,jsonb) to authenticated;
