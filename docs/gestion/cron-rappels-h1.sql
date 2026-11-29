-- Gabarit du job pg_cron « rappels-h1 » (lot L14, 29.11.2026). C'est le job MODÈLE : les trois autres jobs se déduisent de sa commande.
-- Il n'existait que dans la base. Ce fichier sert à le poser sur une base qui ne l'a pas (nouvelle base, restauration, préproduction).
-- Sur une base en service, le job est déjà là : le bloc 2 s'arrête sans rien changer. Ne le retirez pas pour le reposer sans raison.
--
-- Ce gabarit est reconstitué d'après ce qu'attendent la fonction « rappels » et les fichiers qui recopient le job. La commande en service n'est
-- dans aucun fichier : avant de s'y fier pour la production, comparez-la avec le bloc 1 (le jeton y est masqué).
--
-- AVANT D'EXÉCUTER, remplacer les deux variables du bloc 2 dans SQL Editor, jamais dans ce fichier (dépôt public) :
--   __ADRESSE_PROJET__   adresse du projet, sans barre finale : https://identifiant-de-projet.supabase.co
--                        (identifiant : Supabase, le projet, Project Settings, General, Reference ID)
--   __JETON_CRON__       la valeur du secret de fonction RAPPELS_SECRET (16 caractères au moins, lettres, chiffres et + / = . _ - seulement).
--                        Nouvelle base : en créer un (openssl rand -hex 32), puis supabase secrets set RAPPELS_SECRET=...
-- APRÈS : SQL Editor garde les requêtes. Ne pas enregistrer celle-ci en extrait, vider l'éditeur, et supprimer la requête de son historique
-- ou de ses extraits privés si elle y apparaît (comportement de l'éditeur en ligne non vérifié). Un jeton resté lisible se remplace : nouveau
-- secret RAPPELS_SECRET, puis les jobs reposés.
-- Prérequis : les extensions pg_cron et pg_net, la migration 31, la fonction « rappels » déployée.

-- 1. Lecture (sans le jeton) : les jobs actuels.
select jobname, schedule, active, regexp_replace(command, 'Bearer [^"'' ]+', 'Bearer ***', 'g') as commande
from cron.job order by jobname;

-- 2. Le job. Rien n'est écrit si une variable n'est pas remplacée ou si le job existe déjà (cron.schedule l'écraserait en silence).
do $gabarit$
declare
  adresse text := '__ADRESSE_PROJET__';
  jeton text := '__JETON_CRON__';
begin
  if adresse !~ '^https?://[A-Za-z0-9.-]+(:[0-9]+)?$' then raise exception 'adresse du projet à renseigner (https://identifiant-de-projet.supabase.co, sans barre finale) : rien n''est changé'; end if;
  if jeton !~ '^[A-Za-z0-9+/=._-]{16,}$' or left(jeton, 2) = '__' then raise exception 'jeton du cron à renseigner : rien n''est changé'; end if;
  if exists (select 1 from cron.job where jobname = 'rappels-h1') then raise exception 'rappels-h1 existe déjà : rien n''est changé'; end if;
  -- La forme de la commande compte, les autres fichiers la réécrivent :
  --   l'adresse finit par /functions/v1/rappels suivie d'une apostrophe   (cron-whatsapp-reprise.sql la remplace par whatsapp) ;
  --   le corps est exactement {"type":"h1"}, sans espace                  (ameliorations.md le remplace tel quel) ;
  --   le jeton suit « Bearer » dans l'en-tête Authorization               (les lectures le masquent) ;
  --   30 secondes d'attente : les 5 secondes par défaut de pg_net ont fait échouer un envoi le 11.11.2026 (migration 23).
  perform cron.schedule('rappels-h1', '*/5 * * * *', format(
    $commande$select net.http_post(url := %L, headers := %L::jsonb, body := '{"type":"h1"}'::jsonb, timeout_milliseconds := 30000);$commande$,
    adresse || '/functions/v1/rappels',
    json_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || jeton)::text
  ));
end $gabarit$;

-- 3. Contrôle : rappels-h1, toutes les 5 minutes, jeton masqué. Puis, après 5 minutes (status_code 200 attendu) :
select jobname, schedule, active, regexp_replace(command, 'Bearer [^"'' ]+', 'Bearer ***', 'g') as commande
from cron.job where jobname = 'rappels-h1';
-- select r.status_code, left(r.content, 200), r.created from net._http_response r order by r.created desc limit 5;

-- 4. Les trois autres jobs, dans cet ordre (aucun jeton à ressaisir : la commande est recopiée de rappels-h1).
--   rappels-auto, chaque heure. cron-rappels-auto.sql part de l'ancien job « rappels-veille » : sur une base neuve, il n'existe pas, utiliser :
--     select cron.schedule('rappels-auto', '0 * * * *', replace(command, '{"type":"h1"}', '{"type":"auto"}'))
--     from cron.job where jobname = 'rappels-h1' and not exists (select 1 from cron.job where jobname = 'rappels-auto');
--   whatsapp-reprise, toutes les 5 minutes (option WhatsApp, après la migration 64) : exécuter cron-whatsapp-reprise.sql.
--   ameliorations-suivi, toutes les 10 minutes (option Améliorations, après la migration 56) :
--     select cron.schedule('ameliorations-suivi', '*/10 * * * *', replace(command, '{"type":"h1"}', '{"type":"ameliorations"}'))
--     from cron.job where jobname = 'rappels-h1' and not exists (select 1 from cron.job where jobname = 'ameliorations-suivi');

-- Retour en arrière :
-- select cron.unschedule('rappels-h1');
