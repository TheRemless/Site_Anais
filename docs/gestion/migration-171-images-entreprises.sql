-- Gestion : migration 171, images des entreprises dans le Storage et reprise des valeurs de départ de Zwald (lot L3 de l'audit du 29.11.2026).
--
-- 1. Bucket « images-entreprises », privé : une image vit sous <entite_id>/<fichier>. Lecture par les membres de l'organisation de
--    l'entreprise, écriture, remplacement et suppression par l'administrateur de cette organisation seul (admin_de). Aucune politique
--    pour anon : aucun document public de l'outil ne lit d'image aujourd'hui. Une agence B ne lit, n'écrit ni ne supprime rien sous une
--    entreprise de A (docs/gestion/verif-images-entreprises.mjs).
-- 2. Reprise de Zwald : le code n'a plus aucune valeur de Zwald (js/defauts.mjs) ; ses trois entreprises reçoivent ici les valeurs de
--    départ d'avant le lot, une clé absente seulement (une clé déjà écrite n'est jamais touchée). Mêmes valeurs que REPRISE_ZWALD,
--    MOYENS_ZTP et TRADUCTIONS_ZTP de js/demo-anais.mjs, comparées par le contrôle : les réglages complétés de ZTP, Secret et Taxi restent
--    identiques (tests/instantanes/zwald-reglages-l3.json).
-- 3. Images de Zwald : chaque image dont le chemin est encore « assets/… » reçoit sa référence Storage dans images_stockage
--    ({ "apparence.logo": "<entite_id>/logo.png", … }). Le champ garde l'ancien chemin : c'est le repli de l'écran tant que le fichier
--    n'est pas téléversé (js/images-entreprise.mjs), et l'ancien écran le lit toujours. La migration ne déplace aucun fichier.
--
-- Mise en ligne : cette migration d'abord (l'écran d'avant le lot l'ignore : il lit les champs, qui gardent « assets/… », et aucune clé
-- ajoutée ne change ce qu'il complète), puis l'écran du lot L3 le même jour, puis le téléversement des images de Zwald (marche à part, hors
-- dépôt). Dans chaque état intermédiaire, Zwald garde ses règles et chaque document son logo. La migration se rejoue sans effet.
-- Retour en arrière : docs/gestion/retour-171-images-entreprises.sql.

begin;

-- 1. Bucket et politiques
insert into storage.buckets (id, name, public) values ('images-entreprises', 'images-entreprises', false) on conflict (id) do nothing;
update storage.buckets set public = false, file_size_limit = 2097152 where id = 'images-entreprises';
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then
    execute $q$update storage.buckets set allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'] where id = 'images-entreprises'$q$;
  end if;
end $$;

-- L'entreprise d'un objet : le premier dossier de son chemin, s'il est un uuid ; sinon aucune (aucune politique ne s'applique alors).
-- Écrit dans chaque politique plutôt que dans une fonction : aucune fonction de plus n'est ouverte aux comptes connectés.
drop function if exists entite_de_l_image(text);

