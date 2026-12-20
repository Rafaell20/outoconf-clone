-- F7-H01. O pedido aprovado permanece imutável. Uma negociação é da loja
-- ativa, mesmo quando o cliente ou o veículo aparece em outra filial.
create table app_private.negociacoes (
  revenda_id bigint not null references app_private.revendas(id),
  id uuid not null default gen_random_uuid(),
  numero bigint not null check(numero>0),
  chave uuid not null,
  pedido jsonb not null check(jsonb_typeof(pedido)='object'),
  tipo text not null check(tipo in ('Compra','Venda','Troca')),
  estado text not null default 'Em aprovação' check(estado in ('Em aprovação','Aprovada','Cancelada','Finalizada')),
  versao integer not null default 1 check(versao>0),
  autor bigint not null,
  criado timestamptz not null default clock_timestamp(),
  atualizado timestamptz not null default clock_timestamp(),
  cliente uuid not null,
  cliente_nome text not null,
  ciclo uuid,
  versao_estoque integer,
  lead uuid,
  versao_lead integer,
  lead_anterior jsonb,
  ciclo_entrada uuid,
  preco bigint not null check(preco between 1 and 99999999999),
  total bigint not null check(total between 0 and 99999999999),
  primary key(revenda_id,id),
  unique(revenda_id,numero),
  unique(revenda_id,chave),
  unique(revenda_id,ciclo_entrada),
  foreign key(revenda_id,autor) references app_private.usuario_revenda(revenda_id,usuario_id),
  foreign key(revenda_id,cliente) references app_private.pessoas(revenda_id,id),
  foreign key(revenda_id,ciclo) references app_private.ciclos_estoque(revenda_id,id),
  foreign key(revenda_id,ciclo_entrada) references app_private.ciclos_estoque(revenda_id,id),
  foreign key(revenda_id,lead) references app_private.crm_leads(revenda_id,id),
  check((tipo='Compra')=(ciclo is null)),
  check((ciclo is null)=(versao_estoque is null)),
  check((lead is null)=(versao_lead is null)),
  check((ciclo_entrada is not null)=(estado='Finalizada' and tipo<>'Venda')),
  check(ciclo_entrada<>ciclo)
);
create index negociacoes_autor on app_private.negociacoes(revenda_id,autor);
create index negociacoes_cliente on app_private.negociacoes(revenda_id,cliente);
create index negociacoes_veiculo on app_private.negociacoes(revenda_id,ciclo);
create index negociacoes_lead on app_private.negociacoes(revenda_id,lead);
-- Propostas concorrentes podem existir, mas só uma dá baixa na passagem.
create unique index negociacoes_saida_unica on app_private.negociacoes(revenda_id,ciclo)
  where estado='Finalizada' and ciclo is not null;
create unique index negociacoes_ganho_unico on app_private.negociacoes(revenda_id,lead)
  where estado='Finalizada' and lead is not null;

create table app_private.negociacao_historico (
  revenda_id bigint not null,
  negociacao uuid not null,
  versao integer not null check(versao>0),
  estado text not null check(estado in ('Em aprovação','Aprovada','Cancelada','Finalizada')),
  autor bigint not null,
  nome_autor text not null,
  quando timestamptz not null default clock_timestamp(),
  motivo text,
  primary key(revenda_id,negociacao,versao),
  foreign key(revenda_id,negociacao) references app_private.negociacoes(revenda_id,id),
  foreign key(revenda_id,autor) references app_private.usuario_revenda(revenda_id,usuario_id),
  check((estado='Cancelada')=(motivo is not null)),
  check(length(motivo) between 1 and 240)
);
create index negociacao_historico_autor on app_private.negociacao_historico(revenda_id,autor);

