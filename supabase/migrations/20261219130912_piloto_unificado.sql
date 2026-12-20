-- F1-H04 e H05. A sessão de conta já é a fonte de identidade e unidade da F0.
-- As assinaturas e o formato de resposta das RPCs antigas permanecem inalterados.
alter table app_private.custos
  add column versao integer not null default 1 check (versao>0),
  add column excluido_em timestamptz,
  add column ultimo_motivo text not null default 'Cadastro do custo'
    check (length(btrim(ultimo_motivo)) between 1 and 300),
  add constraint custo_pendente_excluido check (excluido_em is null or pagamento is null),
  add constraint custo_por_unidade unique(revenda_id,id);

-- Aplica-se também a rp_custos, rp_pagar_custo e acessos diretos com RLS.
create policy custos_ativos on app_private.custos as restrictive for all to authenticated
  using (excluido_em is null) with check (excluido_em is null);

-- A RPC legada é SECURITY INVOKER e não envia a unidade esperada. Reservar
-- essas inclusões a usuários de unidade única. A nova operação verifica a
-- loja sob bloqueio antes de inserir em nome do autor como SECURITY DEFINER.
create function app_private.vinculo_unico_custos() returns boolean
language sql stable security definer set search_path=''
as $$
  select count(*)=1 from app_private.usuario_revenda v
    where v.usuario_id=(select a.usuario_id from app_private.sessao_atual() a)
$$;
revoke all on function app_private.vinculo_unico_custos() from public,anon,authenticated,service_role;
grant execute on function app_private.vinculo_unico_custos() to authenticated;
create policy custos_inclusao_legada on app_private.custos as restrictive for insert to authenticated
  with check ((select app_private.vinculo_unico_custos()));

create table app_private.historico_custos (
  revenda_id bigint not null,
  custo_id uuid not null,
  versao integer not null check (versao>0),
  autor bigint not null,
  quando timestamptz not null,
  acao text not null check (acao in ('cadastrar','editar','pagar','estornar','excluir')),
  motivo text not null check (length(btrim(motivo)) between 1 and 300),
  antes jsonb,
  depois jsonb not null,
  primary key (revenda_id,custo_id,versao),
  foreign key (revenda_id,custo_id) references app_private.custos(revenda_id,id),
  check ((antes is null)=(acao='cadastrar'))
);
alter table app_private.historico_custos enable row level security;
revoke all on app_private.historico_custos from public,anon,authenticated,service_role;

create function app_private.custo_versionado(c app_private.custos) returns jsonb
language sql stable security invoker set search_path=''
as $$
  select app_private.item_painel(c) ||
    jsonb_build_object('versao',c.versao,'excluido',c.excluido_em is not null)
$$;

-- A F0 só admitia criação e uma baixa integral. Preservar a autoria e os
-- instantes disponíveis sem atribuir justificativas retroativas aos usuários.
update app_private.custos set versao=2,ultimo_motivo='Pagamento anterior à auditoria'
  where pagamento is not null;
insert into app_private.historico_custos(revenda_id,custo_id,versao,autor,quando,acao,motivo,antes,depois)
  select c.revenda_id,c.id,1,c.criado_por,c.criado_em,'cadastrar','Cadastro anterior à auditoria',null,
    app_private.custo_versionado(c) || jsonb_build_object('versao',1,'pagamento',null)
    from app_private.custos c;
insert into app_private.historico_custos(revenda_id,custo_id,versao,autor,quando,acao,motivo,antes,depois)
  select c.revenda_id,c.id,2,c.pago_por,c.pago_em,'pagar',c.ultimo_motivo,
    app_private.custo_versionado(c) || jsonb_build_object('versao',1,'pagamento',null),
    app_private.custo_versionado(c) from app_private.custos c where c.pagamento is not null;

