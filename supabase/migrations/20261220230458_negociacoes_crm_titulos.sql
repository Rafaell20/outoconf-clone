-- F7, reteste de H01 e H02. Completar somente o interesse ausente ao
-- finalizar. A versão e a trilha do atendimento avançam uma única vez.
create or replace function app_private.efetivar_negociacao(n app_private.negociacoes,autor bigint,restrita boolean)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  loja bigint:=n.revenda_id;
  recebido uuid;
  novos jsonb;
  vendedor bigint;
  interesse jsonb;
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
      where l.revenda_id=loja and l.id=n.lead and l.versao=n.versao_lead for update;
    -- A ficha do CRM exibe o texto e a placa mesmo após a baixa do ciclo.
    -- Nunca combinar o interesse informado com a placa de um carro diferente.
    if coalesce(novos->>'veiculo','') !~ '[^[:space:]]'
      and coalesce(novos->>'placa','') !~ '[^[:space:]]' then
      select jsonb_build_object('veiculo',concat_ws(' ',c.entrada->>'marca',c.modelo),
        'placa',coalesce(c.placa,'')) into strict interesse
        from app_private.ciclos_estoque c where c.revenda_id=loja and c.id=n.ciclo;

      -- A captura grava os dois campos como texto, inclusive quando vazios.
      -- Completar a fotografia revalidada no fechamento funciona também para
      -- propostas criadas antes desta migração. A reversão já restaura originais.
      update app_private.negociacoes x set lead_anterior=jsonb_set(n.lead_anterior,'{originais}',
        (n.lead_anterior->'originais')||jsonb_build_object(
          'veiculo',coalesce(novos->>'veiculo',''),'placa',coalesce(novos->>'placa','')))
        where x.revenda_id=loja and x.id=n.id and x.versao=n.versao and x.estado='Aprovada';
      if not found then raise sqlstate 'PT409' using message='Negociação alterada',detail='versao'; end if;
      novos:=novos||interesse;
    end if;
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

-- Expor os títulos efetivamente emitidos, inclusive os que foram cancelados
-- ou estornados. Sem CPF, dados de pagamento ou identificadores de terceiros.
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
  ), titulos as (
    select t.negociacao,jsonb_agg(jsonb_build_object(
      'ordem',t.ordem,'tipo',t.tipo,'forma',t.forma,'valor',t.valor,
      'vencimento',t.vencimento,'estado',t.estado) order by t.ordem) as itens
    from app_private.negociacao_titulos t where t.revenda_id=loja group by t.negociacao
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
      'cicloEntrada',n.ciclo_entrada,'historico',h.eventos,'titulos',coalesce(t.itens,'[]'))) order by n.numero desc)
      from app_private.negociacoes n join trilha h on h.negociacao=n.id
      left join titulos t on t.negociacao=n.id
      left join app_private.ciclos_estoque c on c.revenda_id=n.revenda_id and c.id=n.ciclo
      where n.revenda_id=loja),'[]'));
$$;

revoke all on function app_private.efetivar_negociacao(app_private.negociacoes,bigint,boolean),
  app_private.painel_negociacoes(bigint) from public,anon,authenticated,service_role;
