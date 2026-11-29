-- Retour en arrière de la migration 137 : le bucket temporaire revient aux seules images de 5 Mo (voucher). La fonction refuse alors les
-- documents au dépôt (rien n'est parti, le message est retiré) ; les photos de 5 Mo au plus passent toujours.
begin;
update storage.buckets set file_size_limit = 5242880 where id = 'whatsapp-sortant';
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then
    execute $q$update storage.buckets set allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'] where id = 'whatsapp-sortant'$q$;
  end if;
end $$;
commit;
