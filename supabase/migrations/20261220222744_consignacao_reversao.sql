-- F7-H02. A reversão preserva a negociação finalizada, a passagem recebida
-- e todos os títulos. Apenas a situação atual e os saldos disponíveis mudam.
alter table app_private.negociacoes
  drop constraint negociacoes_estado_check,
  drop constraint negociacoes_check3,
  add constraint negociacoes_estado_check check(estado in ('Em aprovação','Aprovada','Cancelada','Finalizada','Revertida')),
  add constraint negociacoes_entrada_check check(
    (ciclo_entrada is not null)=(estado in ('Finalizada','Revertida') and tipo<>'Venda')),
  add column proprietario uuid,
  add column nome_proprietario text,
  add column repasse bigint,
  add column contrato text,
  add foreign key(revenda_id,proprietario) references app_private.pessoas(revenda_id,id),
  add constraint negociacoes_repasse_check check(
    (proprietario is null and nome_proprietario is null and repasse is null and contrato is null)
    or (tipo='Venda' and proprietario is not null and proprietario<>cliente and nome_proprietario is not null
      and repasse is not null and repasse between 1 and preco-(pedido->>'desconto')::bigint));
create index negociacoes_proprietario on app_private.negociacoes(revenda_id,proprietario)
  where proprietario is not null;

alter table app_private.negociacao_historico
  drop constraint negociacao_historico_estado_check,
  drop constraint negociacao_historico_check,
  add constraint negociacao_historico_estado_check check(
    estado in ('Em aprovação','Aprovada','Cancelada','Finalizada','Revertida')),
  add constraint negociacao_historico_motivo_obrigatorio check(
    (estado in ('Cancelada','Revertida'))=(motivo is not null));

-- A posição 25 é exclusiva do repasse. Os itens 1 a 24 são as condições do
-- comprador. Liquidação e estorno são registros financeiros, sem RPC nova aqui.
alter table app_private.negociacao_titulos
  drop constraint negociacao_titulos_estado_check,
  drop constraint negociacao_titulos_ordem_check,
  drop constraint negociacao_titulos_liquidado_em_check,
  add column estornado_em timestamptz,
  add constraint negociacao_titulos_ordem_check check(
    (ordem between 1 and 24 and forma<>'Repasse') or (ordem=25 and tipo='Pagar' and forma='Repasse')),
  add constraint negociacao_titulos_estado_check check(
    (estado in ('Pendente','Cancelado') and liquidado_em is null and estornado_em is null)
    or (estado='Liquidado' and liquidado_em is not null and estornado_em is null)
    or (estado='Estornado' and liquidado_em is not null and estornado_em is not null and estornado_em>=liquidado_em));

create table app_private.negociacao_devolucoes (
  revenda_id bigint not null,
  ciclo uuid not null,
  proprietario uuid not null,
  nome_proprietario text not null,
  termo text not null check(length(termo) between 1 and 120),
  motivo text not null check(length(motivo) between 1 and 240),
  autor bigint not null,
  nome_autor text not null,
  quando timestamptz not null default clock_timestamp(),
  primary key(revenda_id,ciclo),
  foreign key(revenda_id,ciclo) references app_private.ciclos_estoque(revenda_id,id),
  foreign key(revenda_id,proprietario) references app_private.pessoas(revenda_id,id),
  foreign key(revenda_id,autor) references app_private.usuario_revenda(revenda_id,usuario_id)
);
create index negociacao_devolucoes_proprietario on app_private.negociacao_devolucoes(revenda_id,proprietario);
create index negociacao_devolucoes_autor on app_private.negociacao_devolucoes(revenda_id,autor);
alter table app_private.negociacao_devolucoes enable row level security;
revoke all on app_private.negociacao_devolucoes from public,anon,authenticated,service_role;

