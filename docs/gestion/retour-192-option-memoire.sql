-- Retour en arrière de la migration 192 : la mémoire de l'assistant ne dépend plus de l'option. Politiques et déclencheur retirés, les deux
-- greffes enlevées (memoire_pour_assistant et memoire_controler redeviennent celles de la 186 au caractère près). Aucune donnée touchée.
-- À jouer avant retour-162-option-active.sql. Rejouable.
begin;

do $t$
begin
  if to_regclass('public.agent_memoire') is null then return; end if;
  drop policy if exists "option assistant" on agent_memoire;
  drop policy if exists "option assistant" on agent_memoire_journal;
  drop trigger if exists option_assistant_memoire on agent_memoire;
end
$t$;
drop function if exists option_assistant_memoire();

do $do$
declare
  g record;
  def text;
begin
  for g in select * from (values
    ('memoire_pour_assistant(uuid[],uuid[],boolean)', 'and a_permission(e, ''partenaires.lire'')', 'and a_permission(e, ''partenaires.lire'') and option_active(organisation_de(e), ''assistant'')'),
    ('memoire_controler(uuid,uuid,text,uuid)', '  if p_client is not null then place := 20; caracteres := 1200; end if;', '  if auth.uid() is not null and not option_active(organisation_de(p_entite), ''assistant'') then raise exception ''option_inactive:assistant'' using errcode = ''42501''; end if;
  if p_client is not null then place := 20; caracteres := 1200; end if;')
  ) v(fn, ancre, greffe) loop
    continue when to_regprocedure(g.fn) is null;
    def := pg_get_functiondef(to_regprocedure(g.fn));
    continue when position(g.greffe in def) = 0;
    execute replace(def, g.greffe, g.ancre);
  end loop;
end
$do$;

commit;
