-- F3-H03. Um rateio vincula uma despesa da F1 a uma ou mais passagens.
-- O pedido guarda os dados originais para reconhecer uma repetição após edição ou baixa.
create table app_private.pedidos_veiculo (
  revenda_id bigint not null,
  chave uuid not null,
  autor bigint not null,
  criado timestamptz not null default clock_timestamp(),
  acao text not null check (acao in ('preco','ratear')),
  dados jsonb not null,
  ciclo uuid,
  venda_anterior bigint,
  custo uuid,
  fornecedor uuid,
  primary key(revenda_id,chave),
  unique(revenda_id,custo),
  foreign key(revenda_id,autor) references app_private.usuario_revenda(revenda_id,usuario_id),
  foreign key(revenda_id,ciclo) references app_private.ciclos_estoque(revenda_id,id),
  foreign key(revenda_id,custo) references app_private.custos(revenda_id,id),
  foreign key(revenda_id,fornecedor) references app_private.pessoas(revenda_id,id),
  check ((acao='preco')=(ciclo is not null)),
  check ((acao='preco')=(venda_anterior is not null)),
  check ((acao='ratear')=(custo is not null))
);
create index pedidos_veiculo_por_ciclo on app_private.pedidos_veiculo(revenda_id,ciclo,criado desc);
create index pedidos_veiculo_por_fornecedor on app_private.pedidos_veiculo(revenda_id,fornecedor);
create index pedidos_veiculo_por_autor on app_private.pedidos_veiculo(revenda_id,autor);

-- Se solicitado, cada parcela tem um recebível identificado, com valor cobrado
-- e vencimento do título de origem. A liquidação do recebível pertence à F8.
create table app_private.rateios_veiculo (
  revenda_id bigint not null,
  custo uuid not null,
  ciclo uuid not null,
  ordem integer not null check(ordem between 1 and 30),
  peso bigint not null check(peso between 1 and 99999999999),
  cobrado bigint not null check(cobrado between 0 and 99999999999),
  recebivel uuid unique,
  primary key(revenda_id,custo,ciclo),
  unique(revenda_id,custo,ordem),
  foreign key(revenda_id,custo) references app_private.pedidos_veiculo(revenda_id,custo),
  foreign key(revenda_id,ciclo) references app_private.ciclos_estoque(revenda_id,id),
  check(recebivel is null or cobrado>0)
);
create index rateios_por_ciclo on app_private.rateios_veiculo(revenda_id,ciclo);
alter table app_private.pedidos_veiculo enable row level security;
alter table app_private.rateios_veiculo enable row level security;
revoke all on app_private.pedidos_veiculo,app_private.rateios_veiculo from public,anon,authenticated,service_role;

create function app_private.preservar_rateio() returns trigger
language plpgsql security definer set search_path=''
as $$
begin
  if new.veiculo is distinct from old.veiculo and exists (
    select from app_private.pedidos_veiculo p where p.revenda_id=old.revenda_id and p.custo=old.id
  ) then raise sqlstate 'PT409' using message='Vínculo do rateio protegido'; end if;
  return new;
end;
$$;
create trigger preservar_rateio before update of veiculo on app_private.custos
  for each row execute function app_private.preservar_rateio();

-- Recalcular a partir da despesa vigente evita cópias divergentes. O maior resto
-- recebe o centavo residual, com desempate pela ordem original. A soma é exata.
create function app_private.painel_financeiro_veiculo(unidade bigint) returns jsonb
language sql stable security invoker set search_path=''
as $$
  with base as (
    select a.*,p.criado,f.nome as fornecedor,c.descricao,c.categoria,c.vencimento,c.pagamento,
           (c.valor*100)::bigint as total,sum(a.peso) over(partition by a.custo) as pesos
      from app_private.rateios_veiculo a
      join app_private.pedidos_veiculo p on p.revenda_id=a.revenda_id and p.custo=a.custo
      join app_private.custos c on c.revenda_id=a.revenda_id and c.id=a.custo and c.excluido_em is null
      left join app_private.pessoas f on f.revenda_id=p.revenda_id and f.id=p.fornecedor
     where a.revenda_id=unidade
  ), partes as (
    select b.*,div(b.total::numeric*b.peso,b.pesos) as inteiro,
      row_number() over(partition by b.custo order by mod(b.total::numeric*b.peso,b.pesos) desc,b.ordem) as posicao
      from base b
  ), valores as (
    select p.*,p.inteiro + case when p.posicao<=p.total-sum(p.inteiro) over(partition by p.custo)
      then 1 else 0 end as parcela from partes p
  )
  select jsonb_build_object(
    'lancamentos',coalesce((select jsonb_agg(jsonb_build_object('id',v.ciclo,'custo',v.custo,
      'categoria',v.categoria,'descricao',v.descricao,'fornecedor',v.fornecedor,
      'valor',v.parcela,'cobrado',v.cobrado,'recebivel',v.recebivel,'vencimento',v.vencimento,
      'pagamento',v.pagamento) order by v.criado desc,v.custo,v.ordem) from valores v),'[]'::jsonb),
    'precos',coalesce((select jsonb_agg(jsonb_build_object('id',p.ciclo,'anterior',p.venda_anterior,
      'venda',p.dados->'venda','motivo',p.dados->>'motivo','quando',p.criado) order by p.criado desc,p.chave)
      from app_private.pedidos_veiculo p where p.revenda_id=unidade and p.acao='preco'),'[]'::jsonb),
    'fornecedores',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'nome',f.nome) order by f.nome,f.id)
      from app_private.pessoas f where f.revenda_id=unidade and f.ativo and f.fornecedor),'[]'::jsonb)
  );
