-- F5-H03. O painel e o histórico não projetam os dados pessoais do financiamento.
create table app_private.crm_financiamentos (
  revenda_id bigint not null,
  lead uuid not null,
  proposta integer not null check(proposta>0),
  cpf text not null check(length(cpf)=11 and app_private.documento_valido(cpf)),
  nascimento date not null,
  primary key(revenda_id,lead,proposta),
  foreign key(revenda_id,lead) references app_private.crm_leads(revenda_id,id)
);
alter table app_private.crm_financiamentos enable row level security;
revoke all on app_private.crm_financiamentos from public,anon,authenticated,service_role;

-- Tanto as transferências individuais como os lotes alteram o responsável.
-- Ao voltar à fila, conserve o vendedor até que alguém assuma a ficha.
create function app_private.crm_sincronizar_vendedor() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.status in ('Agendado','Recontato') and new.dados#>>'{agenda,quando}' is not null
    and new.dados#>>'{agenda,encerrada}' is distinct from 'true'
    and new.dados#>>'{agenda,confirmada}' is distinct from 'true' then
    new.dados:=jsonb_set(new.dados,'{agenda,vendedor}',to_jsonb(new.responsavel::text));
  end if;
  return new;
end $$;
create trigger crm_sincronizar_vendedor before update of responsavel on app_private.crm_leads
  for each row when (old.responsavel is distinct from new.responsavel and new.responsavel is not null)
  execute function app_private.crm_sincronizar_vendedor();
revoke all on function app_private.crm_sincronizar_vendedor() from public,anon,authenticated,service_role;

create function app_private.crm_motivos(loja bigint) returns text[]
language sql stable security invoker set search_path='' as $$
  select array['Desistiu','Está pensando','Apenas pesquisando','Não gostou da avaliação','Não respondeu',
    'Não veio até a loja','Negociou em outra loja','Crédito não aprovado','Dados incorretos','Outro',
    'Proposta incompatível com mercado','Sem veículo de interesse em estoque','Veículo de interesse vendido']
    ||array(select jsonb_array_elements_text(c.config->'motivos') from app_private.crm_config c where c.revenda_id=loja);
$$;

