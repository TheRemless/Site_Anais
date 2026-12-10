-- Gestion : migration 266 (06.12.2026), « Garder le reste » après une annulation ou un remboursement partiel (refonte de la fiche, geste D2).
-- À exécuter une seule fois, après la 131 et la 265, AVANT de publier la version de l'outil qui s'en sert. Idempotente.
-- Retour : retour-266-garder-le-reste.sql. Contrôle : verif-fiche-argent.mjs.
--
-- Avant : une fois un service annulé, tout ce que le dossier avait reçu au-delà de ce qui reste dû était « à rembourser » (migration 131), même quand
-- la décision était de le garder (frais d'annulation, acompte non remboursable) : l'alerte ne se fermait que par un remboursement.
-- Maintenant : « Garder le reste » note, dans `dossiers_gardes`, le montant gardé et son motif. Le calcul du résumé (recalculer_dossier) retire ce montant
-- de ce qui est à rembourser (ou du trop-perçu) : l'alerte se ferme, SANS écrire de paiement ni toucher au reçu.
--   * Le montant gardé ne dépasse jamais ce qui dépasse encore : si le dossier est remboursé, ou si un service est rétabli, il baisse tout seul (jusqu'à
--     disparaître), et un trop-payé qui arrive plus tard n'est pas absorbé par une décision ancienne. Seul l'excédent au-delà du montant gardé rouvre l'alerte ;
--   * l'argent reste derrière le droit « finances » : la décision vit dans sa propre table (lisible avec finances.voir), pas sur le dossier, que lit qui n'a que
--     « dossiers.lire ». Le résumé (dossiers_resume.garde) porte le montant, comme il porte déjà ce qui est à rembourser ;
--   * reste_garder(dossier, motif, vu) : relit ce qui est à rendre et refuse (« change ») si ce n'est plus le montant que la personne avait sous les yeux ;
--     reste_rouvrir(dossier) : annule la décision, l'alerte revient si de l'argent dépasse encore.
-- SECURITY INVOKER : « paiements.ecrire » est exigé dans la fonction et par les politiques ; seules ces fonctions écrivent dans la table (garde de la 265).
begin;

do $$
begin
  if to_regclass('public.dossiers_resume') is null or not exists (select 1 from information_schema.columns where table_name = 'dossiers_resume' and column_name = 'a_rembourser') then
    raise exception 'migration 266 : jouer d''abord la migration 131';
  end if;
  if to_regprocedure('public.fiche_garder_ecriture()') is null then
    raise exception 'migration 266 : jouer d''abord la migration 265';
  end if;
end $$;

alter table dossiers_resume add column if not exists garde numeric not null default 0;

create table if not exists dossiers_gardes (
  dossier_id uuid primary key,
  entite_id uuid not null references entites (id) on delete restrict,
  montant numeric(12, 2) not null check (montant > 0),
  -- Un texte libre : l'effacement d'une personne (migration 248, carte étendue par la 268) peut le remplacer.
  motif text check (motif is null or length(motif) <= 300),
  garde_le timestamptz not null default now(),
  garde_par uuid default auth.uid(),
  foreign key (dossier_id, entite_id) references dossiers (id, entite_id) on delete cascade
);

-- Qui a décidé, quand : écrit par la base quand une personne décide ; le recalcul de la base (montant ramené à ce qui dépasse) ne change ni l'un ni l'autre.
create or replace function dossiers_gardes_signer() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon') and (tg_op = 'INSERT' or new.montant is distinct from old.montant or new.motif is distinct from old.motif) then
    new.garde_le := now();
    new.garde_par := auth.uid();
  elsif tg_op = 'UPDATE' then
    new.garde_le := old.garde_le;
    new.garde_par := old.garde_par;
  end if;
  return new;
end
$$;
revoke all on function dossiers_gardes_signer() from public, anon, authenticated;
drop trigger if exists signer on dossiers_gardes;
create trigger signer before insert or update on dossiers_gardes for each row execute function dossiers_gardes_signer();
drop trigger if exists garder_ecriture on dossiers_gardes;
create trigger garder_ecriture before insert or update or delete on dossiers_gardes for each row execute function fiche_garder_ecriture();

alter table dossiers_gardes enable row level security;
revoke all on dossiers_gardes from anon, authenticated;
grant select, insert, update, delete on dossiers_gardes to authenticated;
drop policy if exists "lire les montants gardés" on dossiers_gardes;
create policy "lire les montants gardés" on dossiers_gardes for select to authenticated
  using (a_permission(entite_id, 'finances.voir') and exists (select 1 from dossiers d where d.id = dossiers_gardes.dossier_id));
drop policy if exists "garder le reste d'un dossier" on dossiers_gardes;
create policy "garder le reste d'un dossier" on dossiers_gardes for all to authenticated
  using (a_permission(entite_id, 'paiements.ecrire') and exists (select 1 from dossiers d where d.id = dossiers_gardes.dossier_id))
  with check (a_permission(entite_id, 'paiements.ecrire') and exists (select 1 from dossiers d where d.id = dossiers_gardes.dossier_id));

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
  select entite_id, annule into ent, dos_annule from dossiers where id = did for update;
  if ent is null then return; end if;
  select coalesce(max(montant), 0) into garde from dossiers_gardes where dossier_id = did;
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
  -- Ce que la personne a décidé de garder ne se rend pas : il se retire de l'alerte, jamais du reçu. Et il ne dépasse jamais ce qui dépasse encore : un
  -- remboursement, un service rétabli ou un prix qui monte le ramènent (à zéro, la décision disparaît). Écrit sans réveiller ce recalcul.
  if garde > libre then
    perform set_config('gestion.recalcul', '1', true);
    if libre > 0 then update dossiers_gardes set montant = libre where dossier_id = did;
    else delete from dossiers_gardes where dossier_id = did;
    end if;
    perform set_config('gestion.recalcul', '', true);
    garde := libre;
  end if;
  libre := libre - garde;
  insert into dossiers_resume (dossier_id, entite_id, total, devise, recu, sur_place, parts, a_rembourser, trop_percu, garde)
  values (did, ent, t, coalesce(f, v)->>'devise', rc, coalesce(montant_sur_place(coalesce(f, v)), 0), pts,
    case when annulation then libre else 0 end, case when annulation then 0 else libre end, garde)
  on conflict (dossier_id) do update set total = excluded.total, devise = excluded.devise, recu = excluded.recu, sur_place = excluded.sur_place,
    parts = excluded.parts, a_rembourser = excluded.a_rembourser, trop_percu = excluded.trop_percu, garde = excluded.garde;
end
$$;
revoke all on function recalculer_dossier(uuid) from public, anon, authenticated;

-- Le résumé suit la décision (déclencheur de la base : la fonction de l'écran, SECURITY INVOKER, ne peut pas appeler recalculer_dossier).
create or replace function recalculer_dossier_garde() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(current_setting('gestion.recalcul', true), '') = '1' then return null; end if;
  perform recalculer_dossier(coalesce(new.dossier_id, old.dossier_id));
  return null;
end
$$;
revoke all on function recalculer_dossier_garde() from public, anon, authenticated;
drop trigger if exists recalculer_dossier_garde on dossiers_gardes;
create trigger recalculer_dossier_garde after insert or update or delete on dossiers_gardes for each row execute function recalculer_dossier_garde();

-- Garder ce qui est à rembourser. `p_vu` : le montant que la personne avait sous les yeux. Rend { ok, montant, garde } ou { ok: false, raison }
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
  select * into d from dossiers where id = p_dossier;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if not a_permission(d.entite_id, 'paiements.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  perform set_config('gestion.fiche', '1', true);
  -- Deux personnes qui gardent en même temps se suivent (la politique de modification du dossier peut cacher la ligne à un rôle comptable : le verrou est alors
  -- pris par le recalcul du résumé, au moment d'écrire).
  perform 1 from dossiers where id = p_dossier for update;
  select * into s from dossiers_resume where dossier_id = p_dossier;
  -- Ce qui reste à rendre : l'alerte du résumé (a_rembourser), ou le trop-perçu d'un dossier non annulé.
  v_rendre := coalesce(s.a_rembourser, 0) + coalesce(s.trop_percu, 0);
  if v_rendre <= 0 then return jsonb_build_object('ok', false, 'raison', 'rien'); end if;
  if p_vu is null or round(p_vu, 2) <> round(v_rendre, 2) then return jsonb_build_object('ok', false, 'raison', 'change', 'a_rembourser', v_rendre); end if;
  insert into dossiers_gardes (dossier_id, entite_id, montant, motif) values (p_dossier, d.entite_id, round(v_rendre, 2), v_motif)
  on conflict (dossier_id) do update set montant = round(dossiers_gardes.montant + excluded.montant, 2), motif = left(coalesce(dossiers_gardes.motif || ' ; ', '') || excluded.motif, 300);
  return jsonb_build_object('ok', true, 'montant', round(v_rendre, 2), 'garde', (select montant from dossiers_gardes where dossier_id = p_dossier));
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
  select * into d from dossiers where id = p_dossier;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if not a_permission(d.entite_id, 'paiements.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  perform set_config('gestion.fiche', '1', true);
  perform 1 from dossiers where id = p_dossier for update;
  if not exists (select 1 from dossiers_gardes where dossier_id = p_dossier) then return jsonb_build_object('ok', true, 'deja', true); end if;
  delete from dossiers_gardes where dossier_id = p_dossier;
  return jsonb_build_object('ok', true);
end
$$;
revoke all on function reste_rouvrir(uuid) from public, anon;
grant execute on function reste_rouvrir(uuid) to authenticated;

-- Les résumés déjà calculés restent justes (aucun dossier n'a de montant gardé) : rien à recalculer.
commit;
