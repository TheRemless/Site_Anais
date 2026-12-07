-- Gestion : migration 281 (07.12.2026), « Prochaine étape » de la liste des dossiers : le résumé dit si le devis ou la facture reste à envoyer.
-- La liste n'a pas les documents (ils se chargent à l'ouverture d'un dossier) : elle ne pouvait pas proposer « Envoyer le devis » ni « Envoyer la
-- facture ». Deux colonnes dans dossiers_resume, vraies quand le DERNIER devis (la DERNIÈRE facture), même ordre que recalculer_dossier, n'a pas
-- de date d'envoi. Elles se calculent à chaque écriture du résumé, par un déclencheur sur dossiers_resume : le calcul de l'argent
-- (recalculer_dossier, migration 266) ne change pas, et tout ce qui le relance les remet à jour. Elles se lisent comme le résumé (finances.voir).
-- À exécuter une seule fois, APRÈS la 266, avant ou après la mise en ligne de l'outil (sans elle, aucun envoi n'est proposé). Idempotente.
-- Retour : retour-281-resume-envois.sql. Contrôle : verif-resume-envois.mjs.
begin;

do $$
begin
  if to_regprocedure('public.recalculer_dossier(uuid)') is null or not exists (select 1 from information_schema.columns where table_name = 'dossiers_resume' and column_name = 'garde') then
    raise exception 'migration 281 : jouer d''abord la migration 266';
  end if;
end $$;

alter table dossiers_resume add column if not exists devis_a_envoyer boolean not null default false;
alter table dossiers_resume add column if not exists facture_a_envoyer boolean not null default false;

create or replace function dossiers_resume_envois() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.devis_a_envoyer := coalesce((select envoye_le is null from documents where dossier_id = new.dossier_id and type = 'devis' order by date_emission desc, created_at desc limit 1), false);
  new.facture_a_envoyer := coalesce((select envoye_le is null from documents where dossier_id = new.dossier_id and type = 'facture' order by date_emission desc, created_at desc limit 1), false);
  return new;
end
$$;
revoke all on function dossiers_resume_envois() from public, anon, authenticated;
drop trigger if exists envois on dossiers_resume;
create trigger envois before insert or update on dossiers_resume for each row execute function dossiers_resume_envois();

-- Les résumés déjà là : le déclencheur calcule les deux colonnes.
update dossiers_resume set devis_a_envoyer = devis_a_envoyer;

commit;
