-- Gestion : migration 198 (01.12.2026), le paiement d'un net au partenaire garde son moyen, sa référence et son lot.
-- À exécuter une seule fois, AVANT de publier la version de l'outil qui l'utilise (temps 1 : ajout seulement). Idempotente. Aucune donnée
-- existante n'est modifiée : un net déjà noté payé garde son montant et sa date, sans moyen ni référence.
-- Retour en arrière : retour-198-paiements-partenaires.sql.
--
-- Avant : un net payé ne gardait que son montant et sa date. Une sortie du compte bancaire ne se retrouvait pas dans l'outil (comptabilité
-- de novembre 2026, Jérémy) : ni moyen, ni référence du virement, ni lien entre les services réglés par un même virement.
-- Maintenant, dans `reservations_nets` :
--   1. `paye_moyen` : le moyen du paiement (même liste que les paiements des clients, réglée par entreprise) ;
--   2. `paye_note`  : la référence du virement ou une note libre (200 caractères) ;
--   3. `paye_lot`   : un même identifiant sur tous les services réglés d'un seul geste. Le total du lot est la somme de leurs `net_paye` :
--      c'est le montant sorti du compte. Aucune table nouvelle ;
--   4. `paye_versements` : la liste des versements d'un service payé en plusieurs fois, [{ date, montant, moyen, note, lot }]. Les trois
--      colonnes ci-dessus gardent le dernier versement. Chaque sortie du compte reste ainsi retrouvable par son montant et sa date.
-- Mêmes droits que les nets (lecture avec « partenaires.nets », écriture avec « partenaires.nets » et « dossiers.ecrire »), même journal
-- (migration 37, qui note toutes les colonnes), même corbeille et même sauvegarde (toutes les colonnes).

begin;

alter table reservations_nets add column if not exists paye_moyen text;
alter table reservations_nets add column if not exists paye_note text;
alter table reservations_nets add column if not exists paye_lot uuid;
alter table reservations_nets add column if not exists paye_versements jsonb;

alter table reservations_nets drop constraint if exists reservations_nets_paye_note_check;
alter table reservations_nets add constraint reservations_nets_paye_note_check check (paye_note is null or char_length(paye_note) <= 200);
alter table reservations_nets drop constraint if exists reservations_nets_paye_moyen_check;
alter table reservations_nets add constraint reservations_nets_paye_moyen_check check (paye_moyen is null or char_length(paye_moyen) <= 60);

alter table reservations_nets drop constraint if exists reservations_nets_paye_versements_check;
alter table reservations_nets add constraint reservations_nets_paye_versements_check check (paye_versements is null or (jsonb_typeof(paye_versements) = 'array' and jsonb_array_length(paye_versements) <= 50));

create index if not exists reservations_nets_paye_lot_idx on reservations_nets (paye_lot) where paye_lot is not null;

commit;
