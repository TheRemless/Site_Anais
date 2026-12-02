-- Gestion : migration 238 (02.12.2026), liens libres du bandeau du site.
-- Jérémy : le texte du lien WhatsApp et le message prérempli doivent pouvoir s'écrire à la main, et le bandeau doit pouvoir porter
-- un lien personnalisé (une adresse https:// de son choix). Le libellé, le message WhatsApp et l'adresse vivent dans bandeaux_site.valeurs
-- (lien_libelle, lien_texte, lien_url) : aucune colonne nouvelle.
-- À exécuter une seule fois, AVANT de publier la version de Gestion qui propose « Un lien libre » (sinon l'enregistrement est refusé).
-- Ne modifie aucune donnée existante. Idempotente. Le site (secrettravelandtour.com) ignore un lien d'une sorte qu'il ne connaît pas :
-- ordre de mise en ligne : cette migration, la fonction bandeau-site, le site, puis Gestion.
--
-- 1. bandeaux_site.lien accepte aussi 'url' (avant : aucun, page, whatsapp).
-- 2. bandeaux_site.valeurs : 4000 caractères au plus (avant : 2500), pour loger le libellé (40), le message WhatsApp (300) et l'adresse (300)
--    à côté d'un texte de 600 caractères qui compte double en JSON.
--
-- À lire avant (lecture seule) : les contraintes en place.
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'bandeaux_site'::regclass and conname in ('bandeaux_site_lien_check', 'bandeaux_site_valeurs_check');
--
-- Retour en arrière (seulement si aucun bandeau n'a lien = 'url' ni valeurs de plus de 2500 caractères) :
--   alter table bandeaux_site drop constraint bandeaux_site_lien_check,
--     add constraint bandeaux_site_lien_check check (lien in ('aucun', 'page', 'whatsapp'));
--   alter table bandeaux_site drop constraint bandeaux_site_valeurs_check,
--     add constraint bandeaux_site_valeurs_check check (jsonb_typeof(valeurs) = 'object' and length(valeurs::text) <= 2500);

begin;

alter table bandeaux_site drop constraint if exists bandeaux_site_lien_check;
alter table bandeaux_site add constraint bandeaux_site_lien_check check (lien in ('aucun', 'page', 'whatsapp', 'url'));

alter table bandeaux_site drop constraint if exists bandeaux_site_valeurs_check;
alter table bandeaux_site add constraint bandeaux_site_valeurs_check check (jsonb_typeof(valeurs) = 'object' and length(valeurs::text) <= 4000);

commit;
