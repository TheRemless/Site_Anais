-- Gestion : retour de la migration 265. À lancer seulement après être revenu à la version de l'outil d'avant, en dernier : APRÈS les retours 269, 268, 267 et 266. Rejouable.
-- Les paiements retirés NE SONT PAS remis dans les paiements : ils avaient été retirés exprès (doublon, erreur de saisie) et les remettre gonflerait le reçu de dossiers
-- déjà justes. Chacun est écrit dans le journal (écran Journal, avec le droit « journal.voir »), comme le faisait la suppression d'avant : montant, date, moyen, note et motif du
-- retrait y restent lisibles. Aucune table n'est laissée derrière.
begin;
do $$
begin
  if to_regclass('public.paiements_retires') is not null then
    execute $q$
      insert into journal (entite_id, user_id, table_name, action, cible, libelle, details, created_at)
      select r.entite_id, r.retire_par, 'paiements', 'delete', r.paiement_id::text, 'Paiement retiré avant le retour de la migration 265 : ' || r.motif,
             jsonb_build_object('montant', r.montant, 'date', r.date, 'moyen', r.moyen, 'type', r.type, 'note', r.note, 'motif', r.motif, 'dossier_id', r.dossier_id, 'retire_le', r.retire_le), r.retire_le
      from public.paiements_retires r
      where not exists (select 1 from journal j where j.table_name = 'paiements' and j.action = 'delete' and j.cible = r.paiement_id::text and j.details ? 'motif')
    $q$;
  end if;
end $$;
drop function if exists paiement_retablir(uuid);
drop function if exists paiement_retirer(uuid, text, timestamptz);
drop table if exists paiements_retires;
drop function if exists paiements_retires_signer();
drop function if exists fiche_garder_ecriture();
commit;