-- Uma condição gera exatamente uma obrigação, sem conta bancária ou baixa.
-- O crédito da troca compõe o acordo e não é uma condição de caixa.
create table app_private.negociacao_titulos (
  revenda_id bigint not null,
  id uuid not null default gen_random_uuid(),
  negociacao uuid not null,
  ordem integer not null check(ordem between 1 and 24),
  cliente uuid not null,
  tipo text not null check(tipo in ('Receber','Pagar')),
  forma text not null,
  valor bigint not null check(valor between 1 and 99999999999),
  vencimento date not null,
  emitido timestamptz not null default clock_timestamp(),
  estado text not null default 'Pendente' check(estado='Pendente'),
  liquidado_em timestamptz check(liquidado_em is null),
  primary key(revenda_id,id),
  unique(revenda_id,negociacao,ordem),
  foreign key(revenda_id,negociacao) references app_private.negociacoes(revenda_id,id),
  foreign key(revenda_id,cliente) references app_private.pessoas(revenda_id,id)
);
create index negociacao_titulos_cliente on app_private.negociacao_titulos(revenda_id,cliente);
alter table app_private.negociacoes enable row level security;
alter table app_private.negociacao_historico enable row level security;
alter table app_private.negociacao_titulos enable row level security;
revoke all on app_private.negociacoes,app_private.negociacao_historico,app_private.negociacao_titulos
  from public,anon,authenticated,service_role;

create function app_private.identificador_negociacao(d jsonb,campo text)
returns uuid language plpgsql immutable security invoker set search_path='' as $$
begin
  if jsonb_typeof(d->campo) is distinct from 'string'
    or d->>campo !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    raise sqlstate 'PT422' using message='Identificador inválido',detail=campo;
  end if;
  return (d->>campo)::uuid;
end;
$$;

create function app_private.data_negociacao(v text,campo text)
returns date language plpgsql immutable security invoker set search_path='' as $$
begin
  if v is null or v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise sqlstate 'PT422' using message='Data inválida',detail=campo;
  end if;
  return v::date;
exception when invalid_datetime_format or datetime_field_overflow then
  raise sqlstate 'PT422' using message='Data inválida',detail=campo;
end;
$$;

create function app_private.total_negociacao(d jsonb,preco bigint)
returns bigint language plpgsql immutable security invoker set search_path='' as $$
declare
  campo text;
  parcela jsonb;
  total bigint;
  soma bigint:=0;