-- Uma baixa antiga sem versão só é segura no lançamento original. Em especial,
-- a repetição de uma baixa já estornada não pode provocar outro pagamento.
create function app_private.preparar_custo() returns trigger
language plpgsql security definer set search_path=''
as $$
declare escopo record;
begin
  select * into escopo from app_private.gestor_atual();
  if new.revenda_id is distinct from escopo.loja then
    raise sqlstate 'PT404' using message='Custo ausente';
  end if;
  if tg_op='INSERT' then
    if exists (select from app_private.custos c where c.revenda_id=escopo.loja
      and c.chave=new.chave and c.excluido_em is not null) then
      raise sqlstate 'PT409' using message='Chave em uso';
    end if;
    new.criado_em:=clock_timestamp();
  else
    if old.excluido_em is not null then raise sqlstate 'PT404' using message='Custo ausente'; end if;
    if new.versao=old.versao then
      if old.versao<>1 or old.pagamento is not null or new.pagamento is null then
        raise sqlstate 'PT409' using message='Atualize o lançamento';
      end if;
      new.versao:=old.versao+1;
      new.ultimo_motivo:='Pagamento do custo';
    elsif new.versao<>old.versao+1 then
      raise sqlstate 'PT409' using message='Versão incorreta';
    end if;
    if new.pagamento is not null and old.pagamento is null then
      new.pago_em:=clock_timestamp();
    end if;
  end if;
  return new;
end;
$$;

-- O histórico é escrito na mesma transação em qualquer versão do cliente.
create function app_private.auditar_custo() returns trigger
language plpgsql security definer set search_path=''
as $$
declare
  escopo record;
  acao text;
  antes jsonb;
begin
  select * into escopo from app_private.gestor_atual();
  if new.revenda_id is distinct from escopo.loja then
    raise sqlstate 'PT404' using message='Custo ausente';
  end if;
  if tg_op='INSERT' then
    acao:='cadastrar';
  else
    antes:=app_private.custo_versionado(old);
    acao:=case when new.excluido_em is not null then 'excluir'
               when new.pagamento is not null then 'pagar'
               when old.pagamento is not null then 'estornar'
               else 'editar' end;
  end if;
  insert into app_private.historico_custos(revenda_id,custo_id,versao,autor,quando,acao,motivo,antes,depois)
    values (escopo.loja,new.id,new.versao,escopo.usuario,clock_timestamp(),acao,new.ultimo_motivo,
            antes,app_private.custo_versionado(new));
  return null;
end;
$$;

create trigger preparar_custo before insert or update on app_private.custos
  for each row execute function app_private.preparar_custo();
create trigger auditar_custo after insert or update on app_private.custos
  for each row execute function app_private.auditar_custo();

create function app_private.data_custo(p_texto text,p_campo text) returns date
language plpgsql stable security invoker set search_path=''
as $$
begin
  if p_texto is null or p_texto !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then
    raise sqlstate 'PT422' using message='Data inválida',detail=p_campo;
  end if;
  return p_texto::date;
exception when invalid_datetime_format or datetime_field_overflow then
  raise sqlstate 'PT422' using message='Data inválida',detail=p_campo;
end;
$$;

-- Projeção explícita. Não aceitar valores monetários fracionários em centavos.
create function app_private.campos_custo(d jsonb) returns jsonb
language plpgsql stable security invoker set search_path=''
as $$
declare
  descricao text:=btrim(d->>'descricao');
  categoria text:=d->>'categoria';
  veiculo text:=coalesce(btrim(d->>'veiculo'),'');
begin
  if jsonb_typeof(d->'descricao') is distinct from 'string' or length(descricao) not between 1 and 100
    or descricao ~ '[[:cntrl:]]' then
    raise sqlstate 'PT422' using message='Descrição inválida',detail='descricao';
  end if;
  if categoria is null or categoria not in ('operacional','pessoal','sistemas','marketing','combustivel',
    'regularizacao','preparacao','garantia','lavagem','transporte','avulsas') then
    raise sqlstate 'PT422' using message='Categoria inválida',detail='categoria';
  end if;
  if jsonb_typeof(d->'valor') is distinct from 'number' or d->>'valor' !~ '^[1-9][0-9]{0,10}$' then
    raise sqlstate 'PT422' using message='Valor inválido',detail='valor';
  end if;
  if d->>'competencia' is null or d->>'competencia' !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then
    raise sqlstate 'PT422' using message='Competência inválida',detail='competencia';
  end if;
  if (d ? 'veiculo' and jsonb_typeof(d->'veiculo')<>'string') or length(veiculo)>40
    or veiculo ~ '[[:cntrl:]]' or (categoria in ('regularizacao','preparacao','garantia') and veiculo='') then
    raise sqlstate 'PT422' using message='Veículo inválido',detail='veiculo';
  end if;
  return jsonb_build_object('descricao',descricao,'categoria',categoria,'valor',d->'valor',
    'competencia',d->>'competencia','vencimento',app_private.data_custo(d->>'vencimento','vencimento'),
    'veiculo',veiculo);
