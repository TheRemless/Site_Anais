-- Retour en arrière de la migration 250 (après retour-253, retour-252 et retour-251). Le statut redevient celui de la migration 42, sans
-- effet. Une agence en cours de cycle perd ses dates et son historique : les relever avant (abonnements_organisation, abonnements_historique).
-- « impaye » redevient « actif » ; « lecture_seule » redevient « suspendu ».
begin;

do $$ begin if to_regprocedure('public.verrou_abonnement()') is not null or to_regprocedure('public.mon_abonnement()') is not null then raise exception 'Jouer d''abord les retours 253, 252 et 251'; end if; end $$;
set local lock_timeout = '4s';

drop event trigger if exists abonnement_ddl;
drop function if exists abonnement_ddl();
drop function if exists abonnement_raccorder(boolean);

do $do$
declare
  g record;
  def text;
begin
  for g in select * from (values
    ('creer_organisation(text,text,text,text)', 'insert into organisations (nom, fuseau, langue) values (', 'insert into organisations (statut, nom, fuseau, langue) values (''essai'', '),
    ('creer_organisation(text,text,text,text)', '  update profils set organisation_id = org, super_admin = true', '  insert into abonnements_organisation (organisation_id, essai_debut, essai_fin)
  select org, jour_organisation(org), jour_organisation(org) + d.essai_jours from abonnement_defauts() d;
  update profils set organisation_id = org, super_admin = true'),
    ('organisation_neuve(uuid)', 'and statut = ''actif''', 'and statut in (''essai'', ''actif'')'),
    ('export_exclues()', 'array[''abonnements_push''', 'array[''abonnements_historique'', ''abonnements_encaissements'', ''abonnements_push''')
  ) v(fn, ancre, greffe) loop
    continue when to_regprocedure(g.fn) is null;
    def := pg_get_functiondef(to_regprocedure(g.fn));
    continue when position(g.greffe in def) = 0;
    execute replace(def, g.greffe, g.ancre);
  end loop;
end
$do$;

drop trigger if exists organisations_statut_suivre on organisations;
drop trigger if exists organisations_statut_garder on organisations;
drop function if exists abonnement_echeances(boolean);
drop function if exists organisation_retablir(uuid, text);
drop function if exists organisation_transition(uuid, text, text, boolean);
drop function if exists organisations_statut_suivre();
drop function if exists organisations_statut_garder();
drop function if exists abonnement_auteur();
drop function if exists abonnement_prevenir(uuid, text, date, boolean, text);
drop function if exists abonnement_textes(text, text, date);
drop function if exists statut_passage_permis(text, text);
drop function if exists organisation_hors_cycle(uuid);
drop function if exists organisation_ouverte(uuid);
drop function if exists organisation_peut_ecrire(uuid);
drop function if exists abonnement_defauts();
drop table if exists abonnements_historique;
drop table if exists abonnements_organisation;
-- Seule cette clé sort de la contrainte : celles des autres migrations restent.
delete from plateforme_reglages where cle = 'abonnement';
do $cles$
declare
  cles text[] := (select array_agg(m[1]) from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z0-9_]+)''', 'g') m
    where c.conrelid = 'plateforme_reglages'::regclass and c.conname = 'plateforme_reglages_cle_check');
begin
  -- Sans contrainte (base d'un contrôle qui les retire toutes) : rien à étendre. Présente mais illisible : on s'arrête.
  if not exists (select 1 from pg_constraint where conrelid = 'plateforme_reglages'::regclass and conname = 'plateforme_reglages_cle_check') then return; end if;
  if cles is null then raise exception 'contrainte plateforme_reglages_cle_check illisible'; end if;
  if not 'abonnement' = any (cles) then return; end if;
  alter table plateforme_reglages drop constraint plateforme_reglages_cle_check;
  execute format('alter table plateforme_reglages add constraint plateforme_reglages_cle_check check (cle in (%s))',
    (select string_agg(quote_literal(k), ', ' order by r) from unnest(array_remove(cles, 'abonnement')) with ordinality u(k, r)));
end
$cles$;
alter table organisations drop constraint if exists organisations_hors_cycle;
alter table organisations drop column if exists hors_cycle;
alter table organisations drop constraint if exists organisations_statut_check;
update organisations set statut = case statut when 'impaye' then 'actif' else 'suspendu' end where statut in ('impaye', 'lecture_seule');
alter table organisations add constraint organisations_statut_check check (statut in ('essai', 'actif', 'suspendu'));

commit;
