-- Gestion : rattrapage facultatif après la migration 221. À NE JOUER QUE SUR ACCORD EXPRÈS : il écrit dans des dossiers existants.
-- Les commissions validées en banque avant la 221, dont rien n'est noté reçu, reçoivent leur total et leurs dates comme si elles venaient d'être
-- validées. Une commission où quelqu'un a déjà noté un reçu n'est pas touchée.
-- 1. Lire d'abord ce qui serait écrit (aucune écriture) :
select n.id as net, s.libelle, d.ref as dossier, n.commission_prevue as prevu, sum(r.montant) as en_banque, max(m.date) as dernier
  from banque_rapprochements r
  join banque_mouvements m on m.id = r.mouvement_id
  join reservations_nets n on n.id = r.cible_id
  join reservations s on s.id = n.reservation_id
  join dossiers d on d.id = s.dossier_id
 where r.cible = 'commission' and r.statut = 'valide' and n.commission_recue is null and n.commission_recue_le is null
 group by n.id, s.libelle, d.ref, n.commission_prevue
 order by dernier;
-- 2. Puis, la liste relue, retirer les deux tirets et jouer :
-- select banque_commission_noter(x.cible_id) from (select distinct cible_id from banque_rapprochements where cible = 'commission' and statut = 'valide' and cible_id is not null) x;
