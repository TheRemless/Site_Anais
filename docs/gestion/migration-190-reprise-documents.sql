-- Gestion : migration 190, reprise des réglages de documents (lot L7 de l'audit du 29.11.2026, « documents, argent et lecture des demandes
-- sans Zwald »). Le code ne déduit plus du fonctionnement de l'entreprise la langue des mentions d'un document, la civilité imprimée, la
-- Booking confirmation des transferts sans partenaire, son image ni l'heure « around » d'un ramassage partagé : il lit des réglages
-- (src/gestion/js/documents-reglages-calc.mjs). Cette migration les écrit dans chaque entreprise existante avec la valeur que le code en
-- déduisait (repli190, même règle) ; le rendu ne change donc pas. Elle écrit aussi, quand l'entreprise ne les avait pas changés, les textes
-- de booking d'avant le lot (HISTORIQUE_190 de textes-voucher.mjs) dont le défaut devient neutre, et recopie voucher.whatsapp_anais dans
-- voucher.whatsapp_responsable.
-- Aucune organisation ni entreprise n'est nommée : toute entreprise sans bloc « documents » est reprise une fois, la règle est la même pour
-- toutes. Une entreprise qui a déjà le bloc (créée par un modèle après le lot, ou déjà reprise) n'est pas touchée : la migration se rejoue
-- sans effet. Ce qui a été changé (textes ajoutés avec leur valeur d'avant, voucher ou textes absents) est noté dans documents.reprise_190
-- pour que le retour rende les réglages d'avant à l'octet.
-- Tolérante à l'ancien écran : l'ancien code ignore ces clés ; l'ancien écran de réglages qui écrit voucher.whatsapp_anais reste lu
-- (whatsappResponsable lit l'ancienne clé d'abord).
-- Mise en ligne : le nouvel écran d'abord (sans bloc « documents », il rend la même chose grâce à repli190), puis cette migration.
-- Retour en arrière : docs/gestion/retour-190-reprise-documents.sql. Contrôle : docs/gestion/verif-reprise-documents.mjs.

begin;

do $$
begin
  if to_regclass('public.reglages') is null then
    raise exception 'migration 190 : table reglages absente';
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
  ancienne constant text := 'whatsapp_anais'; -- code-en-dur[Anaïs]: nom de la clé historique, lu pour la reprise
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
  if coalesce(btrim(voucher ->> 'whatsapp_responsable'), '') = '' and coalesce(btrim(voucher ->> ancienne), '') <> '' then
    voucher := voucher || jsonb_build_object('whatsapp_responsable', voucher -> ancienne);
  end if;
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