end;
$$;

create function app_private.operar_custos_conta(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  escopo record;
  custo app_private.custos%rowtype;
  campos jsonb;
  chave_nova uuid;
  motivo_novo text;
  data_baixa date;
  versao_esperada integer;
  padrao_uuid constant text:='^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
begin
  select * into escopo from app_private.gestor_atual();
  if p_loja is distinct from escopo.loja::text then
    raise sqlstate 'PT404' using message='Unidade não encontrada';
  end if;

  -- Mesma ordem de bloqueio de rp_conta. A troca ou revogação de sessão
  -- não pode ocorrer entre a conferência de unidade e o fim da operação.
  perform from app_private.revendas r where r.id=escopo.loja for share;
  perform from app_private.sessoes s where s.id::text=(select auth.jwt()->>'session_id')
    and s.usuario_id=escopo.usuario for share;
  perform from app_private.usuario_revenda v where v.revenda_id=escopo.loja
    and v.usuario_id=escopo.usuario for share;
  select * into escopo from app_private.gestor_atual();
  if p_loja is distinct from escopo.loja::text then
    raise sqlstate 'PT404' using message='Unidade não encontrada';
  end if;
  if jsonb_typeof(p_dados) is distinct from 'object' or p_acao is null
    or p_acao not in ('listar','cadastrar','editar','pagar','estornar','excluir','historico') then
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;

  if p_acao='listar' then
    return jsonb_build_object('loja',p_loja,'itens',coalesce((
      select jsonb_agg(app_private.custo_versionado(c) order by c.criado_em desc,c.id)
        from app_private.custos c where c.revenda_id=escopo.loja and c.excluido_em is null
    ),'[]'::jsonb));
  end if;

  if p_acao='cadastrar' then
    if p_dados->>'chave' is null or p_dados->>'chave' !~* padrao_uuid then
      raise sqlstate 'PT422' using message='Chave inválida',detail='chave';
    end if;
    chave_nova:=(p_dados->>'chave')::uuid;
    campos:=app_private.campos_custo(p_dados);
    -- Mesmo bloqueio e limite da F0. Comparar o pedido original, mesmo depois de editar.
    perform pg_advisory_xact_lock(escopo.loja);
    select * into custo from app_private.custos c where c.revenda_id=escopo.loja and c.chave=chave_nova for update;
    if found then
      if custo.excluido_em is not null or not exists (
        select from app_private.historico_custos h where h.revenda_id=escopo.loja
          and h.custo_id=custo.id and h.versao=1 and h.depois @> campos
      ) then raise sqlstate 'PT409' using message='Chave em uso'; end if;
      return jsonb_build_object('criado',false,'item',app_private.custo_versionado(custo));
    end if;
    perform public.rp_cadastrar_custo(chave_nova,campos->>'descricao',campos->>'categoria',
      (campos->>'valor')::bigint,campos->>'competencia',(campos->>'vencimento')::date,campos->>'veiculo');
    select * into strict custo from app_private.custos c where c.revenda_id=escopo.loja and c.chave=chave_nova;
    return jsonb_build_object('criado',true,'item',app_private.custo_versionado(custo));
  end if;

  if p_dados->>'id' is null or p_dados->>'id' !~* padrao_uuid then
    raise sqlstate 'PT404' using message='Custo ausente';
  end if;
  select * into custo from app_private.custos c
    where c.revenda_id=escopo.loja and c.id=(p_dados->>'id')::uuid for update;
  if not found then raise sqlstate 'PT404' using message='Custo ausente'; end if;

  if p_acao='historico' then
    return jsonb_build_object('loja',p_loja,'id',custo.id,'historico',(
      select jsonb_agg(jsonb_build_object('acao',h.acao,'versao',h.versao,'quando',h.quando,
        'autor',coalesce(e.nome,'Usuário '||h.autor::text),'motivo',h.motivo,'antes',h.antes,'depois',h.depois)
        order by h.versao desc)
        from app_private.historico_custos h left join app_private.equipe e
          on e.revenda_id=h.revenda_id and e.usuario_id=h.autor
        where h.revenda_id=escopo.loja and h.custo_id=custo.id
    ));
  end if;

  if custo.excluido_em is not null and p_acao<>'excluir' then
    raise sqlstate 'PT404' using message='Custo ausente';
  end if;
  if jsonb_typeof(p_dados->'versao') is distinct from 'number' or p_dados->>'versao' !~ '^[1-9][0-9]{0,8}$' then
    raise sqlstate 'PT422' using message='Versão inválida',detail='versao';
  end if;
  versao_esperada:=(p_dados->>'versao')::integer;
  if p_acao='pagar' and not p_dados ? 'motivo' then
    motivo_novo:='Pagamento do custo';
  else
    motivo_novo:=btrim(p_dados->>'motivo');
    if jsonb_typeof(p_dados->'motivo') is distinct from 'string' or length(motivo_novo) not between 1 and 300
      or motivo_novo ~ '[[:cntrl:]]' then
      raise sqlstate 'PT422' using message='Informe o motivo',detail='motivo';
    end if;
  end if;
  if p_acao='editar' then
    campos:=app_private.campos_custo(p_dados);
  elsif p_acao='pagar' then
    data_baixa:=app_private.data_custo(p_dados->>'pagamento','pagamento');
    campos:=jsonb_build_object('pagamento',data_baixa);
  else
    campos:='{}'::jsonb;
  end if;

  -- A versão consumida identifica a tentativa. Só devolver sucesso para
  -- uma repetição do último comando pelo mesmo autor, com os mesmos dados.
  if versao_esperada<>custo.versao then
    if versao_esperada+1=custo.versao and exists (
      select from app_private.historico_custos h where h.revenda_id=escopo.loja and h.custo_id=custo.id
        and h.versao=custo.versao and h.acao=p_acao and h.autor=escopo.usuario
        and h.motivo=motivo_novo and h.depois @> campos
    ) then return jsonb_build_object('item',app_private.custo_versionado(custo)); end if;
    raise sqlstate 'PT409' using message='Atualize o lançamento';
  end if;
  if custo.excluido_em is not null then raise sqlstate 'PT404' using message='Custo ausente'; end if;
  if (p_acao='estornar')<>(custo.pagamento is not null) then
    raise sqlstate 'PT409' using message='Situação do lançamento incompatível';
  end if;

  if p_acao='editar' then
    update app_private.custos c set versao=c.versao+1,ultimo_motivo=motivo_novo,
      descricao=campos->>'descricao',categoria=campos->>'categoria',valor=(campos->>'valor')::bigint/100.0,
      competencia=campos->>'competencia',vencimento=(campos->>'vencimento')::date,veiculo=campos->>'veiculo'
      where c.revenda_id=escopo.loja and c.id=custo.id and c.versao=versao_esperada returning * into strict custo;
  elsif p_acao='excluir' then
    update app_private.custos c set versao=c.versao+1,ultimo_motivo=motivo_novo,excluido_em=clock_timestamp()
      where c.revenda_id=escopo.loja and c.id=custo.id and c.versao=versao_esperada returning * into strict custo;
  else
    update app_private.custos c set versao=c.versao+1,ultimo_motivo=motivo_novo,pagamento=data_baixa,
      pago_por=case when data_baixa is not null then escopo.usuario end,pago_em=null
      where c.revenda_id=escopo.loja and c.id=custo.id and c.versao=versao_esperada returning * into strict custo;
  end if;
  return jsonb_build_object('item',app_private.custo_versionado(custo));
end;
$$;

create function public.rp_custos_conta(p_loja text,p_acao text,p_dados jsonb) returns jsonb
language sql security invoker set search_path=''
as $$ select app_private.operar_custos_conta(p_loja,p_acao,p_dados) $$;

revoke all on function app_private.custo_versionado(app_private.custos),app_private.preparar_custo(),
  app_private.auditar_custo(),app_private.data_custo(text,text),app_private.campos_custo(jsonb),
  app_private.operar_custos_conta(text,text,jsonb),public.rp_custos_conta(text,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function app_private.operar_custos_conta(text,text,jsonb),
  public.rp_custos_conta(text,text,jsonb) to authenticated;
