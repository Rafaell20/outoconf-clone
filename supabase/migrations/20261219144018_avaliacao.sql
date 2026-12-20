-- F4-H01. O laudo precede a compra ou documenta um ciclo já existente.
alter table app_private.revendas add column minimo_fotos integer not null default 1 check(minimo_fotos between 1 and 6);
create table app_private.avaliacoes (
  revenda_id bigint not null references app_private.revendas(id),
  id uuid not null,
  ciclo uuid,
  cliente uuid,
  versao integer not null default 0 check(versao>=0),
  status text not null default 'Rascunho' check(status in ('Rascunho','Em aprovação','Aprovada')),
  criado timestamptz not null default clock_timestamp(),
  atualizado timestamptz not null default clock_timestamp(),
  veiculo jsonb not null,
  laudo jsonb not null,
  historico jsonb not null default '[]',
  recebimento jsonb,
  ordens jsonb not null default '[]',
  consultas jsonb not null default '[]',
  primary key(revenda_id,id),
  unique(revenda_id,ciclo),
  foreign key(revenda_id,ciclo) references app_private.ciclos_estoque(revenda_id,id),
  foreign key(revenda_id,cliente) references app_private.pessoas(revenda_id,id),
  check (status<>'Aprovada' or ciclo is not null)
);
create index avaliacoes_cliente on app_private.avaliacoes(revenda_id,cliente);
create index avaliacoes_data on app_private.avaliacoes(revenda_id,atualizado desc);
alter table app_private.avaliacoes enable row level security;
revoke all on app_private.avaliacoes from public,anon,authenticated,service_role;

create function app_private.quadro_preparacao(loja bigint,alvo uuid)
returns jsonb language sql stable security invoker set search_path=''
as $$
  with fichas as (
    select a.id,a.atualizado,jsonb_build_object('id',a.id,'versao',a.versao,'status',a.status,
      'criado',a.criado,'atualizado',a.atualizado,'ciclo',a.ciclo,'placa',a.veiculo->'placa',
      'marca',a.veiculo->'marca','modelo',a.veiculo->'modelo','fotos',coalesce(c.total_fotos,0),
      'bloqueado',coalesce(c.bloqueado,false),'venda',coalesce(c.venda,0),
      'recebido',coalesce(a.recebimento->'fechado','false'::jsonb),
      'previsto',coalesce((select sum((i->>'valor')::bigint) from jsonb_array_elements(a.laudo->'previsoes') i),0),
      'abertas',os.abertas,'realizado',coalesce(os.total,0)) as resumo,
      case when a.id=alvo then jsonb_build_object('veiculo',case when c.id is null then a.veiculo
        else a.veiculo||jsonb_build_object('venda',c.venda) end,'laudo',a.laudo,'recebimento',a.recebimento,
        'consultas',coalesce((select jsonb_agg(x.item-'pedido' order by x.pos) from jsonb_array_elements(a.consultas) with ordinality x(item,pos)),'[]'::jsonb),'historico',a.historico,'ordens',coalesce(os.lista,'[]'::jsonb)) end as detalhes
    from app_private.avaliacoes a
    left join app_private.ciclos_estoque c on c.revenda_id=a.revenda_id and c.id=a.ciclo
    cross join lateral (
      select count(*) filter(where o.item->>'status'<>'Finalizado') as abertas,
        sum((p.valor*100)::bigint) as total,
        jsonb_agg(o.item||jsonb_build_object('realizado',coalesce((p.valor*100)::bigint,0))
          order by o.pos) filter(where a.id=alvo) as lista
      from jsonb_array_elements(a.ordens) with ordinality as o(item,pos)
      left join app_private.custos p on p.revenda_id=a.revenda_id and p.id=(o.item->>'custo')::uuid and p.excluido_em is null
    ) os
    where a.revenda_id=loja and (a.ciclo is null or c.encerrado_em is null)
  ), nomes as (
    select fornecedor,jsonb_build_object('id',id,'nome',nome) as opcao,nome from app_private.pessoas
      where revenda_id=loja and ativo
  )
  select jsonb_build_object(
    'minimo',(select minimo_fotos from app_private.revendas where id=loja),
    'resumos',coalesce((select jsonb_agg(resumo order by atualizado desc) from fichas),'[]'::jsonb),
    'atual',(select resumo||detalhes from fichas where id=alvo),
    'clientes',coalesce((select jsonb_agg(opcao order by nome) from nomes where not fornecedor),'[]'::jsonb),
    'fornecedores',coalesce((select jsonb_agg(opcao order by nome) from nomes where fornecedor),'[]'::jsonb),
    'estoque',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'placa',c.placa,'marca',c.entrada->'marca',
        'modelo',c.modelo) order by c.placa,c.id)
      from app_private.ciclos_estoque c where c.revenda_id=loja and c.encerrado_em is null and not c.bloqueado
        and not exists(select from app_private.avaliacoes a where a.revenda_id=loja and a.ciclo=c.id)),'[]'::jsonb));
