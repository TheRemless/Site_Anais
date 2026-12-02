-- Gestion : migration 214 (01.12.2026), module Banque : l'entreprise de la fiche sur les propositions des règles du code.
-- Défaut vu en production le 01.12.2026 : les propositions « Compte connu » (règles du code de la fonction « banque ») partaient sans
-- cible_entite_id. banque_rapprochements_import() (migration 213) ne montre le détail d'un paiement, d'un net ou d'une commission que si
-- cette entreprise est connue et que la personne y a le droit : sans elle, le détail était masqué à tous, administrateur compris, jusqu'à
-- la validation (qui la pose, migration 206). La fonction « banque » corrigée l'écrit désormais ; cette migration la pose sur les
-- propositions encore en attente, d'après la fiche visée, et seulement quand la fiche est de la même organisation que la proposition.
-- Aucune table, fonction ni droit ne change. À jouer avec la fonction « banque » du même commit (avant ou après). Idempotente.
-- Retour : retour-214-banque-entreprise-des-propositions.sql.
begin;

do $$
begin
  if to_regclass('public.banque_rapprochements') is null then
    raise exception 'migration 214 : jouer d''abord les migrations 200 à 206';
  end if;
end $$;

update banque_rapprochements r
   set cible_entite_id = p.entite_id
  from paiements p
 where r.cible = 'paiement' and r.statut = 'propose' and r.cible_entite_id is null and r.cible_id = p.id
   and organisation_de(p.entite_id) = r.organisation_id;

update banque_rapprochements r
   set cible_entite_id = n.entite_id
  from reservations_nets n
 where r.cible in ('net', 'commission') and r.statut = 'propose' and r.cible_entite_id is null and r.cible_id = n.id
   and organisation_de(n.entite_id) = r.organisation_id;

commit;
