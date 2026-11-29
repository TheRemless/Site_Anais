-- Gestion : migration 158, reprise des consignes de l'agent de Zwald dans ses réglages (lot L5 de l'audit du 29.11.2026).
-- Le code de l'agent et du tri WhatsApp ne contient plus aucune règle d'une agence (supabase/functions/agent/reglages-agent.js) : chaque
-- texte vit dans reglages.valeur.assistant_voix de l'entreprise, vide par défaut pour une agence neuve. Cette migration écrit les textes
-- d'avant le lot dans les réglages de ZTP, de Secret et de Taxi, pour que leurs prompts restent identiques au caractère près
-- (tests/gestion-l5-instantanes.test.js). Une clé déjà présente n'est jamais touchée (la voix fr ou en aussi quand elle est vide) : la
-- migration se rejoue sans effet et ne remplace aucun texte écrit à la main. Les fiches d'apporteur de ces entreprises reçoivent
-- contact.commission_apporteur = 'aucune' (aucun accord, D16), sauf si la fiche dit déjà autre chose.
-- Les valeurs sont celles de tests/instantanes/zwald-reprise-158.json ; docs/gestion/verif-reprise-consignes.mjs vérifie qu'elles sont
-- écrites à l'identique. Les entreprises sont celles de l'organisation de Zwald (uuid de la migration 42), trouvées par leur slug. -- code-en-dur: reprise Zwald
-- Relecture R377 (29.11.2026) :
--   * prenom_whatsapp = « Nani » chez Secret et Taxi : master écrivait ce prénom en dur dans le tri, le résumé, la promesse, le ton et la
--     lecture de la boîte, alors que le responsable de ces entreprises est Anaïs (migration 44). accord_apporteur = « aucune » chez les trois :
--     « aucun accord » reste dit pour un apporteur sans fiche ;
--   * garde : l'en-tête du tri de master disait « deux entreprises de Koh Lanta ». Le tri le lit désormais dans le lieu de Secret et de Taxi.
--     Si ces deux lieux (sans la parenthèse finale) ne valent pas tous deux « Koh Lanta », la migration s'arrête sans rien écrire : corriger
--     le lieu, ou accepter l'écart en jouant « set gestion.reprise_l5 = 'ecarts_acceptes'; » dans la même session avant la migration ;
--   * organisations.pays : le code n'a plus de repli sur la Thaïlande (pays vide = neutre). Zwald reçoit TH ici, comme la reprise de la
--     migration 157 (lot L4). La colonne est créée si 157 n'est pas encore passée, avec la même contrainte. Jouer 157 avant 158.
-- Mise en ligne : migration 158, puis le même jour les fonctions agent, whatsapp, whatsapp-preparer et whatsapp-envoi, jamais l'inverse
-- (l'ancien code ignore ces clés ; le nouveau sans elles perd les règles de Zwald).
-- Retour en arrière : docs/gestion/retour-158-reprise-consignes.sql.

begin;

-- Garde de la relecture R377-01 : le lieu court de Secret et de Taxi de Zwald (lieuCourt du code : sans la parenthèse finale).
do $$
declare
  lieux text[];
begin
  select array_agg(distinct btrim(regexp_replace(coalesce(r.valeur #>> '{assistant_voix,lieu}', ''), '\s*\([^)]*\)\s*$', '')))
    into lieux
    from reglages r join entites e on e.id = r.entite_id
   where e.organisation_id = '00000000-0000-0000-0000-00000000a000' and e.slug in ('secret', 'taxi'); -- code-en-dur: reprise Zwald
  if lieux is not null and lieux <> array['Koh Lanta'] and coalesce(current_setting('gestion.reprise_l5', true), '') <> 'ecarts_acceptes' then
    raise exception 'migration 158 : le lieu de Secret et de Taxi vaut % au lieu de « Koh Lanta » : l''en-tête du tri WhatsApp changerait. Corriger le lieu dans Réglages, ou jouer « set gestion.reprise_l5 = ''ecarts_acceptes''; » avant la migration.', lieux; -- code-en-dur: reprise Zwald
  end if;
end $$;

-- Pays de l'organisation (relecture R377-02) : même colonne et même contrainte que la migration 157 si elle n'est pas encore passée.
alter table organisations add column if not exists pays text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'organisations_pays_format') then
    alter table organisations add constraint organisations_pays_format check (pays is null or pays ~ '^[A-Z]{2}$');
  end if;
end $$;
update organisations set pays = 'TH' where id = '00000000-0000-0000-0000-00000000a000' and pays is null; -- code-en-dur: reprise Zwald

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

select pg_temp.reprendre_consignes('ztp', $r${"signer": true, "metier": "une organisatrice de voyages sur mesure", "langue_reponse": "", "suggestion_vente": true, "fr": "Vouvoiement toujours, ton chaleureux et concret. Ouverture « Bonjour Prénom, » puis « Merci beaucoup pour votre message 😊 ». « Je » plutôt que « nous ». Les services en liste, une ligne chacun avec une flèche →. Un ou deux emoji par paragraphe au plus, jamais en rafale. Pas de superlatif touristique (paradisiaque, inoubliable, authentique), pas de pression commerciale. Quand elle ne sait pas, elle dit qu'elle va se renseigner. Fin : « N'hésitez pas à me répondre directement ici » puis « Belle journée, {prenom}, {entreprise} 🌴 ».", "en": "Warm, concrete, plain English. Open with \"Hello Firstname,\" and \"Thank you so much for your message 😊\". \"I\" rather than \"we\". Services as a list, one line each with a →. One or two emoji per paragraph at most. No tourist superlatives, no sales pressure. If something is unknown, say you'll look into it. End with \"Feel free to reply here\" then \"Have a nice day, {prenom}, {entreprise} 🌴\".", "consignes": {"lieux": "Chez Taxi, une excursion (un aller-retour) n'a pas de dépose : seul son pickup est exigé.", "pied_voucher": "le paiement en espèces au chauffeur et l'attente au point de rendez-vous", "hors_catalogue": "Transfert privé (taxi, minivan, voiture) hors catalogue : son prix est fixé au cas par cas par {prenom}. Ne l'estime jamais, laisse-le vide dans la carte.", "demande_ailleurs": "Une demande « Transfer request » du formulaire du site de l'entreprise de taxi : elle se traite dans l'Assistant de cette entreprise. Ne propose pas de dossier ici ; dis-le en une phrase (un bouton au-dessus de la conversation y passe avec le message).", "style": "Pas de virgule avant « et », pas de tiret pour une incise."}, "accord_apporteur": "aucune"}$r$::jsonb);
select pg_temp.reprendre_consignes('secret', $r${"signer": false, "metier": "une agence d'excursions, de bateaux et de transferts", "langue_reponse": "en", "suggestion_vente": true, "regles_reponse": "Trajet en ferry ou en speedboat d'un lieu à un autre (pas une excursion à la journée) : dis que la réservation n'est confirmée qu'après paiement et que le paiement se fait à l'avance, par Wise, par virement international ou en cash à notre office. Ajoute que nous envoyons les détails de paiement. Jamais de coordonnées bancaires, de lien Wise ni d'adresse de l'office : tu ne les as pas, ne les invente pas.", "hors_catalogue_entreprise": "une excursion, un bateau, une île ou un séjour", "description_tri": "excursions, sorties en bateau, îles, plongée, activités, locations, séjours", "description_suivi": "agence d'excursions et de taxis à Koh Lanta", "consignes": {"lieux": "Chez Taxi, une excursion (un aller-retour) n'a pas de dépose : seul son pickup est exigé.", "pied_voucher": "le paiement en espèces au chauffeur et l'attente au point de rendez-vous", "hors_catalogue": "Transfert privé (taxi, minivan, voiture) hors catalogue : son prix est fixé au cas par cas par {prenom}. Ne l'estime jamais, laisse-le vide dans la carte.", "demande_ailleurs": "Une demande « Transfer request » du formulaire du site de l'entreprise de taxi : elle se traite dans l'Assistant de cette entreprise. Ne propose pas de dossier ici ; dis-le en une phrase (un bouton au-dessus de la conversation y passe avec le message).", "style": "Pas de virgule avant « et », pas de tiret pour une incise."}, "accord_apporteur": "aucune", "prenom_whatsapp": "Nani"}$r$::jsonb);
select pg_temp.reprendre_consignes('taxi', $r${"signer": false, "metier": "un service de taxi et de transferts privés en minivan", "langue_reponse": "en", "suggestion_vente": true, "regles_reponse": "Trajet en ferry ou en speedboat d'un lieu à un autre (pas une excursion à la journée) : dis que la réservation n'est confirmée qu'après paiement et que le paiement se fait à l'avance, par Wise, par virement international ou en cash à notre office. Ajoute que nous envoyons les détails de paiement. Jamais de coordonnées bancaires, de lien Wise ni d'adresse de l'office : tu ne les as pas, ne les invente pas.", "hors_catalogue_entreprise": "une course, un taxi ou un transfert privé à prix libre", "description_tri": "courses en taxi ou minivan privé, transferts vers l'aéroport, le port ou un hôtel, trajets", "description_suivi": "agence d'excursions et de taxis à Koh Lanta", "consignes": {"lieux": "Chez Taxi, une excursion (un aller-retour) n'a pas de dépose : seul son pickup est exigé.", "pied_voucher": "le paiement en espèces au chauffeur et l'attente au point de rendez-vous", "hors_catalogue": "Transfert privé (taxi, minivan, voiture) hors catalogue : son prix est fixé au cas par cas par {prenom}. Ne l'estime jamais, laisse-le vide dans la carte.", "style": "Pas de virgule avant « et », pas de tiret pour une incise."}, "accord_apporteur": "aucune", "prenom_whatsapp": "Nani"}$r$::jsonb);

update partenaires p
   set contact = jsonb_set(p.contact, '{commission_apporteur}', '"aucune"')
  from entites e
 where e.id = p.entite_id and e.organisation_id = '00000000-0000-0000-0000-00000000a000' and e.slug in ('ztp', 'secret', 'taxi') and p.categorie = 'apporteur'
   and jsonb_typeof(p.contact) = 'object' and not (p.contact ? 'commission_apporteur');

commit;
