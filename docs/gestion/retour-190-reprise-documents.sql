-- Retour en arrière de la migration 190 (lot L7) : chez les entreprises reprises (documents.reprise_190), retire le bloc « documents » et
-- les clés de voucher que la reprise a écrites. Un texte de booking qu'elle a écrit et qui n'a pas changé depuis reprend sa valeur d'avant
-- (ou disparaît) ; un voucher ou des textes absents avant redeviennent absents s'ils sont vides. Le WhatsApp de la personne responsable
-- revient dans voucher.whatsapp_anais quand le nouvel écran l'avait vidée. Une entreprise créée par un modèle après le lot n'est pas
-- touchée (l'ancien code ignore ses clés). Se rejoue sans effet. À exécuter avec l'ancien code de l'écran.

begin;

create or replace function pg_temp.retour_190(v jsonb) returns jsonb language plpgsql as $$
declare
  voucher jsonb := case when jsonb_typeof(v -> 'voucher') = 'object' then v -> 'voucher' else '{}'::jsonb end;
  textes jsonb := case when jsonb_typeof(v #> '{voucher,textes}') = 'object' then v #> '{voucher,textes}' else '{}'::jsonb end;
  historique constant jsonb := $h${
    "b_paiement_wise": "(or you can pay through Wise with a 3% fee, please inform us before)",
    "b_merci": "Thank you for choosing {ENTREPRISE} – we look forward to driving you safely and comfortably to your destination! 🚐✨",
    "m_paiement": "Payment will be collected in cash directly by the driver (or you can pay through Wise before your transfer (3% fee), please let us know before.)"
  }$h$::jsonb;
  reprise jsonb := v #> '{documents,reprise_190}';
  k text;
  ancienne constant text := 'whatsapp_anais'; -- code-en-dur[Anaïs]: nom de la clé historique, lu pour la reprise
  x jsonb;
begin
  if jsonb_typeof(reprise) is distinct from 'object' then
    return v;
  end if;
  for k, x in select * from jsonb_each(case when jsonb_typeof(reprise -> 'textes') = 'object' then reprise -> 'textes' else '{}'::jsonb end) loop
    if textes -> k = historique -> k then
      textes := case when x = 'null'::jsonb then textes - k else textes || jsonb_build_object(k, x) end;
    end if;
  end loop;
  if coalesce(btrim(voucher ->> ancienne), '') = '' and coalesce(btrim(voucher ->> 'whatsapp_responsable'), '') <> '' then
    voucher := voucher || jsonb_build_object(ancienne, voucher -> 'whatsapp_responsable');
  end if;
  voucher := voucher - 'whatsapp_responsable' - 'pickup_environ' - 'booking_direct' - 'booking_image' - 'booking_couleurs' - 'textes';
  if textes <> '{}'::jsonb or (reprise -> 'voucher_textes') = 'true'::jsonb then
    voucher := voucher || jsonb_build_object('textes', textes);
  end if;
  if voucher = '{}'::jsonb and (reprise -> 'voucher') = 'false'::jsonb then
    return v - 'documents' - 'voucher';
  end if;
  return (v - 'documents') || jsonb_build_object('voucher', voucher);
end $$;

update reglages
   set valeur = pg_temp.retour_190(valeur)
 where jsonb_typeof(valeur) = 'object' and jsonb_typeof(valeur #> '{documents,reprise_190}') = 'object';

commit;
