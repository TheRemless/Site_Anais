-- Procédures de départ de l'Assistant (migration 310), à coller UNE fois dans l'éditeur SQL après la migration. Pas une migration : jamais
-- jouée toute seule. Elles vont dans chaque entreprise selon sa façon de travailler (reglages.valeur->>'fonctionnement'), sans aucun nom en
-- dur : anglais pour les excursions et le taxi, français pour le sur mesure. Un titre déjà présent n'est pas touché (rejouable). Tout se
-- relit et se corrige ensuite dans Réglages > Assistant > Procédures. Contrôle : verif-procedures.mjs.
begin;

with entreprises as (
  select e.id, coalesce(r.valeur->>'fonctionnement', 'sur_mesure') as fonctionnement
  from entites e join reglages r on r.entite_id = e.id
),
modeles (pour, titre, quand, corps) as (
  values
  (array['excursions', 'taxi'], 'Day tour with a driver', 'A full day or half day tour by car or van with a driver',
$p$1. This is an activity, not a transfer: set "activite" to true. The drop-off is the pickup place, never ask for another one.
2. Ask for the date, pickup time, hotel and number of adults and children if they are missing.
3. Search the catalogue first. If the tour is not in it, keep it as a service outside the catalogue and use only the price the person wrote.
4. Name the partner or driver mentioned in the conversation in "partenaire". If nobody is named, ask who runs it.
5. Payment follows the partner's file: paid on the spot to the partner or paid to us. If the person says otherwise, say it so they can change it on the card.
6. Never turn a tour into a boat trip: a boat only if the message says boat, ferry, speedboat or longtail.$p$),
  (array['excursions'], 'Boat ticket', 'A client asks for a ferry or speedboat ticket between two places',
$p$1. Look up the departures for that date with horaires_trajet. Use only departures it returns.
2. Ask which departure when several fit, and the number of adults, children and babies.
3. Pickup is the hotel or the pier the client wrote. Never guess it, never write a link.
4. A return ticket is two services, each with its own date and time.
5. If no departure is found, say so and offer the known place names. Do not invent a time or a price.$p$),
  (array['excursions', 'taxi'], 'Airport transfer', 'A transfer to or from an airport, with or without a flight number',
$p$1. Ask for the flight number, the date and the hotel if they are missing. Copy the flight number only if it is written, never guess it.
2. The pickup time given by the client is kept as is. Compute a time with planifier_course only if none was given and the person asks.
3. Ask for the number of bags and whether a child seat or a baby seat is needed when children travel.
4. Arrival and departure are two services.$p$),
  (array['excursions'], 'Pay on the spot or pay us', 'Deciding who the client pays, or a client or partner mentions payment',
$p$1. Read the partner's file (lire_donnees, table partenaires, column mode_reglement) before saying how it is paid.
2. On the spot: the client pays the partner and the partner owes us the commission. The voucher shows the amount to pay on arrival.
3. To us: the client pays us and we pay the partner.
4. If the message says something else than the file, tell the person and let them choose on the card.
5. A commission is never written in a message to a client or on a voucher.$p$),
  (array['taxi'], 'Paying the driver', 'A taxi ride: how and to whom the client pays',
$p$1. A ride is paid to the driver unless the person says otherwise.
2. The booking confirmation shows what the client pays.
3. A commission is never written in a message to a client or on the confirmation.$p$),
  (array['excursions', 'taxi'], 'Same client name', 'Before creating a file, or when a name matches several clients',
$p$1. Search the client first (chercher_clients) by name, then by phone number.
2. If a client with the same name exists, compare the phone number and the dates before deciding.
3. Same person with a current file: add the service to that file (proposer_reservation), do not create a second one.
4. When you cannot tell, ask the person which client it is. Never merge or guess.$p$),
  (array['excursions', 'taxi'], 'Sale price or net', 'A message gives a price, or two prices for the same service',
$p$1. The price on a card is the sale price the client pays.
2. When the person writes a public price and a lower partner price, the public one is the sale price. The other stays internal.
3. A price written by the client is not our price unless our team confirmed it.
4. Never estimate a price. If there is none, leave it empty and say so.
5. Internal prices never go into a client message, a voucher remark or a pickup note.$p$),
  (array['excursions', 'taxi'], 'Correcting a confirmed booking', 'Something is wrong or changed on a file that was already validated',
$p$1. Read the file first (lire_dossier) and find the service concerned.
2. Propose one change per card with proposer_modification: date, time, place, people, seats, flight, note or cancellation.
3. Do not create a new file or a new service to replace the wrong one.
4. Say what the voucher already sent now shows wrong, so the person can send the new one.$p$),
  (array['sur_mesure'], 'Client du même nom', 'Avant de créer un dossier, ou quand un nom correspond à plusieurs fiches',
$p$1. Chercher d'abord le client (chercher_clients) par son nom puis par son téléphone.
2. S'il existe une fiche au même nom, comparer le téléphone et les dates avant de décider.
3. La même personne avec un dossier en cours : ajouter au dossier existant, ne pas en créer un second.
4. En cas de doute, demander à la personne de quel client il s'agit.$p$),
  (array['sur_mesure'], 'Prix de vente ou net', 'Un message donne un prix, ou deux prix pour le même service',
$p$1. Le prix d'une carte est le prix de vente, celui que le client paie.
2. Quand la personne écrit un prix public et un prix partenaire plus bas, le prix public est le prix de vente. L'autre reste interne.
3. Un prix écrit par le client n'est pas notre prix tant que l'équipe ne l'a pas confirmé.
4. Ne jamais estimer un prix : sans prix, le laisser vide et le dire.
5. Aucun prix interne dans un message au client ni dans un document.$p$),
  (array['sur_mesure'], 'Corriger un dossier déjà validé', 'Quelque chose est faux ou a changé dans un dossier existant',
$p$1. Lire le dossier (lire_dossier) et retrouver le service concerné.
2. Proposer une correction par carte (proposer_modification) : date, heure, lieu, personnes, note ou annulation.
3. Ne pas créer un nouveau dossier ni un nouveau service pour remplacer celui qui est faux.
4. Dire ce que le document déjà envoyé montre maintenant de faux, pour qu'il soit refait.$p$)
)
insert into agent_procedures (entite_id, titre, quand, corps)
select e.id, m.titre, m.quand, m.corps
from entreprises e join modeles m on e.fonctionnement = any (m.pour)
on conflict do nothing;

commit;
