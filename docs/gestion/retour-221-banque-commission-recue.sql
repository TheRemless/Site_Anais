-- Gestion : retour de la migration 221 (02.12.2026). Retire le déclencheur, les deux fonctions et la table de suivi. Ce que la banque a noté reçu dans
-- les dossiers reste : c'est juste au moment du retour, et le journal des nets garde chaque avant et après. Après ce retour, rouvrir un mouvement ne
-- remet plus la commission comme avant. Rejouable.
begin;
drop trigger if exists banque_commission_suivre on banque_rapprochements;
drop function if exists banque_commission_suivre();
drop function if exists banque_commission_noter(uuid);
drop table if exists banque_commissions_notees;
commit;
