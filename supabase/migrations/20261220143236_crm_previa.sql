-- Reconta o lote sob a trava da loja na confirmação. A prévia não grava nem avança o rodízio.
create or replace function app_private.operar_crm(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  loja bigint; autor bigint; gestor boolean; outros boolean; l app_private.crm_leads%rowtype;
  d jsonb:=p_dados; item jsonb; regras text[]; novos int:=0; repetidos int:=0; entrega_anterior jsonb;
begin
  select s.revenda_id,s.usuario_id into loja,autor from app_private.sessao_atual() s;
  if not found then raise sqlstate 'PT401' using message='Sessão ausente'; end if;
  if p_loja is distinct from loja::text then raise sqlstate 'PT404' using message='Loja ausente'; end if;
  if p_acao in ('listar','preverImportacao') then perform from app_private.revendas where id=loja for share;
  else perform from app_private.revendas where id=loja for no key update; end if;
  perform from app_private.sessoes s where s.id::text=(select auth.jwt()->>'session_id')
    and s.usuario_id=autor and s.revenda_id=loja for share;
  perform from app_private.usuario_revenda u where u.usuario_id=autor and u.revenda_id=loja for share;
  select e.perfil='Revenda' and s.gerencia_custos,'viewLeadsOutrosResponsaveis'=any(e.permissoes)
    into gestor,outros from app_private.sessao_atual() s join app_private.equipe e using(revenda_id,usuario_id)
    where s.revenda_id=loja and s.usuario_id=autor and (e.perfil='Vendedor' or s.gerencia_custos) for share of e;
  if not found then raise sqlstate 'PT403' using message='Acesso indisponível'; end if;
  if jsonb_typeof(d) is distinct from 'object' or octet_length(d::text)>1048576 or p_acao is null then
    raise sqlstate 'PT422' using message='Dados inválidos',detail='dados'; end if;
  if p_acao='listar' then return app_private.crm_painel(loja,autor,gestor,outros); end if;
  if p_acao<>'preverImportacao' then
    insert into app_private.crm_config(revenda_id) values(loja) on conflict do nothing;
  end if;
  if p_acao in ('configurar','acesso','redistribuir','preverImportacao','importar','configurarAgenda','lote','processarLote',
    'reverter','configurarAutomacao','executarAutomacao') and not gestor then
    raise sqlstate 'PT403' using message='Acesso de gestão necessário'; end if;
  if p_acao in ('configurar','acesso','redistribuir') then
    perform app_private.crm_configurar(loja,p_acao,d);
  elsif p_acao='captar' then perform app_private.crm_captar(loja,autor,gestor,d);
  elsif p_acao in ('preverImportacao','importar') then
    if jsonb_typeof(d->'linhas') is distinct from 'array' or jsonb_array_length(d->'linhas') not between 1 and 30 then
      raise sqlstate 'PT422' using message='Planilha inválida',detail='linhas'; end if;
    if exists(select from jsonb_array_elements(d->'linhas') r group by btrim(r->>'origem'),btrim(r->>'chave') having count(*)>1) then
      raise sqlstate 'PT422' using message='Identificador repetido no arquivo',detail='linhas';
    end if;
    for item in select value from jsonb_array_elements(d->'linhas') loop
      if jsonb_typeof(item) is distinct from 'object' or item-array['nome','telefone','email','origem','chave','mensagem',
        'veiculo','placa','ciclo','quadro','responsavel']<>'{}' or coalesce(length(btrim(item->>'chave')),0) not between 1 and 160
        or coalesce(length(btrim(item->>'origem')),0) not between 1 and 80 or length(item->>'mensagem')>2000
        or coalesce(item->>'quadro','Vendas') not in ('Vendas','Prospecção','Resgate') then
        raise sqlstate 'PT422' using message='Linha inválida',detail='linhas';
      end if;
      select orig.entrega into entrega_anterior from app_private.crm_leads orig where orig.revenda_id=loja
        and orig.canal=btrim(item->>'origem') and orig.chave=btrim(item->>'chave');
      if found then
        if entrega_anterior is distinct from item then
          raise sqlstate 'PT409' using message='Identificador divergente',detail='chave';
        end if;
        repetidos:=repetidos+1;
      else
        if p_acao='importar' then perform app_private.crm_captar(loja,autor,gestor,item);
        else
          perform app_private.crm_contato(loja,item);
          if nullif(item->>'responsavel','') is not null and not app_private.crm_responsavel(loja,(item->>'responsavel')::bigint) then
            raise sqlstate 'PT404' using message='Equipe indisponível';
          end if;
        end if;
        novos:=novos+1;
      end if;
    end loop;
    return app_private.crm_painel(loja,autor,gestor,outros)||jsonb_build_object('importacao',
      jsonb_build_object('novos',novos,'repetidos',repetidos));
  elsif p_acao='configurarAgenda' then perform app_private.crm_agenda(loja,autor,p_acao,d);
  elsif p_acao in ('lote','processarLote','reverter','configurarAutomacao','executarAutomacao') then
    perform app_private.crm_lote(loja,autor,p_acao,d);
  else
    select x.* into l from app_private.crm_leads x where x.revenda_id=loja and x.id::text=d->>'id'
      and (gestor or outros or x.responsavel=autor or x.responsavel is null) for update;
    if not found then raise sqlstate 'PT404' using message='Atendimento ausente'; end if;
    if not gestor then
      if p_acao in ('criarCliente','consolidar','reabrir') then raise sqlstate 'PT403' using message='Ação de gestão'; end if;
      select a.acoes into regras from app_private.crm_acessos a where a.revenda_id=loja and a.usuario_id=autor and a.quadro=l.quadro;
      if (l.responsavel is not null and l.responsavel<>autor) or (regras is not null and not p_acao=any(regras)) then
        raise sqlstate 'PT403' using message='Ação restrita'; end if;
    end if;
    if l.versao::text is distinct from d->>'versao' then raise sqlstate 'PT409' using message='Ficha alterada',detail='versao'; end if;
    if not p_acao=any(app_private.crm_acoes(l,autor,gestor)) then
      if p_acao='mover' then raise sqlstate 'PT422' using message='Transição inválida',detail='status'; end if;
      raise sqlstate 'PT409' using message='Ação indisponível',detail='status';
    end if;
    if p_acao in ('agendar','recontato','visita','prorrogar','concluirAgenda','proposta','finalizar','descartar') then
      perform app_private.crm_agenda(loja,autor,p_acao,d);
    else perform app_private.crm_mudar(loja,autor,gestor,p_acao,d,l); end if;
  end if;
  return app_private.crm_painel(loja,autor,gestor,outros);
exception when data_exception or check_violation then raise sqlstate 'PT422' using message='Confira os dados',detail='dados';
end $$;
