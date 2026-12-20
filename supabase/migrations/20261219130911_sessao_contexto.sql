-- Apenas a própria conta vê a origem de seus acessos. Sem dados de navegação em logs.
alter table app_private.sessoes
  add column dispositivo text check(char_length(dispositivo)<=200),
  add column ip inet,
  add column ultima_atividade timestamptz;

create or replace function app_private.minhas_sessoes() returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare pessoa bigint;
begin
  select s.usuario_id into pessoa from app_private.sessao_atual() s;
  if not found then raise sqlstate 'PT401' using message='Sessão inválida'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id',s.id,'atual',s.id::text=(auth.jwt()->>'session_id'),'inicio',s.iniciada_em,
      'loja',s.revenda_id::text,'nome',r.nome_conta,
      'ip',host(s.ip),'dispositivo',s.dispositivo,'ultima_atividade',s.ultima_atividade)
      order by s.iniciada_em desc),'[]'::jsonb)
    from app_private.sessoes s join auth.sessions a on a.id=s.id and a.user_id=auth.uid()
    join app_private.usuario_revenda v on v.usuario_id=s.usuario_id and v.revenda_id=s.revenda_id and v.ativo
    join app_private.revendas r on r.id=v.revenda_id and r.ativa
    where s.usuario_id=pessoa and s.revogada_em is null);
end;
$$;
