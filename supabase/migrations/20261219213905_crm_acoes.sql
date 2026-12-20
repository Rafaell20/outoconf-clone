-- F5-H02. A mesma lista de ações orienta a interface e autoriza a transação.
create function app_private.crm_acoes(l app_private.crm_leads,autor bigint,gestor boolean)
returns text[] language plpgsql stable security invoker set search_path='' as $$
declare
  op text[]:='{}'; liberar text[];
begin
  if not gestor then
    if l.responsavel is not null and l.responsavel<>autor then return '{}'; end if;
    select a.acoes into liberar from app_private.crm_acessos a where a.revenda_id=l.revenda_id
      and a.usuario_id=autor and a.quadro=l.quadro;
  end if;
  if l.status in ('Sucesso','Insucesso','Descartado','Arquivado') then
    if gestor and l.status in ('Insucesso','Descartado') then op:=array['reabrir']; end if;
  elsif l.dados->>'aceite'='pendente' then
    op:=array['aceitar','recusar'];
    if gestor then op:=op||array['transferir']; end if;
  elsif not gestor and l.responsavel is null then
    op:=array['assumir'];
  else
    op:=array['nota','editar','transferir','finalizar'];
    if l.responsavel is null then op:=op||array['assumir']; end if;
    if not l.dados ? 'cliente' then
      op:=op||array['vincular'];
      if gestor then op:=op||array['criarCliente']; end if;
    else op:=op||array['desvincular']; end if;
    if gestor then op:=op||array['consolidar']; end if;
    if l.status='Pendente' then op:=op||array['iniciar','descartar'];
    else
      op:=op||array['agendar','proposta'];
      if l.status in ('Em atendimento','Proposta') then op:=op||array['mover']; end if;
      if l.status<>'Visita' then op:=op||array['visita','recontato']; end if;
      if l.status in ('Agendado','Recontato') and l.dados->'agenda'->>'quando' is not null
        and coalesce(l.dados->'agenda'->>'encerrada','false')='false' then
        op:=op||array['concluirAgenda'];
        if coalesce(l.dados->'agenda'->>'prorrogada','false')='false' then op:=op||array['prorrogar']; end if;
      end if;
    end if;
  end if;
  if liberar is not null then return array(select o from unnest(op) o where o=any(liberar)); end if;
  return op;
end $$;

