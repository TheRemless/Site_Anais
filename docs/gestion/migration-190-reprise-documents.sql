-- Gestion : migration 190, reprise des réglages de documents (lot L7 de l'audit du 29.11.2026, « documents, argent et lecture des demandes
-- sans Zwald »). Le code ne déduit plus du fonctionnement de l'entreprise la langue des mentions d'un document, la civilité imprimée, la
-- Booking confirmation des transferts sans partenaire, son image ni l'heure « around » d'un ramassage partagé : il lit des réglages
-- (src/gestion/js/documents-reglages-calc.mjs). Cette migration les écrit dans chaque entreprise existante avec la valeur que le code en
-- déduisait (repli190, même règle) ; le rendu ne change donc pas. Elle écrit aussi, quand l'entreprise ne les avait pas changés, les textes
-- de booking d'avant le lot (HISTORIQUE_190 de textes-voucher.mjs) dont le défaut devient neutre. Le WhatsApp de la personne responsable
-- n'est pas recopié : le code lit l'ancienne clé tant qu'elle est remplie, le nouvel écran écrit la nouvelle et vide l'ancienne.
-- Aucune organisation ni entreprise n'est nommée : toute entreprise sans bloc « documents » est reprise une fois, la règle est la même pour
-- toutes. Une entreprise qui a déjà le bloc (créée par un modèle après le lot, ou déjà reprise) n'est pas touchée : la migration se rejoue
-- sans effet. Ce qui a été changé (textes ajoutés avec leur valeur d'avant, voucher ou textes absents) est noté dans documents.reprise_190
-- pour que le retour rende les réglages d'avant à l'octet.
-- Tolérante à l'ancien écran : l'ancien code ignore ces clés ; l'ancien écran de réglages qui écrit l'ancienne clé du WhatsApp reste lu
-- (whatsappResponsable la lit d'abord).
-- Mise en ligne : cette migration d'abord (sa garde arrête avant tout changement visible ; l'ancien écran ignore les clés qu'elle écrit),
-- puis le nouvel écran. L'inverse rend aussi la même chose (repli190), mais la garde arriverait trop tard.
-- Retour en arrière : docs/gestion/retour-190-reprise-documents.sql. Contrôle : docs/gestion/verif-reprise-documents.mjs.

begin;

do $$
begin
  if to_regclass('public.reglages') is null then
    raise exception 'migration 190 : table reglages absente';
  end if;
end $$;

-- Garde de la relecture R394-03 : le nouvel écran retire deux choses que Zwald imprime aujourd'hui si sa base n'a pas la donnée attendue.
--   * un devis sans lien CGV n'imprime plus la phrase d'acceptation livrée par défaut : toute entreprise sur mesure qui a déjà émis un devis
--     doit avoir conditions.cgv_url, ou une phrase libelles.cgv écrite à la main ;
--   * un voucher, une booking ou un message sans devise n'imprime plus de devise de secours : toute entreprise hors sur mesure devrait avoir
--     la sienne.
-- Une entreprise sur mesure sans lien CGV arrête la migration (liste dans le message) : corriger ses réglages, ou accepter l'écart en jouant
-- « set gestion.reprise_l7 = 'ecarts_acceptes'; » dans la même session avant la migration. La devise manquante, la photo, le logo, le
-- WhatsApp et l'e-mail manquants sont signalés sans arrêter (les données de départ des contrôles n'ont pas de devise chez Secret et Taxi) :
-- la requête obligatoire du runbook de la PR 394 les vérifie en production avant la migration.
do $$
declare
  livrees constant text[] := array[
    'Le client reconnaît avoir pris connaissance des [Conditions Générales de Vente]({cgv_url}) de {entreprise} et les accepter sans réserve. La signature du présent devis vaut acceptation des CGV et engagement contractuel.',
    'The client acknowledges having read the [Terms and Conditions]({cgv_url}) of {entreprise} and accepts them in full. Signing this quote constitutes acceptance of the Terms and Conditions and a binding commitment.'];
  ecarts text;
  sans_devise text;
  mise_en_page text;
begin
  select string_agg(format('%s (%s) : sans lien CGV', e.nom, e.organisation_id), '; ' order by e.nom)
    into ecarts
    from reglages r join entites e on e.id = r.entite_id
   where jsonb_typeof(r.valeur) = 'object' and jsonb_typeof(r.valeur -> 'documents') is distinct from 'object'
     and coalesce(nullif(r.valeur ->> 'fonctionnement', ''), 'sur_mesure') = 'sur_mesure'
     and exists (select 1 from documents d where d.entite_id = e.id and d.type = 'devis')
     and coalesce(btrim(r.valeur #>> '{conditions,cgv_url}'), '') = ''
     and (coalesce(btrim(r.valeur #>> '{libelles,cgv}'), '') = '' or r.valeur #>> '{libelles,cgv}' = any (livrees));
  if ecarts is not null and coalesce(current_setting('gestion.reprise_l7', true), '') <> 'ecarts_acceptes' then
    raise exception 'migration 190 : ces entreprises perdraient une mention imprimée avec le nouvel écran : %. Corriger leurs réglages, ou jouer « set gestion.reprise_l7 = ''ecarts_acceptes''; » avant la migration.', ecarts;
  end if;
  select string_agg(e.nom, ', ' order by e.nom)
    into sans_devise
    from reglages r join entites e on e.id = r.entite_id
   where jsonb_typeof(r.valeur) = 'object' and jsonb_typeof(r.valeur -> 'documents') is distinct from 'object'
     and coalesce(nullif(r.valeur ->> 'fonctionnement', ''), 'sur_mesure') <> 'sur_mesure' and coalesce(btrim(r.valeur ->> 'devise'), '') = '';
  if sans_devise is not null then
    raise notice 'migration 190 : sans devise, les vouchers, bookings et messages de ces entreprises n''impriment plus de devise de secours : %', sans_devise;
  end if;
  select string_agg(e.nom, ', ' order by e.nom)
    into mise_en_page
    from reglages r join entites e on e.id = r.entite_id
   where jsonb_typeof(r.valeur) = 'object' and jsonb_typeof(r.valeur -> 'documents') is distinct from 'object'
     and coalesce(nullif(r.valeur ->> 'fonctionnement', ''), 'sur_mesure') <> 'sur_mesure'
     and (coalesce(r.valeur #>> '{voucher,bandeau}', '') = '' and coalesce(r.valeur #>> '{apparence,logo}', '') = ''
          or coalesce(r.valeur #>> '{voucher,whatsapp}', r.valeur #>> '{emetteur,telephone}', '') = '' and coalesce(r.valeur #>> '{voucher,email}', '') = '');
  if mise_en_page is not null then
    raise notice 'migration 190 : sans photo ni logo, ou sans WhatsApp ni e-mail de voucher, la Booking confirmation de ces entreprises change de mise en page : %', mise_en_page;
  end if;
end $$;

create or replace function pg_temp.reprise_190(v jsonb) returns jsonb language plpgsql as $$
declare
  hors boolean := coalesce(nullif(v ->> 'fonctionnement', ''), 'sur_mesure') <> 'sur_mesure';
  voucher jsonb := case when jsonb_typeof(v -> 'voucher') = 'object' then v -> 'voucher' else '{}'::jsonb end;
  textes jsonb := case when jsonb_typeof(v #> '{voucher,textes}') = 'object' then v #> '{voucher,textes}' else '{}'::jsonb end;
  -- Les défauts d'avant le lot, mot pour mot (textes-voucher.mjs, HISTORIQUE_190).
  historique constant jsonb := $h${
    "b_paiement_wise": "(or you can pay through Wise with a 3% fee, please inform us before)",
    "b_merci": "Thank you for choosing {ENTREPRISE} – we look forward to driving you safely and comfortably to your destination! 🚐✨",
    "m_paiement": "Payment will be collected in cash directly by the driver (or you can pay through Wise before your transfer (3% fee), please let us know before.)"
  }$h$::jsonb;
  avant jsonb := '{}'::jsonb;
  k text;
begin
  if jsonb_typeof(v -> 'documents') = 'object' then
    return v;
  end if;
  for k in select jsonb_object_keys(historique) order by 1 loop
    if jsonb_typeof(textes -> k) is distinct from 'string' or btrim(textes ->> k) = '' then
      avant := avant || jsonb_build_object(k, coalesce(textes -> k, 'null'::jsonb));
      textes := textes || jsonb_build_object(k, historique -> k);
    end if;
  end loop;
  voucher := jsonb_build_object('pickup_environ', hors, 'booking_direct', hors, 'booking_image', case when hors then 'assets/secret-lignes.png' else '' end)
             || voucher || jsonb_build_object('textes', textes);
  return (case when jsonb_typeof(v) = 'object' then v else '{}'::jsonb end)
         || jsonb_build_object('documents', jsonb_build_object('langue', case when hors then 'en' else 'fr' end, 'civilite', not hors, 'reprise_190',
           jsonb_build_object('textes', avant, 'voucher', coalesce(jsonb_typeof(v -> 'voucher') = 'object', false), 'voucher_textes', coalesce(jsonb_typeof(v #> '{voucher,textes}') = 'object', false))), 'voucher', voucher);
end $$;

update reglages
   set valeur = pg_temp.reprise_190(valeur)
 where jsonb_typeof(valeur) = 'object' and jsonb_typeof(valeur -> 'documents') is distinct from 'object';

commit;
