-- Gestion : retour de la migration 265. À lancer seulement après être revenu à la version de l'outil d'avant. Les paiements retirés (rangés ici, hors des
-- totaux) sont REMIS dans les paiements : la version d'avant ne connaît pas la table, et un paiement retiré à tort ne doit pas disparaître. Rejouable.
begin;
do $$
begin
  if to_regclass('public.paiements_retires') is not null then
    insert into paiements (id, created_at, entite_id, dossier_id, date, montant, type, moyen, origine_montant, origine_devise, note, cree_par)
    select r.paiement_id, coalesce(r.saisi_le, now()), r.entite_id, r.dossier_id, r.date, r.montant, r.type, r.moyen, r.origine_montant, r.origine_devise, r.note, r.saisi_par
    from paiements_retires r where not exists (select 1 from paiements p where p.id = r.paiement_id);
  end if;
end $$;
drop function if exists paiement_retablir(uuid);
drop function if exists paiement_retirer(uuid, text, timestamptz);
drop table if exists paiements_retires;
drop function if exists paiements_retires_signer();
commit;