-- Somente o operador com vínculo revalidado e trava de escrita na loja chama
-- estas rotinas. Documento e motivo são referências internas, sem transmissão.
create function app_private.devolver_consignado(loja bigint,usuario bigint,nome text,d jsonb,restrita boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare
  alvo uuid;
  passagem record;
  pessoa text;
begin
  if d-array['ciclo','versaoEstoque','motivo','termo']<>'{}' then
    raise sqlstate 'PT422' using message='Dados inesperados na devolução',detail='dados';
  end if;
  alvo:=app_private.identificador_negociacao(d,'ciclo');
  if jsonb_typeof(d->'versaoEstoque') is distinct from 'number' or d->>'versaoEstoque' !~ '^[1-9][0-9]{0,9}$' then
    raise sqlstate 'PT422' using message='Versão inválida',detail='versaoEstoque';
  end if;
  if jsonb_typeof(d->'termo') is distinct from 'string' or length(d->>'termo')>120
      or d->>'termo' !~ '[^[:space:]]' or d->>'termo' ~ '[[:cntrl:]]' then
    raise sqlstate 'PT422' using message='Informe a referência do termo',detail='termo';
  end if;
  if jsonb_typeof(d->'motivo') is distinct from 'string' or length(d->>'motivo')>240
      or d->>'motivo' !~ '[^[:space:]]' then
    raise sqlstate 'PT422' using message='Informe o motivo da devolução',detail='motivo';
  end if;
  select c.cliente_id,c.entrada,c.versao,c.encerrado_em,c.bloqueado into passagem
    from app_private.ciclos_estoque c where c.revenda_id=loja and c.id=alvo for update;
  if not found then raise sqlstate 'PT404' using message='Ciclo ausente',detail='ciclo'; end if;
  if passagem.encerrado_em is not null or passagem.bloqueado
    or passagem.entrada->>'modalidade' is distinct from 'Consignação' then
    raise sqlstate 'PT409' using message='Ciclo indisponível para devolução',detail='ciclo';
  end if;
  if passagem.versao::text<>d->>'versaoEstoque' then
    raise sqlstate 'PT409' using message='Atualize o estoque',detail='versaoEstoque';
  end if;
  select p.nome into pessoa from app_private.pessoas p
    where p.revenda_id=loja and p.id=passagem.cliente_id and p.ativo and not p.fornecedor for share;
  if not found then
    raise sqlstate 'PT409' using message='Proprietário indisponível',detail='repasse';
  end if;
  if exists(select from app_private.negociacoes x where x.revenda_id=loja and x.ciclo=alvo
    and x.estado in ('Em aprovação','Aprovada','Finalizada')) then
    raise sqlstate 'PT409' using message='Resolva a negociação antes da devolução',detail='dependencias';
  end if;
  insert into app_private.negociacao_devolucoes(revenda_id,ciclo,proprietario,nome_proprietario,termo,motivo,autor,nome_autor)
    values(loja,alvo,passagem.cliente_id,pessoa,btrim(d->>'termo'),btrim(d->>'motivo'),usuario,nome);
  update app_private.ciclos_estoque c set encerrado_em=clock_timestamp(),versao=c.versao+1
    where c.revenda_id=loja and c.id=alvo;
  if not restrita and exists(select from app_private.anuncios_ficha f where f.revenda_id=loja and f.ciclo=alvo) then
    perform app_private.retirar_ofertas(loja,alvo);
  end if;
  -- A passagem fica encerrada por devolução, sem simular venda do consignado.
  update app_private.anuncios_ficha f set vendido=false,versao=f.versao+case when restrita then 1 else 0 end
    where f.revenda_id=loja and f.ciclo=alvo;
end;
$$;

-- A entrada adquirida pode ser desfeita apenas enquanto está intacta.
-- A simples abertura da tela de anúncios cria uma ficha vazia e não é edição.
create function app_private.conferir_aquisicao(n app_private.negociacoes)
returns void language plpgsql security invoker set search_path='' as $$
declare
  loja bigint:=n.revenda_id;
  alvo uuid:=n.ciclo_entrada;
  c app_private.ciclos_estoque%rowtype;
begin
  select * into c from app_private.ciclos_estoque e where e.revenda_id=loja and e.id=alvo;
  if not found or c.encerrado_em is not null or c.versao<>1 or c.bloqueado
    or c.entrada is distinct from (n.pedido->'entrada')-'chave'
    or c.cliente_id is distinct from n.cliente
    or c.venda is distinct from (n.pedido#>>'{entrada,venda}')::bigint
    or c.compra is distinct from (n.pedido#>>'{entrada,compra}')::bigint
    or exists(select from app_private.negociacoes x where x.revenda_id=loja and x.ciclo=alvo
      and x.estado<>'Cancelada')
    or exists(select from app_private.avaliacoes a where a.revenda_id=loja and a.ciclo=alvo)
    or exists(select from app_private.rateios_veiculo r where r.revenda_id=loja and r.ciclo=alvo)
    or exists(select from app_private.pedidos_veiculo p where p.revenda_id=loja and p.ciclo=alvo)
    or exists(select from app_private.custos u where u.revenda_id=loja and u.criado_em>=c.criado
      and u.excluido_em is null and nullif(upper(translate(u.veiculo,' -','')),'') in (c.placa,c.chassi))
    or exists(select from app_private.contatos t where t.revenda_id=loja and t.ciclo=alvo)
    or exists(select from app_private.crm_leads l where l.revenda_id=loja and l.dados->>'ciclo'=alvo::text)
    or exists(select from app_private.anuncios_ficha f where f.revenda_id=loja and f.ciclo=alvo
      and (f.versao>0 or f.ofertas<>'{}' or f.vendido)) then
    raise sqlstate 'PT409' using message='A entrada possui dependências posteriores',detail='dependencias';
  end if;
end;
$$;

create function app_private.reverter_negociacao(n app_private.negociacoes,usuario bigint)
returns void language plpgsql security invoker set search_path='' as $$
declare
  loja bigint:=n.revenda_id;
  saida record;
  l app_private.crm_leads%rowtype;
  anteriores jsonb;
  previstos int:=jsonb_array_length(n.pedido->'pagamentos')+case when n.repasse is null then 0 else 1 end;
  encontrados int;
begin
  -- A revenda e a negociação já estão travadas. Manter a mesma ordem de
  -- aquisição dos ciclos entre pedidos, inclusive quando as duas pontas existem.
  perform from app_private.ciclos_estoque c where c.revenda_id=loja and c.id in (n.ciclo,n.ciclo_entrada)
    order by c.id for update;
  perform from app_private.negociacao_titulos t where t.revenda_id=loja and t.negociacao=n.id
    order by t.ordem for update;
  get diagnostics encontrados = row_count;
  if encontrados<>previstos or exists(
    select from app_private.negociacao_titulos t where t.revenda_id=loja and t.negociacao=n.id
      and (t.estado not in ('Pendente','Estornado') or
        case when t.ordem=25 then t.valor is distinct from n.repasse or t.cliente is distinct from n.proprietario
          else t.cliente<>n.cliente or t.tipo<>(case when n.tipo='Compra' then 'Pagar' else 'Receber' end)
            or t.valor is distinct from (n.pedido->'pagamentos'->(t.ordem-1)->>'valor')::bigint
            or t.forma is distinct from n.pedido->'pagamentos'->(t.ordem-1)->>'forma'
            or t.vencimento is distinct from (n.pedido->'pagamentos'->(t.ordem-1)->>'vencimento')::date end)
  ) then
    raise sqlstate 'PT409' using message='Há títulos a conferir ou estornar',detail='titulos';
  end if;

  if n.ciclo_entrada is not null then perform app_private.conferir_aquisicao(n); end if;
  if n.ciclo is not null then
    select c.placa,c.chassi,c.encerrado_em,c.versao into saida from app_private.ciclos_estoque c
      where c.revenda_id=loja and c.id=n.ciclo;
    if not found or saida.encerrado_em is null or saida.versao<>n.versao_estoque+1
      or exists(select from app_private.ciclos_estoque c where c.revenda_id=loja and c.encerrado_em is null
        and (c.chassi=saida.chassi or (saida.placa<>'' and c.placa=saida.placa))) then
      raise sqlstate 'PT409' using message='Impossível reabrir o ciclo',detail='ciclo';
    end if;
    if exists(select from app_private.anuncios_ficha f cross join lateral jsonb_each(f.ofertas) o
        where f.revenda_id=loja and f.ciclo=n.ciclo
          and (o.value->'ativa'='true' or o.value->'pendente'='true' or o.value->'incerta'='true')) then
      raise sqlstate 'PT409' using message='Conclua a retirada do anúncio',detail='compensacao';
    end if;
  end if;

  if n.lead is not null then
    select * into l from app_private.crm_leads x where x.revenda_id=loja and x.id=n.lead for update;
    if not found or l.versao<>n.versao_lead+1 or l.status<>'Sucesso'
      or l.dados->>'negociacao' is distinct from n.id::text or n.lead_anterior is null
      or l.responsavel is distinct from (n.lead_anterior->>'responsavel')::bigint
      or (l.responsavel is not null and not app_private.crm_responsavel(loja,l.responsavel))
      or exists(select from app_private.crm_disparos d where d.revenda_id=loja
        and d.referencia=n.lead and d.criado>=n.atualizado) then
      raise sqlstate 'PT409' using message='O atendimento foi alterado',detail='lead';
    end if;
    -- Negociações anteriores a esta migração guardavam separadamente os três
    -- campos opcionais que o fechamento podia substituir em um lead aberto.
    anteriores:=coalesce(n.lead_anterior->'originais',
      jsonb_strip_nulls(n.lead_anterior-array['status','responsavel']));
    update app_private.crm_leads x set versao=x.versao+1,status=n.lead_anterior->>'status',
      dados=(x.dados-array['negociacao','tipoNegociacao','lojaOrigem','cliente','ciclo','vendedor','finalizado','agenda'])
        ||anteriores,atualizado=clock_timestamp(),
      historico=x.historico||app_private.crm_log(usuario,'Negociação revertida · Atendimento restaurado')
      where x.revenda_id=loja and x.id=n.lead and x.versao=l.versao;
  end if;

  -- Nada é excluído ou liquidado. Os estornos permanecem com os dois carimbos
  -- de data, e o cancelamento só atinge as condições ainda pendentes.
  update app_private.negociacao_titulos t set estado='Cancelado'
    where t.revenda_id=loja and t.negociacao=n.id and t.estado='Pendente';
  if n.ciclo_entrada is not null then
    update app_private.ciclos_estoque c set encerrado_em=clock_timestamp(),versao=c.versao+1
      where c.revenda_id=loja and c.id=n.ciclo_entrada;
  end if;
  if n.ciclo is not null then
    update app_private.ciclos_estoque c set encerrado_em=null,versao=c.versao+1
      where c.revenda_id=loja and c.id=n.ciclo;
    -- Restaurar disponibilidade não é consentimento para republicar.
    update app_private.anuncios_ficha f set vendido=false,versao=f.versao+1,
      edicao=jsonb_set(f.edicao,'{revisado}','false')
      where f.revenda_id=loja and f.ciclo=n.ciclo;
  end if;
end;
$$;

create or replace function app_private.conferir_negociacao(n app_private.negociacoes,restrita boolean)
returns app_private.negociacoes language plpgsql security invoker set search_path='' as $$
declare
  loja bigint:=n.revenda_id;
  ficha jsonb:=n.pedido->'entrada';
  nome text;
  dono text;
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
    select c.venda,c.versao,c.bloqueado,c.encerrado_em,c.entrada->>'modalidade' as modalidade,
      c.cliente_id,c.entrada->>'repasse' as repasse,c.entrada->>'contrato' as contrato
      into saida from app_private.ciclos_estoque c
      where c.revenda_id=loja and c.id=n.ciclo for update;
    if not found then raise sqlstate 'PT404' using message='Ciclo ausente',detail='ciclo'; end if;
    if saida.encerrado_em is not null or saida.bloqueado or saida.venda<=0
      or coalesce(saida.modalidade,'') not in ('Compra','Troca','Consignação') then
      raise sqlstate 'PT409' using message='Ciclo indisponível',detail='ciclo';
    end if;
    if saida.versao<>n.versao_estoque or (n.id is not null and saida.venda<>n.preco) then
      raise sqlstate 'PT409' using message='Atualize o estoque',detail='versaoEstoque';
    end if;
    n.preco:=saida.venda;
    if saida.modalidade='Consignação' then
      if n.tipo<>'Venda' or n.cliente=saida.cliente_id then
        raise sqlstate 'PT422' using message='Informe uma venda a outro comprador',detail='repasse';
      end if;
      select p.nome into dono from app_private.pessoas p
        where p.revenda_id=loja and p.id=saida.cliente_id and p.ativo and not p.fornecedor for share;
      if not found or coalesce(saida.repasse,'') !~ '^[1-9][0-9]{0,10}$' then
        raise sqlstate 'PT409' using message='Confira proprietário e repasse na ficha',detail='repasse';
      end if;
      if n.id is null then
        n.proprietario:=saida.cliente_id;
        n.nome_proprietario:=dono;
        n.repasse:=saida.repasse::bigint;
        n.contrato:=saida.contrato;
      elsif n.proprietario is distinct from saida.cliente_id or n.repasse is distinct from saida.repasse::bigint
        or n.nome_proprietario is distinct from dono or n.contrato is distinct from saida.contrato then
        raise sqlstate 'PT409' using message='Consignação alterada',detail='repasse';
      end if;
    elsif n.repasse is not null then
      raise sqlstate 'PT409' using message='Consignação alterada',detail='repasse';
    end if;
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
      'originais',coalesce((select jsonb_object_agg(x.key,x.value) from jsonb_each(l.dados) x
        where x.key in ('negociacao','tipoNegociacao','lojaOrigem','cliente','ciclo','vendedor','finalizado','agenda')),'{}'));
  end if;
  n.total:=app_private.total_negociacao(n.pedido,n.preco);
  if n.repasse is not null and n.preco-(n.pedido->>'desconto')::bigint<n.repasse then
    raise sqlstate 'PT422' using message='A venda líquida não cobre o repasse',detail='repasse';
  end if;
  return n;
end;
$$;

create or replace function app_private.painel_negociacoes(loja bigint)
returns jsonb language sql stable security invoker set search_path='' as $$
  with disponiveis as (
    select c.id,c.placa,c.modelo,c.entrada->>'marca' as marca,c.venda,c.versao,
      case when c.entrada->>'modalidade'='Consignação' then true end as consignado,
      p.id as "proprietarioId",p.nome as proprietario,c.entrada->'repasse' as repasse,
      c.entrada->>'prazo' as prazo,c.entrada->>'contrato' as contrato
    from app_private.ciclos_estoque c left join app_private.pessoas p
      on c.entrada->>'modalidade'='Consignação' and c.revenda_id=p.revenda_id and c.cliente_id=p.id
       and p.ativo and not p.fornecedor
    where c.revenda_id=loja and not c.bloqueado and c.encerrado_em is null
      and ((c.venda>0 and c.entrada->>'modalidade' in ('Compra','Troca'))
        or (c.entrada->>'modalidade'='Consignação' and p.id is not null
          and c.entrada->>'repasse' ~ '^[1-9][0-9]{0,10}$'))
  ), clientes as (
    select p.id,p.nome from app_private.pessoas p where p.revenda_id=loja and p.ativo and not p.fornecedor
  ), trilha as (
    select h.negociacao,jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'estado',h.estado,'autor',h.nome_autor,'quando',h.quando,'motivo',h.motivo)) order by h.versao) as eventos
    from app_private.negociacao_historico h where h.revenda_id=loja group by h.negociacao
  )
  select jsonb_build_object(
    'clientes',coalesce((select jsonb_agg(to_jsonb(p) order by p.nome,p.id) from clientes p),'[]'),
    'veiculos',coalesce((select jsonb_agg(jsonb_strip_nulls(to_jsonb(c)) order by c.modelo,c.placa,c.id) from disponiveis c),'[]'),
    'leads',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',l.id,
      'nome',l.dados->>'nome','cliente',l.dados->'cliente','ciclo',l.dados->'ciclo')) order by l.numero desc)
      from app_private.crm_leads l where l.revenda_id=loja
        and l.status in ('Em atendimento','Proposta','Recontato','Visita')
        and l.dados->>'aceite' is distinct from 'pendente'
        and (l.dados->>'cliente' is null or exists(select from clientes p where p.id::text=l.dados->>'cliente'))
        and (l.dados->>'ciclo' is null or exists(select from disponiveis c where c.id::text=l.dados->>'ciclo'))
        and (l.responsavel is null or app_private.crm_responsavel(loja,l.responsavel))),'[]'),
    'devolucoes',coalesce((select jsonb_agg(jsonb_build_object('ciclo',d.ciclo,'placa',c.placa,
      'modelo',c.modelo,'proprietario',d.nome_proprietario,'termo',d.termo,'motivo',d.motivo,
      'quando',d.quando,'autor',d.nome_autor) order by d.quando desc,d.ciclo)
      from app_private.negociacao_devolucoes d join app_private.ciclos_estoque c
        on c.revenda_id=d.revenda_id and c.id=d.ciclo where d.revenda_id=loja),'[]'),
    'negociacoes',coalesce((select jsonb_agg(n.pedido||jsonb_strip_nulls(jsonb_build_object(
      'id',n.id,'numero',n.numero,'versao',n.versao,'estado',n.estado,'clienteNome',n.cliente_nome,
      'placa',c.placa,'modelo',c.modelo,'preco',n.preco,'total',n.total,
      'consignado',case when n.repasse is not null then true end,'proprietario',n.nome_proprietario,
      'repasse',n.repasse,'contrato',n.contrato,'margem',n.preco-(n.pedido->>'desconto')::bigint-n.repasse,
      'cicloEntrada',n.ciclo_entrada,'historico',h.eventos)) order by n.numero desc)
      from app_private.negociacoes n join trilha h on h.negociacao=n.id
      left join app_private.ciclos_estoque c on c.revenda_id=n.revenda_id and c.id=n.ciclo
      where n.revenda_id=loja),'[]'));
