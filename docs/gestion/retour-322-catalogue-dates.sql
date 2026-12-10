-- Retour en arrière de la migration 322 : les quatre dates de modification et leurs déclencheurs sont retirés, celui des partenaires
-- et des prestations ne part de nouveau qu'à la modification (migration 15). Aucune autre donnée touchée.
-- L'écran continue : il compte de nouveau les lignes de ces tables et relit le catalogue au plus tard après quinze minutes.
-- Se rejoue sans effet. Ne dépend d'aucun autre retour.
begin;
set local lock_timeout = '1s';

drop trigger if exists tenir_a_jour on trajets;
drop trigger if exists tenir_a_jour on trajets_nets;
drop trigger if exists tenir_a_jour on prestations_nets;
drop trigger if exists tenir_a_jour on partenaires_prives;
alter table trajets drop column if exists updated_at;
alter table trajets_nets drop column if exists updated_at;
alter table prestations_nets drop column if exists updated_at;
alter table partenaires_prives drop column if exists updated_at;
create or replace trigger tenir_a_jour before update on partenaires for each row execute function tenir_a_jour();
create or replace trigger tenir_a_jour before update on prestations for each row execute function tenir_a_jour();

commit;