begin
  foreach campo in array array['desconto','servicos'] loop
    if jsonb_typeof(d->campo) is distinct from 'number' or d->>campo !~ '^(0|[1-9][0-9]{0,10})$'
      or (d->>'tipo'='Compra' and d->>campo<>'0') then
      raise sqlstate 'PT422' using message='Valor inválido',detail=campo;
    end if;
  end loop;
  if (d->>'desconto')::bigint>preco then
    raise sqlstate 'PT422' using message='Desconto acima do preço',detail='desconto';
  end if;
  if (d ? 'descricaoServicos' and (jsonb_typeof(d->'descricaoServicos')<>'string'
       or length(d->>'descricaoServicos')>160))
     or (d->>'servicos'<>'0' and coalesce(d->>'descricaoServicos','') !~ '[^[:space:]]') then
    raise sqlstate 'PT422' using message='Descrição de serviço inválida',detail='descricaoServicos';
  end if;
  if d ? 'observacao' and (jsonb_typeof(d->'observacao')<>'string' or length(d->>'observacao')>500) then
    raise sqlstate 'PT422' using message='Observação inválida',detail='observacao';
  end if;
  if d ? 'entrega' then perform app_private.data_negociacao(d->>'entrega','entrega'); end if;
  total:=preco-(d->>'desconto')::bigint+(d->>'servicos')::bigint
    -case when d->>'tipo'='Troca' then (d#>>'{entrada,compra}')::bigint else 0 end;
  if total not between 0 and 99999999999 or jsonb_typeof(d->'pagamentos') is distinct from 'array' then
    raise sqlstate 'PT422' using message='Confira o saldo e os pagamentos',detail='pagamentos';
  end if;
  if jsonb_array_length(d->'pagamentos')>24 then
    raise sqlstate 'PT422' using message='Máximo de 24 condições',detail='pagamentos';
  end if;
  for parcela in select value from jsonb_array_elements(d->'pagamentos') loop
    if jsonb_typeof(parcela)<>'object' then
      raise sqlstate 'PT422' using message='Condição inválida',detail='pagamentos';
    end if;
    if parcela-array['forma','valor','vencimento']<>'{}'::jsonb
      or coalesce(parcela->>'forma','') not in ('PIX','Dinheiro','TED','Boleto','Cartão de crédito',
        'Cartão de débito','Cheque','Duplicata','Nota promissória')
      or jsonb_typeof(parcela->'valor') is distinct from 'number' or parcela->>'valor' !~ '^[1-9][0-9]{0,10}$' then
      raise sqlstate 'PT422' using message='Forma ou valor inválido',detail='pagamentos';
    end if;
    perform app_private.data_negociacao(parcela->>'vencimento','pagamentos');
    soma:=soma+(parcela->>'valor')::bigint;
  end loop;
  if soma<>total then
    raise sqlstate 'PT422' using message='Os pagamentos devem cobrir o saldo exato',detail='pagamentos';
  end if;
  return total;
end;
$$;

-- O mesmo conjunto é conferido ao criar, aprovar e finalizar. O preço é o do
-- ciclo travado. O autor não pode enviar uma versão modificada na confirmação.
create function app_private.conferir_negociacao(n app_private.negociacoes,restrita boolean)
returns app_private.negociacoes language plpgsql security invoker set search_path='' as $$
declare
  loja bigint:=n.revenda_id;
  ficha jsonb:=n.pedido->'entrada';
  nome text;
  saida record;
  l app_private.crm_leads%rowtype;
begin
  select p.nome into nome from app_private.pessoas p
    where p.revenda_id=loja and p.id=n.cliente and p.ativo and not p.fornecedor for share;
  if not found then raise sqlstate 'PT404' using message='Cliente indisponível',detail='cliente'; end if;
  if n.id is null then n.cliente_nome:=nome;
  elsif nome<>n.cliente_nome then
    raise sqlstate 'PT409' using message='O cliente foi alterado',detail='cliente';
  end if;

  if n.tipo<>'Compra' then
    select c.venda,c.versao,c.bloqueado,c.encerrado_em,c.entrada->>'modalidade' as modalidade
      into saida from app_private.ciclos_estoque c
      where c.revenda_id=loja and c.id=n.ciclo for update;
    if not found then raise sqlstate 'PT404' using message='Ciclo ausente',detail='ciclo'; end if;
    if saida.encerrado_em is not null or saida.bloqueado or saida.venda<=0
      or saida.modalidade not in ('Compra','Troca') then
      raise sqlstate 'PT409' using message='Ciclo indisponível',detail='ciclo';
    end if;
    if saida.versao<>n.versao_estoque or (n.id is not null and saida.venda<>n.preco) then
      raise sqlstate 'PT409' using message='Atualize o estoque',detail='versaoEstoque';
    end if;
    n.preco:=saida.venda;
  end if;

  if n.tipo<>'Venda' then
    if jsonb_typeof(ficha) is distinct from 'object' or ficha->>'modalidade' is distinct from n.tipo
      or (n.tipo='Troca' and ficha->>'cliente' is distinct from n.cliente::text)
      or (n.tipo='Compra' and ficha ? 'cliente') then
      raise sqlstate 'PT422' using message='Confira tipo e proprietário da entrada',detail='entrada';
    end if;
    if restrita and ficha->'semFipe' is distinct from 'true'::jsonb then
      raise sqlstate 'PT422' using message='Use o cadastro manual',detail='entrada';
    end if;
    perform app_private.validar_entrada(ficha-'cliente');
    if (ficha->>'compra')::bigint<=0 then
      raise sqlstate 'PT422' using message='Informe o valor de aquisição',detail='compra';
    end if;
    if n.tipo='Compra' then n.preco:=(ficha->>'compra')::bigint; end if;
    -- A chave de F3 não pode reaproveitar um ciclo já existente, nem mesmo
    -- encerrado. Verificar os identificadores antes de baixar a própria saída.
    if exists(select from app_private.ciclos_estoque c
        where c.revenda_id=loja and c.chave=(ficha->>'chave')::uuid) then
      raise sqlstate 'PT409' using message='Chave da entrada já utilizada',detail='chave';
    end if;
    if exists(select from app_private.ciclos_estoque c where c.revenda_id=loja
        and c.encerrado_em is null and c.chassi=ficha->>'chassi') then
      raise sqlstate 'PT409' using message='Chassi em uso',detail='chassi';
    end if;
    if ficha->>'placa'<>'' and exists(select from app_private.ciclos_estoque c where c.revenda_id=loja
        and c.encerrado_em is null and c.placa<>'' and c.placa=ficha->>'placa') then
      raise sqlstate 'PT409' using message='Placa em uso',detail='placa';
    end if;
  end if;

  if n.lead is not null then
    select * into l from app_private.crm_leads x where x.revenda_id=loja and x.id=n.lead for update;
    if not found then raise sqlstate 'PT404' using message='Atendimento ausente',detail='lead'; end if;
    if l.status not in ('Em atendimento','Proposta','Recontato','Visita')
      or l.dados->>'aceite'='pendente'
      or l.dados->>'cliente'<>n.cliente::text or l.dados->>'ciclo'<>n.ciclo::text
      or (n.id is not null and l.versao<>n.versao_lead)
      or (l.responsavel is not null and not app_private.crm_responsavel(loja,l.responsavel)) then
      raise sqlstate 'PT409' using message='Atendimento alterado ou incompatível',detail='lead';
    end if;
    n.versao_lead:=l.versao;
    -- Guardar somente os campos a compensar, sem copiar contato ou documentos.
    n.lead_anterior:=jsonb_build_object('status',l.status,'responsavel',l.responsavel,
      'agenda',l.dados->'agenda','cliente',l.dados->'cliente','ciclo',l.dados->'ciclo');
  end if;
  n.total:=app_private.total_negociacao(n.pedido,n.preco);
  return n;
end;
$$;

-- A publicação confirmada só muda na execução da fila. Não sincronizar toda
-- a loja durante uma venda nem gerar trabalho para canais que nunca publicaram.
create function app_private.retirar_ofertas(loja bigint,saida uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare
  canais jsonb;
  oferta record;
  proxima int;
begin
  insert into app_private.anuncios_ficha as f(revenda_id,ciclo,vendido,versao)
    values(loja,saida,true,1) on conflict(revenda_id,ciclo)
    do update set vendido=true,versao=f.versao+1 returning f.ofertas into canais;
  for oferta in select key,value from jsonb_each(canais) loop
    if (oferta.value->'ativa'='true' or oferta.value->'pendente'='true')
      and not (oferta.value->>'acao'='remover' and oferta.value->'pendente'='true') then
      proxima:=(oferta.value->>'versao')::integer+1;
      canais:=jsonb_set(canais,array[oferta.key],oferta.value||jsonb_build_object(
        'acao','remover','versao',proxima,'estado','Na fila','pendente',true,'incerta',false,'erro','',
        'logs',coalesce(oferta.value->'logs','[]')||jsonb_build_array(jsonb_build_object(
          'evento','Retirada prioritária na fila','versao',proxima,'quando',clock_timestamp()))));
    end if;
  end loop;
  update app_private.anuncios_ficha f set ofertas=canais
    where f.revenda_id=loja and f.ciclo=saida and f.ofertas is distinct from canais;
end;
$$;

create function app_private.efetivar_negociacao(n app_private.negociacoes,autor bigint,restrita boolean)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  loja bigint:=n.revenda_id;
  recebido uuid;
  novos jsonb;
  vendedor bigint;
begin
  if n.tipo<>'Venda' then
    perform app_private.inserir_ciclo(loja,autor,n.pedido->'entrada','Manual');
    select c.id into strict recebido from app_private.ciclos_estoque c
      where c.revenda_id=loja and c.chave=(n.pedido#>>'{entrada,chave}')::uuid;
    if n.tipo='Compra' then
      update app_private.ciclos_estoque c set cliente_id=n.cliente where c.revenda_id=loja and c.id=recebido;
    end if;
  end if;
  if n.ciclo is not null then
    update app_private.ciclos_estoque c set encerrado_em=clock_timestamp(),versao=c.versao+1
      where c.revenda_id=loja and c.id=n.ciclo and c.versao=n.versao_estoque
        and c.encerrado_em is null and not c.bloqueado;
    if not found then raise sqlstate 'PT409' using message='Ciclo indisponível',detail='ciclo'; end if;
    if restrita then
      -- Em produção há apenas o editor. Encerrar a ficha existente sem criar
      -- uma conta, simular uma oferta ou alimentar a fila dos portais do piloto.
      update app_private.anuncios_ficha f set vendido=true,versao=f.versao+1
        where f.revenda_id=loja and f.ciclo=n.ciclo;
    else
      perform app_private.retirar_ofertas(loja,n.ciclo);
    end if;
  end if;

  insert into app_private.negociacao_titulos(revenda_id,negociacao,ordem,cliente,tipo,forma,valor,vencimento)
    select loja,n.id,p.pos,n.cliente,case when n.tipo='Compra' then 'Pagar' else 'Receber' end,
      p.item->>'forma',(p.item->>'valor')::bigint,(p.item->>'vencimento')::date
      from jsonb_array_elements(n.pedido->'pagamentos') with ordinality p(item,pos);

  if n.lead is not null then
    -- O fluxo de simulação do CRM exige o prefixo SIM. O fechamento efetivo
    -- usa exclusivamente a referência da negociação revalidada nesta transação.
    select l.dados,coalesce(l.responsavel,autor) into strict novos,vendedor from app_private.crm_leads l
      where l.revenda_id=loja and l.id=n.lead;
    if jsonb_typeof(novos->'agenda')='object' then
      novos:=jsonb_set(novos,'{agenda,encerrada}','true');
    end if;
    update app_private.crm_leads l set status='Sucesso',versao=l.versao+1,atualizado=clock_timestamp(),
      historico=l.historico||app_private.crm_log(autor,'Atendimento finalizado · Ganho'),
      dados=novos||jsonb_build_object('negociacao',n.id,'tipoNegociacao',n.tipo,'lojaOrigem',loja::text,
        'cliente',n.cliente,'ciclo',n.ciclo,'vendedor',vendedor::text,'finalizado',clock_timestamp())
      where l.revenda_id=loja and l.id=n.lead and l.versao=n.versao_lead;
    if not found then raise sqlstate 'PT409' using message='Atendimento alterado',detail='lead'; end if;
  end if;
  return recebido;
end;
$$;

-- Apenas opções operacionais. O pedido já passou pela lista fechada de campos.
create function app_private.painel_negociacoes(loja bigint)
returns jsonb language sql stable security invoker set search_path='' as $$
  with disponiveis as (
    select c.id,c.placa,c.modelo,c.entrada->>'marca' as marca,c.venda,c.versao
      from app_private.ciclos_estoque c where c.revenda_id=loja and not c.bloqueado
        and c.encerrado_em is null and c.venda>0 and c.entrada->>'modalidade' in ('Compra','Troca')
  ), clientes as (
    select p.id,p.nome from app_private.pessoas p where p.revenda_id=loja and p.ativo and not p.fornecedor
  ), trilha as (
    select h.negociacao,jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'estado',h.estado,'autor',h.nome_autor,'quando',h.quando,'motivo',h.motivo)) order by h.versao) as eventos
    from app_private.negociacao_historico h where h.revenda_id=loja group by h.negociacao
  )
  select jsonb_build_object(
    'clientes',coalesce((select jsonb_agg(to_jsonb(p) order by p.nome,p.id) from clientes p),'[]'),
    'veiculos',coalesce((select jsonb_agg(to_jsonb(c) order by c.modelo,c.placa,c.id) from disponiveis c),'[]'),
    'leads',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',l.id,
      'nome',l.dados->>'nome','cliente',l.dados->'cliente','ciclo',l.dados->'ciclo')) order by l.numero desc)
      from app_private.crm_leads l where l.revenda_id=loja
        and l.status in ('Em atendimento','Proposta','Recontato','Visita')
        and l.dados->>'aceite' is distinct from 'pendente'
        and (l.dados->>'cliente' is null or exists(select from clientes p where p.id::text=l.dados->>'cliente'))
        and (l.dados->>'ciclo' is null or exists(select from disponiveis c where c.id::text=l.dados->>'ciclo'))
        and (l.responsavel is null or app_private.crm_responsavel(loja,l.responsavel))),'[]'),
    'negociacoes',coalesce((select jsonb_agg(n.pedido||jsonb_strip_nulls(jsonb_build_object(
      'id',n.id,'numero',n.numero,'versao',n.versao,'estado',n.estado,'clienteNome',n.cliente_nome,
      'placa',c.placa,'modelo',c.modelo,'preco',n.preco,'total',n.total,
      'cicloEntrada',n.ciclo_entrada,'historico',h.eventos)) order by n.numero desc)
      from app_private.negociacoes n join trilha h on h.negociacao=n.id
      left join app_private.ciclos_estoque c on c.revenda_id=n.revenda_id and c.id=n.ciclo
      where n.revenda_id=loja),'[]'));
