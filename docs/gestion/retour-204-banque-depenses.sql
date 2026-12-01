-- Retour en arrière de la migration 204 (module Banque) : registre de dépenses, catégories et politiques des pièces supprimés. Le bucket
-- « banque-pieces » n'est retiré que s'il est vide (les pièces se suppriment d'abord depuis le stockage). Après retour-205. Se rejoue sans effet.
begin;
drop policy if exists "banque : lire les pièces" on storage.objects;
drop policy if exists "banque : ajouter une pièce" on storage.objects;
drop policy if exists "banque : supprimer une pièce" on storage.objects;
drop policy if exists "banque : remplacer une pièce" on storage.objects;
delete from storage.buckets b where b.id = 'banque-pieces' and not exists (select 1 from storage.objects o where o.bucket_id = b.id);
drop function if exists banque_categories_depart(uuid);
drop table if exists banque_depenses;
drop table if exists banque_categories;
commit;