$$;

create function app_private.validar_laudo(l jsonb) returns void
language plpgsql immutable security invoker set search_path=''
as $$
declare campo text; item jsonb;
begin
  if jsonb_typeof(l) is distinct from 'object'
    or l-array['cliente','etapa','estado','pericia','documentacao','fotos','previsoes','referencia']<>'{}'
    or jsonb_typeof(l->'etapa') is distinct from 'number' or l->>'etapa' !~ '^[1-9]$'
    or jsonb_typeof(l->'previsoes') is distinct from 'array'
    or (l ? 'referencia' and (jsonb_typeof(l->'referencia')<>'number' or l->>'referencia' !~ '^(0|[1-9][0-9]{0,10})$')) then
    raise sqlstate 'PT422' using message='Confira o laudo',detail='laudo';
  end if;
  foreach campo in array array['estado','pericia','documentacao','cliente'] loop
    if l ? campo and (jsonb_typeof(l->campo)<>'string' or length(l->>campo)>1000) then
      raise sqlstate 'PT422' using message='Texto inválido',detail=campo;
    end if;
  end loop;
  perform app_private.fotos_estoque(l->'fotos');
  if jsonb_array_length(l->'previsoes')>20 then
    raise sqlstate 'PT422' using message='Muitas previsões',detail='previsoes';
  end if;
  for item in select jsonb_array_elements(l->'previsoes') loop
    if jsonb_typeof(item) is distinct from 'object' or item-array['descricao','valor']<>'{}'
      or jsonb_typeof(item->'descricao') is distinct from 'string' or length(btrim(item->>'descricao')) not between 1 and 100
      or jsonb_typeof(item->'valor') is distinct from 'number' or item->>'valor' !~ '^(0|[1-9][0-9]{0,10})$' then
      raise sqlstate 'PT422' using message='Confira os itens previstos',detail='previsoes';
    end if;
  end loop;
end;
$$;

-- O fluxo de serviços é instalado na migração seguinte.
create function app_private.executar_servico(loja bigint,autor bigint,avaliacao uuid,acao text,d jsonb)
returns void language plpgsql security invoker set search_path=''
as $$ begin raise sqlstate 'PT409' using message='Serviços ainda indisponíveis'; end; $$;

create function app_private.consultar_avaliacao(loja bigint,autor bigint,avaliacao uuid,acao text,d jsonb)
returns void language plpgsql security invoker set search_path=''
as $$
declare
  a app_private.avaliacoes%rowtype;
  protocolo uuid;
  registro jsonb;
  dia date:=(clock_timestamp() at time zone 'America/Sao_Paulo')::date;
  cobranca jsonb;
  pedido uuid:=gen_random_uuid();
