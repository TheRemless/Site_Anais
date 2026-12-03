-- Retour en arrière de la migration 248 (effacer une personne). Jouer d'abord le retour de la 249 si elle est passée.
-- Le registre (effacements) et la file (fichiers_a_effacer) restent dès qu'ils portent une ligne : sans le registre, une sauvegarde restaurée plus tard ferait revenir des
-- personnes effacées, et sans la file des fichiers resteraient au stockage. Ce qui a été effacé ne revient pas.
-- La politique « effacement : jamais lu » reste tant que la file n'est pas vide : elle seule empêche de relire ces fichiers.
begin;

-- La 249 se sert de la règle d'appartenance, du registre et de la règle de la comptabilité : son retour d'abord. Avec l'abonnement (250 à 253), les retours 253 à 250 avant.
do $$ begin if to_regprocedure('public.conservation_familles()') is not null then raise exception 'retour 248 : jouer d''abord retour-249-conservation-depart.sql'; end if; end $$;

drop trigger if exists noter_dossier_disparu on corbeille;
drop function if exists noter_dossier_disparu();
drop trigger if exists controler_chemin_piece on pieces_jointes;
drop function if exists controler_chemin_piece();
-- Définition de la migration 16 (la règle de la comptabilité n'existe plus, la corbeille se vide comme avant).
create or replace function archiver_dossier() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into corbeille (entite_id, table_name, ligne, liees, supprime_par)
  values (old.entite_id, 'dossiers', to_jsonb(old), jsonb_build_object(
    'paiements', coalesce((select jsonb_agg(to_jsonb(p)) from paiements p where p.dossier_id = old.id), '[]'::jsonb),
    'reservations', coalesce((select jsonb_agg(to_jsonb(r)) from reservations r where r.dossier_id = old.id), '[]'::jsonb),
    'reservations_nets', coalesce((select jsonb_agg(to_jsonb(n)) from reservations_nets n join reservations r on r.id = n.reservation_id where r.dossier_id = old.id), '[]'::jsonb),
    'documents_nets', coalesce((select jsonb_agg(to_jsonb(n)) from documents_nets n join documents d on d.id = n.document_id where d.dossier_id = old.id), '[]'::jsonb),
    'taches', coalesce((select jsonb_agg(to_jsonb(t)) from taches t where t.dossier_id = old.id), '[]'::jsonb)), auth.uid());
  delete from corbeille where supprime_le < now() - interval '90 days';
  return old;
end
$$;
drop index if exists corbeille_dossier;
drop index if exists corbeille_client;
drop index if exists documents_historique_menage;
-- Définition de la migration 22.
create or replace function proteger_client_corbeille() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Seulement les dossiers encore restaurables (90 jours) : une ligne plus ancienne n'est plus une raison de garder le client.
  if exists (select 1 from corbeille where table_name = 'dossiers' and supprime_le > now() - interval '90 days' and ligne->>'client_id' = old.id::text) then
    raise exception 'Ce client a un dossier dans la corbeille : restaurez ce dossier avant de supprimer le client' using errcode = '23503';
  end if;
  return old;
end
$$;
-- Définition de la migration 15.
create or replace function archiver_document() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if old.contenu is not distinct from new.contenu and old.date_emission = new.date_emission and old.envoye_le is not distinct from new.envoye_le then
      return new;
    end if;
    if exists (select 1 from documents_historique h where h.document_id = old.id and h.action = 'update' and h.archive_le > now() - interval '5 minutes') then
      return new;
    end if;
    insert into documents_historique (document_id, entite_id, dossier_id, action, ligne) values (old.id, old.entite_id, old.dossier_id, 'update', to_jsonb(old));
    delete from documents_historique where document_id = old.id and action = 'update'
      and id not in (select h.id from documents_historique h where h.document_id = old.id and h.action = 'update' order by h.archive_le desc, h.id desc limit 30);
    return new;
  end if;
  insert into documents_historique (document_id, entite_id, dossier_id, action, ligne) values (old.id, old.entite_id, old.dossier_id, 'delete', to_jsonb(old));
  delete from documents_historique where action = 'delete' and archive_le < now() - interval '90 days';
  return old;
end
$$;

drop function if exists rejouer_effacements(jsonb, boolean, text);
drop function if exists registre_effacements();
drop function if exists effacements_faits(uuid);
drop function if exists effacer_personne(uuid[], uuid[], uuid[], boolean, text, text[], jsonb, jsonb);
drop function if exists noter_effacement(uuid, text, jsonb, jsonb);
drop function if exists effacer_personne_interne(uuid, uuid[], uuid[], uuid[], uuid[], text[], jsonb, jsonb, effacements);
drop function if exists eff_est_lieu(uuid, text, boolean);
drop function if exists eff_composes(uuid, text, text[], text, text, text);
drop function if exists eff_retirer(uuid, text, text[], text, text, text, text, text, text);
drop function if exists eff_balayer(uuid, text, text, text, uuid[], timestamptz, text[]);
drop function if exists eff_passer(uuid, text, text, text, text, text, uuid[], timestamptz, uuid[], text[]);
drop function if exists eff_chercher(uuid, text, text, text, uuid[], timestamptz);
drop function if exists eff_phrases(uuid, text, text[], text, uuid[], integer);
drop function if exists eff_dossier(text);
drop function if exists eff_cle(text);
drop function if exists eff_colonnes(text, text[], text[]);
drop function if exists eff_montrable(text);
drop function if exists eff_avant(text, text);
drop function if exists carte_gardee();
drop function if exists carte_effacement();
drop function if exists eff_extrait(text, text);
drop function if exists eff_touche(text, text, text);
drop function if exists eff_regle_collee(text[], text[]);
drop function if exists eff_regle_mot(text);
drop function if exists eff_regle_exacte(text[]);
drop function if exists eff_regle_sure(text[], text[]);
drop function if exists eff_crible(text[], text[]);
drop function if exists eff_variantes(text);
drop function if exists eff_est_elle(text, text[], text[], boolean);
drop function if exists eff_mots(text);
drop function if exists eff_fondre(text);
drop function if exists eff_corbeille_reduite(jsonb, text, text);
drop function if exists eff_details(jsonb);
drop function if exists eff_liste(text[], text, text);
drop function if exists eff_json_vide(jsonb, text);
drop function if exists eff_json(jsonb, text, text, text, text);
drop function if exists eff_texte(text, text, text);
drop function if exists eff_plat(text);
drop function if exists eff_motif_exact(text);
drop function if exists eff_telephone_souple(text);
drop function if exists eff_motif_telephone(text);
drop function if exists eff_motif_souple(text);
drop function if exists eff_motif_nom(text);
drop function if exists eff_inverse(text);
drop function if exists eff_borner(text, text, boolean);
drop function if exists eff_motif_lettres(text);
drop function if exists dossiers_argent_ouvert(uuid[]);
drop function if exists corbeille_comptable(jsonb, jsonb);
drop function if exists dossier_comptable(uuid);
drop function if exists journal_comptable(text);
drop function if exists historique_comptable(jsonb);
drop function if exists dossier_disparu(text, timestamptz);
drop table if exists dossiers_disparus;
drop function if exists filtre_organisation(text, text);

-- Définition de la migration 30.
create or replace function demandes_site_figer() returns trigger language plpgsql as $$
begin
  if (to_jsonb(new) - array['statut', 'dossier_id', 'decision', 'traitee_le', 'traitee_par', 'updated_at']) is distinct from (to_jsonb(old) - array['statut', 'dossier_id', 'decision', 'traitee_le', 'traitee_par', 'updated_at']) then
    raise exception 'Une demande du site ne se modifie pas : seul son traitement change.' using errcode = '42501';
  end if;
  if new.statut <> old.statut then
    new.traitee_le := now();
    new.traitee_par := auth.uid();
  end if;
  return new;
end
$$;

-- Rejouable : un premier passage a pu retirer la file ou le registre, et laisser l'autre.
do $$
declare
  pleine boolean := false;
begin
  if to_regclass('public.fichiers_a_effacer') is not null then select exists (select 1 from fichiers_a_effacer) into pleine; end if;
  if pleine then
    raise notice 'Des fichiers attendent d''être effacés : leurs politiques et leurs fonctions restent. Vider la file puis rejouer ce retour.';
  else
    drop policy if exists "effacement : effacer" on storage.objects;
    drop policy if exists "effacement : relire pour effacer" on storage.objects;
    drop policy if exists "effacement : jamais lu" on storage.objects;
    drop function if exists fichiers_vides(jsonb, uuid);
    drop function if exists fichiers_a_vider(uuid);
    drop function if exists peut_vider_fichier(text, text);
    drop function if exists fichier_en_effacement(text, text);
    drop function if exists fichiers_vidables();
    drop function if exists fichiers_caches();
    drop function if exists eff_administre();
    drop table if exists fichiers_a_effacer;
  end if;
end
$$;

-- Vide, le registre n'a personne à protéger : il part aussi.
do $$ begin if to_regclass('public.effacements') is not null then if not exists (select 1 from effacements) then drop table effacements; end if; end if; end $$;

commit;
