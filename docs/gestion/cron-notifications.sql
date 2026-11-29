-- Notifications : distributeur chaque minute et purge à 90 jours chaque nuit (lot L19, 29.11.2026).
-- À exécuter APRÈS les migrations 177 et 178 et le déploiement de la fonction « notifications ». Tant qu'aucun émetteur n'est branché
-- (lot L21), le distributeur ne trouve rien à envoyer : ce job peut être posé en avance, il ne change rien.
-- Aucun secret ici : la commande (URL du projet, en-tête Authorization, délai) est recopiée du job rappels-h1 existant. Seuls l'adresse de la
-- fonction et le corps changent. La fonction « notifications » accepte le même jeton que « rappels » (RAPPELS_SECRET ou clé de service).

-- 1. Lecture (sans le jeton) : les jobs actuels.
select jobname, schedule, active, regexp_replace(command, 'Bearer [^"'' ]+', 'Bearer ***', 'g') as commande
from cron.job order by jobname;

-- 2. Les jobs, en une transaction : si l'adresse ou le corps de rappels-h1 ne sont pas trouvés, rien ne change.
do $$
declare
  modele text;
  cmd text;
begin
  select command into modele from cron.job where jobname = 'rappels-h1';
  if modele is null then raise exception 'job rappels-h1 introuvable : rien n''est changé'; end if;
  if exists (select 1 from cron.job where jobname in ('notifications-distribuer', 'notifications-purge')) then
    raise exception 'un job notifications existe déjà : rien n''est changé';
  end if;
  cmd := regexp_replace(modele, '/functions/v1/rappels([''"])', '/functions/v1/notifications\1');
  if cmd = modele then raise exception 'adresse /functions/v1/rappels introuvable dans rappels-h1 : rien n''est changé'; end if;
  modele := cmd;
  cmd := regexp_replace(modele, '"type"\s*:\s*"h1"', '"mode": "distribuer"');
  if cmd = modele then raise exception 'corps {"type": "h1"} introuvable dans rappels-h1 : rien n''est changé'; end if;
  -- Chaque minute : les push normaux partent à la fin de leur fenêtre de regroupement, à une minute près. L'urgent n'attend pas ce job
  -- (_socle/notifier.js réveille la fonction aussitôt) ; le job rattrape un réveil manqué.
  perform cron.schedule('notifications-distribuer', '* * * * *', cmd);
  -- Chaque nuit à 3 h 17 UTC, en SQL direct (pas d'appel réseau) : notifications de plus de 90 jours et leurs envois.
  perform cron.schedule('notifications-purge', '17 3 * * *', 'select purger_notifications()');
end $$;

-- 2 bis. Facultatif (R382-10) : réveil immédiat du distributeur par la base, pour l'urgent écrit par un déclencheur. Deux secrets Vault,
-- à poser à la main dans l'éditeur SQL, valeurs jamais écrites dans le dépôt : l'adresse de la fonction et le jeton du cron.
-- select vault.create_secret('https://<projet>.supabase.co/functions/v1/notifications', 'notifications_url');
-- select vault.create_secret('<RAPPELS_SECRET>', 'notifications_jeton');
-- Sans eux, l'urgent écrit en SQL part au passage suivant du job (une minute au plus) ; celui écrit par notifier.js part aussitôt.

-- 3. Contrôle : notifications-distribuer vers /functions/v1/notifications avec {"mode": "distribuer"}, puis les derniers passages.
select jobname, schedule, active, regexp_replace(command, 'Bearer [^"'' ]+', 'Bearer ***', 'g') as commande
from cron.job where jobname like 'notifications-%';
-- Après 2 minutes (status_code 200 attendu, corps { "ok": true, "groupes": 0, ... }) :
-- select r.status_code, left(r.content, 200), r.created from net._http_response r order by r.created desc limit 5;

-- Retour en arrière :
-- select cron.unschedule('notifications-distribuer');
-- select cron.unschedule('notifications-purge');
-- delete from vault.secrets where name in ('notifications_url', 'notifications_jeton');