create function app_private.crm_mesmo(a jsonb,b jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select coalesce(nullif(a->>'telefone','')=b->>'telefone',false)
    or coalesce(nullif(a->>'email','')=b->>'email',false)
    or coalesce(nullif(a->>'cliente','')=b->>'cliente',false);
$$;

create function app_private.crm_mudar(loja bigint,autor bigint,gestor boolean,acao text,d jsonb,l app_private.crm_leads)
returns void language plpgsql security invoker set search_path='' as $$
declare
  ev text; cliente uuid; outra app_private.crm_leads%rowtype;
  motivo text:=btrim(coalesce(d->>'motivo','')); tags jsonb:=coalesce(d->'tags',l.dados->'tags','[]'::jsonb);
begin
  if length(motivo)>300 or (acao='recusar' and motivo='') then raise sqlstate 'PT422' using message='Confira o motivo',detail='motivo'; end if;
  case acao
    when 'iniciar','assumir','aceitar' then
      if acao='iniciar' then l.status:='Em atendimento'; ev:='Atendimento iniciado';
      elsif acao='aceitar' then l.dados:=l.dados||'{"aceite":"aceito"}'::jsonb; ev:='Entrega aceita';
      else ev:='Atendimento assumido'; end if;
      l.responsavel:=coalesce(l.responsavel,autor);
    when 'recusar' then
      l.status:='Descartado'; ev:='Recusado · '||motivo;
      l.dados:=l.dados||jsonb_build_object('aceite','recusado','motivo',motivo,'finalizado',clock_timestamp());
    when 'reabrir' then
      l.status:='Pendente'; ev:='Reaberto · '||motivo;
      if l.dados->>'aceite'='recusado' then l.dados:=l.dados||'{"aceite":"pendente"}'::jsonb; end if;
      l.dados:=l.dados-array['finalizado','motivo','observacaoFinal','agenda','visita'];
    when 'mover' then
      if (d->>'status') is distinct from (case when l.status='Proposta' then 'Em atendimento' else 'Proposta' end) then
        raise sqlstate 'PT422' using message='Transição inválida',detail='status';
      end if;
      l.status:=d->>'status'; ev:='Movido para '||l.status;
    when 'transferir' then
      l.quadro:=coalesce(d->>'quadro',l.quadro);
      if l.quadro not in ('Vendas','Resgate','Prospecção') or (not gestor and exists(
        select from app_private.crm_acessos a where a.revenda_id=loja and a.usuario_id=autor
        and a.quadro=l.quadro and not 'transferir'=any(a.acoes))) then
        raise sqlstate 'PT403' using message='Quadro indisponível';
      end if;
      if d ? 'responsavel' then l.responsavel:=nullif(d->>'responsavel','')::bigint; end if;
      if l.responsavel is not null and not app_private.crm_responsavel(loja,l.responsavel) then
        raise sqlstate 'PT404' using message='Usuário indisponível';
      end if;
      ev:='Transferido · '||l.quadro||' · '||coalesce(l.responsavel::text,'fila');
    when 'vincular','criarCliente' then
      if acao='criarCliente' then
        if not gestor or coalesce(d->>'tipo','') not in ('PF','PJ') then raise sqlstate 'PT403' using message='Acesso negado'; end if;
        if not app_private.inserir_pessoa(loja,autor,jsonb_build_object('tipo',d->>'tipo','documento',d->>'documento',
          'nome',l.dados->'nome','email',l.dados->'email','telefone',l.dados->'telefone')) then
          raise sqlstate 'PT409' using message='Cliente já cadastrado',detail='documento'; end if;
        select p.id into cliente from app_private.pessoas p where p.revenda_id=loja and not p.fornecedor
          and p.documento=translate(d->>'documento','./ -','');
      else
        select p.id into cliente from app_private.pessoas p where p.revenda_id=loja and p.id::text=d->>'cliente'
          and not p.fornecedor and p.ativo;
      end if;
      if cliente is null then raise sqlstate 'PT404' using message='Cliente indisponível'; end if;
      l.dados:=l.dados||jsonb_build_object('cliente',cliente); ev:='Cliente vinculado';
      insert into app_private.contatos(revenda_id,criado_por,pessoa,origem,veiculo,ciclo)
        values(loja,autor,cliente,'CRM',coalesce(nullif(l.dados->>'veiculo',''),'Atendimento '||l.numero),
          nullif(l.dados->>'ciclo','')::uuid);
    when 'desvincular' then l.dados:=l.dados-'cliente'; ev:='Cliente desvinculado';
    when 'nota' then
      if coalesce(length(btrim(d->>'nota')),0) not between 1 and 1000 then
        raise sqlstate 'PT422' using message='Nota inválida',detail='nota'; end if;
      l.dados:=l.dados||jsonb_build_object('notas',coalesce(l.dados->'notas','[]')||jsonb_build_array(btrim(d->>'nota')));
      ev:='Observação adicionada';
    when 'editar' then
      if jsonb_typeof(tags)<>'array' or jsonb_array_length(tags)>20 or exists(select from jsonb_array_elements(tags) t
        where jsonb_typeof(t)<>'string' or length(t#>>'{}') not between 1 and 50) then
        raise sqlstate 'PT422' using message='Tags inválidas',detail='tags';
      end if;
      l.dados:=(l.dados-'ciclo')||app_private.crm_contato(loja,l.dados||d)||jsonb_build_object('tags',tags);
      ev:='Ficha editada';
    when 'consolidar' then
      select * into outra from app_private.crm_leads o where o.revenda_id=loja and o.id::text=d->>'outro'
        and o.id<>l.id and o.status in ('Pendente','Em atendimento','Proposta') and app_private.crm_mesmo(l.dados,o.dados)
        and (o.dados->>'aceite') is distinct from 'pendente'
        and (not o.dados ? 'cliente' or not l.dados ? 'cliente' or o.dados->>'cliente'=l.dados->>'cliente') for update;
      if not found or (d ? 'versaoOutro' and outra.versao::text is distinct from d->>'versaoOutro') then
        raise sqlstate 'PT409' using message='Consolidação indisponível',detail='outro';
      end if;
      update app_private.crm_leads set status='Arquivado',versao=versao+1,atualizado=clock_timestamp(),
        historico=historico||app_private.crm_log(autor,'Consolidado em #'||l.numero)
        where revenda_id=loja and id=outra.id;
      l.dados:=l.dados||jsonb_strip_nulls(jsonb_build_object('cliente',coalesce(l.dados->'cliente',outra.dados->'cliente'),
        'notas',coalesce(l.dados->'notas','[]')||coalesce(outra.dados->'notas','[]'),
        'tags',(select coalesce(jsonb_agg(distinct t),'[]') from jsonb_array_elements(
         coalesce(l.dados->'tags','[]')||coalesce(outra.dados->'tags','[]')) t)));
      ev:='Consolidado com #'||outra.numero||' · '||(outra.dados->>'origem');
    else raise sqlstate 'PT422' using message='Ação inválida',detail='acao';
  end case;
  update app_private.crm_leads x set quadro=l.quadro,responsavel=l.responsavel,status=l.status,dados=l.dados,
    atualizado=clock_timestamp(),versao=l.versao+1,historico=l.historico||app_private.crm_log(autor,ev)
    where x.revenda_id=loja and x.id=l.id;
end $$;

-- As implementações completas entram nas duas migrações seguintes.
create function app_private.crm_lotes(loja bigint) returns jsonb language sql stable security invoker
  set search_path='' as $$ select '[]'::jsonb $$;

create function app_private.crm_painel(loja bigint,autor bigint,gestor boolean,outros boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  with cfg as (select coalesce((select config from app_private.crm_config where revenda_id=loja),'{}') as c),
  visiveis as materialized (
    select l.id,l.numero,l.dados,l.dados||jsonb_build_object('id',l.id,'numero',l.numero,'quadro',l.quadro,
      'status',l.status,'versao',l.versao,'responsavel',l.responsavel::text,'criado',l.criado,
      'atualizado',l.atualizado,'historico',l.historico,'acoes_permitidas',app_private.crm_acoes(l,autor,gestor)) as ficha
      from app_private.crm_leads l where l.revenda_id=loja and (gestor or outros or l.responsavel is null or l.responsavel=autor)
  )
  select jsonb_build_object('loja',(select nome_conta from app_private.revendas where id=loja),'gestor',gestor,'usuario',autor::text,'podeCaptar',gestor or not exists(select from app_private.crm_acessos a where a.revenda_id=loja and a.usuario_id=autor and a.quadro='Vendas' and not 'captar'=any(a.acoes)),'agora',statement_timestamp(),
    'config',case when gestor then cfg.c||jsonb_build_object('acessos',coalesce((
      select jsonb_agg(jsonb_build_object('usuario',a.usuario_id::text,'quadro',a.quadro,'acoes',a.acoes))
        from app_private.crm_acessos a where a.revenda_id=loja),'[]')) else cfg.c-array['automacao','disponiveis'] end,
    'equipe',coalesce((select jsonb_agg(jsonb_build_object('id',e.usuario_id::text,'nome',e.nome,'perfil',e.perfil,
      'disponivel',coalesce((cfg.c->'disponiveis') ? e.usuario_id::text,false)) order by e.usuario_id)
      from app_private.equipe e where e.revenda_id=loja and app_private.crm_responsavel(loja,e.usuario_id)),'[]'),
    'clientes',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'nome',p.nome) order by p.nome,p.id)
      from app_private.pessoas p where p.revenda_id=loja and p.ativo and not p.fornecedor
      and (gestor or exists(select from visiveis v where v.ficha->'acoes_permitidas' ? 'vincular'
        or v.dados->>'cliente'=p.id::text))),'[]'),
    'veiculos',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'marca',c.entrada->'marca','modelo',c.modelo,
      'placa',coalesce(c.placa,'')) order by c.modelo,c.id) from app_private.ciclos_estoque c
      where c.revenda_id=loja and c.encerrado_em is null and not c.bloqueado),'[]'),
    'lotes',case when gestor then app_private.crm_lotes(loja) else '[]'::jsonb end,
    'leads',coalesce((select jsonb_agg(v.ficha||jsonb_build_object('outros',array(select o.id from visiveis o
      where o.id<>v.id and app_private.crm_mesmo(v.dados,o.dados) order by o.numero desc))
      order by v.numero desc) from visiveis v),'[]')) from cfg;
