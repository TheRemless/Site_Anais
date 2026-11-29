-- Retour en arrière de la migration 176 : plus de liste « reste à faire » ni d'état « prêt ». L'accueil revient de lui-même au bandeau
-- des réglages pas terminés (la fonction absente est reconnue). Les étapes confirmées et la date « prête » sont perdues.
begin;

drop function if exists cocher_mise_en_route(text, uuid, boolean);
drop function if exists etat_mise_en_route(uuid);
drop function if exists mise_en_route_calcul(uuid);
drop function if exists mise_en_route_whatsapp(uuid);
drop function if exists mise_en_route_texte(jsonb, text[]);
drop table if exists mise_en_route_etapes;
alter table organisations drop column if exists pret_le;

commit;
