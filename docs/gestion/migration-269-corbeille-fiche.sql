-- Gestion : migration 269 (06.12.2026, assemblage de la refonte), la corbeille connaît la fiche dossier : un dossier rétabli retrouve ses paiements retirés,
-- sa décision « Garder le reste » et la trace de ses annulations (avec le contenu d'avant de leurs factures). Une suppression définitive (purge, ménage à 90 jours,
-- « Supprimer définitivement ») les efface avec la ligne de la corbeille, comme ses factures et leurs copies (noter_dossier_disparu, 248) : « Si on supprime
-- un dossier, c'est qu'il doit disparaître de partout » (Jérémy).
-- À exécuter une seule fois, APRÈS les migrations 248 et 265 à 268. Idempotente. Retour : retour-269-corbeille-fiche.sql. Contrôle : verif-fiche-argent.mjs.
-- Reprises telles quelles, avec ces seules lignes de plus : archiver_dossier (248), restaurer_lignes et restaurer_dossier (22), et les deux signataires
-- (265, 267), qui laissent une ligne restaurée telle qu'elle était.
begin;

do $$
begin
  if to_regclass('public.dossier_annulations') is null or to_regclass('public.paiements_retires') is null or to_regclass('public.dossiers_gardes') is null
     or to_regprocedure('public.restaurer_lignes(text,jsonb)') is null or to_regprocedure('public.noter_dossier_disparu()') is null then
    raise exception 'migration 269 : jouer d''abord les migrations 22, 248 et 265 à 268';
  end if;
end $$;

create or replace function paiements_retires_signer() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  -- Restauration d'un dossier (restaurer_dossier, migration 269) : la ligne revient telle qu'elle était, date et auteur compris.
  if coalesce(current_setting('gestion.restauration', true), '') = '1' and current_user not in ('authenticated', 'anon') then return new; end if;
  new.retire_le := now();
  new.retire_par := auth.uid();
  return new;
end
$$;
revoke all on function paiements_retires_signer() from public, anon, authenticated;

create or replace function dossier_annulations_signer() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  -- Restauration d'un dossier (restaurer_dossier, migration 269) : la ligne revient telle qu'elle était, date et auteur compris.
  if coalesce(current_setting('gestion.restauration', true), '') = '1' and current_user not in ('authenticated', 'anon') then return new; end if;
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

create or replace function archiver_dossier() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into corbeille (entite_id, table_name, ligne, liees, supprime_par)
  values (old.entite_id, 'dossiers', to_jsonb(old), jsonb_build_object(
    'paiements', coalesce((select jsonb_agg(to_jsonb(p)) from paiements p where p.dossier_id = old.id), '[]'::jsonb),
    'reservations', coalesce((select jsonb_agg(to_jsonb(r)) from reservations r where r.dossier_id = old.id), '[]'::jsonb),
    'reservations_nets', coalesce((select jsonb_agg(to_jsonb(n)) from reservations_nets n join reservations r on r.id = n.reservation_id where r.dossier_id = old.id), '[]'::jsonb),
    'documents_nets', coalesce((select jsonb_agg(to_jsonb(n)) from documents_nets n join documents d on d.id = n.document_id where d.dossier_id = old.id), '[]'::jsonb),
    'taches', coalesce((select jsonb_agg(to_jsonb(t)) from taches t where t.dossier_id = old.id), '[]'::jsonb),
    -- Fiche dossier (265 à 267) : paiements retirés, décision « Garder le reste », trace des annulations et contenu d'avant de leurs factures.
    'paiements_retires', coalesce((select jsonb_agg(to_jsonb(x)) from paiements_retires x where x.dossier_id = old.id), '[]'::jsonb),
    'dossiers_gardes', coalesce((select jsonb_agg(to_jsonb(x)) from dossiers_gardes x where x.dossier_id = old.id), '[]'::jsonb),
    'dossier_annulations', coalesce((select jsonb_agg(to_jsonb(x)) from dossier_annulations x where x.dossier_id = old.id), '[]'::jsonb),
    'dossier_annulations_documents', coalesce((select jsonb_agg(to_jsonb(x)) from dossier_annulations_documents x where x.dossier_id = old.id), '[]'::jsonb),
    -- Les demandes du site confirmées par ce dossier (leur lien part, « on delete set null ») : la restauration le remet, et tant que le dossier est dans la
    -- corbeille, elles ne se remettent pas en attente (demande_site_rouvrir, migration 280).
    'demandes_site', coalesce((select jsonb_agg(s.id) from demandes_site s where s.dossier_id = old.id), '[]'::jsonb)), auth.uid());
  if coalesce(current_setting('gestion.effacement', true), '') <> 'oui' then
    delete from corbeille c where c.entite_id in (select e.id from entites e where e.organisation_id = (select organisation_id from entites where id = old.entite_id)) and c.supprime_le < now() - interval '90 days';
  end if;
  return old;
end
$$;

