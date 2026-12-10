-- Gestion : migration 267 (06.12.2026), annuler plusieurs services en une seule fenêtre et une seule transaction (refonte de la fiche, gestes D3, D4).
-- À exécuter une seule fois, après la 265 et la 266, AVANT de publier la version de l'outil qui s'en sert (ajout seulement). Idempotente.
-- Retour : retour-267-annuler-services.sql. Contrôle : verif-fiche-argent.mjs.
--
-- Avant : l'annulation se faisait service par service, chacun par une suite d'appels de l'écran (la facture d'abord, puis la réservation, puis les
-- dates, puis le dossier). Une coupure ou une seconde personne au milieu laissait un dossier à moitié annulé (service annulé mais encore facturé,
-- facture corrigée mais service encore actif). Maintenant tout part en UNE transaction qui relit l'état sous verrou et le compare à ce que la
-- personne avait sous les yeux : au moindre écart, RIEN ne s'écrit et la fonction dit quoi a bougé (toute écriture déjà faite est défaite : un refus ne laisse
-- jamais une facture réécrite derrière lui).
--   * services_annuler : réservations (statut, motif), lignes retirées des documents au choix, dossier annulé quand plus aucun service ne reste (décidé ICI, sous
--     verrou : deux personnes qui annulent chacune un service ne laissent pas un dossier sans service mais ouvert), et la trace de l'annulation ;
--   * annulation_defaire : « Défaire », tant que rien n'est parti : aucun des services, documents ni le dossier n'a été touché depuis, aucun paiement non plus, et le client
--     n'a pas été prévenu (annulation_prevenue). Sinon la fonction refuse et l'écran propose « Rétablir » ;
--   * services_retablir (D4) : un service annulé redevient confirmé et ses lignes, gardées dans sa réservation (details.lignes_retirees, par document), reviennent
--     sur la facture à leur place. Les nets restent dans documents_nets (clé : l'identifiant de la ligne) : ils reviennent avec elle ;
--   * annulation_prevenue : le message au client est parti ; l'annulation ne se défait plus d'un geste.
-- Ce que les documents écrivent : le contenu SANS les prix nets (l'écran les sépare comme pour tout document, documents_nets ne bouge pas).
-- Le contenu des documents d'avant (pour défaire) est dans `dossier_annulations_documents`, lisible avec « finances.voir » seulement : la trace d'une annulation, elle, se lit
-- avec « dossiers.lire » (motif, services, qui, quand) et ne porte aucun prix.
-- SECURITY INVOKER : les politiques de chaque table décident (dossiers.ecrire pour les services et le dossier, documents.ecrire pour les lignes de la facture). Les droits sont aussi
-- vérifiés dans la fonction : une politique qui ne laisse passer aucune ligne ne lève pas d'erreur, elle n'écrit rien. Seules ces fonctions écrivent dans les tables de la trace (garde de la 265).
begin;

do $$
begin
  if to_regprocedure('public.fiche_garder_ecriture()') is null then
    raise exception 'migration 267 : jouer d''abord la migration 265';
  end if;
  if to_regclass('public.dossiers_gardes') is null then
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
  -- Ce qu'il faut pour défaire : l'état d'avant des réservations (statut et details) et le dossier, et les versions (updated_at) que l'annulation a écrites :
  -- si l'une a changé depuis, quelqu'un a travaillé dessus. Le contenu des documents d'avant est à part, derrière « finances.voir ».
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

create table if not exists dossier_annulations_documents (
  annulation_id uuid not null references dossier_annulations (id) on delete cascade,
  document_id uuid not null,
  entite_id uuid not null references entites (id) on delete restrict,
  dossier_id uuid not null,
  contenu jsonb not null,
  envoye_le date,
  primary key (annulation_id, document_id),
  foreign key (dossier_id, entite_id) references dossiers (id, entite_id) on delete cascade
);

alter table dossier_annulations enable row level security;
alter table dossier_annulations_documents enable row level security;
revoke all on dossier_annulations, dossier_annulations_documents from anon, authenticated;
grant select, insert, update on dossier_annulations to authenticated;
grant select, insert, delete on dossier_annulations_documents to authenticated;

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
drop policy if exists "lire les documents d'avant" on dossier_annulations_documents;
create policy "lire les documents d'avant" on dossier_annulations_documents for select to authenticated
  using (a_permission(entite_id, 'finances.voir') and exists (select 1 from dossiers d where d.id = dossier_annulations_documents.dossier_id));
drop policy if exists "garder les documents d'avant" on dossier_annulations_documents;
create policy "garder les documents d'avant" on dossier_annulations_documents for insert to authenticated
  with check (a_permission(entite_id, 'documents.ecrire') and exists (select 1 from dossiers d where d.id = dossier_annulations_documents.dossier_id));
drop policy if exists "oublier les documents d'avant" on dossier_annulations_documents;
create policy "oublier les documents d'avant" on dossier_annulations_documents for delete to authenticated
  using (a_permission(entite_id, 'documents.ecrire') and exists (select 1 from dossiers d where d.id = dossier_annulations_documents.dossier_id));

drop trigger if exists garder_ecriture on dossier_annulations;
create trigger garder_ecriture before insert or update or delete on dossier_annulations for each row execute function fiche_garder_ecriture();
drop trigger if exists garder_ecriture on dossier_annulations_documents;
create trigger garder_ecriture before insert or update or delete on dossier_annulations_documents for each row execute function fiche_garder_ecriture();

-- Qui, quand : écrit par la base. Pour un compte, seuls « prévenu » et « défait » peuvent encore changer, une fois, et jamais pour revenir en arrière ; le reste de la trace ne se réécrit pas.
create or replace function dossier_annulations_signer() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    new.fait_le := now();
    new.fait_par := auth.uid();
    new.prevenu_le := null;
    new.defait_le := null;
    new.defait_par := null;
  elsif current_user in ('authenticated', 'anon') then
    new.id := old.id;
    new.entite_id := old.entite_id;
    new.dossier_id := old.dossier_id;
    new.motif := old.motif;
    new.services := old.services;
    new.retrait_facture := old.retrait_facture;
    new.dossier_annule := old.dossier_annule;
    new.avant := old.avant;
    new.apres := old.apres;
    new.fait_le := old.fait_le;
    new.fait_par := old.fait_par;
    new.prevenu_le := case when old.prevenu_le is not null then old.prevenu_le when new.prevenu_le is not null then now() else null end;
    new.defait_le := case when old.defait_le is not null then old.defait_le when new.defait_le is not null then now() else null end;
    new.defait_par := case when old.defait_le is not null then old.defait_par when new.defait_le is not null then auth.uid() else null end;
  end if;  -- (l'effacement d'une personne, qui écrit en propriétaire de la base, vide le contenu et ferme le « Défaire » : il n'est pas bridé)
  return new;
end
$$;
revoke all on function dossier_annulations_signer() from public, anon, authenticated;
drop trigger if exists signer on dossier_annulations;
create trigger signer before insert or update on dossier_annulations for each row execute function dossier_annulations_signer();

-- ---- Annuler des services -------------------------------------------------------------------------------------------------------------------------------
-- p_services  : [{ id, vu, lignes }]  vu : updated_at de la réservation lu à l'écran ; lignes : ses lignes retirées de la facture ({ <document>: [ligne…] }), ou {}.
-- p_documents : [{ id, vu, contenu }] la facture (ou le devis) telle qu'elle doit devenir, sans prix net ; [] : les documents ne bougent pas.
-- p_annuler_dossier : seulement pour un dossier sans aucun service actif (un devis de l'agence encore sans réservation) ; sinon la fonction décide.
-- Rend { ok: true, annulation, lignes: { reservations, documents, dossiers } } ou { ok: false, raison, ... } :
--   « introuvable », « droit », « motif », « vide » (aucun service), « dossier_annule » (déjà annulé), « change » (une réservation a été modifiée),
--   « deja » (déjà annulée par quelqu'un d'autre : « ids »), « change_document » (un document a été modifié), « dossier_change » (il reste des services actifs).
-- L'empreinte de l'argent du dossier (paiements : identifiant, montant, date, type) : un texte opaque, à qui peut écrire le dossier, null sinon.
-- Gardée dans la trace d'une annulation, comparée avant « Défaire » : un paiement effacé sans trace depuis (carte d'argent de l'Assistant, 263)
-- se voit aussi, ce que dossier_argent_bouge_depuis ne peut pas voir (relecture de l'assemblage).
create or replace function dossier_argent_empreinte(p_dossier uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_entite uuid;
begin
  select entite_id into v_entite from dossiers where id = p_dossier;
  if v_entite is null or not a_permission(v_entite, 'dossiers.ecrire') then return null; end if;
  return md5(coalesce((select string_agg(p.id::text || ':' || p.montant::text || ':' || p.date::text || ':' || coalesce(p.type, ''), ',' order by p.id) from paiements p where p.dossier_id = p_dossier), ''));
end
$$;
revoke all on function dossier_argent_empreinte(uuid) from public, anon;
grant execute on function dossier_argent_empreinte(uuid) to authenticated;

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
  v_res_rows jsonb := '[]'::jsonb;
  v_doc_rows jsonb := '[]'::jsonb;
  v_restent integer;
  v_total integer;
  v_annule boolean;
  a dossier_annulations;
begin
  if v_motif = '' or length(v_motif) > 300 then return jsonb_build_object('ok', false, 'raison', 'motif'); end if;
  -- Sans service : seulement pour annuler le dossier lui-même.
  if jsonb_typeof(p_services) is distinct from 'array' or (jsonb_array_length(p_services) = 0 and not coalesce(p_annuler_dossier, false)) then return jsonb_build_object('ok', false, 'raison', 'vide'); end if;
  if jsonb_typeof(coalesce(p_documents, '[]'::jsonb)) is distinct from 'array' then return jsonb_build_object('ok', false, 'raison', 'vide'); end if;
  perform set_config('gestion.fiche', '1', true);
  begin
    -- Le dossier d'abord, comme toutes les écritures d'argent : deux annulations ou une annulation et un paiement se suivent.
    select * into d from dossiers where id = p_dossier for update;
    if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
    if not a_permission(d.entite_id, 'dossiers.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    if jsonb_array_length(coalesce(p_documents, '[]'::jsonb)) > 0 and not a_permission(d.entite_id, 'documents.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    if d.annule then return jsonb_build_object('ok', false, 'raison', 'dossier_annule'); end if;
    -- ---- 1. Tout lire et contrôler, sans rien écrire ----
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
    -- TOUS les documents sont contrôlés avant d'en écrire un : la version lue à l'écran doit être celle de la base.
    for x in select e from jsonb_array_elements(coalesce(p_documents, '[]'::jsonb)) e order by e ->> 'id' loop
      select * into doc from documents where id = (x ->> 'id')::uuid and dossier_id = p_dossier for update;
      if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
      if x ->> 'vu' is not null and doc.updated_at is distinct from (x ->> 'vu')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change_document', 'id', doc.id); end if;
      if jsonb_typeof(x -> 'contenu') is distinct from 'object' then return jsonb_build_object('ok', false, 'raison', 'vide'); end if;
      v_avant_doc := v_avant_doc || jsonb_build_array(jsonb_build_object('id', doc.id, 'contenu', doc.contenu, 'envoye_le', doc.envoye_le));
    end loop;
    -- Le dossier est annulé quand plus aucun service ne reste actif : décidé ici, sous le verrou du dossier, jamais d'après ce que l'écran croyait.
    select count(*) filter (where statut <> 'annule' and id <> all (v_ids)), count(*) into v_restent, v_total from reservations where dossier_id = p_dossier;
    if coalesce(p_annuler_dossier, false) and v_restent > 0 then return jsonb_build_object('ok', false, 'raison', 'dossier_change'); end if;
    v_annule := v_restent = 0 and (v_total > 0 or coalesce(p_annuler_dossier, false));
    -- ---- 2. Écrire : un refus d'ici défait tout ce qui précède (sous-transaction) ----
    for x in select e from jsonb_array_elements(coalesce(p_documents, '[]'::jsonb)) e order by e ->> 'id' loop
      update documents set contenu = x -> 'contenu' where id = (x ->> 'id')::uuid and dossier_id = p_dossier returning * into doc;
      if not found then raise exception 'fiche_refus:droit' using errcode = 'P0001'; end if;
      v_apres_doc := v_apres_doc || jsonb_build_object(doc.id::text, doc.updated_at);
      v_doc_rows := v_doc_rows || jsonb_build_array(to_jsonb(doc));
    end loop;
    for x in select e from jsonb_array_elements(p_services) e order by e ->> 'id' loop
      v_lignes := case when jsonb_typeof(x -> 'lignes') = 'object' then x -> 'lignes' else '{}'::jsonb end;
      update reservations set statut = 'annule',
        details = coalesce(details, '{}'::jsonb) || jsonb_build_object('annulation', v_id, 'annule_motif', v_motif, 'annule_le', now())
          || case when v_annule then jsonb_build_object('annule_avec_dossier', true) else '{}'::jsonb end
          || case when v_lignes <> '{}'::jsonb then jsonb_build_object('lignes_retirees', v_lignes) else '{}'::jsonb end
      where id = (x ->> 'id')::uuid and dossier_id = p_dossier returning * into r;
      if not found then raise exception 'fiche_refus:droit' using errcode = 'P0001'; end if;
      v_apres_res := v_apres_res || jsonb_build_object(r.id::text, r.updated_at);
      v_res_rows := v_res_rows || jsonb_build_array(to_jsonb(r));
    end loop;
    if v_annule then
      update dossiers set annule = true where id = p_dossier;
      if not found then raise exception 'fiche_refus:droit' using errcode = 'P0001'; end if;
    end if;
    insert into dossier_annulations (id, entite_id, dossier_id, motif, services, retrait_facture, dossier_annule, avant, apres)
    values (v_id, d.entite_id, p_dossier, v_motif, v_ids, jsonb_array_length(coalesce(p_documents, '[]'::jsonb)) > 0, v_annule,
      jsonb_build_object('reservations', v_avant_res, 'dossier_annule', false),
      jsonb_build_object('reservations', v_apres_res, 'documents', v_apres_doc, 'dossier_annule', v_annule, 'argent', dossier_argent_empreinte(p_dossier)))
    returning * into a;
    for x in select e from jsonb_array_elements(v_avant_doc) e loop
      insert into dossier_annulations_documents (annulation_id, document_id, entite_id, dossier_id, contenu, envoye_le)
      values (v_id, (x ->> 'id')::uuid, d.entite_id, p_dossier, x -> 'contenu', (x ->> 'envoye_le')::date);
    end loop;
    return jsonb_build_object('ok', true, 'annulation', to_jsonb(a), 'lignes', jsonb_build_object('reservations', v_res_rows, 'documents', v_doc_rows, 'dossiers', jsonb_build_array((select to_jsonb(z) from dossiers z where z.id = p_dossier))));
  exception when others then
    if sqlerrm like 'fiche_refus:%' then return jsonb_build_object('ok', false, 'raison', substr(sqlerrm, 13)); end if;
    raise;
  end;
end
$$;
revoke all on function services_annuler(uuid, jsonb, text, jsonb, boolean) from public, anon;
grant execute on function services_annuler(uuid, jsonb, text, jsonb, boolean) to authenticated;

-- ---- Défaire l'annulation, tant que rien n'est parti ----------------------------------------------------------------------------------------------------
-- Rend { ok: true, lignes } ou { ok: false, raison } : « introuvable », « droit », « prevenu » (le client a été prévenu), « change » (un service, un
-- document, le dossier ou un paiement a été touché depuis : « quoi »), « defaite » (déjà défaite : ok: true, deja: true).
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
  v_avant_docs integer;
begin
  select dossier_id into v_dossier from dossier_annulations where id = p_annulation;
  if v_dossier is null then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  perform set_config('gestion.fiche', '1', true);
  begin
    select * into d from dossiers where id = v_dossier for update;
    if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
    select * into a from dossier_annulations where id = p_annulation for update;
    if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
    if not a_permission(a.entite_id, 'dossiers.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    if a.defait_le is not null then return jsonb_build_object('ok', true, 'deja', true); end if;
    if a.prevenu_le is not null then return jsonb_build_object('ok', false, 'raison', 'prevenu'); end if;
    if a.retrait_facture then
      if not a_permission(a.entite_id, 'documents.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
      select count(*) into v_avant_docs from dossier_annulations_documents where annulation_id = a.id;
      -- Les documents d'avant se lisent avec « finances.voir » : sans lui, la trace est là mais le contenu à remettre n'est pas lisible.
      if v_avant_docs <> coalesce((select count(*) from jsonb_object_keys(coalesce(a.apres -> 'documents', '{}'::jsonb))), 0) then
        -- Une facture de la trace a disparu : le dossier a changé. Sinon c'est le contenu qui n'est pas lisible sans « finances.voir ».
        if (select count(*) from documents z where z.dossier_id = a.dossier_id and a.apres -> 'documents' ? z.id::text) < coalesce((select count(*) from jsonb_object_keys(coalesce(a.apres -> 'documents', '{}'::jsonb))), 0) then
          return jsonb_build_object('ok', false, 'raison', 'change', 'quoi', 'document');
        end if;
        return jsonb_build_object('ok', false, 'raison', 'droit');
      end if;
    end if;
    -- ---- 1. Tout contrôler : rien n'a bougé depuis ----
    if d.annule is distinct from coalesce((a.apres ->> 'dossier_annule')::boolean, false) then return jsonb_build_object('ok', false, 'raison', 'change', 'quoi', 'dossier'); end if;
    for x in select e from jsonb_array_elements(a.avant -> 'reservations') e order by e ->> 'id' loop
      select * into r from reservations where id = (x ->> 'id')::uuid for update;
      if not found or r.statut <> 'annule' or r.updated_at is distinct from ((a.apres -> 'reservations') ->> (x ->> 'id'))::timestamptz then
        return jsonb_build_object('ok', false, 'raison', 'change', 'quoi', 'service', 'id', x ->> 'id');
      end if;
    end loop;
    for doc in select documents.* from documents join dossier_annulations_documents z on z.document_id = documents.id and z.annulation_id = a.id order by documents.id for update of documents loop
      if doc.updated_at is distinct from ((a.apres -> 'documents') ->> (doc.id::text))::timestamptz then
        return jsonb_build_object('ok', false, 'raison', 'change', 'quoi', 'document', 'id', doc.id);
      end if;
    end loop;
    -- Une facture de la trace a disparu, ou une autre est née depuis : la remise ne dirait plus la vérité.
    if (a.retrait_facture and (select count(*) from documents z join dossier_annulations_documents y on y.document_id = z.id and y.annulation_id = a.id) <> v_avant_docs)
       or exists (select 1 from documents z where z.dossier_id = a.dossier_id and z.created_at > a.fait_le
                  and not exists (select 1 from dossier_annulations_documents y where y.annulation_id = a.id and y.document_id = z.id)) then
      return jsonb_build_object('ok', false, 'raison', 'change', 'quoi', 'document');
    end if;
    -- De l'argent est entré, parti ou a été retiré depuis l'annulation : la défaire remettrait un dû que quelqu'un vient peut-être de régler ou de rendre.
    -- Lu par une fonction du propriétaire : sans « finances.voir », la sécurité par ligne cacherait les paiements et le contrôle serait toujours faux.
    if dossier_argent_bouge_depuis(a.dossier_id, a.fait_le)
       or (a.apres ? 'argent' and dossier_argent_empreinte(a.dossier_id) is distinct from a.apres ->> 'argent') then
      return jsonb_build_object('ok', false, 'raison', 'change', 'quoi', 'paiement');
    end if;
    -- ---- 2. Remettre ----
    for x in select e from jsonb_array_elements(a.avant -> 'reservations') e order by e ->> 'id' loop
      update reservations set statut = x ->> 'statut', details = x -> 'details' where id = (x ->> 'id')::uuid and dossier_id = a.dossier_id returning * into r;
      if not found then raise exception 'fiche_refus:droit' using errcode = 'P0001'; end if;
      v_res_rows := v_res_rows || jsonb_build_array(to_jsonb(r));
    end loop;
    for x in select to_jsonb(z) e from dossier_annulations_documents z where z.annulation_id = a.id order by z.document_id loop
      update documents set contenu = x -> 'contenu' where id = (x ->> 'document_id')::uuid and dossier_id = a.dossier_id returning * into doc;
      if not found then raise exception 'fiche_refus:droit' using errcode = 'P0001'; end if;
      v_doc_rows := v_doc_rows || jsonb_build_array(to_jsonb(doc));
    end loop;
    if a.dossier_annule then update dossiers set annule = false where id = a.dossier_id; end if;
    update dossier_annulations set defait_le = now() where id = p_annulation and dossier_id = a.dossier_id;
    -- La décision « Garder le reste » (266) se ramène toute seule à ce qui dépasse encore : le recalcul du dossier l'ajuste, sans effacer une décision d'avant.
    return jsonb_build_object('ok', true, 'lignes', jsonb_build_object('reservations', v_res_rows, 'documents', v_doc_rows, 'dossiers', jsonb_build_array((select to_jsonb(z) from dossiers z where z.id = a.dossier_id))));
  exception when others then
    if sqlerrm like 'fiche_refus:%' then return jsonb_build_object('ok', false, 'raison', substr(sqlerrm, 13)); end if;
    raise;
  end;
end
$$;
revoke all on function annulation_defaire(uuid) from public, anon;
grant execute on function annulation_defaire(uuid) to authenticated;

-- L'argent a-t-il bougé dans ce dossier depuis cet instant (entrée, sortie, retrait) ? Ne rend qu'un oui ou un non, à qui peut écrire le dossier.
create or replace function dossier_argent_bouge_depuis(p_dossier uuid, p_depuis timestamptz) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_entite uuid;
begin
  select entite_id into v_entite from dossiers where id = p_dossier;
  if v_entite is null or not a_permission(v_entite, 'dossiers.ecrire') then return false; end if;
  return exists (select 1 from paiements p where p.dossier_id = p_dossier and greatest(p.created_at, p.updated_at) > p_depuis)
      or exists (select 1 from paiements_retires pr where pr.dossier_id = p_dossier and pr.retire_le > p_depuis);
end
$$;
revoke all on function dossier_argent_bouge_depuis(uuid, timestamptz) from public, anon;
grant execute on function dossier_argent_bouge_depuis(uuid, timestamptz) to authenticated;

-- Le client a été prévenu : l'annulation ne se défait plus d'un geste (« Rétablir » reste possible, vouchers à renvoyer).
create or replace function annulation_prevenue(p_annulation uuid) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  a dossier_annulations;
begin
  select * into a from dossier_annulations where id = p_annulation;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if not a_permission(a.entite_id, 'dossiers.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  perform set_config('gestion.fiche', '1', true);
  update dossier_annulations set prevenu_le = coalesce(prevenu_le, now()) where id = p_annulation and dossier_id = a.dossier_id returning * into a;
  return jsonb_build_object('ok', true, 'annulation', to_jsonb(a));
end
$$;
revoke all on function annulation_prevenue(uuid) from public, anon;
grant execute on function annulation_prevenue(uuid) to authenticated;

-- ---- Rétablir des services annulés (D4) -------------------------------------------------------------------------------------------------------------------
-- p_services : [{ id, vu, garder_lignes }] ; garder_lignes : les lignes de la réservation ne reviennent pas sur la facture cette fois (rôle sans le droit des documents, facture supprimée…) :
-- elles restent dans la réservation, pour une autre fois. p_documents : [{ id, vu, contenu }] les lignes remises (sans prix net), ou [] ; p_reactiver_dossier : le dossier annulé reprend.
-- Un service rétabli redevient « confirmé » (une réservation saisie est confirmée) et perd ses marques d'annulation (motif, lot).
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
  if jsonb_typeof(coalesce(p_services, '[]'::jsonb)) is distinct from 'array' then return jsonb_build_object('ok', false, 'raison', 'vide'); end if;
  if jsonb_array_length(coalesce(p_services, '[]'::jsonb)) = 0 and not coalesce(p_reactiver_dossier, false) then return jsonb_build_object('ok', false, 'raison', 'vide'); end if;
  perform set_config('gestion.fiche', '1', true);
  begin
    select * into d from dossiers where id = p_dossier for update;
    if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
    if not a_permission(d.entite_id, 'dossiers.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    if jsonb_array_length(coalesce(p_documents, '[]'::jsonb)) > 0 and not a_permission(d.entite_id, 'documents.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    -- ---- 1. Tout contrôler avant d'écrire ----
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
    end loop;
    -- ---- 2. Écrire : un refus d'ici défait tout ce qui précède ----
    for x in select e from jsonb_array_elements(coalesce(p_documents, '[]'::jsonb)) e order by e ->> 'id' loop
      update documents set contenu = x -> 'contenu' where id = (x ->> 'id')::uuid and dossier_id = p_dossier returning * into doc;
      if not found then raise exception 'fiche_refus:droit' using errcode = 'P0001'; end if;
      v_doc_rows := v_doc_rows || jsonb_build_array(to_jsonb(doc));
    end loop;
    for x in select e from jsonb_array_elements(coalesce(p_services, '[]'::jsonb)) e order by e ->> 'id' loop
      update reservations set statut = 'confirme',
        details = case when coalesce((x ->> 'garder_lignes')::boolean, false) then coalesce(details, '{}'::jsonb) else coalesce(details, '{}'::jsonb) - 'lignes_retirees' end
          - 'annulation' - 'annule_motif' - 'annule_le' - 'annule_avec_dossier'
      where id = (x ->> 'id')::uuid and dossier_id = p_dossier returning * into r;
      if not found then raise exception 'fiche_refus:droit' using errcode = 'P0001'; end if;
      v_res_rows := v_res_rows || jsonb_build_array(to_jsonb(r));
    end loop;
    -- C'est la base, sous verrou, qui décide : un dossier annulé dont un service redevient actif reprend, même si l'écran ne l'avait pas demandé (quelqu'un a pu annuler l'autre service entre-temps).
    if d.annule and (coalesce(p_reactiver_dossier, false) or jsonb_array_length(coalesce(p_services, '[]'::jsonb)) > 0) then update dossiers set annule = false where id = p_dossier; end if;
    -- La décision « Garder le reste » (266) se ramène toute seule à ce qui dépasse encore : le recalcul du dossier l'ajuste.
    return jsonb_build_object('ok', true, 'lignes', jsonb_build_object('reservations', v_res_rows, 'documents', v_doc_rows, 'dossiers', jsonb_build_array((select to_jsonb(z) from dossiers z where z.id = p_dossier))));
  exception when others then
    if sqlerrm like 'fiche_refus:%' then return jsonb_build_object('ok', false, 'raison', substr(sqlerrm, 13)); end if;
    raise;
  end;
end
$$;
revoke all on function services_retablir(uuid, jsonb, jsonb, boolean) from public, anon;
grant execute on function services_retablir(uuid, jsonb, jsonb, boolean) to authenticated;

commit;
