-- Gestion : migration 267 (06.12.2026), annuler plusieurs services en une seule fenêtre et une seule transaction (refonte de la fiche, gestes D3, D4).
-- À exécuter une seule fois, AVANT de publier la version de l'outil qui s'en sert (ajout seulement). Idempotente.
-- Retour : retour-267-annuler-services.sql. Contrôle : verif-fiche-argent.mjs.
--
-- Avant : l'annulation se faisait service par service, chacun par une suite d'appels de l'écran (la facture d'abord, puis la réservation, puis les
-- dates, puis le dossier). Une coupure ou une seconde personne au milieu laissait un dossier à moitié annulé (service annulé mais encore facturé,
-- facture corrigée mais service encore actif). Maintenant tout part en UNE transaction qui relit l'état sous verrou et le compare à ce que la
-- personne avait sous les yeux : au moindre écart, RIEN ne s'écrit et la fonction dit quoi a bougé.
--   * services_annuler : réservations (statut, motif), lignes retirées des documents au choix, dossier annulé quand plus aucun service ne reste,
--     et la trace de l'annulation (dossier_annulations), le tout ou rien ;
--   * annulation_defaire : « Défaire », tant que rien n'est parti : aucun des services, documents ni le dossier n'a été touché depuis, et le client n'a
--     pas été prévenu (annulation_prevenue). Sinon la fonction refuse et l'écran propose « Rétablir » ;
--   * services_retablir (D4) : un service annulé redevient confirmé et ses lignes, gardées dans sa réservation (details.lignes_retirees), reviennent
--     sur la facture à leur place. Les nets restent dans documents_nets (clé : l'identifiant de la ligne) : ils reviennent avec elle ;
--   * annulation_prevenue : le message au client est parti ; l'annulation ne se défait plus d'un geste.
-- Ce que les documents écrivent : le contenu SANS les prix nets (l'écran les sépare comme pour tout document, documents_nets ne bouge pas).
-- SECURITY INVOKER : les politiques de chaque table décident (dossiers.ecrire pour les services et le dossier, documents.ecrire pour les lignes
-- de la facture). Les droits sont aussi vérifiés dans la fonction : une politique qui ne laisse passer aucune ligne ne lève pas d'erreur, elle
-- n'écrit rien, et la transaction aurait noté une annulation qui n'a pas eu lieu.
begin;

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'dossiers' and column_name = 'reste_garde_montant') then
    raise exception 'migration 267 : jouer d''abord la migration 266';
  end if;
end $$;

create table if not exists dossier_annulations (
  id uuid primary key default gen_random_uuid(),
  entite_id uuid not null references entites (id) on delete restrict,
  dossier_id uuid not null,
  motif text not null check (length(motif) <= 300),
  services uuid[] not null default '{}',
  retrait_facture boolean not null default false,
  dossier_annule boolean not null default false,
  -- Ce qu'il faut pour défaire : l'état d'avant (statut et details de chaque réservation, contenu de chaque document, dossier annulé ou non)
  -- et les versions (updated_at) que l'annulation a écrites : si l'une a changé depuis, quelqu'un a travaillé dessus.
  avant jsonb not null default '{}'::jsonb,
  apres jsonb not null default '{}'::jsonb,
  fait_le timestamptz not null default now(),
  fait_par uuid default auth.uid(),
  prevenu_le timestamptz,
  defait_le timestamptz,
  defait_par uuid,
  foreign key (dossier_id, entite_id) references dossiers (id, entite_id) on delete cascade
);
create index if not exists dossier_annulations_dossier on dossier_annulations (dossier_id, fait_le desc);

alter table dossier_annulations enable row level security;
revoke all on dossier_annulations from anon, authenticated;
grant select, insert on dossier_annulations to authenticated;
grant update (prevenu_le, defait_le, defait_par) on dossier_annulations to authenticated;
drop policy if exists "lire les annulations" on dossier_annulations;
create policy "lire les annulations" on dossier_annulations for select to authenticated
  using (a_permission(entite_id, 'dossiers.lire') and exists (select 1 from dossiers d where d.id = dossier_annulations.dossier_id));
drop policy if exists "noter une annulation" on dossier_annulations;
create policy "noter une annulation" on dossier_annulations for insert to authenticated
  with check (a_permission(entite_id, 'dossiers.ecrire') and exists (select 1 from dossiers d where d.id = dossier_annulations.dossier_id));
drop policy if exists "défaire ou signaler une annulation" on dossier_annulations;
create policy "défaire ou signaler une annulation" on dossier_annulations for update to authenticated
  using (a_permission(entite_id, 'dossiers.ecrire') and exists (select 1 from dossiers d where d.id = dossier_annulations.dossier_id))
  with check (a_permission(entite_id, 'dossiers.ecrire'));
-- Aucune suppression : la trace reste tant que le dossier existe (il l'emporte en disparaissant).

-- Qui, quand : écrit par la base. Seuls « prévenu » et « défait » peuvent encore changer, une fois, et jamais pour revenir en arrière.
create or replace function dossier_annulations_signer() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    new.fait_le := now();
    new.fait_par := auth.uid();
    new.prevenu_le := null;
    new.defait_le := null;
    new.defait_par := null;
  else
    new.prevenu_le := case when old.prevenu_le is not null then old.prevenu_le when new.prevenu_le is not null then now() else null end;
    new.defait_le := case when old.defait_le is not null then old.defait_le when new.defait_le is not null then now() else null end;
    new.defait_par := case when old.defait_le is not null then old.defait_par when new.defait_le is not null then auth.uid() else null end;
  end if;
  return new;
end
$$;
revoke all on function dossier_annulations_signer() from public, anon, authenticated;
drop trigger if exists signer on dossier_annulations;
create trigger signer before insert or update on dossier_annulations for each row execute function dossier_annulations_signer();

-- ---- Annuler des services -------------------------------------------------------------------------------------------------------------------------------
-- p_services  : [{ id, vu, lignes }]  vu : updated_at de la réservation lu à l'écran ; lignes : ses lignes retirées de la facture (sans prix net), ou [].
-- p_documents : [{ id, vu, contenu }] la facture (ou le devis) telle qu'elle doit devenir, sans prix net ; [] : les documents ne bougent pas.
-- p_annuler_dossier : le dossier lui-même est marqué annulé (il ne reste plus aucun service actif).
-- Rend { ok: true, annulation, lignes: { reservations, documents, dossiers } } ou { ok: false, raison, ... } :
--   « introuvable », « droit », « motif », « vide » (aucun service), « dossier_annule » (déjà annulé), « change » (une réservation a été modifiée),
--   « deja » (déjà annulée par quelqu'un d'autre : « ids »), « change_document » (le document a été modifié), « dossier_change ».
create or replace function services_annuler(p_dossier uuid, p_services jsonb, p_motif text, p_documents jsonb default '[]'::jsonb, p_annuler_dossier boolean default false) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  d dossiers;
  r reservations;
  doc documents;
  x jsonb;
  v_motif text := btrim(coalesce(p_motif, ''));
  v_id uuid := gen_random_uuid();
  v_ids uuid[] := '{}';
  v_deja uuid[] := '{}';
  v_avant_res jsonb := '[]'::jsonb;
  v_avant_doc jsonb := '[]'::jsonb;
  v_apres_res jsonb := '{}'::jsonb;
  v_apres_doc jsonb := '{}'::jsonb;
  v_lignes jsonb;
  v_ligne_ids jsonb;
  v_res_rows jsonb := '[]'::jsonb;
  v_doc_rows jsonb := '[]'::jsonb;
  a dossier_annulations;
  v_now timestamptz := now();
begin
  if v_motif = '' or length(v_motif) > 300 then return jsonb_build_object('ok', false, 'raison', 'motif'); end if;
  -- Sans service : seulement pour annuler le dossier lui-même (un devis de l'agence qui n'a encore aucune réservation).
  if jsonb_typeof(p_services) is distinct from 'array' or (jsonb_array_length(p_services) = 0 and not coalesce(p_annuler_dossier, false)) then return jsonb_build_object('ok', false, 'raison', 'vide'); end if;
  if jsonb_typeof(coalesce(p_documents, '[]'::jsonb)) is distinct from 'array' then return jsonb_build_object('ok', false, 'raison', 'vide'); end if;
  -- Le dossier d'abord, comme toutes les écritures d'argent : deux annulations ou une annulation et un paiement se suivent.
  select * into d from dossiers where id = p_dossier for update;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if not a_permission(d.entite_id, 'dossiers.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  if jsonb_array_length(coalesce(p_documents, '[]'::jsonb)) > 0 and not a_permission(d.entite_id, 'documents.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  if d.annule then return jsonb_build_object('ok', false, 'raison', 'dossier_annule'); end if;
  -- Les services, dans l'ordre des identifiants (jamais deux verrous dans l'ordre inverse de celui d'une autre personne).
  for x in select e from jsonb_array_elements(p_services) e order by e ->> 'id' loop
    select * into r from reservations where id = (x ->> 'id')::uuid and dossier_id = p_dossier for update;
    if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
    if r.statut = 'annule' then v_deja := v_deja || r.id; continue; end if;
    if x ->> 'vu' is not null and r.updated_at is distinct from (x ->> 'vu')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change', 'id', r.id); end if;
    v_ids := v_ids || r.id;
    v_avant_res := v_avant_res || jsonb_build_array(jsonb_build_object('id', r.id, 'statut', r.statut, 'details', coalesce(r.details, '{}'::jsonb)));
  end loop;
  if cardinality(v_deja) > 0 then return jsonb_build_object('ok', false, 'raison', 'deja', 'ids', to_jsonb(v_deja)); end if;
  -- Les documents dans l'ordre aussi : la version lue à l'écran doit être celle de la base.
  for x in select e from jsonb_array_elements(coalesce(p_documents, '[]'::jsonb)) e order by e ->> 'id' loop
    select * into doc from documents where id = (x ->> 'id')::uuid and dossier_id = p_dossier for update;
    if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
    if x ->> 'vu' is not null and doc.updated_at is distinct from (x ->> 'vu')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change_document', 'id', doc.id); end if;
    if jsonb_typeof(x -> 'contenu') is distinct from 'object' then return jsonb_build_object('ok', false, 'raison', 'vide'); end if;
    v_avant_doc := v_avant_doc || jsonb_build_array(jsonb_build_object('id', doc.id, 'contenu', doc.contenu, 'envoye_le', doc.envoye_le));
    update documents set contenu = x -> 'contenu' where id = doc.id returning * into doc;
    if not found then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    v_apres_doc := v_apres_doc || jsonb_build_object(doc.id::text, doc.updated_at);
    v_doc_rows := v_doc_rows || jsonb_build_array(to_jsonb(doc));
  end loop;
  -- Les réservations : annulées, avec le motif, et les lignes qui ont quitté la facture (pour les remettre, D4).
  for x in select e from jsonb_array_elements(p_services) e order by e ->> 'id' loop
    v_lignes := case when jsonb_typeof(x -> 'lignes') = 'array' then x -> 'lignes' else '[]'::jsonb end;
    update reservations set statut = 'annule',
      details = coalesce(details, '{}'::jsonb) || jsonb_build_object('annulation', v_id, 'annule_motif', v_motif, 'annule_le', v_now)
        || case when p_annuler_dossier then jsonb_build_object('annule_avec_dossier', true) else '{}'::jsonb end
        || case when jsonb_array_length(v_lignes) > 0 then jsonb_build_object('lignes_retirees', v_lignes) else '{}'::jsonb end
    where id = (x ->> 'id')::uuid and dossier_id = p_dossier returning * into r;
    if not found then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    v_apres_res := v_apres_res || jsonb_build_object(r.id::text, r.updated_at);
    v_res_rows := v_res_rows || jsonb_build_array(to_jsonb(r));
  end loop;
  if p_annuler_dossier then
    update dossiers set annule = true where id = p_dossier returning * into d;
  end if;
  insert into dossier_annulations (id, entite_id, dossier_id, motif, services, retrait_facture, dossier_annule, avant, apres)
  values (v_id, d.entite_id, p_dossier, v_motif, v_ids, jsonb_array_length(coalesce(p_documents, '[]'::jsonb)) > 0, p_annuler_dossier,
    jsonb_build_object('reservations', v_avant_res, 'documents', v_avant_doc, 'dossier_annule', false),
    jsonb_build_object('reservations', v_apres_res, 'documents', v_apres_doc, 'dossier_annule', p_annuler_dossier))
  returning * into a;
  return jsonb_build_object('ok', true, 'annulation', to_jsonb(a), 'lignes', jsonb_build_object('reservations', v_res_rows, 'documents', v_doc_rows, 'dossiers', jsonb_build_array((select to_jsonb(z) from dossiers z where z.id = p_dossier))));
end
$$;
revoke all on function services_annuler(uuid, jsonb, text, jsonb, boolean) from public, anon;
grant execute on function services_annuler(uuid, jsonb, text, jsonb, boolean) to authenticated;

-- ---- Défaire l'annulation, tant que rien n'est parti ----------------------------------------------------------------------------------------------------
-- Rend { ok: true, lignes } ou { ok: false, raison } : « introuvable », « droit », « prevenu » (le client a été prévenu), « change » (un service, un
-- document ou le dossier a été touché depuis : « quoi »), « defaite » (déjà défaite : ok: true, deja: true).
create or replace function annulation_defaire(p_annulation uuid) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  a dossier_annulations;
  d dossiers;
  r reservations;
  doc documents;
  x jsonb;
  v_res_rows jsonb := '[]'::jsonb;
  v_doc_rows jsonb := '[]'::jsonb;
  v_dossier uuid;
begin
  select dossier_id into v_dossier from dossier_annulations where id = p_annulation;
  if v_dossier is null then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  select * into d from dossiers where id = v_dossier for update;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  select * into a from dossier_annulations where id = p_annulation for update;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if not a_permission(a.entite_id, 'dossiers.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  if a.defait_le is not null then return jsonb_build_object('ok', true, 'deja', true); end if;
  if a.prevenu_le is not null then return jsonb_build_object('ok', false, 'raison', 'prevenu'); end if;
  if jsonb_array_length(coalesce(a.avant -> 'documents', '[]'::jsonb)) > 0 and not a_permission(a.entite_id, 'documents.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  if d.annule is distinct from coalesce((a.apres ->> 'dossier_annule')::boolean, false) then return jsonb_build_object('ok', false, 'raison', 'change', 'quoi', 'dossier'); end if;
  -- Rien n'a bougé depuis : chaque réservation et chaque document porte encore la version que l'annulation a écrite.
  for x in select e from jsonb_array_elements(a.avant -> 'reservations') e order by e ->> 'id' loop
    select * into r from reservations where id = (x ->> 'id')::uuid for update;
    if not found or r.statut <> 'annule' or r.updated_at is distinct from ((a.apres -> 'reservations') ->> (x ->> 'id'))::timestamptz then
      return jsonb_build_object('ok', false, 'raison', 'change', 'quoi', 'service', 'id', x ->> 'id');
    end if;
  end loop;
  for x in select e from jsonb_array_elements(a.avant -> 'documents') e order by e ->> 'id' loop
    select * into doc from documents where id = (x ->> 'id')::uuid for update;
    if not found or doc.updated_at is distinct from ((a.apres -> 'documents') ->> (x ->> 'id'))::timestamptz then
      return jsonb_build_object('ok', false, 'raison', 'change', 'quoi', 'document', 'id', x ->> 'id');
    end if;
  end loop;
  for x in select e from jsonb_array_elements(a.avant -> 'reservations') e order by e ->> 'id' loop
    update reservations set statut = x ->> 'statut', details = x -> 'details' where id = (x ->> 'id')::uuid returning * into r;
    if not found then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    v_res_rows := v_res_rows || jsonb_build_array(to_jsonb(r));
  end loop;
  for x in select e from jsonb_array_elements(a.avant -> 'documents') e order by e ->> 'id' loop
    update documents set contenu = x -> 'contenu' where id = (x ->> 'id')::uuid returning * into doc;
    if not found then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    v_doc_rows := v_doc_rows || jsonb_build_array(to_jsonb(doc));
  end loop;
  if a.dossier_annule then update dossiers set annule = false where id = a.dossier_id; end if;
  -- Ce que « Garder le reste » (migration 266) avait décidé après l'annulation n'a plus de raison d'être : l'alerte revient si de l'argent dépasse encore.
  update dossiers set reste_garde_montant = null, reste_garde_motif = null where id = a.dossier_id and reste_garde_montant is not null;
  update dossier_annulations set defait_le = now() where id = p_annulation;
  return jsonb_build_object('ok', true, 'lignes', jsonb_build_object('reservations', v_res_rows, 'documents', v_doc_rows, 'dossiers', jsonb_build_array((select to_jsonb(z) from dossiers z where z.id = a.dossier_id))));
end
$$;
revoke all on function annulation_defaire(uuid) from public, anon;
grant execute on function annulation_defaire(uuid) to authenticated;

-- Le client a été prévenu : l'annulation ne se défait plus d'un geste (« Rétablir » reste possible, vouchers à renvoyer).
create or replace function annulation_prevenue(p_annulation uuid) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  a dossier_annulations;
begin
  select * into a from dossier_annulations where id = p_annulation;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if not a_permission(a.entite_id, 'dossiers.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  update dossier_annulations set prevenu_le = coalesce(prevenu_le, now()) where id = p_annulation returning * into a;
  return jsonb_build_object('ok', true, 'annulation', to_jsonb(a));
end
$$;
revoke all on function annulation_prevenue(uuid) from public, anon;
grant execute on function annulation_prevenue(uuid) to authenticated;

-- ---- Rétablir des services annulés (D4) -------------------------------------------------------------------------------------------------------------------
-- p_services : [{ id, vu }] ; p_documents : [{ id, vu, contenu }] les lignes remises (sans prix net), ou [] ; p_reactiver_dossier : le dossier annulé reprend.
-- Un service rétabli redevient « confirmé » (une réservation saisie est confirmée) et perd ses marques d'annulation (motif, lot, lignes gardées).
-- Rend { ok: true, lignes } ou { ok: false, raison } : « introuvable », « droit », « vide », « change », « pas_annule » (déjà rétabli), « change_document ».
create or replace function services_retablir(p_dossier uuid, p_services jsonb, p_documents jsonb default '[]'::jsonb, p_reactiver_dossier boolean default false) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  d dossiers;
  r reservations;
  doc documents;
  x jsonb;
  v_res_rows jsonb := '[]'::jsonb;
  v_doc_rows jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_services) is distinct from 'array' or jsonb_array_length(p_services) = 0 then
    if not coalesce(p_reactiver_dossier, false) then return jsonb_build_object('ok', false, 'raison', 'vide'); end if;
  end if;
  select * into d from dossiers where id = p_dossier for update;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if not a_permission(d.entite_id, 'dossiers.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  if jsonb_array_length(coalesce(p_documents, '[]'::jsonb)) > 0 and not a_permission(d.entite_id, 'documents.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  for x in select e from jsonb_array_elements(coalesce(p_services, '[]'::jsonb)) e order by e ->> 'id' loop
    select * into r from reservations where id = (x ->> 'id')::uuid and dossier_id = p_dossier for update;
    if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
    if r.statut <> 'annule' then return jsonb_build_object('ok', false, 'raison', 'pas_annule', 'id', r.id); end if;
    if x ->> 'vu' is not null and r.updated_at is distinct from (x ->> 'vu')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change', 'id', r.id); end if;
  end loop;
  for x in select e from jsonb_array_elements(coalesce(p_documents, '[]'::jsonb)) e order by e ->> 'id' loop
    select * into doc from documents where id = (x ->> 'id')::uuid and dossier_id = p_dossier for update;
    if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
    if x ->> 'vu' is not null and doc.updated_at is distinct from (x ->> 'vu')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change_document', 'id', doc.id); end if;
    if jsonb_typeof(x -> 'contenu') is distinct from 'object' then return jsonb_build_object('ok', false, 'raison', 'vide'); end if;
    update documents set contenu = x -> 'contenu' where id = doc.id returning * into doc;
    if not found then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    v_doc_rows := v_doc_rows || jsonb_build_array(to_jsonb(doc));
  end loop;
  for x in select e from jsonb_array_elements(coalesce(p_services, '[]'::jsonb)) e order by e ->> 'id' loop
    update reservations set statut = 'confirme', details = coalesce(details, '{}'::jsonb) - 'annulation' - 'annule_motif' - 'annule_le' - 'annule_avec_dossier' - 'lignes_retirees'
    where id = (x ->> 'id')::uuid and dossier_id = p_dossier returning * into r;
    if not found then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    v_res_rows := v_res_rows || jsonb_build_array(to_jsonb(r));
  end loop;
  if p_reactiver_dossier and d.annule then update dossiers set annule = false where id = p_dossier; end if;
  -- Des services rétablis changent ce qui est dû : la décision « Garder le reste » (migration 266) est reprise, l'alerte revient si de l'argent dépasse encore.
  update dossiers set reste_garde_montant = null, reste_garde_motif = null where id = p_dossier and reste_garde_montant is not null;
  return jsonb_build_object('ok', true, 'lignes', jsonb_build_object('reservations', v_res_rows, 'documents', v_doc_rows, 'dossiers', jsonb_build_array((select to_jsonb(z) from dossiers z where z.id = p_dossier))));
end
$$;
revoke all on function services_retablir(uuid, jsonb, jsonb, boolean) from public, anon;
grant execute on function services_retablir(uuid, jsonb, jsonb, boolean) to authenticated;

commit;