create or replace function restaurer_lignes(p_table text, p_lignes jsonb) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  cols text;
begin
  if p_table not in ('dossiers', 'documents', 'documents_nets', 'paiements', 'reservations', 'reservations_nets', 'taches', 'paiements_retires', 'dossiers_gardes', 'dossier_annulations', 'dossier_annulations_documents') then
    raise exception 'Table non restaurable : %', p_table;
  end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 then return; end if;
  select string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position) into cols
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = p_table and not exists (select 1 from jsonb_array_elements(p_lignes) e where not (e ? c.column_name));
  if cols is null then
    raise exception 'Restauration impossible : aucune colonne reconnue pour %', p_table;
  end if;
  execute format('insert into %I (%s) select %s from jsonb_populate_recordset(null::%I, $1)', p_table, cols, cols, p_table) using p_lignes;
end
$$;
revoke all on function restaurer_lignes(text, jsonb) from public, anon, authenticated;

create or replace function restaurer_dossier(p_id uuid) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c corbeille;
  did uuid;
  cid uuid;
  x text;
begin
  -- Sous verrou (relecture de l'assemblage) : un ménage de la corbeille au même moment attend, puis ne trouve plus la ligne ; il ne vide pas les copies
  -- des documents ni les fichiers d'un dossier en train de revenir.
  select * into c from corbeille where id = p_id and table_name = 'dossiers' for update;
  if not found then
    raise exception 'Dossier introuvable dans la corbeille';
  end if;
  if not a_permission(c.entite_id, 'dossiers.supprimer') then
    raise exception 'Droit insuffisant pour restaurer un dossier' using errcode = '42501';
  end if;
  did := (c.ligne->>'id')::uuid;
  cid := nullif(c.ligne->>'client_id', '')::uuid;
  if cid is not null and not exists (select 1 from clients where id = cid) then
    raise exception 'Le client de ce dossier a été supprimé : recréez-le avant de restaurer le dossier' using errcode = '23503';
  end if;
  perform restaurer_lignes('dossiers', nettoyer_reference(jsonb_build_array(c.ligne), 'responsable_id', 'profils', 'user_id'));
  perform restaurer_lignes('documents', (select jsonb_agg(h.ligne) from (
    select distinct on (document_id) ligne from documents_historique
    where dossier_id = did and action = 'delete' and archive_le >= c.supprime_le and archive_le < c.supprime_le + interval '1 minute'
    order by document_id, archive_le desc) h));
  perform restaurer_lignes('documents_nets', (select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements(coalesce(c.liees->'documents_nets', '[]'::jsonb)) e
    where exists (select 1 from documents d where d.id = (e->>'document_id')::uuid)));
  perform restaurer_lignes('paiements', c.liees->'paiements');
  perform restaurer_lignes('reservations', nettoyer_reference(nettoyer_reference(nettoyer_reference(c.liees->'reservations', 'partenaire_id', 'partenaires', 'id'), 'prestation_id', 'prestations', 'id'), 'trajet_id', 'trajets', 'id'));
  perform restaurer_lignes('reservations_nets', c.liees->'reservations_nets');
  perform restaurer_lignes('taches', nettoyer_reference(nettoyer_reference(c.liees->'taches', 'partenaire_id', 'partenaires', 'id'), 'assignee_id', 'profils', 'user_id'));
  -- Fiche dossier (migration 269) : remis tels qu'ils étaient, dates et auteurs compris (gestion.restauration : les signataires ne les réécrivent pas).
  -- Un paiement retiré déjà revenu dans les paiements entre-temps n'est pas remis deux fois ; le contenu d'avant d'une facture qui n'est pas revenue non plus.
  perform set_config('gestion.restauration', '1', true);
  perform restaurer_lignes('paiements_retires', (select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements(coalesce(c.liees->'paiements_retires', '[]'::jsonb)) e
    where not exists (select 1 from paiements p where p.id = (e->>'paiement_id')::uuid) and not exists (select 1 from paiements_retires x where x.paiement_id = (e->>'paiement_id')::uuid)));
  perform restaurer_lignes('dossiers_gardes', coalesce(c.liees->'dossiers_gardes', '[]'::jsonb));
  perform restaurer_lignes('dossier_annulations', coalesce(c.liees->'dossier_annulations', '[]'::jsonb));
  perform restaurer_lignes('dossier_annulations_documents', (select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements(coalesce(c.liees->'dossier_annulations_documents', '[]'::jsonb)) e
    where exists (select 1 from dossier_annulations a where a.id = (e->>'annulation_id')::uuid) and exists (select 1 from documents z where z.id = (e->>'document_id')::uuid)));
  perform set_config('gestion.restauration', '', true);
  -- Les demandes du site que ce dossier avait confirmées retrouvent leur lien, si elles l'attendent encore (confirmées, sans dossier). La garde « une fois »
  -- (migration 72) laisse passer l'écriture d'une fonction qui pose ce réglage pour cette demande.
  for x in select jsonb_array_elements_text(coalesce(c.liees->'demandes_site', '[]'::jsonb)) loop
    perform set_config('gestion.delier_demande', x, true);
    update demandes_site set dossier_id = did where id = x::uuid and statut = 'confirmee' and dossier_id is null;
  end loop;
  perform set_config('gestion.delier_demande', '', true);
  -- Le montant gardé se ramène à ce qui dépasse encore, comme après toute écriture d'argent (266).
  perform recalculer_dossier(did);
  delete from corbeille where id = p_id;
  return did;
end
$$;
revoke all on function restaurer_dossier(uuid) from public, anon;
grant execute on function restaurer_dossier(uuid) to authenticated;

commit;
