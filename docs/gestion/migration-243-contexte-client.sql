-- Migration 243 (lot V0, 02.12.2026) : le pays d'un client neuf, et l'organisation qui garde l'application d'origine.
--
-- 1. Constat V-15 de l'audit du 02.12.2026 : le pays de la demande d'essai n'arrivait pas chez le client créé. Seul l'administrateur d'une
--    organisation écrit ses colonnes pays, indicatif, locale et devise (politique « régler son organisation », migration 42) : l'éditeur qui
--    crée le client ne le peut pas. regler_contexte_client le fait une fois, à la création : éditeur seul, client neuf seul (la règle
--    d'installer_entreprise, migration 45), et jamais par-dessus une valeur déjà là.
-- 2. Constat M-17 : une application installée chez un autre client portait le nom et l'icône de la première agence. L'écran prend maintenant
--    un nom et une icône neutres, sauf pour l'organisation nommée ici, la plus ancienne de la base : ses applications installées ne changent
--    ni de nom ni d'icône. Clé « application » de plateforme_reglages, { "origine": <id de l'organisation> }, lue par les comptes connectés.
--    Pour mettre aussi cette organisation au nom du produit, la ligne reste et son origine se vide (effacée, elle reviendrait au rejeu) :
--      update plateforme_reglages set valeur = '{"origine": null}'::jsonb where cle = 'application';
--    À jouer juste avant l'écran du lot V0 : sans elle, un appareil de cette organisation déconnecté ou neuf reçoit l'application neutre.
--
-- Aucune organisation existante n'est modifiée. Rejouable sans effet. Retour : retour-243-contexte-client.sql. Contrôle : verif-contexte-client.mjs.
begin;

do $$
begin
  if to_regprocedure('public.organisation_neuve(uuid)') is null or to_regclass('public.plateforme_reglages') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'organisations' and column_name = 'locale') then
    raise exception 'La migration 243 demande la 45 (organisation_neuve), la 157 (organisations.locale) et la 162 (plateforme_reglages)';
  end if;
end
$$;

create or replace function regler_contexte_client(p_organisation uuid, p_pays text, p_indicatif text, p_locale text, p_devise text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  perform 1 from organisations where id = p_organisation for update;
  if not found then raise exception 'Organisation inconnue' using errcode = '22023'; end if;
  if not organisation_neuve(p_organisation) then
    raise exception 'Client déjà en service ou suspendu : son administrateur règle la suite' using errcode = '42501';
  end if;
  -- Les formats sont ceux des contraintes de la migration 157. Une valeur déjà réglée n'est jamais remplacée.
  update organisations set
    pays = coalesce(pays, nullif(btrim(p_pays), '')),
    indicatif = coalesce(indicatif, nullif(btrim(p_indicatif), '')),
    locale = coalesce(locale, nullif(btrim(p_locale), '')),
    devise = coalesce(devise, nullif(btrim(p_devise), ''))
  where id = p_organisation;
  insert into journal (entite_id, organisation_id, user_id, table_name, action, cible, libelle, details)
  select null, o.id, auth.uid(), 'organisations', 'update', o.id::text, o.nom, jsonb_build_object('pays', o.pays, 'indicatif', o.indicatif, 'locale', o.locale, 'devise', o.devise)
  from organisations o where o.id = p_organisation;
end
$$;
revoke all on function regler_contexte_client(uuid, text, text, text, text) from public, anon;
grant execute on function regler_contexte_client(uuid, text, text, text, text) to authenticated;

-- Les clés permises : celles de la contrainte en place, plus la nôtre. Plusieurs migrations en file ajoutent chacune une clé : jamais de liste
-- complète en dur, sinon la dernière jouée efface les autres et échoue sur leurs lignes. Le retour ne retire que « application ».
do $$
declare
  cles text[];
begin
  select array(select m[1] from regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') with ordinality as x(m, rang) order by rang) into cles
  from pg_constraint c where c.conrelid = 'plateforme_reglages'::regclass and c.conname = 'plateforme_reglages_cle_check';
  if cles is null or cardinality(cles) = 0 then raise exception 'migration 243 : contrainte plateforme_reglages_cle_check introuvable ou illisible'; end if;
  if not 'application' = any (cles) then
    alter table plateforme_reglages drop constraint plateforme_reglages_cle_check;
    execute format('alter table plateforme_reglages add constraint plateforme_reglages_cle_check check (cle in (%s))',
      (select string_agg(quote_literal(k), ', ' order by rang) from unnest(cles || 'application'::text) with ordinality as u(k, rang)));
  end if;
end
$$;
insert into plateforme_reglages (cle, valeur)
select 'application', jsonb_build_object('origine', o.id) from organisations o order by o.created_at, o.id limit 1
on conflict (cle) do nothing;

commit;
