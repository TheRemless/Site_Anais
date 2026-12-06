-- Gestion : migration 266 (06.12.2026), « Garder le reste » après une annulation ou un remboursement partiel (refonte de la fiche, geste D2).
-- À exécuter une seule fois, après la 131 et AVANT de publier la version de l'outil qui s'en sert. Idempotente.
-- Retour : retour-266-garder-le-reste.sql. Contrôle : verif-fiche-argent.mjs.
--
-- Avant : une fois un service annulé, tout ce que le dossier avait reçu au-delà de ce qui reste dû était « à rembourser » (migration 131), même quand
-- la décision était de le garder (frais d'annulation, acompte non remboursable) : l'alerte ne se fermait que par un remboursement.
-- Maintenant : « Garder le reste » note, sur le dossier, le montant gardé et son motif. Le calcul du résumé (recalculer_dossier) retire ce montant
-- de ce qui est à rembourser (ou du trop-perçu) : l'alerte se ferme, SANS écrire de paiement ni toucher au reçu. Si le dossier reçoit ensuite plus,
-- seul l'excédent au-delà du montant gardé rouvre l'alerte. Un rembours enregistré après coup ne rouvre rien (le reste ne devient jamais négatif).
--   * reste_garder(dossier, motif, vu) : verrouille le dossier, relit ce qui est à rembourser et refuse (« change ») si ce n'est plus le montant que
--     la personne avait sous les yeux ; deux personnes qui gardent en même temps : la seconde ne change rien (« deja ») ;
--   * reste_rouvrir(dossier) : annule la décision, l'alerte revient si de l'argent dépasse encore.
-- SECURITY INVOKER : « paiements.ecrire » est exigé dans la fonction (la table dossiers ne demande que « dossiers.ecrire »).
begin;

do $$
begin
  if to_regclass('public.dossiers_resume') is null or not exists (select 1 from information_schema.columns where table_name = 'dossiers_resume' and column_name = 'a_rembourser') then
    raise exception 'migration 266 : jouer d''abord la migration 131';
  end if;
end $$;

alter table dossiers add column if not exists reste_garde_montant numeric(12, 2);
alter table dossiers add column if not exists reste_garde_motif text;
alter table dossiers add column if not exists reste_garde_le timestamptz;
alter table dossiers add column if not exists reste_garde_par uuid;
alter table dossiers drop constraint if exists dossiers_reste_garde_coherent;
-- Le motif est un texte libre : l'effacement d'une personne (migration 248) peut le vider ou le remplacer. La fonction reste_garder, elle, exige un motif.
alter table dossiers add constraint dossiers_reste_garde_coherent check (
  (reste_garde_montant is null and reste_garde_motif is null)
  or (reste_garde_montant > 0 and (reste_garde_motif is null or length(reste_garde_motif) <= 300))
);

-- Le calcul de la 131, avec le montant gardé. Le reste est inchangé : chez nous d'abord, puis les services payés sur place par date.
create or replace function recalculer_dossier(did uuid) returns void language plpgsql security definer set search_path = public as $$
declare
  ent uuid;
  dos_annule boolean;
  garde numeric;
  f jsonb;
  v jsonb;
  ve date;
  t numeric;
  rc numeric;
  libre numeric;
  pr numeric;
  vs numeric;
  pts jsonb := '{}'::jsonb;
  annulation boolean;
  x record;
begin
  -- Écritures concurrentes : un seul calcul à la fois par dossier ; les lectures suivantes voient ce que l'autre a validé.
  select entite_id, annule, coalesce(reste_garde_montant, 0) into ent, dos_annule, garde from dossiers where id = did for update;
  if ent is null then return; end if;
  select contenu into f from documents where dossier_id = did and type = 'facture' order by date_emission desc, created_at desc limit 1;
  select contenu, envoye_le into v, ve from documents where dossier_id = did and type = 'devis' order by date_emission desc, created_at desc limit 1;
  update dossiers set devis_envoye_le = ve, a_facture = (f is not null)
  where id = did and (devis_envoye_le is distinct from ve or a_facture is distinct from (f is not null));
  t := coalesce(total_document(coalesce(f, v)), 0);
  rc := (select coalesce(sum(montant), 0) from paiements where dossier_id = did);
  libre := greatest(rc - greatest(t, 0), 0);
  -- Dossier annulé (même si ses services ne le sont pas) : rien n'est imputé, tout ce qui dépasse est à rembourser.
  if not coalesce(dos_annule, false) then
  for x in select r.id, round(r.montant_vente, 2) as prix from reservations r
           where r.dossier_id = did and r.paye_sur_place and r.statut <> 'annule' and coalesce(r.montant_vente, 0) > 0
           order by r.date_service nulls last, r.created_at, r.id loop
    vs := least(x.prix, libre);
    libre := libre - vs;
    pts := pts || jsonb_build_object(x.id::text, jsonb_build_object('verse', vs, 'reste', x.prix - vs));
  end loop;
  end if;
  annulation := coalesce(dos_annule, false) or exists (select 1 from reservations r where r.dossier_id = did and r.statut = 'annule');
  -- Ce que la personne a décidé de garder ne se rend pas : il se retire de l'alerte, jamais du reçu.
  libre := greatest(libre - garde, 0);
  insert into dossiers_resume (dossier_id, entite_id, total, devise, recu, sur_place, parts, a_rembourser, trop_percu)
  values (did, ent, t, coalesce(f, v)->>'devise', rc, coalesce(montant_sur_place(coalesce(f, v)), 0), pts,
    case when annulation then libre else 0 end, case when annulation then 0 else libre end)
  on conflict (dossier_id) do update set total = excluded.total, devise = excluded.devise, recu = excluded.recu, sur_place = excluded.sur_place,
    parts = excluded.parts, a_rembourser = excluded.a_rembourser, trop_percu = excluded.trop_percu;
end
$$;
revoke all on function recalculer_dossier(uuid) from public, anon, authenticated;

-- Le résumé suit la décision (déclencheur de la base : la fonction de l'écran, SECURITY INVOKER, ne peut pas appeler recalculer_dossier).
create or replace function recalculer_dossier_reste() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform recalculer_dossier(new.id);
  return null;
end
$$;
revoke all on function recalculer_dossier_reste() from public, anon, authenticated;
drop trigger if exists recalculer_dossier_reste on dossiers;
create trigger recalculer_dossier_reste after update of reste_garde_montant on dossiers
  for each row when (old.reste_garde_montant is distinct from new.reste_garde_montant) execute function recalculer_dossier_reste();

-- Qui a décidé, quand : écrit par la base. Un navigateur ne peut pas signer à la place d'une autre personne.
create or replace function signer_reste_garde() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.reste_garde_montant is null then
    new.reste_garde_le := null;
    new.reste_garde_par := null;
  elsif tg_op = 'INSERT' or new.reste_garde_montant is distinct from old.reste_garde_montant or new.reste_garde_motif is distinct from old.reste_garde_motif then
    new.reste_garde_le := now();
    new.reste_garde_par := auth.uid();
  else
    new.reste_garde_le := old.reste_garde_le;
    new.reste_garde_par := old.reste_garde_par;
  end if;
  return new;
end
$$;
revoke all on function signer_reste_garde() from public, anon, authenticated;
drop trigger if exists signer_reste_garde on dossiers;
create trigger signer_reste_garde before insert or update of reste_garde_montant, reste_garde_motif, reste_garde_le, reste_garde_par on dossiers
  for each row execute function signer_reste_garde();

-- Garder ce qui est à rembourser. `p_vu` : le montant que la personne avait sous les yeux. Rend { ok, montant } ou { ok: false, raison }
-- (« introuvable », « droit », « motif », « rien » : plus rien à rembourser, « change » : le montant a bougé, avec « a_rembourser »).
create or replace function reste_garder(p_dossier uuid, p_motif text, p_vu numeric) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  d dossiers;
  s dossiers_resume;
  v_motif text := btrim(coalesce(p_motif, ''));
  v_rendre numeric;
begin
  if v_motif = '' or length(v_motif) > 300 then return jsonb_build_object('ok', false, 'raison', 'motif'); end if;
  select * into d from dossiers where id = p_dossier for update;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if not a_permission(d.entite_id, 'paiements.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  select * into s from dossiers_resume where dossier_id = p_dossier;
  -- Ce qui reste à rendre : l'alerte du résumé (a_rembourser), ou le trop-perçu d'un dossier non annulé.
  v_rendre := coalesce(s.a_rembourser, 0) + coalesce(s.trop_percu, 0);
  if v_rendre <= 0 then return jsonb_build_object('ok', false, 'raison', 'rien'); end if;
  if p_vu is null or round(p_vu, 2) <> round(v_rendre, 2) then return jsonb_build_object('ok', false, 'raison', 'change', 'a_rembourser', v_rendre); end if;
  update dossiers set reste_garde_montant = round(coalesce(reste_garde_montant, 0) + v_rendre, 2), reste_garde_motif = case when reste_garde_motif is null then v_motif else left(reste_garde_motif || ' ; ' || v_motif, 300) end where id = p_dossier;
  return jsonb_build_object('ok', true, 'montant', round(v_rendre, 2), 'garde', (select reste_garde_montant from dossiers where id = p_dossier));
end
$$;
revoke all on function reste_garder(uuid, text, numeric) from public, anon;
grant execute on function reste_garder(uuid, text, numeric) to authenticated;

-- Revenir sur la décision : le montant n'est plus gardé, l'alerte revient si de l'argent dépasse encore.
create or replace function reste_rouvrir(p_dossier uuid) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  d dossiers;
begin
  select * into d from dossiers where id = p_dossier for update;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if not a_permission(d.entite_id, 'paiements.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  if d.reste_garde_montant is null then return jsonb_build_object('ok', true, 'deja', true); end if;
  update dossiers set reste_garde_montant = null, reste_garde_motif = null where id = p_dossier;
  return jsonb_build_object('ok', true);
end
$$;
revoke all on function reste_rouvrir(uuid) from public, anon;
grant execute on function reste_rouvrir(uuid) to authenticated;

-- Les résumés déjà calculés restent justes (aucun dossier n'a de montant gardé) : rien à recalculer.
commit;
