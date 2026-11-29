-- Gestion : migration 158, reprise des consignes de l'agent de Zwald dans ses réglages (lot L5 de l'audit du 29.11.2026).
-- Le code de l'agent et du tri WhatsApp ne contient plus aucune règle d'une agence (supabase/functions/agent/reglages-agent.js) : chaque
-- texte vit dans reglages.valeur.assistant_voix de l'entreprise, vide par défaut pour une agence neuve. Cette migration écrit les textes
-- d'avant le lot dans les réglages de ZTP, de Secret et de Taxi, pour que leurs prompts restent identiques au caractère près
-- (tests/gestion-l5-instantanes.test.js). Une clé déjà présente n'est jamais touchée (la voix fr ou en aussi quand elle est vide) : la
-- migration se rejoue sans effet et ne remplace aucun texte écrit à la main. Les fiches d'apporteur de ces entreprises reçoivent
-- contact.commission_apporteur = 'aucune' (aucun accord, D16), sauf si la fiche dit déjà autre chose.
-- Les valeurs sont celles de tests/instantanes/zwald-reprise-158.json ; docs/gestion/verif-reprise-consignes.mjs vérifie qu'elles sont
-- écrites à l'identique. Les entreprises sont celles de l'organisation de Zwald (uuid de la migration 42), trouvées par leur slug. -- code-en-dur: reprise Zwald
-- À déployer avec les fonctions agent et whatsapp du lot L5 (avant : l'ancien code ignore ces clés, sans effet).
-- Retour en arrière : docs/gestion/retour-158-reprise-consignes.sql.

begin;

create or replace function pg_temp.reprendre_consignes(p_slug text, p_ajout jsonb) returns void language sql as $$
  update reglages r
     set valeur = jsonb_set(
       case when jsonb_typeof(r.valeur) = 'object' then r.valeur else '{}'::jsonb end,
       '{assistant_voix}',
       p_ajout || (
         case when jsonb_typeof(r.valeur -> 'assistant_voix') = 'object' then r.valeur -> 'assistant_voix' else '{}'::jsonb end
         - array(select k from jsonb_each(case when jsonb_typeof(r.valeur -> 'assistant_voix') = 'object' then r.valeur -> 'assistant_voix' else '{}'::jsonb end) as v(k, x)
                 where k in ('fr', 'en') and p_ajout ? k and jsonb_typeof(x) = 'string' and btrim(x #>> '{}') = '')
       ))
    from entites e
   where e.id = r.entite_id and e.slug = p_slug and e.organisation_id = '00000000-0000-0000-0000-00000000a000';
$$;

select pg_temp.reprendre_consignes('ztp', $r${"signer": true, "metier": "une organisatrice de voyages sur mesure", "langue_reponse": "", "suggestion_vente": true, "fr": "Vouvoiement toujours, ton chaleureux et concret. Ouverture « Bonjour Prénom, » puis « Merci beaucoup pour votre message 😊 ». « Je » plutôt que « nous ». Les services en liste, une ligne chacun avec une flèche →. Un ou deux emoji par paragraphe au plus, jamais en rafale. Pas de superlatif touristique (paradisiaque, inoubliable, authentique), pas de pression commerciale. Quand elle ne sait pas, elle dit qu'elle va se renseigner. Fin : « N'hésitez pas à me répondre directement ici » puis « Belle journée, {prenom}, {entreprise} 🌴 ».", "en": "Warm, concrete, plain English. Open with \"Hello Firstname,\" and \"Thank you so much for your message 😊\". \"I\" rather than \"we\". Services as a list, one line each with a →. One or two emoji per paragraph at most. No tourist superlatives, no sales pressure. If something is unknown, say you'll look into it. End with \"Feel free to reply here\" then \"Have a nice day, {prenom}, {entreprise} 🌴\".", "consignes": {"lieux": "Chez Taxi, une excursion (un aller-retour) n'a pas de dépose : seul son pickup est exigé.", "pied_voucher": "le paiement en espèces au chauffeur et l'attente au point de rendez-vous", "hors_catalogue": "Transfert privé (taxi, minivan, voiture) hors catalogue : son prix est fixé au cas par cas par {prenom}. Ne l'estime jamais, laisse-le vide dans la carte.", "demande_ailleurs": "Une demande « Transfer request » du formulaire du site de l'entreprise de taxi : elle se traite dans l'Assistant de cette entreprise. Ne propose pas de dossier ici ; dis-le en une phrase (un bouton au-dessus de la conversation y passe avec le message).", "style": "Pas de virgule avant « et », pas de tiret pour une incise."}}$r$::jsonb);
select pg_temp.reprendre_consignes('secret', $r${"signer": false, "metier": "une agence d'excursions, de bateaux et de transferts", "langue_reponse": "en", "suggestion_vente": true, "regles_reponse": "Trajet en ferry ou en speedboat d'un lieu à un autre (pas une excursion à la journée) : dis que la réservation n'est confirmée qu'après paiement et que le paiement se fait à l'avance, par Wise, par virement international ou en cash à notre office. Ajoute que nous envoyons les détails de paiement. Jamais de coordonnées bancaires, de lien Wise ni d'adresse de l'office : tu ne les as pas, ne les invente pas.", "hors_catalogue_entreprise": "une excursion, un bateau, une île ou un séjour", "description_tri": "excursions, sorties en bateau, îles, plongée, activités, locations, séjours", "description_suivi": "agence d'excursions et de taxis à Koh Lanta", "consignes": {"lieux": "Chez Taxi, une excursion (un aller-retour) n'a pas de dépose : seul son pickup est exigé.", "pied_voucher": "le paiement en espèces au chauffeur et l'attente au point de rendez-vous", "hors_catalogue": "Transfert privé (taxi, minivan, voiture) hors catalogue : son prix est fixé au cas par cas par {prenom}. Ne l'estime jamais, laisse-le vide dans la carte.", "demande_ailleurs": "Une demande « Transfer request » du formulaire du site de l'entreprise de taxi : elle se traite dans l'Assistant de cette entreprise. Ne propose pas de dossier ici ; dis-le en une phrase (un bouton au-dessus de la conversation y passe avec le message).", "style": "Pas de virgule avant « et », pas de tiret pour une incise."}}$r$::jsonb);
select pg_temp.reprendre_consignes('taxi', $r${"signer": false, "metier": "un service de taxi et de transferts privés en minivan", "langue_reponse": "en", "suggestion_vente": true, "regles_reponse": "Trajet en ferry ou en speedboat d'un lieu à un autre (pas une excursion à la journée) : dis que la réservation n'est confirmée qu'après paiement et que le paiement se fait à l'avance, par Wise, par virement international ou en cash à notre office. Ajoute que nous envoyons les détails de paiement. Jamais de coordonnées bancaires, de lien Wise ni d'adresse de l'office : tu ne les as pas, ne les invente pas.", "hors_catalogue_entreprise": "une course, un taxi ou un transfert privé à prix libre", "description_tri": "courses en taxi ou minivan privé, transferts vers l'aéroport, le port ou un hôtel, trajets", "description_suivi": "agence d'excursions et de taxis à Koh Lanta", "consignes": {"lieux": "Chez Taxi, une excursion (un aller-retour) n'a pas de dépose : seul son pickup est exigé.", "pied_voucher": "le paiement en espèces au chauffeur et l'attente au point de rendez-vous", "hors_catalogue": "Transfert privé (taxi, minivan, voiture) hors catalogue : son prix est fixé au cas par cas par {prenom}. Ne l'estime jamais, laisse-le vide dans la carte.", "style": "Pas de virgule avant « et », pas de tiret pour une incise."}}$r$::jsonb);

update partenaires p
   set contact = jsonb_set(p.contact, '{commission_apporteur}', '"aucune"')
  from entites e
 where e.id = p.entite_id and e.organisation_id = '00000000-0000-0000-0000-00000000a000' and e.slug in ('ztp', 'secret', 'taxi') and p.categorie = 'apporteur'
   and jsonb_typeof(p.contact) = 'object' and not (p.contact ? 'commission_apporteur');

commit;