$$;

create or replace function app_private.operar_negociacoes(p_loja text,p_acao text,p_dados jsonb)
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
  emissao timestamptz;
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
  elsif p_acao='devolver' then
    perform app_private.devolver_consignado(loja,usuario,nome,d,restrita);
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
      ciclo,versao_estoque,lead,versao_lead,lead_anterior,preco,total,proprietario,nome_proprietario,repasse,contrato)
      values(loja,n.numero,chave_nova,d,n.tipo,usuario,n.cliente,n.cliente_nome,n.ciclo,n.versao_estoque,
        n.lead,n.versao_lead,n.lead_anterior,n.preco,n.total,n.proprietario,n.nome_proprietario,n.repasse,
        n.contrato) returning * into n;
  elsif p_acao in ('aprovar','cancelar','finalizar','reverter') then
    if p_acao in ('cancelar','reverter') then permitidos:=array_append(permitidos,'motivo'); end if;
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
    if p_acao='reverter' and n.estado='Revertida' and (n.versao-1)::text=d->>'versao'
      and jsonb_typeof(d->'motivo')='string' and exists(select from app_private.negociacao_historico h
        where h.revenda_id=loja and h.negociacao=alvo and h.versao=n.versao
          and h.autor=usuario and h.motivo=d->>'motivo') then
      return app_private.painel_negociacoes(loja);
    end if;
    if n.versao::text<>d->>'versao' then
      raise sqlstate 'PT409' using message='Versão desatualizada',detail='versao';
    end if;
    if (p_acao='aprovar' and n.estado<>'Em aprovação')
      or (p_acao='finalizar' and n.estado<>'Aprovada')
      or (p_acao='reverter' and n.estado<>'Finalizada')
      or (p_acao='cancelar' and n.estado not in ('Em aprovação','Aprovada')) then
      raise sqlstate 'PT409' using message='Estado incompatível',detail='estado';
    end if;
    if p_acao in ('cancelar','reverter') then
      razao:=case when p_acao='cancelar' then btrim(d->>'motivo') else d->>'motivo' end;
      if jsonb_typeof(d->'motivo') is distinct from 'string' or length(d->>'motivo')>240
        or razao !~ '[^[:space:]]' then
        raise sqlstate 'PT422' using message='Motivo obrigatório',detail='motivo';
      end if;
      if p_acao='reverter' then
        perform app_private.reverter_negociacao(n,usuario);
        n.estado:='Revertida';
      else
        n.estado:='Cancelada';
      end if;
    else
      n:=app_private.conferir_negociacao(n,restrita);
      if p_acao='aprovar' then n.estado:='Aprovada';
      else
        n.ciclo_entrada:=app_private.efetivar_negociacao(n,usuario,restrita);
        if n.repasse is not null then
          emissao:=clock_timestamp();
          insert into app_private.negociacao_titulos(revenda_id,negociacao,ordem,cliente,tipo,forma,valor,vencimento,emitido)
            values(loja,n.id,25,n.proprietario,'Pagar','Repasse',n.repasse,
              (emissao at time zone 'America/Sao_Paulo')::date,emissao);
        end if;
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

-- Nenhum auxiliar é acessível como RPC. O operador preserva o contrato
-- invocado pelo wrapper public.rp_negociacoes, sem métodos legados paralelos.
revoke all on function app_private.devolver_consignado(bigint,bigint,text,jsonb,boolean),
  app_private.conferir_aquisicao(app_private.negociacoes),
  app_private.reverter_negociacao(app_private.negociacoes,bigint),
  app_private.conferir_negociacao(app_private.negociacoes,boolean),
  app_private.painel_negociacoes(bigint),app_private.operar_negociacoes(text,text,jsonb),
  public.rp_negociacoes(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function app_private.operar_negociacoes(text,text,jsonb), public.rp_negociacoes(text,text,jsonb)
  to authenticated;
