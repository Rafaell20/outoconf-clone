-- F4-H02. A RPC de preparação trava a revenda e a avaliação, confere a versão
-- e registra o histórico. Só ela chama esta função, na mesma transação.
create or replace function app_private.executar_servico(
  loja bigint,autor bigint,avaliacao uuid,acao text,d jsonb
) returns void language plpgsql security invoker set search_path=''
as $$
declare
  registro record;
  ficha jsonb;
  lista jsonb;
  item jsonb;
  ordem jsonb;
  fotos text[];
  campo text;
  numero bigint;
  indice integer;
  total bigint:=0;
  nome_fornecedor text;
  nome_autor text;
  motivo text;
  prazo date;
  custo_id uuid;
  pedido_id uuid;
  instante timestamptz:=clock_timestamp();
  checklist constant text[]:=array['Chave cópia','Certificado de garantia','Itens de segurança','Manual'];
begin
  select a.ciclo,a.status,a.recebimento,a.ordens into registro from app_private.avaliacoes a
    where a.revenda_id=loja and a.id=avaliacao for update;
  if not found then raise sqlstate 'PT404' using message='Avaliação indisponível'; end if;
  if registro.status is distinct from 'Aprovada' or registro.ciclo is null then
    raise sqlstate 'PT409' using message='Aprove a avaliação antes da preparação';
  end if;
  perform from app_private.ciclos_estoque c where c.revenda_id=loja
    and c.id=registro.ciclo and c.encerrado_em is null for share;
  if not found then raise sqlstate 'PT404' using message='Veículo indisponível'; end if;
  if jsonb_typeof(d) is distinct from 'object' then
    raise sqlstate 'PT422' using message='Informe os dados da operação',detail='dados';
  end if;

  if acao in ('receber','reabrir') then
    if acao='reabrir' then
      if registro.recebimento->'fechado' is distinct from 'true'::jsonb then
        raise sqlstate 'PT409' using message='Recebimento já aberto';
      end if;
      ficha:=jsonb_set(registro.recebimento,'{fechado}','false');
    else
      if registro.recebimento->'fechado'='true'::jsonb then
        raise sqlstate 'PT409' using message='Reabra o recebimento antes de editar';
      end if;
      if jsonb_typeof(d->'fechar') is distinct from 'boolean' then
        raise sqlstate 'PT422' using message='Confirme a situação do recebimento',detail='fechar';
      end if;
      ficha:=d->'recebimento';
      if jsonb_typeof(ficha) is distinct from 'object' or jsonb_typeof(ficha->'itens') is distinct from 'array' then
        raise sqlstate 'PT422' using message='Confira o recebimento',detail='recebimento';
      end if;
      lista:=ficha->'itens';
      if jsonb_array_length(lista)>cardinality(checklist)
        or exists(select from jsonb_array_elements(lista) x
          where jsonb_typeof(x)<>'string' or not ((x#>>'{}')=any(checklist)))
        or jsonb_array_length(lista)<>(select count(distinct x) from jsonb_array_elements_text(lista) x)
        or (d->'fechar'='true'::jsonb and jsonb_array_length(lista)<>cardinality(checklist)) then
        raise sqlstate 'PT422' using message='Confira os quatro itens do recebimento',detail='itens';
      end if;
      if ficha ? 'despachante' and (jsonb_typeof(ficha->'despachante')<>'string'
        or length(ficha->>'despachante')>120 or ficha->>'despachante' ~ '[[:cntrl:]]') then
        raise sqlstate 'PT422' using message='Despachante inválido',detail='despachante';
      end if;
      if ficha ? 'observacao' and (jsonb_typeof(ficha->'observacao')<>'string'
        or length(ficha->>'observacao')>1000) then
        raise sqlstate 'PT422' using message='Observação inválida',detail='observacao';
      end if;
      fotos:=app_private.fotos_estoque(coalesce(ficha->'fotos','[]'::jsonb));
      ficha:=jsonb_build_object('fechado',d->'fechar','itens',lista,'fotos',fotos,
        'observacao',coalesce(ficha->>'observacao',''),'despachante',coalesce(ficha->>'despachante',''));
    end if;
    update app_private.avaliacoes a set recebimento=ficha where a.revenda_id=loja and a.id=avaliacao;
    return;
  end if;

  if acao='ordem' then
    foreach campo in array array['descricao','responsavel'] loop
      if jsonb_typeof(d->campo) is distinct from 'string' or d->>campo !~ '[^[:space:]]'
        or d->>campo ~ '[[:cntrl:]]' or length(d->>campo)>(case when campo='responsavel' then 120 else 160 end) then
        raise sqlstate 'PT422' using message='Confira os dados da ordem',detail=campo;
      end if;
    end loop;
    prazo:=app_private.data_custo(d->>'prazo','prazo');
    select p.nome into nome_fornecedor from app_private.pessoas p
      where p.revenda_id=loja and p.id::text=d->>'fornecedor' and p.fornecedor and p.ativo for share;
    if not found then raise sqlstate 'PT404' using message='Fornecedor indisponível'; end if;
    lista:=d->'itens';
    if jsonb_typeof(lista) is distinct from 'array' then
      raise sqlstate 'PT422' using message='Informe os itens da ordem',detail='itens';
    end if;
    if jsonb_array_length(lista) not between 1 and 20 then
      raise sqlstate 'PT422' using message='Informe de 1 a 20 itens',detail='itens';
    end if;
    for item in select jsonb_array_elements(lista) loop
      if jsonb_typeof(item) is distinct from 'object' then
        raise sqlstate 'PT422' using message='Item inválido',detail='itens';
      end if;
      if item-array['descricao','valor']<>'{}'::jsonb or jsonb_typeof(item->'descricao') is distinct from 'string'
        or item->>'descricao' !~ '[^[:space:]]' or item->>'descricao' ~ '[[:cntrl:]]'
        or length(item->>'descricao')>160 or jsonb_typeof(item->'valor') is distinct from 'number'
        or item->>'valor' !~ '^[1-9][0-9]{0,10}$' then
        raise sqlstate 'PT422' using message='Confira descrição e valor dos itens',detail='itens';
      end if;
      total:=total+(item->>'valor')::bigint;
    end loop;
    if total>99999999999 then
      raise sqlstate 'PT422' using message='Valor da ordem excede o limite',detail='total';
    end if;
    -- Não há exclusão de ordens. A trava da revenda serializa a numeração local.
    select coalesce(sum(jsonb_array_length(a.ordens)),0)+1 into numero
      from app_private.avaliacoes a where a.revenda_id=loja;
    ordem:=jsonb_build_object('id',gen_random_uuid(),'numero',numero,'descricao',btrim(d->>'descricao'),
      'responsavel',btrim(d->>'responsavel'),'prazo',prazo,'fornecedor',d->>'fornecedor',
      'nomeFornecedor',nome_fornecedor,'itens',lista,'status','A fazer','criado',instante,
      'realizado',0,'vistorias','[]'::jsonb);
    update app_private.avaliacoes a set ordens=a.ordens||jsonb_build_array(ordem)
      where a.revenda_id=loja and a.id=avaliacao;
    return;
  end if;

  if acao is null or acao not in ('iniciar','vistoriar','finalizar') then
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;
  select x.valor,x.posicao-1 into ordem,indice
    from jsonb_array_elements(registro.ordens) with ordinality x(valor,posicao)
    where x.valor->>'id'=d->>'ordem';
  if not found then raise sqlstate 'PT404' using message='Ordem indisponível'; end if;
  if acao='iniciar' then
    if ordem->>'status' is distinct from 'A fazer' then
      raise sqlstate 'PT409' using message='Ordem já iniciada';
    end if;
    ordem:=ordem||jsonb_build_object('status','Fazendo');
  elsif ordem->>'status' is distinct from 'Fazendo' then
    raise sqlstate 'PT409' using message='Ordem fora de execução';
  elsif acao='vistoriar' then
    if jsonb_typeof(d->'aprovada') is distinct from 'boolean' then
      raise sqlstate 'PT422' using message='Informe o resultado da vistoria',detail='aprovada';
    end if;
    motivo:=btrim(coalesce(d->>'motivo',''));
    if (d ? 'motivo' and jsonb_typeof(d->'motivo')<>'string') or length(d->>'motivo')>300
      or (d->'aprovada'='false'::jsonb and motivo !~ '[^[:space:]]') then
      raise sqlstate 'PT422' using message='Confira o motivo da vistoria',detail='motivo';
    end if;
    fotos:=app_private.fotos_estoque(coalesce(d->'fotos','[]'::jsonb));
    if d->'aprovada'='false'::jsonb and cardinality(fotos)=0 then
      raise sqlstate 'PT422' using message='Anexe a foto da reprovação',detail='fotos';
    end if;
    select e.nome into nome_autor from app_private.equipe e
      where e.revenda_id=loja and e.usuario_id=autor and e.perfil='Revenda';
    if not found then raise sqlstate 'PT403' using message='Vistoria restrita'; end if;
    ordem:=jsonb_set(ordem,'{vistorias}',(ordem->'vistorias')||jsonb_build_array(jsonb_build_object(
      'aprovada',d->'aprovada','motivo',motivo,'fotos',fotos,'quando',instante,'autor',nome_autor)));
  else
    if ordem#>'{vistorias,-1,aprovada}' is distinct from 'true'::jsonb then
      raise sqlstate 'PT409' using message='Última vistoria sem aprovação';
    end if;
    -- A RPC trava a avaliação e reconhece repetições pela ordem finalizada.
    -- Uma chave financeira privada evita colisão com o identificador público da ordem.
    -- A F3 confere novamente o ciclo e o fornecedor antes de gerar o custo da F1.
    pedido_id:=gen_random_uuid();
    select sum((x->>'valor')::bigint) into total from jsonb_array_elements(ordem->'itens') x;
    perform app_private.ratear_veiculo(loja,autor,pedido_id,jsonb_build_object(
      'chave',pedido_id,'descricao',left('OS '||(ordem->>'numero')||' · '||(ordem->>'descricao'),100),
      'categoria','preparacao','competencia',to_char(instante at time zone 'America/Sao_Paulo','YYYY-MM'),
      'vencimento',ordem->>'prazo','fornecedor',ordem->'fornecedor','total',total,
      'parcelas',jsonb_build_array(jsonb_build_object('id',registro.ciclo,'valor',total,'cobrado',0,'receber',false))));
    select p.custo into strict custo_id from app_private.pedidos_veiculo p
      where p.revenda_id=loja and p.chave=pedido_id and p.acao='ratear';
    ordem:=ordem||jsonb_build_object('status','Finalizado','fim',instante,'realizado',total,'custo',custo_id);
  end if;
  update app_private.avaliacoes a set ordens=jsonb_set(a.ordens,array[indice::text],ordem,false)
    where a.revenda_id=loja and a.id=avaliacao;
end;
$$;

revoke all on function app_private.executar_servico(bigint,bigint,uuid,text,jsonb)
  from public,anon,authenticated,service_role;
