-- Gestion : retour de la migration 171 (lot L3). Retire les politiques et la fonction du bucket « images-entreprises », le bucket s'il est
-- vide, les références Storage (images_stockage) et les clés ajoutées par la reprise qui n'existaient pas avant le lot, tant qu'elles
-- gardent la valeur de la reprise (voir plus bas). Les valeurs écrites
-- dans des clés déjà connues (taux, devises, couleurs, textes des vouchers, liste des moyens, traduction de départ) restent : ce sont celles
-- que le code d'avant le lot complétait de lui-même, il les lit à l'identique.
-- Ordre : remettre l'écran d'avant le lot si l'on revient aussi sur l'écran (l'écran du lot sans ces clés perdrait les règles de Zwald).

begin;

drop policy if exists "images : lire dans son organisation" on storage.objects;
drop policy if exists "images : ajouter (administrateur)" on storage.objects;
drop policy if exists "images : remplacer (administrateur)" on storage.objects;
drop policy if exists "images : supprimer (administrateur)" on storage.objects;
drop function if exists entite_de_l_image(text);
delete from storage.buckets b where b.id = 'images-entreprises' and not exists (select 1 from storage.objects o where o.bucket_id = b.id);

-- Une clé ajoutée par la reprise n'est retirée que si elle a encore la valeur de la reprise (R395-08) : une règle changée dans Réglages
-- après la migration reste, une sous-clé ajoutée plus tard à « options » aussi. Deux exceptions, retirées quelle que soit leur valeur :
-- « exemples » et « facture_locale », dont la valeur de reprise est un nom de lieu et une devise propres à Zwald (le garde-fou anti
-- codé en dur refuse de les réécrire ici). L'écran d'avant le lot ne lit aucune de ces clés ; rejouer la 171 les remet.
update reglages r
   set valeur = (r.valeur - 'images_stockage' - 'facture_locale' - 'exemples')
     - (case when r.valeur -> 'options' = '{"thai": true}'::jsonb then 'options' else '' end)
     - (case when r.valeur -> 'paiement_chauffeur' = '{"avance": "Wise", "frais_pct": 3}'::jsonb then 'paiement_chauffeur' else '' end)
     - (case when r.valeur -> 'bandeau_site' = '{"type": "sea", "modele": "sea-today"}'::jsonb then 'bandeau_site' else '' end)
     || case when jsonb_typeof(r.valeur -> 'dossier') = 'object' and r.valeur #> '{dossier,moyens_attente}' = '["virement", "wise", "especes"]'::jsonb
             then jsonb_build_object('dossier', (r.valeur -> 'dossier') - 'moyens_attente') else '{}'::jsonb end
  from entites e
 where e.id = r.entite_id and e.organisation_id = '00000000-0000-0000-0000-00000000a000'; -- code-en-dur: reprise Zwald

commit;
