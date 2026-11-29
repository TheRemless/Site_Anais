-- Retour arrière de la migration 159 (sites publics par organisation). À lancer APRÈS avoir redéployé les fonctions demande-site et bandeau-site
-- d'avant le lot (elles lisent SITE_ORGANISATION et SITE_ORIGINES) : sinon le site de Zwald n'est plus reconnu.
-- Les clés Turnstile posées dans Vault par site_poser_turnstile sont effacées avec leurs sites : les reposer en secret TURNSTILE_SECRET si besoin.
-- Les bandeaux dont une section n'est pas dans la liste de départ (islands, activities, transfers, rental, taxi) bloqueraient le retour de la contrainte :
-- ils sont d'abord ramenés à « tout le site » (cible = 'tout'), ce que le site affichait de plus proche.

begin;

drop trigger if exists controler_sections_bandeau on bandeaux_site;
drop function if exists controler_sections_bandeau();
update bandeaux_site set cible = 'tout', sections = '{}'
where not (sections <@ array['islands', 'activities', 'transfers', 'rental', 'taxi']);
alter table bandeaux_site drop constraint if exists bandeaux_site_sections_check;
alter table bandeaux_site add constraint bandeaux_site_sections_check check (sections <@ array['islands', 'activities', 'transfers', 'rental', 'taxi']);

alter table demandes_site drop column if exists page_privee;
drop trigger if exists reglages_garder_site_url on reglages;
drop function if exists reglages_garder_site_url();

do $$
begin
  if to_regclass('public.sites') is not null and to_regclass('vault.secrets') is not null then
    execute 'delete from vault.secrets where id in (select turnstile_secret_id from sites where turnstile_secret_id is not null)';
  end if;
end
$$;
drop function if exists site_poser_turnstile(uuid, text);
drop function if exists site_turnstile(uuid);
drop function if exists site_par_id(uuid);
drop function if exists site_de_l_origine(text);
drop table if exists sites;
drop function if exists site_effacer_cle();
drop function if exists controler_site();

-- Le réglage site_url écrit par la reprise reste dans reglages.valeur de Secret : l'écran d'avant ne le lit pas, il est sans effet.

commit;
