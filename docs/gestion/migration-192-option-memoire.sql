-- Gestion : migration 192, la mémoire de l'assistant (migration 186) derrière l'option « assistant » (lot L8, relecture R390-04).
-- Sortie de la 162 : numérotée après la 186, elle s'applique dans l'ordre des numéros (base neuve, Gestion-Test par base-recette.sh) comme
-- en production, sans rejeu. 190 et 191 sont réservés par le plan (L32, facturation) : premier numéro libre, 192.
-- Ne modifie pas la 186 (gelée) : politiques ajoutées, déclencheur ajouté, deux fonctions greffées à un point d'ancrage (même méthode que
-- la 162 : la définition en place reçoit une condition, rien d'autre ne change ; une ancre perdue arrête la migration).
--   * lecture : politiques restrictives sur agent_memoire et agent_memoire_journal ; memoire_pour_assistant ne lit que les entreprises
--     d'une organisation qui a l'option ;
--   * écriture : memoire_controler (appelée par memoire_retenir, memoire_ajouter, memoire_modifier) refuse en tête sans l'option, avant la
--     recherche de doublon et le décompte de place, qui disaient sinon l'existence d'un souvenir masqué (R390-03) ; le déclencheur
--     option_assistant_memoire ferme toute autre écriture d'un compte connecté. La suppression reste ouverte : la cascade d'un client ou
--     d'une entreprise ne doit jamais être bloquée, et retirer sa propre donnée n'ouvre rien.
-- Rejouable. Retour : retour-192-option-memoire.sql (à jouer avant retour-162).
begin;

do $g$
begin
  if to_regprocedure('option_active(uuid,text)') is null then raise exception 'La migration 162 doit passer avant la 192'; end if;
end
$g$;
-- Sans la 186 (base qui la joue à part, comme verif-memoire-assistant), rien à verrouiller : la 192 se rejoue après elle.

do $$
declare
  t text;
begin
  if to_regclass('public.agent_memoire') is null then return; end if;
  foreach t in array array['agent_memoire', 'agent_memoire_journal'] loop
    execute format('drop policy if exists %I on %I', 'option assistant', t);
    execute format('create policy %I on %I as restrictive for all to authenticated using ((select option_active(mon_organisation(), %L))) with check ((select option_active(mon_organisation(), %L)))', 'option assistant', t, 'assistant', 'assistant');
  end loop;
end
$$;

create or replace function option_assistant_memoire() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and not option_active(organisation_de(new.entite_id), 'assistant') then
    raise exception 'option_inactive:assistant' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function option_assistant_memoire() from public, anon, authenticated;
do $t$
begin
  if to_regclass('public.agent_memoire') is null then return; end if;
  drop trigger if exists option_assistant_memoire on agent_memoire;
  create trigger option_assistant_memoire before insert or update on agent_memoire for each row execute function option_assistant_memoire();
end
$t$;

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
    continue when position(g.greffe in def) > 0;
    if position(g.ancre in def) = 0 then raise exception 'option mémoire : ancre introuvable dans %', g.fn; end if;
    execute replace(def, g.ancre, g.greffe);
  end loop;
end
$do$;

commit;
