-- Retour en arrière de la migration 330 (Prix du site) : l'écran n'a plus ses tables ni ses fonctions. Le brouillon et l'historique sont PERDUS.
-- ATTENTION, à lire avant : le build du site lit prix_site_publies(). Sans elle (PostgREST « fonction introuvable »), il reprend les prix de
-- ses FICHIERS : les prix publiés depuis Gestion reviennent en arrière au build suivant. Pour les garder, poser d'abord la variable Netlify du
-- site STT_PRIX_GESTION=0 ne suffit pas (elle force les fichiers) : il faut reporter les montants publiés dans les fichiers du site.
-- Pour seulement cacher l'écran sans rien perdre : update entites set prix_du_site = false;
-- Le secret Vault « netlify_build_hook_stt » n'est pas touché : le supprimer à part (delete from vault.secrets where name = 'netlify_build_hook_stt';)
-- puis supprimer le build hook dans Netlify. Aucune donnée de dossiers, de tarifs ou de partenaires n'est touchée. Se rejoue sans erreur.
begin;
drop function if exists prix_site_publies(uuid);
drop function if exists prix_site_reconstruire(uuid);
drop function if exists prix_site_publier(uuid, bigint, uuid, uuid, text[]);
drop function if exists prix_site_revenir(uuid, uuid, bigint);
drop function if exists prix_site_reecrire(uuid, jsonb);
drop function if exists prix_site_ecrire(uuid, jsonb);
drop function if exists prix_site_ouvrir();
drop function if exists prix_site_lancer(uuid);
drop function if exists prix_site_montre(jsonb);
drop function if exists prix_site_verrou(uuid);
drop function if exists prix_site_nom(uuid);
drop function if exists prix_site_reponse(bigint);
drop function if exists prix_site_hook(text);
drop function if exists prix_site_gere(uuid);
drop function if exists prix_site_entites(uuid);
drop table if exists prix_site_publications;
drop table if exists prix_site_phrases;
drop table if exists prix_site_choix;
drop table if exists prix_sites;
alter table entites drop column if exists prix_du_site;
commit;
