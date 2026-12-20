-- F5-H04. As duas filas são privadas. Cada chamada pela RPC revalida o gestor
-- e mantém a trava da revenda até o fim da transação.
create table app_private.crm_lotes_execucao (
  revenda_id bigint not null,
  id uuid not null,
  autor bigint not null,
  criado timestamptz not null default clock_timestamp(),
  pedido jsonb not null,
  processado timestamptz,
  executor bigint,
  anteriores jsonb not null default '[]',
  revertido timestamptz,
  reversor bigint,
  revertidos integer not null default 0,
  conflitos jsonb not null default '[]',
  primary key(revenda_id,id),
  foreign key(revenda_id,autor) references app_private.usuario_revenda(revenda_id,usuario_id)
);
create index crm_lotes_autor on app_private.crm_lotes_execucao(revenda_id,autor);
create table app_private.crm_disparos (
  revenda_id bigint not null references app_private.revendas(id),
  gatilho text not null,
  referencia uuid not null,
  periodo text not null,
  criado timestamptz not null,
  autor bigint not null,
  lead uuid,
  canal text,
  primary key(revenda_id,gatilho,referencia,periodo),
  foreign key(revenda_id,autor) references app_private.usuario_revenda(revenda_id,usuario_id),
  foreign key(revenda_id,lead) references app_private.crm_leads(revenda_id,id)
);
create index crm_disparos_lead on app_private.crm_disparos(revenda_id,lead);
create index crm_disparos_autor on app_private.crm_disparos(revenda_id,autor);
alter table app_private.crm_lotes_execucao enable row level security;
alter table app_private.crm_disparos enable row level security;
revoke all on app_private.crm_lotes_execucao,app_private.crm_disparos from public,anon,authenticated,service_role;

create or replace function app_private.crm_lotes(loja bigint) returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id',l.id,'autor',l.autor::text,'criado',l.criado,'processado',l.processado,'revertido',l.revertido,
    'executor',l.executor::text,'reversor',l.reversor::text,
    'estado',case when l.revertido is not null then 'Revertido' when l.processado is not null then 'Processado' else 'Pendente' end,
    'filtros',l.pedido->'filtros','destino',l.pedido->'destino','total',jsonb_array_length(l.pedido->'itens'),
    'processados',jsonb_array_length(l.anteriores),'revertidos',l.revertidos,'conflitos',l.conflitos
  )) order by l.criado desc,l.id),'[]'::jsonb)
  from app_private.crm_lotes_execucao l where l.revenda_id=loja;
$$;

-- O horário é injetável somente nos testes internos. A RPC passa o relógio do servidor.
alter table app_private.crm_config add column automatizado_por bigint;
create function app_private.crm_automatizar(loja bigint,autor bigint,agora timestamptz) returns void
language plpgsql security invoker set search_path='' set timezone='America/Sao_Paulo' as $$
declare
  r jsonb;
  hoje date:=(agora at time zone 'America/Sao_Paulo')::date;
  x record;
  chave uuid;
  criados integer:=0;
  mensagens integer:=0;
  resgate boolean;