$$;

create function app_private.ratear_veiculo(unidade bigint,pessoa bigint,pedido uuid,d jsonb)
returns void language plpgsql security invoker set search_path=''
as $$
declare
  parcela jsonb;
  ids uuid[]:='{}';
  veiculo uuid;
  contraparte uuid;
  referencia text;
  acumulado bigint:=0;
  despesa jsonb;
  titulo uuid;
begin
  if d-array['chave','descricao','categoria','competencia','vencimento','fornecedor','total','parcelas']<>'{}'::jsonb
    or jsonb_typeof(d->'total') is distinct from 'number' or d->>'total' !~ '^[1-9][0-9]{0,10}$' then
    raise sqlstate 'PT422' using message='Total inválido',detail='total';
  end if;
  if jsonb_typeof(d->'parcelas') is distinct from 'array' then
    raise sqlstate 'PT422' using message='Selecione os veículos',detail='parcelas';
  end if;
  if jsonb_array_length(d->'parcelas') not between 1 and 30 then
    raise sqlstate 'PT422' using message='Escolha de 1 a 30 veículos',detail='parcelas';
  end if;
  if d->>'fornecedor' is not null then
    select f.id into contraparte from app_private.pessoas f
      where f.revenda_id=unidade and f.id::text=d->>'fornecedor' and f.fornecedor and f.ativo for share;
    if not found then raise sqlstate 'PT404' using message='Fornecedor indisponível'; end if;
  end if;
  for parcela in select jsonb_array_elements(d->'parcelas') loop
    if jsonb_typeof(parcela)<>'object' then raise sqlstate 'PT422' using message='Parcela inválida',detail='parcelas'; end if;
    if parcela-array['id','valor','cobrado','receber']<>'{}'::jsonb
      or jsonb_typeof(parcela->'valor') is distinct from 'number' or parcela->>'valor' !~ '^[1-9][0-9]{0,10}$'
      or jsonb_typeof(parcela->'cobrado') is distinct from 'number' or parcela->>'cobrado' !~ '^(0|[1-9][0-9]{0,10})$'
      or jsonb_typeof(parcela->'receber') is distinct from 'boolean'
      or (parcela->>'receber'='true' and parcela->>'cobrado'='0') then
      raise sqlstate 'PT422' using message='Parcela ou cobrança inválida',detail='parcelas';
    end if;
    select c.id,left(coalesce(nullif(c.placa,''),c.modelo),40) into veiculo,referencia
      from app_private.ciclos_estoque c where c.revenda_id=unidade and c.id::text=parcela->>'id'
        and c.encerrado_em is null and not c.bloqueado for share;
    if not found then raise sqlstate 'PT404' using message='Veículo indisponível'; end if;
    if veiculo=any(ids) then raise sqlstate 'PT422' using message='Veículo repetido',detail='parcelas'; end if;
    ids:=array_append(ids,veiculo);
    acumulado:=acumulado+(parcela->>'valor')::bigint;
  end loop;
  if acumulado<>(d->>'total')::bigint then
    raise sqlstate 'PT422' using message='A soma das parcelas difere do total',detail='total';
  end if;
  if cardinality(ids)>1 then referencia:='Rateio de '||cardinality(ids)||' veículos'; end if;
  despesa:=app_private.operar_custos_conta(unidade::text,'cadastrar',jsonb_build_object(
    'chave',pedido,'descricao',d->'descricao','categoria',d->'categoria','competencia',d->'competencia',
    'vencimento',d->'vencimento','valor',acumulado,'veiculo',referencia));
  if despesa->>'criado' is distinct from 'true' then
    raise sqlstate 'PT409' using message='Chave de custo já utilizada';
  end if;
  titulo:=(despesa->'item'->>'id')::uuid;
  insert into app_private.pedidos_veiculo(revenda_id,chave,autor,acao,dados,custo,fornecedor)
    values(unidade,pedido,pessoa,'ratear',d,titulo,contraparte);
  insert into app_private.rateios_veiculo(revenda_id,custo,ciclo,ordem,peso,cobrado,recebivel)
    select unidade,titulo,ids[a.n],a.n,(a.p->>'valor')::bigint,(a.p->>'cobrado')::bigint,
      case when a.p->>'receber'='true' then gen_random_uuid() end
      from jsonb_array_elements(d->'parcelas') with ordinality as a(p,n);
end;
$$;

