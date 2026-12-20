-- F2. As pessoas já gravadas mantêm documentos, vínculos e situação.
alter table app_private.pessoas add column versao integer not null default 1 check(versao>0);
alter table app_private.contatos add column ciclo uuid, add column catalogo text,
  add foreign key(revenda_id,ciclo) references app_private.ciclos_estoque(revenda_id,id),
  add check(ciclo is null or catalogo is null);
create index contatos_ciclo on app_private.contatos(revenda_id,ciclo) where ciclo is not null;

-- Identificadores estáveis para o catálogo sintético usado pelo piloto.
create function app_private.modelos_contato() returns table(id text,nome text)
language sql immutable security invoker set search_path='' as $$
  values
    ('lume-10-2526','Auriva Lume Essencial 1.0 · 2025/2026'),
    ('lume-14-2526','Auriva Lume Plus 1.4 · 2025/2026'),
    ('lume-10-2626','Auriva Lume Essencial 1.0 · 2026/2026'),
    ('lume-10-2525','Auriva Lume Essencial 1.0 · 2025/2025'),
    ('vereda-2526','Auriva Vereda Tour 1.6 · 2025/2026'),
    ('cais-2526','Trevano Cais Tour 2.0 · 2025/2026'),
    ('brisa-160','Nivori Brisa Urbana 160 · 2025/2025'),
    ('brisa-250','Nivori Brisa Trilha 250 · 2025/2025'),
    ('carga-2324','Rodalva Carga Cabine alta 6x2 · 2023/2024');
$$;

create function app_private.estoque_contato(loja bigint) returns table(id uuid,nome text)
language sql stable security invoker set search_path='' as $$
  select c.id,concat(c.entrada->>'marca',' ',c.modelo,' · ',coalesce(nullif(c.placa,''),right(c.chassi,6)))
  from app_private.ciclos_estoque c
  where c.revenda_id=loja and c.encerrado_em is null and not c.bloqueado;
$$;

-- Mesmas regras de validação para cadastro, edição e importação.
create function app_private.gravar_pessoa(loja bigint,autor bigint,d jsonb,alvo uuid)
returns boolean language plpgsql security invoker set search_path=''
as $$
declare
  nome_novo text:=btrim(d->>'nome');
  tipo_novo text:=d->>'tipo';
  doc text:=btrim(d->>'documento');
  mail text:=coalesce(btrim(d->>'email'),'');
  fone text:=coalesce(btrim(d->>'telefone'),'');
  data_nasc date;
  extras jsonb:=coalesce(d->'detalhes','{}'::jsonb);
  grupo text:=extras->>'tipoFornecedor';