begin
  select * into strict a from app_private.avaliacoes where revenda_id=loja and id=avaliacao;
  if coalesce(a.veiculo->>'placa','')='' or coalesce(d->>'protocolo','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    raise sqlstate 'PT422' using message='Confira placa e protocolo',detail='placa';
  end if;
  protocolo:=(d->>'protocolo')::uuid;
  if acao='conciliar' then
    registro:=a.consultas->-1;
    if registro->>'resultado' is distinct from 'Incerta' or registro->>'protocolo' is distinct from protocolo::text then
      raise sqlstate 'PT409' using message='Resultado já conciliado';
    end if;
    registro:=registro||jsonb_build_object('resultado','Concluída','conciliado',clock_timestamp());
    a.consultas:=a.consultas - (-1);
  else
    if d->'ativo' is distinct from 'true'::jsonb or d->'autorizado' is distinct from 'true'::jsonb then
      raise sqlstate 'PT422' using message='Autorize o simulador',detail='consulta';
    end if;
    if exists(select from app_private.avaliacoes av where av.revenda_id=loja
         and av.consultas->-1->>'resultado'='Incerta' and av.veiculo->>'placa'=a.veiculo->>'placa') or exists(
      select from app_private.avaliacoes av cross join lateral jsonb_array_elements(av.consultas) x
      where av.revenda_id=loja and x->>'protocolo'=protocolo::text) then
      raise sqlstate 'PT409' using message='Protocolo em uso',detail='protocolo';
    end if;
    if coalesce(d->>'tipo','') not in ('Histórico','Débitos')
       or d->>'resultado' is distinct from (case when d->'incerta'='true'::jsonb then 'Incerta' else 'Concluída' end) then
      raise sqlstate 'PT422' using message='Tipo inválido',detail='tipo';
    end if;
    registro:=jsonb_build_object('protocolo',protocolo,'placa',a.veiculo->'placa','quando',clock_timestamp(),
      'tipo',d->'tipo','resultado',d->'resultado','autor',autor::text);
  end if;
  if registro->>'resultado'='Concluída' then
    registro:=registro||jsonb_build_object('pedido',pedido);
    cobranca:=jsonb_build_object('chave',pedido,'descricao','Consulta veicular · '||(registro->>'tipo'),
      'competencia',to_char(dia,'YYYY-MM'),'vencimento',dia,'categoria','preparacao');
    if a.ciclo is not null then
      perform app_private.ratear_veiculo(loja,autor,pedido,cobranca||jsonb_build_object('total',1200,
        'parcelas',jsonb_build_array(jsonb_build_object('id',a.ciclo,'valor',1200,'cobrado',0,'receber',false))));
    else
      cobranca:=app_private.operar_custos_conta(loja::text,'cadastrar',cobranca||jsonb_build_object(
        'valor',1200,'veiculo',registro->'placa'));
      if cobranca->>'criado' is distinct from 'true' then raise sqlstate 'PT409' using message='Protocolo em uso'; end if;
    end if;
  end if;
  update app_private.avaliacoes set consultas=a.consultas||jsonb_build_array(registro)
    where revenda_id=loja and id=avaliacao;
end;
$$;

create function app_private.operar_preparacao(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  escopo record;
  loja bigint;
  autor bigint;
  assinatura text;
  alvo uuid;
  a app_private.avaliacoes%rowtype;
  c app_private.ciclos_estoque%rowtype;
  d jsonb:=p_dados;
  l jsonb:=p_dados->'laudo';
  v jsonb:=p_dados->'veiculo';
  cliente_ativo uuid;
  campo text;
  motivo text;
  nova_chave uuid;
  novo boolean;
  pesquisa record;
begin
  select * into escopo from app_private.gestor_atual();
  loja:=escopo.loja;
  autor:=escopo.usuario;
  if p_loja is distinct from loja::text then raise sqlstate 'PT404' using message='Loja ausente'; end if;
  if p_acao in ('listar','abrir') then
    perform from app_private.revendas r where r.id=loja for share;
  else
    perform from app_private.revendas r where r.id=loja for no key update;
  end if;
  perform from app_private.sessoes s where s.id::text=(select auth.jwt()->>'session_id')
    and s.usuario_id=autor and s.revenda_id=loja for share;
  perform from app_private.usuario_revenda u where u.usuario_id=autor and u.revenda_id=loja for share;
  select * into escopo from app_private.gestor_atual();
  if escopo.loja<>loja or escopo.usuario<>autor then raise sqlstate 'PT404' using message='Loja ausente'; end if;
  select e.nome into assinatura from app_private.equipe e where e.revenda_id=loja and e.usuario_id=autor
    and e.perfil='Revenda' for share;
  if not found then raise sqlstate 'PT403' using message='Acesso exclusivo da gestão'; end if;
  if jsonb_typeof(d) is distinct from 'object' or p_acao is null or p_acao not in
    ('listar','abrir','configurar','salvar','solicitar','aprovar','devolver','consultar','conciliar',
     'receber','reabrir','ordem','iniciar','vistoriar','finalizar') then
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;
  if p_acao='configurar' then
    if coalesce(d->>'minimo','') !~ '^[1-6]$' then
      raise sqlstate 'PT422' using message='Mínimo inválido',detail='fotos';
    end if;
    update app_private.revendas set minimo_fotos=(d->>'minimo')::int where id=loja;
  end if;
  if p_acao in ('listar','configurar') then return app_private.quadro_preparacao(loja,null); end if;
  if coalesce(d->>'id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    raise sqlstate 'PT404' using message='Avaliação indisponível';
  end if;
  alvo:=(d->>'id')::uuid;
  select * into a from app_private.avaliacoes av where av.revenda_id=loja and av.id=alvo for update;
  novo:=not found;
  if novo and p_acao<>'salvar' then raise sqlstate 'PT404' using message='Avaliação ausente'; end if;
  if p_acao='abrir' then return app_private.quadro_preparacao(loja,alvo); end if;
  if p_acao='finalizar' and exists(select from jsonb_array_elements(a.ordens) o where o->>'id'=d->>'ordem'
      and o->>'status'='Finalizado') then return app_private.quadro_preparacao(loja,alvo); end if;
  if d->'versao' is distinct from to_jsonb(coalesce(a.versao,0)) then
    raise sqlstate 'PT409' using message='Versão desatualizada',detail='versao';
  end if;
  if a.ciclo is not null or (novo and d->>'ciclo' is not null) then
    select * into c from app_private.ciclos_estoque ce where ce.revenda_id=loja
      and ce.id::text=coalesce(a.ciclo::text,d->>'ciclo') and ce.encerrado_em is null for update;
    if not found then raise sqlstate 'PT404' using message='Veículo ausente'; end if;
    if c.bloqueado then raise sqlstate 'PT409' using message='Veículo bloqueado',detail='bloqueado'; end if;
  end if;
  if p_acao='salvar' then
    if not novo and a.status<>'Rascunho' then raise sqlstate 'PT409' using message='Reabra o laudo'; end if;
    if c.id is not null then
      v:=c.entrada||jsonb_build_object('venda',c.venda);
    else
      if jsonb_typeof(v) is distinct from 'object' or v->>'modalidade' is distinct from 'Compra' then
        raise sqlstate 'PT422' using message='Confira a compra',detail='entrada';
      end if;
      v:=v-'chave';
      perform app_private.validar_entrada(v||jsonb_build_object('chave',alvo));
      if not novo and jsonb_array_length(a.consultas)>0 and
        (v->>'placa' is distinct from a.veiculo->>'placa' or v->>'chassi' is distinct from a.veiculo->>'chassi') then
        raise sqlstate 'PT409' using message='Identificação vinculada à consulta',detail='placa';
      end if;
    end if;
    perform app_private.validar_laudo(l);
    if nullif(l->>'cliente','') is not null then
      select p.id into cliente_ativo from app_private.pessoas p where p.revenda_id=loja
        and p.id::text=l->>'cliente' and p.ativo and not p.fornecedor for share;
      if not found then raise sqlstate 'PT404' using message='Cliente indisponível'; end if;
    end if;
    if novo then
      insert into app_private.avaliacoes(revenda_id,id,ciclo,cliente,veiculo,laudo)
        values(loja,alvo,c.id,cliente_ativo,v,l);
    else
      update app_private.avaliacoes set cliente=cliente_ativo,veiculo=v,laudo=l where revenda_id=loja and id=alvo;
    end if;
  elsif p_acao in ('solicitar','aprovar') then
    if a.status<>(case when p_acao='solicitar' then 'Rascunho' else 'Em aprovação' end) then
      raise sqlstate 'PT409' using message='Etapa incompatível';
    end if;
    foreach campo in array array['pericia','estado','documentacao'] loop
      if coalesce(a.laudo->>campo,'') !~ '[^[:space:]]' then
        raise sqlstate 'PT422' using message='Item obrigatório',detail=campo;
      end if;
    end loop;
    if a.cliente is not null and not exists(select from app_private.pessoas p where p.revenda_id=loja
          and p.id=a.cliente and not p.fornecedor and p.ativo) then
      raise sqlstate 'PT404' using message='Cliente inativo';
    end if;
    if a.ciclo is null and ((a.veiculo->>'compra')::bigint<=0 or (a.veiculo->>'venda')::bigint<=0) then
      raise sqlstate 'PT422' using message='Complete a proposta',detail='compra';
    end if;
    if p_acao='aprovar' and a.ciclo is null then
      nova_chave:=gen_random_uuid();
      perform app_private.inserir_ciclo(loja,autor,a.veiculo||jsonb_build_object('chave',nova_chave),'Manual');
      select * into strict c from app_private.ciclos_estoque ce where ce.revenda_id=loja and ce.chave=nova_chave;
      -- As consultas anteriores à aprovação já têm custo. Vincular o original ao novo ciclo.
      for pesquisa in
        select x.id,x.chave,x.criado_por from app_private.custos x
          join jsonb_array_elements(a.consultas) r on x.chave=(r->>'pedido')::uuid
          where x.revenda_id=loja and x.excluido_em is null
      loop
        insert into app_private.pedidos_veiculo(revenda_id,chave,autor,acao,dados,custo)
          values(loja,gen_random_uuid(),pesquisa.criado_por,'ratear',jsonb_build_object('avaliacao',alvo),pesquisa.id);
        insert into app_private.rateios_veiculo(revenda_id,custo,ciclo,ordem,peso,cobrado)
          values(loja,pesquisa.id,c.id,1,1200,0);
      end loop;
    end if;
    update app_private.avaliacoes set status=case when p_acao='aprovar' then 'Aprovada' else 'Em aprovação' end,
      ciclo=c.id where revenda_id=loja and id=alvo;
  elsif p_acao='devolver' then
    if a.status<>'Em aprovação' then raise sqlstate 'PT409' using message='Etapa incompatível'; end if;
    motivo:=btrim(d->>'motivo');
    if jsonb_typeof(d->'motivo') is distinct from 'string' or length(motivo) not between 1 and 300
      or motivo !~ '[^[:space:]]' then raise sqlstate 'PT422' using message='Informe o motivo',detail='motivo'; end if;
    update app_private.avaliacoes set status='Rascunho' where revenda_id=loja and id=alvo;
  elsif p_acao in ('consultar','conciliar') then
    perform app_private.consultar_avaliacao(loja,autor,alvo,p_acao,d);
  else
    if a.status<>'Aprovada' then raise sqlstate 'PT409' using message='Aprove a avaliação primeiro'; end if;
    perform app_private.executar_servico(loja,autor,alvo,p_acao,d);
  end if;
  update app_private.avaliacoes set versao=versao+1,atualizado=clock_timestamp(),
    historico=historico||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'autor',assinatura,'usuario',autor::text,'acao',p_acao,'quando',clock_timestamp(),'motivo',motivo)))
    where revenda_id=loja and id=alvo;
  return app_private.quadro_preparacao(loja,alvo);
exception
  when unique_violation then raise sqlstate 'PT409' using message='Avaliação existente';
  when invalid_text_representation or data_exception then raise sqlstate 'PT422' using message='Confira os dados',detail='dados';
end;
$$;

create function public.rp_preparacao(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language sql security invoker set search_path=''
as $$ select app_private.operar_preparacao(p_loja,p_acao,p_dados) $$;

revoke all on function app_private.quadro_preparacao(bigint,uuid),app_private.validar_laudo(jsonb),
  app_private.executar_servico(bigint,bigint,uuid,text,jsonb),app_private.consultar_avaliacao(bigint,bigint,uuid,text,jsonb),
  app_private.operar_preparacao(text,text,jsonb),public.rp_preparacao(text,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function app_private.operar_preparacao(text,text,jsonb),public.rp_preparacao(text,text,jsonb) to authenticated;
