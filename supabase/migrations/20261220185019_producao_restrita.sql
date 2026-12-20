-- A configuração pertence à unidade da sessão e é alterada apenas pela operação.
alter table app_private.revendas add column producao_restrita boolean not null default false;

-- O vínculo só é atribuído pelo administrador. Bloqueia uma terceira posição
-- mesmo se o cadastro de equipe for alterado fora do painel.
alter table app_private.usuario_revenda add column acesso_producao smallint,
  add constraint acesso_producao_gestor check (
    acesso_producao is null or (acesso_producao in (1,2) and gerencia_custos)
  );
create unique index vagas_producao on app_private.usuario_revenda(revenda_id,acesso_producao)
  where acesso_producao is not null;

create or replace view app_private.unidades_conta with (security_invoker=true) as
  select v.usuario_id,v.revenda_id from app_private.usuario_revenda v
    join app_private.equipe e using(usuario_id,revenda_id)
    join app_private.revendas r on r.id=v.revenda_id
    where v.ativo and r.ativa and r.nome_conta is not null
      and (not r.producao_restrita or (e.perfil='Revenda' and v.gerencia_custos and v.acesso_producao is not null));

create or replace function app_private.sessao_atual()
returns table (usuario_id bigint, revenda_id bigint, gerencia_custos boolean)
language sql stable security definer set search_path = ''
as $$
  select u.id, v.revenda_id, v.gerencia_custos
    from app_private.usuarios u
    join app_private.sessoes s on s.usuario_id=u.id
    join auth.sessions a on a.id=s.id and a.user_id=u.auth_id
    join app_private.usuario_revenda v on v.usuario_id=s.usuario_id and v.revenda_id=s.revenda_id
    join app_private.revendas r on r.id=v.revenda_id
   where u.auth_id=(select auth.uid()) and s.id::text=(select auth.jwt()->>'session_id')
     and s.revogada_em is null and u.ativo and v.ativo and r.ativa
     and (not r.producao_restrita or exists (
       select from app_private.unidades_conta c where c.revenda_id=v.revenda_id and c.usuario_id=v.usuario_id
     ))
     and (select app_private.fator_valido());
$$;

create or replace function app_private.vincular_sessao() returns text
language plpgsql security definer set search_path='' as $$
declare unidade text;
begin
  if not app_private.fator_valido() then raise sqlstate 'PT403' using message='Segundo fator necessário'; end if;
  unidade:=app_private.vincular_custos_validada();
  if not exists(select from app_private.sessao_atual() s where s.revenda_id::text=unidade) then
    raise sqlstate 'PT403' using message='Acesso negado';
  end if;
  return unidade;
end;
$$;

create function app_private.revogar_acesso_producao() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update app_private.sessoes set revogada_em=clock_timestamp()
    where revenda_id=old.revenda_id and usuario_id=old.usuario_id and revogada_em is null;
  return new;
end;
$$;
revoke all on function app_private.revogar_acesso_producao() from public,anon,authenticated,service_role;
create trigger revogar_acesso_producao after update of acesso_producao on app_private.usuario_revenda
  for each row when (old.acesso_producao is not null and old.acesso_producao is distinct from new.acesso_producao)
  execute function app_private.revogar_acesso_producao();

create function app_private.verificar_producao(p_modulo text,p_loja text,p_acao text,p_dados jsonb)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare
  restrita boolean;
  unidade text;
begin
  select r.producao_restrita,r.id::text into restrita,unidade
    from app_private.sessao_atual() s join app_private.revendas r on r.id=s.revenda_id;
  if not found then raise sqlstate 'PT401' using message='Sessão inválida'; end if;
  if p_modulo<>'conta' and p_loja is distinct from unidade then
    raise sqlstate 'PT404' using message='Unidade ausente';
  end if;
  if not restrita then return false; end if;

  -- Bloqueia as integrações simuladas mesmo para chamadas diretas à API de dados.
  if (p_modulo='conta' and p_acao='convidar')
    or (p_modulo='anuncios' and p_acao not in ('listar','salvar'))
    or (p_modulo='preparacao' and p_acao in ('consultar','conciliar'))
    or (p_modulo='pessoas' and p_acao='contato' and p_dados ? 'catalogo')
    or (p_modulo='crm' and (
      (p_acao='captar' and p_dados->>'origem' is distinct from 'Manual')
      or (p_acao in ('importar','preverImportacao') and exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(p_dados->'linhas')='array'
          then p_dados->'linhas' else '[]'::jsonb end) as linha
        where linha->>'origem' is distinct from 'Manual'))
      or (p_acao='configurar' and p_dados->>'eventos'='true')
      or (p_acao='configurarAgenda' and p_dados->>'negociacaoObrigatoria'='true')
      or (p_acao='configurarAutomacao' and p_dados#>>'{regras,posVenda}'='true')
      or (p_acao='finalizar' and (coalesce(p_dados->>'negociacao','')<>''
        or coalesce(p_dados->>'tipoNegociacao','')<>''))
      or (p_acao='lote' and coalesce(p_dados#>>'{destino,tipoNegociacao}','')<>'')
    )) then
    raise sqlstate 'PT403' using message='Ação indisponível em produção';
  end if;
  return true;
end;
$$;
revoke all on function app_private.verificar_producao(text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function app_private.verificar_producao(text,text,text,jsonb) to authenticated;

-- Mantém as assinaturas, os privilégios e as validações dos módulos existentes.
create or replace function public.rp_conta(p_acao text,p_dados jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  restrita boolean;
  resultado jsonb;
begin
  restrita:=app_private.verificar_producao('conta',null,p_acao,p_dados);
  resultado:=app_private.operar_conta(p_acao,p_dados);
  if p_acao='trocar' then restrita:=app_private.verificar_producao('conta',null,'painel','{}'); end if;
  if restrita then return resultado || '{"producaoRestrita":true}'::jsonb; end if;
  return resultado;
end;
$$;

create or replace function public.rp_pessoas(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  restrita boolean;
  resultado jsonb;
begin
  restrita:=app_private.verificar_producao('pessoas',p_loja,p_acao,p_dados);
  resultado:=app_private.operar_pessoas(p_loja,p_acao,p_dados);
  if restrita and p_acao='opcoes' then return jsonb_set(resultado,'{catalogo}','[]'::jsonb); end if;
  return resultado;
end;
$$;

create or replace function public.rp_preparacao(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
  perform app_private.verificar_producao('preparacao',p_loja,p_acao,p_dados);
  return app_private.operar_preparacao(p_loja,p_acao,p_dados);
end;
$$;

create or replace function public.rp_crm(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
  perform app_private.verificar_producao('crm',p_loja,p_acao,p_dados);
  return app_private.operar_crm(p_loja,p_acao,p_dados);
end;
$$;

create or replace function public.rp_anuncios(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
  perform app_private.verificar_producao('anuncios',p_loja,p_acao,p_dados);
  return app_private.operar_anuncios(p_loja,p_acao,p_dados);
end;
$$;