drop policy if exists "images : lire dans son organisation" on storage.objects;
drop policy if exists "images : ajouter (administrateur)" on storage.objects;
drop policy if exists "images : remplacer (administrateur)" on storage.objects;
drop policy if exists "images : supprimer (administrateur)" on storage.objects;
create policy "images : lire dans son organisation" on storage.objects for select to authenticated
  using (bucket_id = 'images-entreprises' and organisation_de((case when split_part(name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(name, '/', 1)::uuid end)) = mon_organisation());
create policy "images : ajouter (administrateur)" on storage.objects for insert to authenticated
  with check (bucket_id = 'images-entreprises' and coalesce(admin_de((case when split_part(name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(name, '/', 1)::uuid end)), false));
create policy "images : remplacer (administrateur)" on storage.objects for update to authenticated
  using (bucket_id = 'images-entreprises' and coalesce(admin_de((case when split_part(name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(name, '/', 1)::uuid end)), false))
  with check (bucket_id = 'images-entreprises' and coalesce(admin_de((case when split_part(name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(name, '/', 1)::uuid end)), false));
create policy "images : supprimer (administrateur)" on storage.objects for delete to authenticated
  using (bucket_id = 'images-entreprises' and coalesce(admin_de((case when split_part(name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(name, '/', 1)::uuid end)), false));

-- 2. Reprise de Zwald : une clé absente reçoit la valeur d'avant le lot, à toute profondeur (comme repriseZwald de js/demo-anais.mjs).
create or replace function pg_temp.combler(base jsonb, ajout jsonb) returns jsonb language plpgsql as $f$
declare
  k text;
  v jsonb;
  sortie jsonb := case when jsonb_typeof(base) = 'object' then base else '{}'::jsonb end;
begin
  for k, v in select * from jsonb_each(ajout) loop
    if not sortie ? k then sortie := sortie || jsonb_build_object(k, v);
    elsif jsonb_typeof(v) = 'object' and jsonb_typeof(sortie -> k) = 'object' then sortie := jsonb_set(sortie, array[k], pg_temp.combler(sortie -> k, v));
    end if;
  end loop;
  return sortie;
end $f$;

create temporary table reprise_l3 (cle text primary key, valeur jsonb) on commit drop;
insert into reprise_l3 values
  ('reprise', $r${"taux":{"eur":1.058,"thb":40.54},"listes":{"devises":["CHF","EUR","THB","USD"]},"apparence":{"couleur":"#0b9999","couleur_clair":"#53b7b7"},"voucher":{"merci":"Thank you for booking with {entreprise}!\nWe wish you a wonderful day.","merci_transfert":"Thank you for booking with {entreprise}!\nWe wish you a wonderful journey.","note_transfert":"Your driver will be waiting for you at the meeting point.\nIf your plan changes, please let us know as soon as possible."},"options":{"thai":true},"paiement_chauffeur":{"avance":"Wise","frais_pct":3},"dossier":{"moyens_attente":["virement","wise","especes"]},"bandeau_site":{"type":"sea","modele":"sea-today"},"facture_locale":{"devise":"THB"},"exemples":"lanta"}$r$::jsonb), -- code-en-dur[Lanta, THB, CHF]: reprise Zwald
  ('moyens', $r$[{"id":"virement","label":"Virement bancaire"},{"id":"wise","label":"Wise"},{"id":"paypal","label":"PayPal"},{"id":"twint","label":"TWINT"},{"id":"postfinance","label":"PostFinance"},{"id":"especes","label":"Espèces"},{"id":"autre","label":"Autre"}]$r$::jsonb), -- code-en-dur[TWINT, PostFinance]: reprise Zwald
  ('qr', $r${"fr":["Un acompte de {acompte} % du montant total ({acompte_chf}) est demandé à la signature du devis. Il n\u0027est pas remboursable et doit être réglé dans un délai de {delai} jours. Le solde est à verser à la réception du carnet de voyage.\nModes de paiement :\n- Virement bancaire en CHF.\n- Paiement en EUR possible sur demande{indicatif}, par PayPal ou par virement bancaire.\n- **Paiement par Wise** : scannez le QR code et réglez en CHF ou en EUR.","Un acompte de {acompte}% de la facture (non-remboursable) est demandé à la signature du devis, payable à {delai} jours, le reste du montant est à verser à la réception du carnet de voyage.\nModes de paiement :\n- Virement bancaire en CHF.\n- Paiement en EUR (1 CHF = 1,10€) possible sur demande (via PayPal ou virement bancaire)\n- **Paiement facile avec un compte Wise** : scannez le QR code et réglez dans votre devise habituelle (CHF ou Euro). Je pourrai alors le changer en THB pour moi, sans frais supplémentaires pour vous."],"en":"A deposit of {acompte}% of the total amount ({acompte_chf}) is required when the quote is signed. It is non-refundable and must be paid within {delai} days. The balance is due when the travel booklet is delivered.\nPayment methods:\n- Bank transfer in CHF.\n- Payment in EUR on request{indicatif}, by PayPal or bank transfer.\n- **Pay with Wise**: scan the QR code and pay in CHF or EUR."}$r$::jsonb), -- code-en-dur[THB, CHF]: reprise Zwald
  ('email', $r${"fr":["Un acompte de {acompte} % du montant total est demandé à la signature du devis. Cet acompte est **non remboursable** et doit être réglé dans un délai de {delai} jours suivant l\u0027acceptation du devis.\nLe solde de {solde} % est à régler à la réception du carnet de voyage final.\n\nLe montant total de la prestation s\u0027élève à **{total}**{indicatif}.\nAfin d\u0027éviter les frais liés aux virements internationaux, le paiement peut être effectué facilement via **Wise**, en CHF ou en EUR, selon votre préférence.\n_Les coordonnées de paiement Wise sont indiquées dans l\u0027e-mail accompagnant le devis._"],"en":"A deposit of {acompte} % of the total amount is required when the quote is signed. This deposit is **non-refundable** and must be paid within {delai} days of acceptance.\nThe remaining {solde} % is due when the final travel booklet is delivered.\n\nThe total price of the services is **{total}**{indicatif}.\nTo avoid international transfer fees, you can pay through **Wise**, in CHF or EUR, as you prefer.\n_The Wise payment details are in the e-mail that came with the quote._"}$r$::jsonb); -- code-en-dur[CHF]: reprise Zwald

-- Les entreprises de l'organisation de Zwald (uuid de la migration 42).
create temporary table entreprises_l3 on commit drop as
  select e.id from entites e where e.organisation_id = '00000000-0000-0000-0000-00000000a000'; -- code-en-dur: reprise Zwald

-- Une entreprise de Zwald sans ligne de réglages recevait jusqu'ici les valeurs de départ de Zwald du code : elle reçoit une ligne vide,
-- que la reprise remplit comme les autres (sans elle, l'écran du lot lui donnerait les valeurs neutres : taux vides, EUR et USD).
insert into reglages (entite_id, valeur) select id, '{}'::jsonb from entreprises_l3 on conflict (entite_id) do nothing;

update reglages r set valeur = pg_temp.combler(r.valeur, (select valeur from reprise_l3 where cle = 'reprise'))
 where r.entite_id in (select id from entreprises_l3);

-- Liste des moyens jamais enregistrée d'une entreprise sur mesure : la liste complète d'avant.
update reglages r set valeur = jsonb_set(r.valeur, '{listes}', coalesce(case when jsonb_typeof(r.valeur -> 'listes') = 'object' then r.valeur -> 'listes' end, '{}'::jsonb) || jsonb_build_object('moyens', (select valeur from reprise_l3 where cle = 'moyens')))
 where r.entite_id in (select id from entreprises_l3)
   and jsonb_typeof(r.valeur #> '{listes,moyens}') is distinct from 'array'
   and coalesce(r.valeur ->> 'fonctionnement', '') not in ('excursions', 'taxi'); -- code-en-dur: reprise Zwald (façons de travailler, pas des slugs)

-- Conditions « qr » et « email » : leur traduction de départ (conditionsDocument), sauf version anglaise déjà écrite.
update reglages r set valeur = jsonb_set(r.valeur, '{textes,variantes}', (
    select jsonb_agg(case
      when jsonb_typeof(v) = 'object' and v ->> 'id' in ('qr', 'email') and not v ? 'traduction_depart' and coalesce(v ->> 'corps_en', '') = ''
        then v || jsonb_build_object('traduction_depart', (select valeur from reprise_l3 where cle = v ->> 'id'))
      else v end order by n)
    from jsonb_array_elements(r.valeur #> '{textes,variantes}') with ordinality as t(v, n)))
 where r.entite_id in (select id from entreprises_l3) and jsonb_typeof(r.valeur #> '{textes,variantes}') = 'array' and jsonb_array_length(r.valeur #> '{textes,variantes}') > 0;

-- 3. Références Storage des images encore servies depuis « assets/ » : <entite_id>/<fichier>, l'ancien chemin restant dans le champ.
update reglages r set valeur = jsonb_set(r.valeur, '{images_stockage}', coalesce(case when jsonb_typeof(r.valeur -> 'images_stockage') = 'object' then r.valeur -> 'images_stockage' end, '{}'::jsonb) || coalesce((
    select jsonb_object_agg(c.champ, r.entite_id::text || '/' || substr(r.valeur #>> c.chemin, 8))
      from (values ('apparence.logo', '{apparence,logo}'::text[]), ('apparence.titre_image', '{apparence,titre_image}'), ('apparence.qr_image', '{apparence,qr_image}'),
                   ('apparence.type_images.devis', '{apparence,type_images,devis}'), ('apparence.type_images.facture', '{apparence,type_images,facture}'), ('voucher.bandeau', '{voucher,bandeau}')) as c(champ, chemin)
     where coalesce(r.valeur #>> c.chemin, '') ~ '^assets/[A-Za-z0-9._-]+$'
       and not coalesce(r.valeur -> 'images_stockage', '{}'::jsonb) ? c.champ), '{}'::jsonb))
 where r.entite_id in (select id from entreprises_l3);

commit;
