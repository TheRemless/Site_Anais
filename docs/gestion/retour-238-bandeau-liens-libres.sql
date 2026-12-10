-- Gestion : retour de la migration 238. Rejouable. Les bandeaux restent : un lien libre devient « aucun lien », le libellé et le message écrits à
-- la main sont retirés (le site reprend les libellés de départ). Le libellé d'un lien vers une page, qui existait avant la 238, est gardé.
begin;
update bandeaux_site set lien = 'aucun' where lien = 'url';
update bandeaux_site set valeurs = valeurs - 'lien_url' - 'lien_texte' where valeurs ?| array['lien_url', 'lien_texte'];
update bandeaux_site set valeurs = valeurs - 'lien_libelle' where lien <> 'page' and valeurs ? 'lien_libelle';
alter table bandeaux_site drop constraint if exists bandeaux_site_lien_check;
alter table bandeaux_site add constraint bandeaux_site_lien_check check (lien in ('aucun', 'page', 'whatsapp'));
alter table bandeaux_site drop constraint if exists bandeaux_site_valeurs_check;
alter table bandeaux_site add constraint bandeaux_site_valeurs_check check (jsonb_typeof(valeurs) = 'object' and length(valeurs::text) <= 2500);
commit;