create function app_private.financeiro_veiculo(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  escopo record;
  unidade bigint;
  pessoa bigint;
  pedido uuid;
  anterior app_private.pedidos_veiculo%rowtype;
  passagem app_private.ciclos_estoque%rowtype;
begin
  select * into escopo from app_private.gestor_atual();
  unidade:=escopo.loja;
  pessoa:=escopo.usuario;
  if p_loja is distinct from unidade::text then raise sqlstate 'PT404' using message='Loja ausente'; end if;
  -- Ordem de bloqueio da conta e das alterações de fornecedor. Revalidar a
  -- sessão e os dois direitos após qualquer espera por operação concorrente.
  if p_acao='listar' then
    perform from app_private.revendas r where r.id=unidade for share;
  else
    perform from app_private.revendas r where r.id=unidade for no key update;
  end if;
  perform from app_private.sessoes s where s.id::text=(select auth.jwt()->>'session_id')
    and s.usuario_id=pessoa for share;
  perform from app_private.usuario_revenda v where v.revenda_id=unidade and v.usuario_id=pessoa for share;
  select * into escopo from app_private.gestor_atual();
  if escopo.loja<>unidade or escopo.usuario<>pessoa then raise sqlstate 'PT404' using message='Loja ausente'; end if;
  perform from app_private.equipe e where e.revenda_id=unidade and e.usuario_id=pessoa and e.perfil='Revenda' for share;
  if not found then raise sqlstate 'PT403' using message='Acesso restrito à gestão'; end if;
  if jsonb_typeof(p_dados) is distinct from 'object' or p_acao is null or p_acao not in ('listar','preco','ratear') then
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;
  if p_acao='listar' then return app_private.painel_financeiro_veiculo(unidade); end if;
  if p_dados->>'chave' is null or p_dados->>'chave' !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    raise sqlstate 'PT422' using message='Chave inválida',detail='chave';
  end if;
  pedido:=(p_dados->>'chave')::uuid;
  select * into anterior from app_private.pedidos_veiculo p where p.revenda_id=unidade and p.chave=pedido;
  if found then
    if anterior.acao<>p_acao or anterior.dados<>p_dados or anterior.autor<>pessoa then
      raise sqlstate 'PT409' using message='Chave em uso';
    end if;
    return app_private.painel_financeiro_veiculo(unidade);
  end if;
  if p_acao='preco' then
    if p_dados-array['chave','id','versao','venda','motivo']<>'{}'::jsonb then
      raise sqlstate 'PT422' using message='Campo inesperado',detail='dados';
    end if;
    if jsonb_typeof(p_dados->'versao') is distinct from 'number' or p_dados->>'versao' !~ '^[1-9][0-9]{0,8}$' then
      raise sqlstate 'PT422' using message='Versão inválida',detail='versao';
    end if;
    if jsonb_typeof(p_dados->'venda') is distinct from 'number' or p_dados->>'venda' !~ '^(0|[1-9][0-9]{0,10})$' then
      raise sqlstate 'PT422' using message='Valor de venda inválido',detail='venda';
    end if;
    if jsonb_typeof(p_dados->'motivo') is distinct from 'string'
      or length(btrim(p_dados->>'motivo')) not between 1 and 300 or p_dados->>'motivo' ~ '[[:cntrl:]]' then
      raise sqlstate 'PT422' using message='Justifique a alteração',detail='motivo';
    end if;
    select * into passagem from app_private.ciclos_estoque c
      where c.revenda_id=unidade and c.id::text=p_dados->>'id' and c.encerrado_em is null and not c.bloqueado for update;
    if not found then raise sqlstate 'PT404' using message='Veículo indisponível'; end if;
    if passagem.versao<>(p_dados->>'versao')::integer or passagem.venda=(p_dados->>'venda')::bigint then
      raise sqlstate 'PT409' using message='Confira o preço e a versão da ficha';
    end if;
    update app_private.ciclos_estoque c set venda=(p_dados->>'venda')::bigint,versao=c.versao+1
      where c.revenda_id=unidade and c.id=passagem.id;
    insert into app_private.pedidos_veiculo(revenda_id,chave,autor,acao,dados,ciclo,venda_anterior)
      values(unidade,pedido,pessoa,p_acao,p_dados,passagem.id,passagem.venda);
  else
    perform app_private.ratear_veiculo(unidade,pessoa,pedido,p_dados);
  end if;
  return app_private.painel_financeiro_veiculo(unidade);
end;
$$;

create function public.rp_financeiro_veiculo(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language sql security invoker set search_path=''
as $$ select app_private.financeiro_veiculo(p_loja,p_acao,p_dados) $$;

revoke all on function app_private.preservar_rateio(),app_private.painel_financeiro_veiculo(bigint),
  app_private.ratear_veiculo(bigint,bigint,uuid,jsonb),app_private.financeiro_veiculo(text,text,jsonb),
  public.rp_financeiro_veiculo(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function app_private.financeiro_veiculo(text,text,jsonb),
  public.rp_financeiro_veiculo(text,text,jsonb) to authenticated;