begin
  select c.config->'automacao' into r from app_private.crm_config c where c.revenda_id=loja for update;
  if r is null then raise sqlstate 'PT422' using message='Configure as regras',detail='automacao'; end if;
  for x in
    with base as (
      select l.id,l.dados d,l.status,l.atualizado,(l.dados->>'finalizado')::timestamptz fim,
        (l.dados#>>'{agenda,quando}')::timestamptz compromisso,p.id cliente
      from app_private.crm_leads l
      left join app_private.pessoas p on p.revenda_id=l.revenda_id and p.id::text=l.dados->>'cliente'
        and p.ativo and not p.fornecedor
      where l.revenda_id=loja and (coalesce(l.dados->>'cliente','')='' or p.id is not null)
        and l.dados->>'aceite' is distinct from 'pendente'
    ), candidatos as (
      select 'Resgate por insucesso' gatilho,id ref,extract(epoch from fim)::text periodo,d from base
        where status='Insucesso' and (r->>'resgate')::boolean and r->'motivos' ? (d->>'motivo')
          and fim+make_interval(days=>(r->>'dias')::integer)<=agora
      union all
      select 'Resgate por atraso',id,extract(epoch from compromisso)::text,d from base
        where status in ('Recontato','Agendado') and (r->>'atraso')::integer>0
          and d#>>'{agenda,encerrada}' is distinct from 'true' and d#>>'{agenda,confirmada}' is distinct from 'true'
          and compromisso+make_interval(days=>(r->>'atraso')::integer)<=agora
      union all
      select 'Prospecção por insucesso',coalesce(cliente,id),to_char(fim at time zone 'America/Sao_Paulo','YYYY-MM'),d
        from base where status='Insucesso' and (r->>'prospeccao')::boolean and r->'motivos' ? (d->>'motivo')
          and fim+make_interval(months=>(r->>'meses')::integer)<=agora
      union all
      select 'Aniversário do cliente',p.id,to_char(hoje,'YYYY'),jsonb_build_object(
        'cliente',p.id,'nome',p.nome,'telefone',p.telefone,'email',p.email)
      from app_private.pessoas p where p.revenda_id=loja and p.ativo and not p.fornecedor
        and (r->>'aniversario')::boolean and to_char(p.nascimento,'MM-DD')=to_char(hoje,'MM-DD')
      union all
      select g.nome,cliente,to_char(hoje,'YYYY'),d from base
        cross join (values ('Aniversário da compra','compra'),('Aniversário do financiamento','financiamento')) g(nome,regra)
        where status='Sucesso' and cliente is not null and (r->>g.regra)::boolean
          and (g.regra='compra' or d#>>'{propostas,-1,forma}'='Financiado' or d#>>'{propostas,-1,tipo}'='Financiamento')
          and (fim at time zone 'America/Sao_Paulo')::date<hoje
          and to_char(fim at time zone 'America/Sao_Paulo','MM-DD')=to_char(hoje,'MM-DD')
      union all
      select 'Pós-venda',id,extract(epoch from fim)::text,d from base
        where status='Sucesso' and fim is not null and (r->>'posVenda')::boolean and (r->>'aceite')::boolean
          and greatest(fim,atualizado)+make_interval(days=>(r->>'inatividade')::integer,mins=>(r->>'minutos')::integer)<=agora
    )
    select * from candidatos order by gatilho,ref,periodo
  loop
    insert into app_private.crm_disparos(revenda_id,gatilho,referencia,periodo,criado,autor,canal)
      values(loja,x.gatilho,x.ref,x.periodo,agora,autor,case when x.gatilho='Pós-venda' then r->>'canal' end)
      on conflict do nothing;
    if not found then continue; end if;
    if x.gatilho='Pós-venda' then
      -- Registro local da simulação. Não enviar nem utilizar a fila de integrações.
      mensagens:=mensagens+1;
      continue;
    end if;
    resgate:=x.gatilho in ('Resgate por atraso','Resgate por insucesso');
    insert into app_private.crm_leads(revenda_id,quadro,criado,atualizado,dados,historico)
      values(loja,case when resgate then 'Resgate' else 'Prospecção' end,agora,agora,
        jsonb_strip_nulls(jsonb_build_object('nome',x.d->>'nome','telefone',coalesce(x.d->>'telefone',''),
          'email',coalesce(x.d->>'email',''),'origem',x.gatilho,'veiculo',coalesce(x.d->>'veiculo',''),
          'placa',coalesce(x.d->>'placa',''),'cliente',x.d->'cliente','mensagem','','tags','[]'::jsonb,
          'notas','[]'::jsonb,'automatico',true,'resgate',resgate,'resgate_de',case when resgate then x.ref end)),
        app_private.crm_log(autor,x.gatilho)) returning id into chave;
    update app_private.crm_disparos s set lead=chave where s.revenda_id=loja and s.gatilho=x.gatilho
      and s.referencia=x.ref and s.periodo=x.periodo;
    criados:=criados+1;
  end loop;
  update app_private.crm_config c set config=jsonb_set(c.config,'{automacao,ultima}',
    jsonb_build_object('quando',agora,'criados',criados,'mensagens',mensagens)) where c.revenda_id=loja;
end;
$$;

create or replace function app_private.crm_lote(loja bigint,autor bigint,acao text,d jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  r jsonb:=d->'regras';
  campo text;
  identificador uuid;
  lote app_private.crm_lotes_execucao%rowtype;
  l app_private.crm_leads%rowtype;
  filtros jsonb;
  destino jsonb;
  mover boolean;
  alvo bigint;
  situacao text;
  dados_novos jsonb;
  item jsonb;
  lista jsonb;
  falhou boolean;
  regras_anteriores jsonb;
begin
  if acao='executarAutomacao' then
    perform app_private.crm_automatizar(loja,autor,clock_timestamp());
    return;
  elsif acao='configurarAutomacao' then
    if jsonb_typeof(r) is distinct from 'object' or jsonb_typeof(r->'motivos') is distinct from 'array' then
      raise sqlstate 'PT422' using message='Confira as regras',detail='automacao';
    end if;
    r:=r-'ultima';
    if r-array['resgate','dias','atraso','motivos','prospeccao','meses','aniversario','compra',
      'financiamento','posVenda','canal','inatividade','minutos','aceite']<>'{}' then
      raise sqlstate 'PT422' using message='Regra desconhecida',detail='automacao';
    end if;
    foreach campo in array array['resgate','prospeccao','aniversario','compra','financiamento','posVenda','aceite'] loop
      if jsonb_typeof(r->campo) is distinct from 'boolean' then
        raise sqlstate 'PT422' using message='Indicador inválido',detail='automacao';
      end if;
    end loop;
    foreach campo in array array['dias','atraso','meses','inatividade','minutos'] loop
      if jsonb_typeof(r->campo) is distinct from 'number' or r->>campo !~ '^[0-9]{1,4}$' then
        raise sqlstate 'PT422' using message='Prazo inválido',detail='automacao';
      end if;
    end loop;
    if (r->>'meses')::int not between 1 and 12 or (r->>'dias')::int not between 1 and 365
      or (r->>'atraso')::int>365 or (r->>'inatividade')::int not between 1 and 365 or (r->>'minutos')::int>1440
      or coalesce(r->>'canal','') not in ('WhatsApp','E-mail') then
      raise sqlstate 'PT422' using message='Confira prazos e canal',detail='automacao';
    end if;
    if ((r->>'resgate')::boolean or (r->>'prospeccao')::boolean) and jsonb_array_length(r->'motivos')=0
      or exists(select from jsonb_array_elements(r->'motivos') x
        where jsonb_typeof(x)<>'string' or not ((x#>>'{}')=any(app_private.crm_motivos(loja)))) then
      raise sqlstate 'PT422' using message='Confira os motivos',detail='motivos';
    end if;
    if (r->>'posVenda')::boolean and not (r->>'aceite')::boolean then
      raise sqlstate 'PT422' using message='Confirme o risco',detail='aceite';
    end if;
    select c.config#>'{automacao,ultima}' into regras_anteriores from app_private.crm_config c where c.revenda_id=loja;
    if regras_anteriores is not null then r:=r||jsonb_build_object('ultima',regras_anteriores); end if;
    update app_private.crm_config c set automatizado_por=crm_lote.autor,config=jsonb_set(c.config,'{automacao}',r) where c.revenda_id=loja;
    return;
  end if;
  if acao not in ('lote','processarLote','reverter') or coalesce(d->>'id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    raise sqlstate 'PT422' using message='Identificação inválida',detail='lote';
  end if;
  identificador:=(d->>'id')::uuid;
  select * into lote from app_private.crm_lotes_execucao x where x.revenda_id=loja and x.id=identificador for update;
  if acao='lote' then
    if found then
      if lote.pedido=d and lote.autor=autor then return; end if;
      raise sqlstate 'PT409' using message='Lote já confirmado',detail='lote';
    end if;
    if d-array['id','destino','itens','filtros']<>'{}' or jsonb_typeof(d->'itens') is distinct from 'array'
      or jsonb_typeof(d->'destino') is distinct from 'object' or jsonb_typeof(d->'filtros') is distinct from 'object' then
      raise sqlstate 'PT422' using message='Lote inválido',detail='lote';
    end if;
    lote.pedido:=d;
    lista:=d->'itens';
    if jsonb_array_length(lista) not between 1 and 100
      or (select count(distinct x->>'id') from jsonb_array_elements(lista) x)<>jsonb_array_length(lista) then
      raise sqlstate 'PT422' using message='Selecione de 1 a 100 atendimentos distintos',detail='itens';
    end if;
  else
    if not found then raise sqlstate 'PT404' using message='Lote indisponível'; end if;
    if acao='processarLote' and lote.processado is not null then return; end if;
    if acao='reverter' then
      if lote.revertido is not null then return; end if;
      if lote.processado is null then raise sqlstate 'PT409' using message='Lote ainda pendente'; end if;
      lista:=lote.anteriores;
    else lista:=lote.pedido->'itens'; end if;
  end if;

  filtros:=lote.pedido->'filtros';
  destino:=lote.pedido->'destino';
  mover:=destino->>'tipo'='Transferir';
  if acao<>'reverter' then
    if not app_private.mapa_estoque(filtros,array['quadro','status','busca','responsavel','origem','tag','tipo','de','ate'])
      or coalesce(filtros->>'quadro','') not in ('Vendas','Prospecção','Resgate')
      or coalesce(filtros->>'status','')='' then
      raise sqlstate 'PT422' using message='Confira os filtros',detail='filtros';
    end if;
    if mover then
      if destino-array['tipo','quadro','responsavel','pendente']<>'{}' or coalesce(destino->>'quadro','') not in ('Vendas','Prospecção','Resgate')
        or jsonb_typeof(destino->'pendente') is distinct from 'boolean' or not (destino ? 'responsavel')
        or (destino->>'responsavel' is not null and destino->>'responsavel' !~ '^[1-9][0-9]{0,17}$') then
        raise sqlstate 'PT422' using message='Confira o destino',detail='destino';
      end if;
      alvo:=(destino->>'responsavel')::bigint;
      if alvo is not null and not app_private.crm_responsavel(loja,alvo) then
        raise sqlstate 'PT404' using message='Responsável indisponível';
      end if;
    else
      situacao:=destino->>'status';
      if destino->>'tipo' is distinct from 'Status' or coalesce(situacao,'') not in
        ('Em atendimento','Pendente','Arquivado','Descartado','Insucesso','Sucesso')
        or not app_private.mapa_estoque(destino,array['tipo','status','motivo','vendedor','tipoNegociacao']) then
        raise sqlstate 'PT422' using message='Confira a situação',detail='destino';
      end if;
      if (situacao='Insucesso' and not (coalesce(destino->>'motivo','')=any(app_private.crm_motivos(loja))))
        or (situacao='Descartado' and coalesce(destino->>'motivo','') not in ('Inválido','Duplicado')) then
        raise sqlstate 'PT422' using message='Informe o motivo',detail='motivo';
      end if;
      if situacao='Sucesso' then
        if coalesce(destino->>'vendedor','') !~ '^[1-9][0-9]{0,17}$' then
          raise sqlstate 'PT422' using message='Escolha o vendedor',detail='vendedor';
        end if;
        if not app_private.crm_responsavel(loja,(destino->>'vendedor')::bigint) then
          raise sqlstate 'PT404' using message='Vendedor indisponível';
        end if;
        if nullif(destino->>'tipoNegociacao','') is null and exists(select from app_private.crm_config c
          where c.revenda_id=loja and c.config->'negociacaoObrigatoria'='true'::jsonb) then
          raise sqlstate 'PT422' using message='Vínculo obrigatório',detail='negociacao';
        end if;
      end if;
    end if;
  end if;

  for item in select jsonb_array_elements(lista) loop
    if coalesce(item->>'id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or jsonb_typeof(item->'versao') is distinct from 'number'
      or (acao='lote' and item-array['id','versao']<>'{}') then
      raise sqlstate 'PT422' using message='Seleção inválida',detail='itens';
    end if;
    select * into l from app_private.crm_leads x where x.revenda_id=loja and x.id=(item->>'id')::uuid for update;
    if not found and acao='lote' then raise sqlstate 'PT404' using message='Atendimento indisponível'; end if;
    falhou:=not found or l.versao::text<>item->>'versao' or coalesce(l.dados->>'aceite','')='pendente';
    if acao='reverter' then
      if item->>'responsavel' is not null and not app_private.crm_responsavel(loja,(item->>'responsavel')::bigint) then
        falhou:=true;
      end if;
    else
      if l.status='Arquivado' or l.quadro<>filtros->>'quadro' or filtros->>'status' not in ('Todos',l.status)
        or (coalesce(filtros->>'responsavel','')<>'' and filtros->>'responsavel'<>coalesce(l.responsavel::text,'fila'))
        or (coalesce(filtros->>'origem','')<>'' and filtros->>'origem' is distinct from l.dados->>'origem')
        or (coalesce(filtros->>'tag','')<>'' and not coalesce(l.dados->'tags' ? (filtros->>'tag'),false))
        or (coalesce(filtros->>'tipo','')<>'' and filtros->>'tipo'<>case when l.dados ? 'resgate_de' then 'Resgate' else 'Novo' end)
        or (nullif(filtros->>'de','')>to_char(l.criado at time zone 'America/Sao_Paulo','YYYY-MM-DD'))
        or (nullif(filtros->>'ate','')<to_char(l.criado at time zone 'America/Sao_Paulo','YYYY-MM-DD'))
        or (nullif(btrim(filtros->>'busca'),'') is not null and not exists(
          select from unnest(array['nome','telefone','email','placa']) k
          where strpos(lower(l.dados->>k),lower(btrim(filtros->>'busca')))>0)) then falhou:=true; end if;
      if mover then
        situacao:=case when (destino->>'pendente')::boolean then 'Pendente' else l.status end;
        if l.status in ('Sucesso','Insucesso','Descartado') or (l.quadro=destino->>'quadro'
          and l.responsavel is not distinct from alvo and l.status=situacao) then falhou:=true; end if;
      elsif situacao=l.status or (situacao<>'Arquivado' and l.status in ('Sucesso','Insucesso','Descartado'))
        or (situacao in ('Descartado','Em atendimento') and l.status<>'Pendente')
        or (situacao='Sucesso' and l.status not in ('Em atendimento','Proposta','Recontato','Visita')) then
        falhou:=true;
      end if;
    end if;
    if falhou then
      if acao='lote' then raise sqlstate 'PT409' using message='Seleção alterada',detail='lote'; end if;
      lote.conflitos:=lote.conflitos||jsonb_build_array(jsonb_build_object('numero',coalesce(l.numero,(item->>'numero')::bigint),
        'fase',case when acao='reverter' then 'Reversão' else 'Execução' end));
      continue;
    end if;
    if acao='lote' then continue; end if;
    if acao='reverter' then
      update app_private.crm_leads x set quadro=item->>'quadro',status=item->>'status',
        responsavel=(item->>'responsavel')::bigint,dados=item->'dados',versao=x.versao+1,
        atualizado=clock_timestamp(),historico=x.historico||app_private.crm_log(autor,'Lote revertido')
        where x.revenda_id=loja and x.id=l.id;
      lote.revertidos:=lote.revertidos+1;
      continue;
    end if;
    lote.anteriores:=lote.anteriores||jsonb_build_array(jsonb_build_object('id',l.id,'numero',l.numero,
      'status',l.status,'versao',l.versao+1,'responsavel',l.responsavel,'quadro',l.quadro,'dados',l.dados));
    if not mover and situacao in ('Descartado','Insucesso','Sucesso') then
      perform app_private.crm_agenda(loja,autor,case when situacao='Descartado' then 'descartar' else 'finalizar' end,
        item||destino||case when situacao='Sucesso' and nullif(destino->>'tipoNegociacao','') is not null
          then jsonb_build_object('negociacao','SIM-'||l.id::text) else '{}'::jsonb end);
    else
      dados_novos:=l.dados;
      if situacao='Arquivado' then
        dados_novos:=dados_novos||jsonb_build_object('statusAnterior',l.status,'arquivado',clock_timestamp());
      end if;
      if situacao in ('Pendente','Arquivado') and jsonb_typeof(l.dados->'agenda')='object' then
        dados_novos:=jsonb_set(dados_novos,'{agenda,encerrada}','true');
      end if;
      update app_private.crm_leads x set quadro=case when mover then destino->>'quadro' else l.quadro end,
        responsavel=case when mover then alvo when situacao='Em atendimento' then coalesce(l.responsavel,autor)
          else l.responsavel end,status=situacao,dados=dados_novos,
        versao=x.versao+1,atualizado=clock_timestamp(),historico=x.historico||app_private.crm_log(autor,
          case when mover then 'Transferido em lote' else 'Alteração em lote' end||' · '||situacao)
        where x.revenda_id=loja and x.id=l.id;
    end if;
  end loop;
  if acao='lote' then
    insert into app_private.crm_lotes_execucao(revenda_id,id,autor,pedido) values(loja,identificador,autor,d);
  elsif acao='processarLote' then
    update app_private.crm_lotes_execucao x set processado=clock_timestamp(),executor=crm_lote.autor,
      anteriores=lote.anteriores,conflitos=lote.conflitos where x.revenda_id=loja and x.id=identificador;
  else
    update app_private.crm_lotes_execucao x set revertido=clock_timestamp(),reversor=crm_lote.autor,
      revertidos=lote.revertidos,conflitos=lote.conflitos where x.revenda_id=loja and x.id=identificador;
  end if;
end;
$$;
revoke all on function app_private.crm_lote(bigint,bigint,text,jsonb),app_private.crm_lotes(bigint),
  app_private.crm_automatizar(bigint,bigint,timestamptz) from public,anon,authenticated,service_role;
