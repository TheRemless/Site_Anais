-- Gestion : retour de la migration 269. Remet archiver_dossier (248), restaurer_lignes et restaurer_dossier (22) et les signataires des 265 et 267 tels
-- qu'ils étaient. Les dossiers déjà dans la corbeille gardent leurs lignes de fiche dans « liees », sans effet : rétablis, ils reviennent sans elles.
-- À lancer AVANT les retours de la 268 et des 265 à 267. Rejouable.
begin;

-- Les paiements retirés des dossiers encore dans la corbeille : écrits au journal comme le fait le retour de la 265 pour les autres (rien ne se perd :
-- rétabli après les retours, un tel dossier revient sans eux).
insert into journal (entite_id, user_id, table_name, action, cible, libelle, details, created_at)
select (r ->> 'entite_id')::uuid, nullif(r ->> 'retire_par', '')::uuid, 'paiements', 'delete', r ->> 'paiement_id', 'Paiement retiré (dossier dans la corbeille) avant le retour de la migration 269 : ' || coalesce(r ->> 'motif', ''),
       jsonb_build_object('montant', (r ->> 'montant')::numeric, 'date', r ->> 'date', 'moyen', r ->> 'moyen', 'type', r ->> 'type', 'note', r ->> 'note', 'motif', r ->> 'motif', 'dossier_id', r ->> 'dossier_id', 'retire_le', r ->> 'retire_le'),
       coalesce((r ->> 'retire_le')::timestamptz, now())
from corbeille c cross join lateral jsonb_array_elements(case when jsonb_typeof(c.liees -> 'paiements_retires') = 'array' then c.liees -> 'paiements_retires' else '[]'::jsonb end) r
where c.table_name = 'dossiers'
  and not exists (select 1 from journal j where j.table_name = 'paiements' and j.action = 'delete' and j.cible = r ->> 'paiement_id' and j.details ? 'motif');

create or replace function paiements_retires_signer() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.retire_le := now();
  new.retire_par := auth.uid();
  return new;
end
$$;
revoke all on function paiements_retires_signer() from public, anon, authenticated;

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

create or replace function archiver_dossier() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into corbeille (entite_id, table_name, ligne, liees, supprime_par)
  values (old.entite_id, 'dossiers', to_jsonb(old), jsonb_build_object(
    'paiements', coalesce((select jsonb_agg(to_jsonb(p)) from paiements p where p.dossier_id = old.id), '[]'::jsonb),
    'reservations', coalesce((select jsonb_agg(to_jsonb(r)) from reservations r where r.dossier_id = old.id), '[]'::jsonb),
    'reservations_nets', coalesce((select jsonb_agg(to_jsonb(n)) from reservations_nets n join reservations r on r.id = n.reservation_id where r.dossier_id = old.id), '[]'::jsonb),
    'documents_nets', coalesce((select jsonb_agg(to_jsonb(n)) from documents_nets n join documents d on d.id = n.document_id where d.dossier_id = old.id), '[]'::jsonb),
    'taches', coalesce((select jsonb_agg(to_jsonb(t)) from taches t where t.dossier_id = old.id), '[]'::jsonb)), auth.uid());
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
  if p_table not in ('dossiers', 'documents', 'documents_nets', 'paiements', 'reservations', 'reservations_nets', 'taches') then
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
begin
  select * into c from corbeille where id = p_id and table_name = 'dossiers';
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
  delete from corbeille where id = p_id;
  return did;
end
$$;
revoke all on function restaurer_dossier(uuid) from public, anon;
grant execute on function restaurer_dossier(uuid) to authenticated;

commit;
