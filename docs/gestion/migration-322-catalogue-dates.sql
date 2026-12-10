-- Gestion : migration 322 (écrite le 03.12.2026 sous le numéro 260, jamais appliquée), la date de modification des trajets et des prix nets.
-- L'écran garde le catalogue en mémoire (partenaires, tarifs, trajets et leurs nets) et ne le relit que si le nombre de lignes ou la dernière
-- date de modification a bougé. Quatre de ses six tables n'avaient pas de date : trajets, trajets_nets, prestations_nets, partenaires_prives.
-- Un prix de trajet, un net ou une commission changés par une collègue restaient donc anciens à l'écran des autres jusqu'à quinze minutes.
--
-- 1. Une colonne updated_at sur ces quatre tables. Les lignes existantes prennent l'heure de la migration : Postgres la note une fois pour la
--    table, sans réécrire les lignes. Aucune autre donnée ne change.
-- 2. Le déclencheur commun tenir_a_jour() (migration 15), à l'ajout comme à la modification : la date vient toujours de la base, jamais de
--    l'écran ni d'un fichier importé. Il vaut pour tous ceux qui écrivent : écran, fonction security definer, autre déclencheur, clé de service.
--    Une suppression se voit au nombre de lignes, comme avant.
-- 3. partenaires et prestations avaient déjà la colonne, mais leur déclencheur ne partait qu'à la modification : une ligne importée gardait la
--    date de son fichier. Ancienne, elle passait inaperçue ; future, elle cachait les changements des autres lignes. Il part aussi à l'ajout.
-- Aucun index de plus : l'écran compte déjà toutes les lignes de son agence par l'index d'entreprise, la date la plus récente se lit au même
-- passage. Un index sur la date ferait parcourir les lignes des autres agences et alourdirait chaque écriture.
-- Les tables sont petites, la migration ne tient leur verrou qu'un instant. Se rejoue sans effet. Avant ou après la publication de l'écran :
-- sans la colonne, l'écran compte les lignes comme avant.
-- Contrôle : verif-synchro-catalogue.mjs. Retour : retour-322-catalogue-dates.sql.
begin;
set local lock_timeout = '1s';

alter table trajets add column if not exists updated_at timestamptz not null default now();
alter table trajets_nets add column if not exists updated_at timestamptz not null default now();
alter table prestations_nets add column if not exists updated_at timestamptz not null default now();
alter table partenaires_prives add column if not exists updated_at timestamptz not null default now();

create or replace trigger tenir_a_jour before insert or update on trajets for each row execute function tenir_a_jour();
create or replace trigger tenir_a_jour before insert or update on trajets_nets for each row execute function tenir_a_jour();
create or replace trigger tenir_a_jour before insert or update on prestations_nets for each row execute function tenir_a_jour();
create or replace trigger tenir_a_jour before insert or update on partenaires_prives for each row execute function tenir_a_jour();
create or replace trigger tenir_a_jour before insert or update on partenaires for each row execute function tenir_a_jour();
create or replace trigger tenir_a_jour before insert or update on prestations for each row execute function tenir_a_jour();

commit;
