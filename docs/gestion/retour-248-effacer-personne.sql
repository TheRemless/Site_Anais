-- Retour en arrière de la migration 248 (effacer une personne). Jouer d'abord le retour de la 249 si elle est passée.
-- Le registre (effacements) et la file (fichiers_a_effacer) restent dès qu'ils portent une ligne : sans le registre, une sauvegarde restaurée plus tard ferait revenir des
-- personnes effacées, et sans la file des fichiers resteraient au stockage. Ce qui a été effacé ne revient pas.
-- La politique « effacement : jamais lu » reste tant que la file n'est pas vide : elle seule empêche de relire ces fichiers.
begin;

drop trigger if exists controler_chemin_piece on pieces_jointes;
drop function if exists controler_chemin_piece();
drop function if exists effacer_personne(uuid[], uuid[], uuid[], boolean, text, text[], jsonb);
drop function if exists rejouer_effacements(jsonb, boolean, text);
drop function if exists registre_effacements();
drop function if exists effacements_faits(uuid);
drop function if exists noter_effacement(uuid, text, jsonb);
drop function if exists effacer_personne_interne(uuid, uuid[], uuid[], uuid[], uuid[], text[], jsonb, effacements);
drop function if exists eff_est_lieu(uuid, text, boolean);
drop function if exists eff_balayer(uuid, text, text[], text[], text[], uuid[], timestamptz);
drop function if exists eff_passer(uuid, text, text, text, text, text, uuid[], timestamptz);
drop function if exists eff_chercher(uuid, text, text, uuid[], timestamptz);
drop function if exists eff_extraits(text, text, text, tid[], integer);
drop function if exists eff_colonnes(text, text[], text[]);
drop function if exists eff_montrable(text);
drop function if exists eff_avant(text, text);
drop function if exists carte_gardee();
drop function if exists carte_effacement();
drop function if exists eff_extrait(text, text);
drop function if exists eff_crible(text[], text[]);
drop function if exists eff_mots(text);
drop function if exists eff_fondre(text);
drop function if exists eff_details(jsonb);
drop function if exists eff_liste(text[], text, text);
drop function if exists eff_json(jsonb, text, text, text, text);
drop function if exists eff_texte(text, text, text);
drop function if exists eff_plat(text);
drop function if exists eff_motif_exact(text);
drop function if exists eff_motif_telephone(text);
drop function if exists eff_motif_personne(text, text);
drop function if exists eff_motif_nom(text);
drop function if exists eff_borner(text, text);
drop function if exists eff_motif_lettres(text);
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

do $$
begin
  if exists (select 1 from fichiers_a_effacer) then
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
    drop table fichiers_a_effacer;
  end if;
end
$$;

-- Vide, le registre n'a personne à protéger : il part aussi.
do $$ begin if not exists (select 1 from effacements) then drop table effacements; end if; end $$;

commit;