begin
  if tipo_novo is null or tipo_novo not in ('PF','PJ','Fornecedor') then
    raise sqlstate 'PT422' using message='Tipo inválido',detail='tipo';
  end if;
  if jsonb_typeof(d->'nome') is distinct from 'string' or length(nome_novo) not between 1 and 150
    or nome_novo ~ '[[:cntrl:]]' then
    raise sqlstate 'PT422' using message='Nome inválido',detail='nome';
  end if;
  if jsonb_typeof(d->'documento') is distinct from 'string' or doc !~ '^[0-9./ -]{11,24}$' then
    raise sqlstate 'PT422' using message='Documento inválido',detail='documento';
  end if;
  doc:=translate(doc,'./ -','');
  if not app_private.documento_valido(doc) or (tipo_novo='PF' and length(doc)<>11)
    or (tipo_novo='PJ' and length(doc)<>14) then
    raise sqlstate 'PT422' using message='Documento inválido',detail='documento';
  end if;
  if (d ? 'email' and jsonb_typeof(d->'email')<>'string') or length(mail)>254
    or (mail<>'' and mail !~ '^[^[:space:]@.]+([.][^[:space:]@.]+)*@[^[:space:]@.]+([.][^[:space:]@.]+)+$') then
    raise sqlstate 'PT422' using message='E-mail inválido',detail='email';
  end if;
  if (d ? 'telefone' and jsonb_typeof(d->'telefone')<>'string') or (fone<>'' and fone !~ '^[0-9]{10,13}$') then
    raise sqlstate 'PT422' using message='Telefone inválido',detail='telefone';
  end if;
  if d->>'nascimento' is not null then
    if d->>'nascimento' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise sqlstate 'PT422' using message='Nascimento inválido',detail='nascimento';
    end if;
    data_nasc:=(d->>'nascimento')::date;
    if data_nasc>(current_timestamp at time zone 'America/Sao_Paulo')::date then
      raise sqlstate 'PT422' using message='Nascimento inválido',detail='nascimento';
    end if;
  end if;
  if jsonb_typeof(extras)<>'object' then
    raise sqlstate 'PT422' using message='Detalhes inválidos',detail='detalhes';
  end if;
  if (select count(*) from jsonb_object_keys(extras))>32 or exists (
    select from jsonb_each(extras) x where length(x.key)>64 or btrim(x.key)='' or x.key ~ '[[:cntrl:]]'
      or x.key in ('__proto__','constructor','prototype')
      or jsonb_typeof(x.value)<>'string' or length(x.value#>>'{}')>1000
  ) then raise sqlstate 'PT422' using message='Detalhes inválidos',detail='detalhes'; end if;
  if tipo_novo='Fornecedor' then
    if grupo is null or grupo not in ('Preparação de veículos','Financeiras','Operadora de cartão',
      'Administradora de consórcio','Outros') then
      raise sqlstate 'PT422' using message='Tipo de fornecedor inválido',detail='tipoFornecedor';
    end if;
    if grupo in ('Financeiras','Operadora de cartão') and coalesce(extras->>'tabela','') !~ '[^[:space:]]' then
      raise sqlstate 'PT422' using message='Tabela obrigatória',detail='tabela';
    end if;
  end if;

  if extras ? 'responsavelCPF' and (length(extras->>'responsavelCPF')<>11 or not app_private.documento_valido(extras->>'responsavelCPF')) then
    raise sqlstate 'PT422' using message='CPF do responsável inválido',detail='responsavelCPF';
  end if;
  if extras ? 'responsavelTelefone' and extras->>'responsavelTelefone' !~ '^[0-9]{10,13}$' then
    raise sqlstate 'PT422' using message='Telefone do responsável inválido',detail='responsavelTelefone';
  end if;
  if alvo is not null then
    update app_private.pessoas p set nome=nome_novo,documento=doc,email=mail,telefone=fone,
      nascimento=data_nasc,detalhes=extras,versao=p.versao+1
      where p.revenda_id=loja and p.id=alvo and p.tipo=tipo_novo;
    if not found then raise sqlstate 'PT422' using message='Tipo de pessoa incompatível',detail='tipo'; end if;
    return true;
  end if;
  insert into app_private.pessoas(revenda_id,criado_por,nome,tipo,documento,email,telefone,nascimento,detalhes)
    values(loja,autor,nome_novo,tipo_novo,doc,mail,fone,data_nasc,extras)
    on conflict(revenda_id,fornecedor,documento) do nothing;
  return found;
exception when unique_violation then
  raise sqlstate 'PT409' using message='Documento já cadastrado';
when invalid_datetime_format or datetime_field_overflow then
  raise sqlstate 'PT422' using message='Nascimento inválido',detail='nascimento';
end;
$$;

create or replace function app_private.inserir_pessoa(loja bigint,autor bigint,d jsonb)
returns boolean language sql security invoker set search_path=''
as $$ select app_private.gravar_pessoa(loja,autor,d,null) $$;

revoke all on function app_private.gravar_pessoa(bigint,bigint,jsonb,uuid),app_private.modelos_contato(),
  app_private.estoque_contato(bigint) from public,anon,authenticated,service_role;

create or replace function app_private.operar_pessoas(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  loja bigint;
  autor bigint;
  linha jsonb;
  inseridos integer:=0;
  cliente uuid;
  canal text;
  modelo text:='';
  versao_atual integer;
  passagem uuid;
  referencia text;
  painel jsonb;
begin
  select s.revenda_id,s.usuario_id into loja,autor from app_private.sessao_atual() s;
  if not found then raise sqlstate 'PT401' using message='Sessão inválida'; end if;
  if p_loja is distinct from loja::text then raise sqlstate 'PT404' using message='Unidade ausente'; end if;

  -- Ordem de bloqueio da conta. Lotes simultâneos da mesma loja são serializados.
  if p_acao in ('listar','opcoes') then
    perform from app_private.revendas r where r.id=loja for share;
  else
    perform from app_private.revendas r where r.id=loja for no key update;
  end if;
  perform from app_private.sessoes s where s.id::text=(select auth.jwt()->>'session_id')
    and s.usuario_id=autor and s.revenda_id=loja and s.revogada_em is null for share;
  if not exists(select from app_private.sessao_atual()) then
    raise sqlstate 'PT401' using message='Sessão inválida';
  end if;
  if not found or not exists(select from app_private.sessao_atual() s where s.revenda_id=loja and s.usuario_id=autor) then
    raise sqlstate 'PT404' using message='Unidade ausente';
  end if;
  perform from app_private.equipe e join app_private.usuario_revenda v
    on v.revenda_id=e.revenda_id and v.usuario_id=e.usuario_id
    where e.revenda_id=loja and e.usuario_id=autor and e.perfil='Revenda' and v.ativo for share;
  if not found then raise sqlstate 'PT403' using message='Cadastro restrito'; end if;
  if jsonb_typeof(p_dados) is distinct from 'object' or p_acao is null then
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;

  if p_acao='opcoes' then
    return jsonb_build_object(
      'estoque',coalesce((select jsonb_agg(to_jsonb(c) order by c.nome,c.id) from app_private.estoque_contato(loja) c),'[]'::jsonb),
      'catalogo',(select jsonb_agg(to_jsonb(c) order by c.nome) from app_private.modelos_contato() c));
  elsif p_acao='editar' then
    select p.id,p.versao into cliente,versao_atual from app_private.pessoas p
      where p.revenda_id=loja and p.id::text=p_dados->>'id' for update;
    if not found then raise sqlstate 'PT404' using message='Cadastro ausente'; end if;
    if jsonb_typeof(p_dados->'versao') is distinct from 'number' or p_dados->>'versao' !~ '^[1-9][0-9]*$' then
      raise sqlstate 'PT422' using message='Versão inválida',detail='versao';
    end if;
    if versao_atual::text<>p_dados->>'versao' then raise sqlstate 'PT409' using message='Cadastro alterado'; end if;
    perform app_private.gravar_pessoa(loja,autor,p_dados,cliente);
  elsif p_acao='salvar' then
    if not app_private.inserir_pessoa(loja,autor,p_dados) then
      raise sqlstate 'PT409' using message='Documento já cadastrado';
    end if;
  elsif p_acao='importar' then
    if jsonb_typeof(p_dados->'linhas') is distinct from 'array' then
      raise sqlstate 'PT422' using message='Lote inválido',detail='linhas';
    end if;
    if jsonb_array_length(p_dados->'linhas') not between 1 and 30 then
      raise sqlstate 'PT422' using message='Lote inválido',detail='linhas';
    end if;
    for linha in select jsonb_array_elements(p_dados->'linhas') loop
      if app_private.inserir_pessoa(loja,autor,linha) then inseridos:=inseridos+1; end if;
    end loop;
  elsif p_acao='situacao' then
    if jsonb_typeof(p_dados->'ativo') is distinct from 'boolean' then
      raise sqlstate 'PT422' using message='Situação inválida',detail='ativo';
    end if;
    update app_private.pessoas p set ativo=(p_dados->>'ativo')::boolean,
      versao=p.versao+case when p.ativo=(p_dados->>'ativo')::boolean then 0 else 1 end
      where p.revenda_id=loja and p.id::text=p_dados->>'id';
    if not found then raise sqlstate 'PT404' using message='Cadastro ausente'; end if;
  elsif p_acao='contato' then
    select p.id into cliente from app_private.pessoas p where p.revenda_id=loja
      and p.id::text=p_dados->>'pessoa' and p.ativo and not p.fornecedor for share;
    if not found then raise sqlstate 'PT404' using message='Cliente ausente'; end if;
    canal:=p_dados->>'origem';
    if canal is null or canal not in ('Avaliação','Proposta de compra','Proposta de venda',
      'Financiamento','SAC','Facebook Lead Ads','WhatsApp') then
      raise sqlstate 'PT422' using message='Origem inválida',detail='origem';
    end if;
    if p_dados-array['pessoa','origem','ciclo','catalogo']<>'{}'::jsonb or
       (p_dados ? 'catalogo' and p_dados ? 'ciclo') then
      raise sqlstate 'PT422' using message='Selecione um único veículo',detail='veiculo';
    end if;
    if p_dados ? 'catalogo' then
      select c.id,c.nome into referencia,modelo from app_private.modelos_contato() c where c.id=p_dados->>'catalogo';
      if not found then raise sqlstate 'PT422' using message='Modelo inválido',detail='veiculo'; end if;
    elsif p_dados ? 'ciclo' then
      select c.id,c.nome into passagem,modelo from app_private.estoque_contato(loja) c where c.id::text=p_dados->>'ciclo';
      if not found then raise sqlstate 'PT404' using message='Veículo ausente'; end if;
    end if;
    insert into app_private.contatos(revenda_id,criado_por,pessoa,origem,veiculo,ciclo,catalogo)
      values(loja,autor,cliente,canal,modelo,passagem,referencia);
  elsif p_acao<>'listar' then
    raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end if;

  painel:=jsonb_build_object(
    'pessoas',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'nome',p.nome,'tipo',p.tipo,
      'documento',p.documento,'email',p.email,'telefone',p.telefone,'nascimento',p.nascimento,
      'detalhes',p.detalhes,'ativo',p.ativo,'versao',p.versao,'criado',p.criado) order by p.criado desc,p.id)
      from app_private.pessoas p where p.revenda_id=loja),'[]'::jsonb),
    'contatos',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'pessoa',c.pessoa,
      'origem',c.origem,'veiculo',c.veiculo,'ciclo',c.ciclo,'catalogo',c.catalogo,'criado',c.criado) order by c.criado desc,c.id)
      from app_private.contatos c where c.revenda_id=loja),'[]'::jsonb)
  );
  if p_acao='importar' then painel:=painel || jsonb_build_object('inseridos',inseridos); end if;
  return painel;
end;
$$;
