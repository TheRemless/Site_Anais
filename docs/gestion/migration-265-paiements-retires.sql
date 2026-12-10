-- Gestion : migration 265 (06.12.2026), le paiement retiré reste dans le dossier, barré, avec son motif (refonte de la fiche, geste D1).
-- À exécuter une seule fois, AVANT de publier la version de l'outil qui s'en sert (ajout seulement). Idempotente.
-- Retour : retour-265-paiements-retires.sql. Contrôle : verif-fiche-argent.mjs.
--
-- Avant : « Supprimer » un paiement l'effaçait, sans motif ni trace dans le dossier. Maintenant le paiement quitte `paiements` (donc plus aucun
-- total, reçu, reste, relevé, statistique ni alerte ne le compte : AUCUN calcul d'argent ne change) et se range dans `paiements_retires`, avec
-- le motif, la date et la personne. Le dossier le montre barré. Le rétablir le remet dans `paiements` sous son identifiant d'origine.
--   * paiement_retirer(id, motif, vu) : une transaction, le dossier verrouillé d'abord. Deux personnes qui retirent le même paiement : la seconde
--     trouve le paiement déjà retiré et n'écrit rien. `vu` (updated_at lu à l'écran) : le paiement a été corrigé entre-temps, rien ne s'écrit ;
--   * paiement_retablir(id) : le contraire. Un paiement revenu entre-temps n'est pas doublé.
-- SECURITY INVOKER : les politiques décident, comme à l'écran (lire : finances.voir ; retirer et rétablir : paiements.ecrire). Aucun droit nouveau.
-- Un dossier supprimé emporte ses paiements retirés (clé étrangère, comme ses paiements) : « supprimer, c'est disparaître de partout » (03.12.2026).
begin;

create table if not exists paiements_retires (
  id uuid primary key default gen_random_uuid(),
  entite_id uuid not null references entites (id) on delete restrict,
  dossier_id uuid not null,
  paiement_id uuid not null,
  date date not null,
  montant numeric(12, 2) not null,
  type text,
  moyen text,
  origine_montant numeric(12, 2),
  origine_devise text,
  note text,
  saisi_le timestamptz,
  saisi_par uuid,
  motif text not null check (length(motif) <= 300),
  retire_le timestamptz not null default now(),
  retire_par uuid default auth.uid(),
  constraint paiements_retires_paiement unique (paiement_id),
  foreign key (dossier_id, entite_id) references dossiers (id, entite_id) on delete cascade
);
create index if not exists paiements_retires_dossier on paiements_retires (dossier_id);

-- Écrit par la base seule : ni la date du retrait ni la personne ne se choisissent depuis le navigateur.
create or replace function paiements_retires_signer() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.retire_le := now();
  new.retire_par := auth.uid();
  return new;
end
$$;
revoke all on function paiements_retires_signer() from public, anon, authenticated;
drop trigger if exists signer on paiements_retires;
create trigger signer before insert on paiements_retires for each row execute function paiements_retires_signer();

