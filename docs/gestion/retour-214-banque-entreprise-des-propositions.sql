-- Retour en arrière de la migration 214 (module Banque) : les propositions des règles du code encore en attente perdent l'entreprise de
-- leur fiche, comme avant. Leur détail redevient masqué jusqu'à la validation. Revenir aussi à la fonction « banque » d'avant, sinon un
-- nouveau rapprochement la repose. Aucune donnée n'est perdue : la validation la recalcule. Se rejoue sans effet.
begin;
do $$
begin
  if to_regclass('public.banque_rapprochements') is null then return; end if;
  update banque_rapprochements
     set cible_entite_id = null
   where statut = 'propose' and origine in ('contrepartie', 'regle') and cible in ('paiement', 'net', 'commission') and cible_entite_id is not null;
end $$;
commit;
