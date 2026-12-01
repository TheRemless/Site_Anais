-- Retour arrière de la migration 194 (demandes d'essai). À lancer APRÈS avoir retiré la fonction demande-essai (ou en même temps) : sans
-- deposer_demande_essai, elle répond « indisponible » au prospect et n'écrit rien.
-- Efface les demandes reçues (données de prospects) et la clé Turnstile du formulaire dans Vault. Les notifications déjà envoyées à l'éditeur
-- restent dans sa cloche jusqu'à leur purge à 90 jours ; leur type est retiré seulement s'il n'en reste aucune.
-- Rejouable sans effet.

begin;

do $$
begin
  if to_regclass('public.essai_reglages') is not null and to_regclass('vault.secrets') is not null then
    execute 'delete from vault.secrets where id in (select turnstile_secret_id from essai_reglages where turnstile_secret_id is not null)';
  end if;
end
$$;
drop function if exists deposer_demande_essai(jsonb, text, uuid);
drop function if exists noter_essai(text);
drop function if exists purger_demandes_essai();
drop function if exists essai_turnstile();
drop function if exists essai_config();
drop function if exists essai_poser_turnstile(text, text);
drop table if exists essai_reglages;
drop function if exists essai_reglages_dater();
drop table if exists demandes_essai;
drop function if exists demande_essai_suivre();
delete from notifications_types t where t.type in ('plateforme.essai_demande', 'plateforme.essai_plafond')
  and not exists (select 1 from notifications n where n.type = t.type);

commit;