-- Seules les fonctions de la fiche écrivent ici (elles posent « gestion.fiche » pour la durée de leur transaction) : un compte qui parle à la table directement ne peut pas
-- fabriquer un paiement retiré ni effacer la trace d'un autre. La suppression en cascade d'un dossier, elle, passe (niveau de déclencheur 2) ; les écritures du propriétaire
-- de la base (effacement d'une personne, sauvegarde) aussi.
create or replace function fiche_garder_ecriture() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
  if current_user in ('authenticated', 'anon') and coalesce(current_setting('gestion.fiche', true), '') <> '1' then
    raise exception 'Écriture réservée aux fonctions de la fiche dossier' using errcode = '42501';
  end if;
  return coalesce(new, old);
end
$$;
revoke all on function fiche_garder_ecriture() from public, anon, authenticated;
drop trigger if exists garder_ecriture on paiements_retires;
create trigger garder_ecriture before insert or update or delete on paiements_retires for each row execute function fiche_garder_ecriture();

alter table paiements_retires enable row level security;
revoke all on paiements_retires from anon, authenticated;
grant select, insert, delete on paiements_retires to authenticated;
drop policy if exists "lire les paiements retirés" on paiements_retires;
create policy "lire les paiements retirés" on paiements_retires for select to authenticated
  using (a_permission(entite_id, 'finances.voir') and exists (select 1 from dossiers d where d.id = paiements_retires.dossier_id));
drop policy if exists "ranger les paiements retirés" on paiements_retires;
create policy "ranger les paiements retirés" on paiements_retires for insert to authenticated
  with check (a_permission(entite_id, 'paiements.ecrire') and exists (select 1 from dossiers d where d.id = paiements_retires.dossier_id));
drop policy if exists "rétablir les paiements retirés" on paiements_retires;
create policy "rétablir les paiements retirés" on paiements_retires for delete to authenticated
  using (a_permission(entite_id, 'paiements.ecrire') and exists (select 1 from dossiers d where d.id = paiements_retires.dossier_id));

-- Retirer un paiement. Rend { ok, retire } ; ou { ok: false, raison } avec « introuvable » (plus lisible : déjà supprimé, ou hors de portée),
-- « change » (corrigé depuis l'affichage), « droit », « motif » ou « banque » (rapproché d'une ligne de banque). Un paiement déjà retiré : { ok: true, deja: true, retire }.
create or replace function paiement_retirer(p_id uuid, p_motif text, p_vu timestamptz default null) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  p paiements;
  r paiements_retires;
  v_dossier uuid;
  v_motif text := btrim(coalesce(p_motif, ''));
begin
  if v_motif = '' or length(v_motif) > 300 then return jsonb_build_object('ok', false, 'raison', 'motif'); end if;
  perform set_config('gestion.fiche', '1', true);
  -- Le dossier d'abord (comme toutes les écritures d'argent d'un dossier), puis le paiement.
  select dossier_id into v_dossier from paiements where id = p_id;
  if v_dossier is null then
    select * into r from paiements_retires where paiement_id = p_id;
    if found then return jsonb_build_object('ok', true, 'deja', true, 'retire', to_jsonb(r)); end if;
    return jsonb_build_object('ok', false, 'raison', 'introuvable');
  end if;
  perform 1 from dossiers where id = v_dossier for update;
  -- Le droit d'abord : sans « paiements.ecrire », la ligne ne se verrouille pas (la politique de modification la cache) et la réponse dirait « introuvable ».
  select * into p from paiements where id = p_id;
  if found and not a_permission(p.entite_id, 'paiements.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  select * into p from paiements where id = p_id for update;
  if not found then
    select * into r from paiements_retires where paiement_id = p_id;
    if found then return jsonb_build_object('ok', true, 'deja', true, 'retire', to_jsonb(r)); end if;
    return jsonb_build_object('ok', false, 'raison', 'introuvable');
  end if;
  if p_vu is not null and p.updated_at is distinct from p_vu then return jsonb_build_object('ok', false, 'raison', 'change', 'paiement', to_jsonb(p)); end if;
  -- Ce que la banque prouve ne se retire pas, comme dans la carte d'argent de l'Assistant (263) : le mouvement se rouvre d'abord dans Banque
  -- (relecture de l'assemblage : le rapprochement aurait visé un paiement disparu).
  if coalesce(banque_rattache('paiement', p.id), 0) > 0 then return jsonb_build_object('ok', false, 'raison', 'banque'); end if;
  insert into paiements_retires (entite_id, dossier_id, paiement_id, date, montant, type, moyen, origine_montant, origine_devise, note, saisi_le, saisi_par, motif)
  values (p.entite_id, p.dossier_id, p.id, p.date, p.montant, p.type, p.moyen, p.origine_montant, p.origine_devise, p.note, p.created_at, p.cree_par, v_motif)
  returning * into r;
  delete from paiements where id = p.id;
  return jsonb_build_object('ok', true, 'retire', to_jsonb(r));
end
$$;
revoke all on function paiement_retirer(uuid, text, timestamptz) from public, anon;
grant execute on function paiement_retirer(uuid, text, timestamptz) to authenticated;

-- Rétablir un paiement retiré : il revient dans `paiements`, même identifiant, même date de saisie. Rend { ok, paiement } ou { ok: false, raison }.
create or replace function paiement_retablir(p_retire uuid) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  r paiements_retires;
  p paiements;
begin
  select * into r from paiements_retires where id = p_retire;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  perform set_config('gestion.fiche', '1', true);
  perform 1 from dossiers where id = r.dossier_id for update;
  -- Le dossier est verrouillé : deux personnes qui rétablissent le même paiement se suivent ; la seconde ne trouve plus la ligne.
  select * into r from paiements_retires where id = p_retire;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if not a_permission(r.entite_id, 'paiements.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  select * into p from paiements where id = r.paiement_id;
  if not found then
    insert into paiements (id, created_at, entite_id, dossier_id, date, montant, type, moyen, origine_montant, origine_devise, note, cree_par)
    values (r.paiement_id, coalesce(r.saisi_le, now()), r.entite_id, r.dossier_id, r.date, r.montant, r.type, r.moyen, r.origine_montant, r.origine_devise, r.note, r.saisi_par)
    returning * into p;
  end if;
  delete from paiements_retires where id = r.id;
  return jsonb_build_object('ok', true, 'paiement', to_jsonb(p));
end
$$;
revoke all on function paiement_retablir(uuid) from public, anon;
grant execute on function paiement_retablir(uuid) to authenticated;

commit;
