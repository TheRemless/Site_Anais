-- Gestion : migration 137 (29.11.2026), photo et document joints depuis le champ de saisie de la boîte WhatsApp (WA-01, médias).
-- À exécuter une seule fois, APRÈS la migration 73 (bucket « whatsapp-sortant ») et la 136. Idempotente. Ne modifie aucune donnée.
-- Retour : retour-137-whatsapp-pieces.sql. Vérification : verif-whatsapp-pieces.mjs (Postgres en mémoire).
--
-- La pièce passe par la fonction « whatsapp-envoi » (mêmes gardes que le texte et le voucher), qui la dépose dans le bucket privé
-- temporaire « whatsapp-sortant » le temps que Telnyx la télécharge (URL signée de 15 minutes), puis l'efface (statut remis, lu ou échec,
-- au plus tard la purge après une heure). Le bucket accepte désormais les documents que Meta prend (PDF, Word, Excel, PowerPoint, texte),
-- jusqu'à 16 Mo ; les images restent bornées à 5 Mo par la fonction (limite de Meta). Toujours aucune politique : seule la clé de service
-- y lit et y écrit.
begin;

update storage.buckets set public = false, file_size_limit = 16777216 where id = 'whatsapp-sortant';
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then
    execute $q$update storage.buckets set allowed_mime_types = array[
      'image/png', 'image/jpeg', 'image/webp',
      'application/pdf', 'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'text/plain'
    ] where id = 'whatsapp-sortant'$q$;
  end if;
end $$;

-- Comme la 73 : une politique de storage.objects qui nommerait ce bucket l'ouvrirait. La migration s'arrête et la nomme.
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and (coalesce(qual, '') like '%whatsapp-sortant%' or coalesce(with_check, '') like '%whatsapp-sortant%') loop
    raise exception 'Politique « % » sur whatsapp-sortant : le bucket doit rester sans politique.', p.policyname;
  end loop;
end $$;

commit;
