-- Gestion : retour de la migration 266. À lancer seulement après être revenu à la version de l'outil d'avant, et APRÈS le retour de la 267. Perd les décisions
-- « Garder le reste » : l'alerte « à rembourser » revient pour ces dossiers (le reçu, lui, n'a jamais changé). Rejouable.
begin;
drop trigger if exists recalculer_dossier_garde on dossiers_gardes;
-- Le calcul de la migration 131, tel qu'avant.
create or replace function recalculer_dossier(did uuid) returns void language plpgsql security definer set search_path = public as $$
declare
  ent uuid;
  dos_annule boolean;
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
  insert into dossiers_resume (dossier_id, entite_id, total, devise, recu, sur_place, parts, a_rembourser, trop_percu)
  values (did, ent, t, coalesce(f, v)->>'devise', rc, coalesce(montant_sur_place(coalesce(f, v)), 0), pts,
    case when annulation then libre else 0 end, case when annulation then 0 else libre end)
  on conflict (dossier_id) do update set total = excluded.total, devise = excluded.devise, recu = excluded.recu, sur_place = excluded.sur_place,
    parts = excluded.parts, a_rembourser = excluded.a_rembourser, trop_percu = excluded.trop_percu;
end
$$;
revoke all on function recalculer_dossier(uuid) from public, anon, authenticated;
-- Les dossiers qui avaient une décision retrouvent leur alerte (le calcul d'avant ne connaît plus le montant gardé).
do $$
declare
  x record;
begin
  if to_regclass('public.dossiers_gardes') is not null then
    for x in select dossier_id from dossiers_gardes loop perform recalculer_dossier(x.dossier_id); end loop;
  end if;
end $$;
drop function if exists reste_rouvrir(uuid);
drop function if exists reste_garder(uuid, text, numeric);
drop table if exists dossiers_gardes;
drop function if exists recalculer_dossier_garde();
drop function if exists dossiers_gardes_signer();
alter table dossiers_resume drop column if exists garde;
commit;