$$;

create function app_private.crm_configurar(loja bigint,acao text,d jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare
  destino bigint; prazo integer; l app_private.crm_leads%rowtype; item jsonb;
begin
  if acao='configurar' then
    if coalesce(d->>'modo','') not in ('Fila','Rodízio') or coalesce(d->>'minutos','') !~ '^[0-9]{1,4}$'
      or (d->>'minutos')::integer>1440 or jsonb_typeof(d->'disponiveis') is distinct from 'array'
      or exists(select from jsonb_array_elements_text(d->'disponiveis') x where not app_private.crm_responsavel(loja,x::bigint))
      or jsonb_typeof(coalesce(d->'origens','[]'))<>'array' or jsonb_array_length(coalesce(d->'origens','[]'))>50
      or exists(select from jsonb_array_elements(coalesce(d->'origens','[]')) o
          where jsonb_typeof(o)<>'string' or length(o#>>'{}') not between 1 and 80)
      or jsonb_typeof(coalesce(d->'etiquetas','[]'))<>'array' or jsonb_array_length(coalesce(d->'etiquetas','[]'))>50 then
      raise sqlstate 'PT422' using message='Configuração inválida',detail='configurar';
    end if;
    for item in select value from jsonb_array_elements(d->'etiquetas') loop
      if jsonb_typeof(item->'nome') is distinct from 'string' or length(item->>'nome') not between 1 and 50
        or coalesce(item->>'cor','') !~ '^#[0-9a-fA-F]{6}$' then raise sqlstate 'PT422' using message='Tag inválida',detail='tags'; end if;
    end loop;
    update app_private.crm_config set config=config||jsonb_strip_nulls(jsonb_build_object('modo',d->>'modo',
      'eventos',d->'eventos'='true'::jsonb,'minutos',(d->>'minutos')::int,'disponiveis',d->'disponiveis','origens',d->'origens','etiquetas',d->'etiquetas'))
      where revenda_id=loja;
  elsif acao='acesso' then
    destino:=(d->>'usuario')::bigint;
    if not exists(select from app_private.equipe e where e.revenda_id=loja and e.usuario_id=destino and e.perfil='Vendedor')
      or not app_private.crm_responsavel(loja,destino) or coalesce(d->>'quadro','') not in ('Vendas','Resgate','Prospecção')
      or jsonb_typeof(d->'acoes') is distinct from 'array' or jsonb_array_length(d->'acoes')>30 then
      raise sqlstate 'PT422' using message='Perfil inválido',detail='acesso'; end if;
    insert into app_private.crm_acessos(revenda_id,usuario_id,quadro,acoes)
      values(loja,destino,d->>'quadro',array(select jsonb_array_elements_text(d->'acoes')))
      on conflict (revenda_id,usuario_id,quadro) do update set acoes=excluded.acoes;
  else
    select (config->>'minutos')::integer into prazo from app_private.crm_config where revenda_id=loja;
    if coalesce(prazo,0)>0 then
      for l in select * from app_private.crm_leads where revenda_id=loja and status='Pendente'
        and atualizado<=statement_timestamp()-make_interval(mins=>prazo) order by numero for update loop
        destino:=app_private.crm_distribuir(loja,l.quadro,l.responsavel,coalesce(l.dados->>'aceite'='pendente',false));
        if destino is distinct from l.responsavel then
          update app_private.crm_leads set responsavel=destino,versao=versao+1,atualizado=clock_timestamp(),
            historico=historico||app_private.crm_log(0,'Prazo de atendimento · '||coalesce(destino::text,'fila'))
            where revenda_id=loja and id=l.id;
        end if;
      end loop;
    end if;
  end if;
end $$;

create function app_private.operar_crm(p_loja text,p_acao text,p_dados jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  loja bigint; autor bigint; gestor boolean; outros boolean; l app_private.crm_leads%rowtype;
  d jsonb:=p_dados; item jsonb; regras text[];
begin
  select s.revenda_id,s.usuario_id into loja,autor from app_private.sessao_atual() s;
  if not found then raise sqlstate 'PT401' using message='Sessão ausente'; end if;
  if p_loja is distinct from loja::text then raise sqlstate 'PT404' using message='Loja ausente'; end if;
  if p_acao='listar' then perform from app_private.revendas where id=loja for share;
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
  insert into app_private.crm_config(revenda_id) values(loja) on conflict do nothing;
  if p_acao in ('configurar','acesso','redistribuir','importar','configurarAgenda','lote','processarLote',
    'reverter','configurarAutomacao','executarAutomacao') and not gestor then
    raise sqlstate 'PT403' using message='Acesso de gestão necessário'; end if;
  if p_acao in ('configurar','acesso','redistribuir') then
    perform app_private.crm_configurar(loja,p_acao,d);
  elsif p_acao='captar' then perform app_private.crm_captar(loja,autor,gestor,d);
  elsif p_acao='importar' then
    if jsonb_typeof(d->'linhas') is distinct from 'array' or jsonb_array_length(d->'linhas') not between 1 and 30 then
      raise sqlstate 'PT422' using message='Planilha inválida',detail='linhas'; end if;
    for item in select value from jsonb_array_elements(d->'linhas') loop
      perform app_private.crm_captar(loja,autor,gestor,item);
    end loop;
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
create function public.rp_crm(p_loja text,p_acao text,p_dados jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select app_private.operar_crm(p_loja,p_acao,p_dados) $$;
revoke all on function app_private.crm_acoes(app_private.crm_leads,bigint,boolean),app_private.crm_mesmo(jsonb,jsonb),
  app_private.crm_mudar(bigint,bigint,boolean,text,jsonb,app_private.crm_leads),app_private.crm_lotes(bigint),
  app_private.crm_painel(bigint,bigint,boolean,boolean),app_private.crm_configurar(bigint,text,jsonb),
  app_private.operar_crm(text,text,jsonb),public.rp_crm(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function app_private.operar_crm(text,text,jsonb),public.rp_crm(text,text,jsonb) to authenticated;

-- Caixa de saída opcional do simulador. A mesma transação grava a etapa e a entrega sem dados de contato.
create function app_private.crm_evento() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if (tg_op='INSERT' or old.status is distinct from new.status) and exists(
      select from app_private.crm_config c where c.revenda_id=new.revenda_id and c.config->'eventos'='true'::jsonb) then
    perform app_private.enfileirar(new.revenda_id,gen_random_uuid(),'crm.simulado',
      jsonb_build_object('atendimento',new.id,'versao',new.versao,'status',new.status,'emissor','rp-motors'));
  end if;
  return new;
end $$;
revoke all on function app_private.crm_evento() from public,anon,authenticated,service_role;
create trigger crm_evento after insert or update of status on app_private.crm_leads
  for each row execute function app_private.crm_evento();