$$;

create function app_private.operar_negociacoes(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  loja bigint;
  usuario bigint;
  nome text;
  restrita boolean;
  n app_private.negociacoes%rowtype;
  d jsonb:=p_dados;
  chave_nova uuid;
  alvo uuid;
  razao text;
  permitidos text[]:=array['id','versao'];
begin
  select s.revenda_id,s.usuario_id into loja,usuario from app_private.sessao_atual() s;
  if not found then raise sqlstate 'PT401' using message='Sessão inválida'; end if;
  if p_loja is distinct from loja::text then raise sqlstate 'PT404' using message='Unidade ausente',detail='loja'; end if;

  -- Ordem compartilhada com estoque, CRM e equipe. Depois de qualquer espera
  -- confirmar de novo o vínculo e o perfil da sessão antes de ler dados.
  if p_acao='listar' then
    select r.producao_restrita into restrita from app_private.revendas r where r.id=loja for share;
  else
    select r.producao_restrita into restrita from app_private.revendas r where r.id=loja for no key update;
  end if;
  perform from app_private.sessoes s where s.id::text=(select auth.jwt()->>'session_id')
    and s.revenda_id=loja and s.usuario_id=usuario and s.revogada_em is null for share;
  perform from app_private.usuario_revenda u where u.revenda_id=loja and u.usuario_id=usuario for share;
  if not exists(select from app_private.sessao_atual() s where s.revenda_id=loja and s.usuario_id=usuario) then
    raise sqlstate 'PT401' using message='Sessão inválida';
  end if;
  select e.nome into nome from app_private.equipe e join app_private.usuario_revenda v using(revenda_id,usuario_id)
    where e.revenda_id=loja and e.usuario_id=usuario and e.perfil='Revenda' and v.ativo and v.gerencia_custos for share of e;
  if not found then raise sqlstate 'PT403' using message='Negociação restrita à gestão'; end if;

  if jsonb_typeof(d) is distinct from 'object' or octet_length(d::text)>65536 then
    raise sqlstate 'PT422' using message='Dados inválidos',detail='dados';
  end if;
  if p_acao='listar' then
    if d<>'{}' then raise sqlstate 'PT422' using message='Dados de consulta inválidos',detail='dados'; end if;
    return app_private.painel_negociacoes(loja);
  elsif p_acao='criar' then
    chave_nova:=app_private.identificador_negociacao(d,'chave');
    select * into n from app_private.negociacoes x where x.revenda_id=loja and x.chave=chave_nova for update;
    if found then
      if n.autor<>usuario or n.pedido<>d then
        raise sqlstate 'PT409' using message='Chave já utilizada',detail='chave';
      end if;
      return app_private.painel_negociacoes(loja);
    end if;
    if d-array['chave','tipo','cliente','ciclo','versaoEstoque','entrada','lead','desconto','servicos',
      'descricaoServicos','pagamentos','entrega','observacao']<>'{}' then
      raise sqlstate 'PT422' using message='Campo desconhecido',detail='dados';
    end if;
    n.revenda_id:=loja;
    n.tipo:=d->>'tipo';
    n.pedido:=d;
    if n.tipo is null or n.tipo not in ('Compra','Venda','Troca') then
      raise sqlstate 'PT422' using message='Tipo inválido',detail='tipo';
    end if;
    n.cliente:=app_private.identificador_negociacao(d,'cliente');
    if n.tipo='Compra' then
      if d ?| array['ciclo','versaoEstoque','lead'] then
        raise sqlstate 'PT422' using message='A compra exige uma nova entrada',detail='entrada';
      end if;
    else
      n.ciclo:=app_private.identificador_negociacao(d,'ciclo');
      if jsonb_typeof(d->'versaoEstoque') is distinct from 'number' or d->>'versaoEstoque' !~ '^[1-9][0-9]{0,9}$' then
        raise sqlstate 'PT422' using message='Versão de estoque inválida',detail='versaoEstoque';
      end if;
      if (d->>'versaoEstoque')::bigint>2147483647 then
        raise sqlstate 'PT422' using message='Versão de estoque inválida',detail='versaoEstoque';
      end if;
      n.versao_estoque:=(d->>'versaoEstoque')::integer;
      if d ? 'lead' then n.lead:=app_private.identificador_negociacao(d,'lead'); end if;
    end if;
    if n.tipo='Venda' and d ? 'entrada' then
      raise sqlstate 'PT422' using message='Venda sem entrada',detail='entrada';
    end if;
    n:=app_private.conferir_negociacao(n,restrita);
    select coalesce(max(x.numero),0)+1 into n.numero from app_private.negociacoes x where x.revenda_id=loja;
    insert into app_private.negociacoes(revenda_id,numero,chave,pedido,tipo,autor,cliente,cliente_nome,
      ciclo,versao_estoque,lead,versao_lead,lead_anterior,preco,total)
      values(loja,n.numero,chave_nova,d,n.tipo,usuario,n.cliente,n.cliente_nome,n.ciclo,n.versao_estoque,
        n.lead,n.versao_lead,n.lead_anterior,n.preco,n.total) returning * into n;
  elsif p_acao in ('aprovar','cancelar','finalizar') then
    if p_acao='cancelar' then permitidos:=array_append(permitidos,'motivo'); end if;
    if d-permitidos<>'{}' then
      raise sqlstate 'PT422' using message='Dados inesperados na transição',detail='dados';
    end if;
    alvo:=app_private.identificador_negociacao(d,'id');
    if jsonb_typeof(d->'versao') is distinct from 'number' or d->>'versao' !~ '^[1-9][0-9]{0,9}$' then
      raise sqlstate 'PT422' using message='Versão inválida',detail='versao';
    end if;
    select * into n from app_private.negociacoes x where x.revenda_id=loja and x.id=alvo for update;
    if not found then raise sqlstate 'PT404' using message='Negociação ausente',detail='id'; end if;
    if p_acao='finalizar' and n.estado='Finalizada' and (n.versao-1)::text=d->>'versao'
      and exists(select from app_private.negociacao_historico h where h.revenda_id=loja
        and h.negociacao=alvo and h.versao=n.versao and h.autor=usuario) then
      return app_private.painel_negociacoes(loja);
    end if;
    if n.versao::text<>d->>'versao' then
      raise sqlstate 'PT409' using message='Versão desatualizada',detail='versao';
    end if;
    if (p_acao='aprovar' and n.estado<>'Em aprovação')
      or (p_acao='finalizar' and n.estado<>'Aprovada')
      or (p_acao='cancelar' and n.estado not in ('Em aprovação','Aprovada')) then
      raise sqlstate 'PT409' using message='Estado incompatível',detail='estado';
    end if;
    if p_acao='cancelar' then
      razao:=btrim(d->>'motivo');
      if jsonb_typeof(d->'motivo') is distinct from 'string' or length(d->>'motivo')>240
        or razao !~ '[^[:space:]]' then
        raise sqlstate 'PT422' using message='Motivo obrigatório',detail='motivo';
      end if;
      n.estado:='Cancelada';
    else
      n:=app_private.conferir_negociacao(n,restrita);
      if p_acao='aprovar' then n.estado:='Aprovada';
      else
        n.ciclo_entrada:=app_private.efetivar_negociacao(n,usuario,restrita);
        n.estado:='Finalizada';
      end if;
    end if;
    update app_private.negociacoes x set versao=x.versao+1,estado=n.estado,
      atualizado=clock_timestamp(),ciclo_entrada=n.ciclo_entrada
      where x.revenda_id=loja and x.id=alvo and x.versao=n.versao returning * into n;
    if not found then raise sqlstate 'PT409' using message='Versão desatualizada',detail='versao'; end if;
  else
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;

  insert into app_private.negociacao_historico(revenda_id,negociacao,versao,estado,autor,nome_autor,motivo)
    values(loja,n.id,n.versao,n.estado,usuario,nome,razao);
  return app_private.painel_negociacoes(loja);
end;
$$;

create function public.rp_negociacoes(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select app_private.operar_negociacoes(p_loja,p_acao,p_dados);
$$;

revoke all on function app_private.identificador_negociacao(jsonb,text),app_private.data_negociacao(text,text),
  app_private.total_negociacao(jsonb,bigint),app_private.conferir_negociacao(app_private.negociacoes,boolean),
  app_private.retirar_ofertas(bigint,uuid),app_private.efetivar_negociacao(app_private.negociacoes,bigint,boolean),
  app_private.painel_negociacoes(bigint),app_private.operar_negociacoes(text,text,jsonb),
  public.rp_negociacoes(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function app_private.operar_negociacoes(text,text,jsonb),public.rp_negociacoes(text,text,jsonb)
  to authenticated;