create function app_private.crm_proposta(loja bigint,alvo uuid,numero integer,p jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  tipo text:=p->>'tipo';
  forma text:=p->>'forma';
  veiculo text:=btrim(p->>'veiculo');
  entrada bigint:=0;
  quitacao bigint:=0;
  valor bigint;
  nascimento date;
  resultado jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' or tipo is null or tipo not in
    ('Venda','Troca','Consignação','Compra','Financiamento') or jsonb_typeof(p->'veiculo') is distinct from 'string'
    or length(veiculo) not between 1 and 150 or veiculo ~ '[[:cntrl:]]'
    or jsonb_typeof(p->'valor') is distinct from 'number' or p->>'valor' !~ '^[1-9][0-9]{0,10}$' then
    raise sqlstate 'PT422' using message='Confira a proposta',detail='proposta';
  end if;
  valor:=(p->>'valor')::bigint;
  resultado:=jsonb_build_object('tipo',tipo,'veiculo',veiculo,'valor',valor,'quando',clock_timestamp());
  if tipo in ('Venda','Troca','Financiamento') then
    if forma is null or forma not in ('À vista','Financiado','Carta de crédito')
      or (tipo='Financiamento' and forma<>'Financiado')
      or jsonb_typeof(p->'entrada') is distinct from 'number' or p->>'entrada' !~ '^(0|[1-9][0-9]{0,10})$' then
      raise sqlstate 'PT422' using message='Confira forma e entrada',detail='entrada';
    end if;
    entrada:=(p->>'entrada')::bigint;
    if entrada>valor or (forma='Financiado' and entrada=valor) then
      raise sqlstate 'PT422' using message='Entrada incompatível',detail='entrada';
    end if;
    resultado:=resultado||jsonb_build_object('forma',forma);
    if forma='Financiado' then
      if jsonb_typeof(p->'cpf') is distinct from 'string' or length(p->>'cpf')<>11
        or not app_private.documento_valido(p->>'cpf') then
        raise sqlstate 'PT422' using message='CPF inválido',detail='cpf';
      end if;
      if coalesce(p->>'nascimento','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise sqlstate 'PT422' using message='Nascimento inválido',detail='nascimento';
      end if;
      nascimento:=(p->>'nascimento')::date;
      if nascimento>(current_timestamp at time zone 'America/Sao_Paulo')::date then
        raise sqlstate 'PT422' using message='Nascimento futuro',detail='nascimento';
      end if;
      if jsonb_typeof(p->'parcelas') is distinct from 'number' or p->>'parcelas' !~ '^[1-9][0-9]{0,2}$' then
        raise sqlstate 'PT422' using message='Número de parcelas inválido',detail='parcelas';
      end if;
      insert into app_private.crm_financiamentos(revenda_id,lead,proposta,cpf,nascimento)
        values(loja,alvo,numero,p->>'cpf',nascimento);
      resultado:=resultado||jsonb_build_object('parcelas',p->'parcelas');
    end if;
  elsif tipo='Compra' then
    if (p ? 'quitacao' and (jsonb_typeof(p->'quitacao')<>'number' or p->>'quitacao' !~ '^(0|[1-9][0-9]{0,10})$'))
      or (p ? 'financiamento' and (jsonb_typeof(p->'financiamento')<>'string' or length(p->>'financiamento')>300)) then
      raise sqlstate 'PT422' using message='Confira a quitação',detail='quitacao';
    end if;
    quitacao:=coalesce((p->>'quitacao')::bigint,0);
    resultado:=resultado||jsonb_build_object('quitacao',quitacao,'financiamento',coalesce(p->>'financiamento',''));
  end if;
  return resultado||jsonb_build_object('entrada',entrada,'principal',valor-entrada);
exception when invalid_datetime_format or datetime_field_overflow then
  raise sqlstate 'PT422' using message='Nascimento inválido',detail='nascimento';
end;
$$;

-- A RPC confere sessão, ação e visibilidade. A mesma mudança pode compor um lote.
create or replace function app_private.crm_agenda(loja bigint,autor bigint,acao text,d jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  l app_private.crm_leads%rowtype;
  dados_novos jsonb;
  novo text;
  evento text;
  horario timestamptz;
  agenda jsonb;
  vendedor text;
  tipo text;
  proposta jsonb;
  motivo text:=btrim(d->>'motivo');
  vinculo text:=coalesce(d->>'negociacao','');
  obrigatoria boolean;
  extras jsonb;
  vigente boolean;
  livre boolean;
begin
  if acao='configurarAgenda' then
    extras:=coalesce(d->'motivos',(select c.config->'motivos' from app_private.crm_config c where c.revenda_id=loja),'[]'::jsonb);
    if jsonb_typeof(d->'negociacaoObrigatoria') is distinct from 'boolean' or jsonb_typeof(extras)<>'array' then
      raise sqlstate 'PT422' using message='Confira as opções',detail='motivos';
    end if;
    if jsonb_array_length(extras)>50 or exists(select from jsonb_array_elements(extras) x
      where jsonb_typeof(x)<>'string' or length(btrim(x#>>'{}')) not between 1 and 100
        or x#>>'{}' ~ '[[:cntrl:]]' or x#>>'{}'<>btrim(x#>>'{}'))
      or jsonb_array_length(extras)<>(select count(distinct lower(x)) from jsonb_array_elements_text(extras) x)
      or exists(select from jsonb_array_elements_text(extras) x
        join unnest(app_private.crm_motivos(null)) padrao on lower(x)=lower(padrao)) then
      raise sqlstate 'PT422' using message='Confira os motivos',detail='motivos';
    end if;
    update app_private.crm_config set config=config||jsonb_build_object(
      'negociacaoObrigatoria',d->'negociacaoObrigatoria','motivos',extras) where revenda_id=loja;
    return;
  end if;
  select * into l from app_private.crm_leads x where x.revenda_id=loja and x.id::text=d->>'id' for update;
  if not found then raise sqlstate 'PT404' using message='Atendimento indisponível'; end if;
  if d->'versao' is distinct from to_jsonb(l.versao) then raise sqlstate 'PT409' using message='Atualize a ficha',detail='versao'; end if;
  if l.status not in ('Pendente','Em atendimento','Proposta','Recontato','Agendado','Visita') then
    raise sqlstate 'PT409' using message='Atendimento encerrado',detail='status';
  end if;
  dados_novos:=l.dados;
  novo:=l.status;
  agenda:=l.dados->'agenda';
  vigente:=l.status in ('Agendado','Recontato') and agenda->>'quando' is not null
    and agenda->'encerrada' is distinct from 'true'::jsonb and agenda->'confirmada' is distinct from 'true'::jsonb;
  livre:=l.status in ('Em atendimento','Proposta','Recontato','Agendado');
  if acao in ('agendar','recontato') then
    if not livre and not (acao='agendar' and l.status='Visita') then
      raise sqlstate 'PT409' using message='Etapa incompatível',detail='status';
    end if;
    agenda:=d->'agenda';
    tipo:=agenda->>'tipo';
    vendedor:=agenda->>'vendedor';
    if tipo is null or tipo not in ('Visita','Test-drive','Ligação','Recontato')
      or (tipo='Recontato')<>(acao='recontato')
      or coalesce(agenda->>'quando','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9]([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$' then
      raise sqlstate 'PT422' using message='Confira o horário e o tipo',detail='agenda';
    end if;
    horario:=(agenda->>'quando')::timestamptz;
    if coalesce(vendedor,'') !~ '^[1-9][0-9]{0,17}$' then
      raise sqlstate 'PT422' using message='Escolha o vendedor',detail='vendedor';
    end if;
    if app_private.crm_responsavel(loja,vendedor::bigint) is not true then
      raise sqlstate 'PT404' using message='Vendedor indisponível';
    end if;
    if l.responsavel is not null and l.responsavel<>vendedor::bigint then
      raise sqlstate 'PT422' using message='Transfira o atendimento antes de agendar para outro vendedor',detail='vendedorAgenda';
    end if;
    l.responsavel:=vendedor::bigint;
    agenda:=jsonb_build_object('tipo',tipo,'quando',horario,'vendedor',vendedor,'encerrada',false);
    novo:=case when acao='agendar' then 'Agendado' else 'Recontato' end;
    evento:=case when vigente then 'Remarcado' else 'Agendamento' end||' · '||tipo||' · '||
      to_char(horario at time zone 'America/Sao_Paulo','DD/MM/YYYY HH24:MI')||' · Vendedor '||vendedor;
  elsif acao in ('prorrogar','concluirAgenda') then
    if not vigente then raise sqlstate 'PT409' using message='Sem compromisso ativo',detail='agenda'; end if;
    if acao='prorrogar' then
      horario:=(((agenda->>'quando')::timestamptz at time zone 'America/Sao_Paulo')+interval '7 days') at time zone 'America/Sao_Paulo';
      agenda:=agenda||jsonb_build_object('quando',horario,'prorrogada',true);
      evento:='Prorrogado · '||to_char(horario at time zone 'America/Sao_Paulo','DD/MM/YYYY HH24:MI');
    else
      novo:='Em atendimento';
      agenda:=agenda||jsonb_build_object('encerrada',true);
      evento:='Compromisso concluído';
    end if;
  elsif acao='visita' then
    if not livre then raise sqlstate 'PT409' using message='Etapa incompatível',detail='status'; end if;
    novo:='Visita';
    if vigente then agenda:=agenda||jsonb_build_object('confirmada',true,'encerrada',true); end if;
    dados_novos:=dados_novos||jsonb_build_object('visita',clock_timestamp());
    evento:='Visita confirmada';
  elsif acao='proposta' then
    if not livre and l.status<>'Visita' then raise sqlstate 'PT409' using message='Etapa incompatível',detail='status'; end if;
    proposta:=app_private.crm_proposta(loja,l.id,1+jsonb_array_length(coalesce(l.dados->'propostas','[]')),d->'proposta');
    dados_novos:=dados_novos||jsonb_build_object('propostas',coalesce(l.dados->'propostas','[]')||jsonb_build_array(proposta));
    if l.status='Em atendimento' then novo:='Proposta'; end if;
    evento:='Proposta · '||(proposta->>'tipo')||coalesce(' · '||(proposta->>'forma'),'');
  elsif acao in ('descartar','finalizar') then
    novo:=case when acao='descartar' then 'Descartado' else d->>'status' end;
    if acao='descartar' then
      if l.status<>'Pendente' then raise sqlstate 'PT409' using message='Etapa incompatível',detail='status'; end if;
      if motivo is null or motivo not in ('Inválido','Duplicado') then
        raise sqlstate 'PT422' using message='Escolha o motivo do descarte',detail='motivo';
      end if;
      evento:='Descartado · '||motivo;
      dados_novos:=dados_novos||jsonb_build_object('motivo',motivo);
    elsif novo='Sucesso' then
      if l.status not in ('Em atendimento','Proposta','Recontato','Visita') then
        raise sqlstate 'PT409' using message='Etapa incompatível',detail='status';
      end if;
      vendedor:=d->>'vendedor';
      if coalesce(vendedor,'') !~ '^[1-9][0-9]{0,17}$' then
        raise sqlstate 'PT422' using message='Escolha o vendedor',detail='vendedor';
      end if;
      if app_private.crm_responsavel(loja,vendedor::bigint) is not true then
        raise sqlstate 'PT404' using message='Vendedor indisponível';
      end if;
      select c.config->'negociacaoObrigatoria'='true'::jsonb into obrigatoria
        from app_private.crm_config c where c.revenda_id=loja;
      if obrigatoria and vinculo='' then raise sqlstate 'PT422' using message='Vínculo obrigatório',detail='negociacao'; end if;
      if vinculo<>'' then
        if vinculo<>'SIM-'||l.id::text then raise sqlstate 'PT404' using message='Negociação indisponível'; end if;
        if coalesce(d->>'tipoNegociacao','') not in ('Venda','Troca','Consignação','Compra','Financiamento') then
          raise sqlstate 'PT422' using message='Informe o tipo de negociação',detail='tipoNegociacao';
        end if;
        dados_novos:=dados_novos||jsonb_build_object('negociacao',vinculo,'tipoNegociacao',d->>'tipoNegociacao','lojaOrigem',loja::text);
      end if;
      dados_novos:=dados_novos||jsonb_build_object('vendedor',vendedor);
      evento:='Atendimento finalizado · Ganho';
    elsif novo='Insucesso' then
      if motivo is null or not (motivo=any(app_private.crm_motivos(loja))) then
        raise sqlstate 'PT422' using message='Escolha um motivo de insucesso',detail='motivo';
      end if;
      if d ? 'observacaoFinal' and (jsonb_typeof(d->'observacaoFinal')<>'string' or length(d->>'observacaoFinal')>1000) then
        raise sqlstate 'PT422' using message='Confira a observação',detail='observacaoFinal';
      end if;
      dados_novos:=dados_novos||jsonb_build_object('motivo',motivo,'observacaoFinal',coalesce(btrim(d->>'observacaoFinal'),''));
      evento:='Atendimento finalizado · Perdido · '||motivo;
    else
      raise sqlstate 'PT422' using message='Escolha o desfecho',detail='status';
    end if;
    if agenda is not null then agenda:=agenda||jsonb_build_object('encerrada',true); end if;
    dados_novos:=dados_novos||jsonb_build_object('finalizado',clock_timestamp());
  else
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;
  if agenda is not null then dados_novos:=dados_novos||jsonb_build_object('agenda',agenda); end if;
  update app_private.crm_leads x set status=novo,responsavel=l.responsavel,dados=dados_novos,versao=x.versao+1,atualizado=clock_timestamp(),
    historico=x.historico||app_private.crm_log(autor,evento) where x.revenda_id=loja and x.id=l.id;
exception when invalid_datetime_format or datetime_field_overflow or invalid_time_zone_displacement_value then
  raise sqlstate 'PT422' using message='Horário inválido',detail='agenda';
end;
$$;

revoke all on function app_private.crm_agenda(bigint,bigint,text,jsonb),
  app_private.crm_proposta(bigint,uuid,integer,jsonb),app_private.crm_motivos(bigint)
  from public,anon,authenticated,service_role;
