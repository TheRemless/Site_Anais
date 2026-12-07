// tests/gestion-listes-demandes-voucher.test.js : lot Listes, D18 (demandes du site : Appeler, suite d'une demande traitée), D19 (« Prévenu par l'hôtel »)
// et D20 (un voucher ne part pas sans lieu de pickup). Calculs purs ici ; les écrans, sur la démo et un DOM minimal, plus bas. Données inventées.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { installerDom } from "./aides-dom.mjs";

const { envoiANoter } = await import("../src/gestion/js/envoi-voucher-calc.mjs");
const { lignesClients } = await import("../src/gestion/js/point-soir-calc.mjs");
const { erreursVoucher, RE_LIEU } = await import("../src/gestion/js/voucher-rapide-calc.mjs");
const AV = await import("../src/gestion/js/agent-vouchers.mjs");
const SERVEUR = await import("../supabase/functions/whatsapp-envoi/calc.js");
const { envoyerVoucherImage } = await import("../supabase/functions/whatsapp-envoi/voucher.js");
const { detailsAvecPrevenuHotel, detailsSansPrevenuHotel, prevenuHotel } = await import("../src/gestion/js/prevenu-hotel-calc.mjs");
const { controlesVoucher, voucherBloque, lieuRenseigne, etatEnvoisVouchers } = await import("../src/gestion/js/operations-calc.mjs");
const { numeroWhatsApp } = await import("../src/gestion/js/demandes-site-calc.mjs");
const { numeroAppel, lieuExigePourDemande, avancementDossier, casDeLaDemande, traceTraitement } = await import("../src/gestion/js/demandes-site-suite-calc.mjs");
const { EN } = await import("../src/gestion/js/i18n-en.mjs");

// ---- D20 : la règle « lieu manquant », une seule fonction -------------------------------------------------------------------------------------
test("D20 lieuRenseigne : un lieu a une lettre ou un chiffre, jamais seulement des espaces, un tiret ou des caractères invisibles", () => {
  for (const vide of [undefined, null, "", " ", "   ", " ", "   ", "\t\n", "​", "​ ﻿", "-", "—", "...", "…", "?", " - ", "/", "( )"]) assert.equal(lieuRenseigne(vide), false, JSON.stringify(vide));
  for (const plein of ["Hotel Sunset", "  Hotel Sunset  ", "Lanta Sand Resort, room 12", "Km 3", "12", "Pimalai", "Hôtel du Lac", "ホテル", "โรงแรม"]) assert.equal(lieuRenseigne(plein), true, plein);
  assert.equal(lieuRenseigne(0), true, "le nombre 0 est un chiffre");
});

const RESA = { statut: "confirme", date_service: "2026-12-10", heure_pickup: "08:30", lieu_pickup: "Hotel Sunset", entite_id: "e1", details: {} };
const CLIENT_SANS_HOTEL = { id: "c1", entite_id: "e1", adresse: "" };
const CLIENT_AVEC_HOTEL = { id: "c2", entite_id: "e1", adresse: "Lanta Sand Resort\nKlong Dao" };

test("D20 sans lieu : bloqué pour un transfert, un tour en bateau, un type inconnu ; les autres avertissements ne bloquent jamais", () => {
  const sans = { ...RESA, lieu_pickup: "" };
  for (const type of ["transfert", "bateau", "", "autre"]) {
    assert.equal(voucherBloque(sans, CLIENT_SANS_HOTEL, type), true, type);
    assert.equal(voucherBloque({ ...sans, lieu_pickup: "   " }, CLIENT_SANS_HOTEL, type), true, `${type} : espaces`);
    assert.equal(voucherBloque({ ...sans, lieu_pickup: " ​" }, CLIENT_SANS_HOTEL, type), true, `${type} : espace insécable et invisible`);
    assert.equal(voucherBloque({ ...sans, lieu_pickup: "—" }, CLIENT_SANS_HOTEL, type), true, `${type} : tiret seul`);
    assert.equal(voucherBloque({ ...sans, lieu_pickup: null }, CLIENT_SANS_HOTEL, type), true, `${type} : null`);
  }
  // Le lieu renseigné, même sans heure ni date : seuls les avertissements restent.
  assert.equal(voucherBloque(RESA, CLIENT_SANS_HOTEL, "transfert"), false);
  const avertissements = { statut: "demande", date_service: null, heure_pickup: "", lieu_pickup: "Hotel Sunset", entite_id: "e1" };
  assert.deepEqual(controlesVoucher(avertissements, CLIENT_SANS_HOTEL, "transfert"), ["non_confirmee", "sans_date", "sans_heure"]);
  assert.equal(voucherBloque(avertissements, CLIENT_SANS_HOTEL, "transfert"), false, "ni non confirmée, ni sans date, ni sans heure ne bloquent");
  assert.equal(voucherBloque({ ...RESA, details: { type_trajet: "retour_depart" } }, CLIENT_SANS_HOTEL, "transfert"), false, "sans programme : avertissement seulement");
});

test("D20 l'hôtel de la fiche client : le voucher l'imprime, c'est un avertissement et non un blocage (comme le point du soir)", () => {
  const sans = { ...RESA, lieu_pickup: "" };
  assert.deepEqual(controlesVoucher(sans, CLIENT_AVEC_HOTEL, "transfert"), ["lieu_adresse_client"]);
  assert.equal(voucherBloque(sans, CLIENT_AVEC_HOTEL, "transfert"), false);
  // Une fiche partagée par une autre entreprise (ZTP) a une adresse postale, pas un hôtel : le lieu manque.
  const fichePartagee = { id: "c3", entite_id: "ztp", adresse: "Rue du Lac 12\n1000 Lausanne" };
  assert.equal(voucherBloque(sans, fichePartagee, "transfert"), true);
  // Une adresse faite d'un tiret n'est pas un hôtel.
  assert.equal(voucherBloque(sans, { ...CLIENT_SANS_HOTEL, adresse: "-" }, "transfert"), true);
});

test("D20 location : jamais de pickup exigé ; billet et activité : le lieu n'est exigé que si une heure de pickup est posée", () => {
  const sans = { ...RESA, lieu_pickup: "" };
  assert.deepEqual(controlesVoucher(sans, CLIENT_SANS_HOTEL, "location"), []);
  assert.equal(voucherBloque(sans, CLIENT_SANS_HOTEL, "location"), false);
  for (const type of ["billet", "activite"]) {
    // Un billet de ferry ou une activité sans prise en charge : le voucher n'imprime aucun pickup, rien ne manque.
    assert.equal(voucherBloque({ ...sans, heure_pickup: "" }, CLIENT_SANS_HOTEL, type), false, `${type} sans heure ni lieu`);
    assert.equal(voucherBloque({ ...sans, heure_pickup: "  " }, CLIENT_SANS_HOTEL, type), false, `${type} heure d'espaces`);
    // Une heure sans lieu laisserait le client sans rendez-vous.
    assert.equal(voucherBloque(sans, CLIENT_SANS_HOTEL, type), true, `${type} avec une heure`);
    assert.equal(voucherBloque(RESA, CLIENT_SANS_HOTEL, type), false, `${type} avec heure et lieu`);
  }
  assert.equal(voucherBloque({ ...sans, heure_pickup: "" }, CLIENT_SANS_HOTEL, "transfert"), true, "un transfert a toujours une prise en charge");
  assert.equal(voucherBloque({ ...sans, heure_pickup: "" }, CLIENT_SANS_HOTEL, "bateau"), true, "un tour en bateau imprime toujours son pickup");
  assert.equal(voucherBloque({ ...sans, heure_pickup: "08:00" }, CLIENT_SANS_HOTEL, "location"), false);
});

test("D20 taxi, plusieurs services, anglais : chaque service se juge seul, le blocage ne dépend ni de l'entreprise ni de la langue", () => {
  // Taxi : une course sans prise en charge ; la même règle, chaque réservation du dossier à son tour.
  const course = { statut: "confirme", date_service: "2026-12-10", heure_pickup: "14:30", lieu_pickup: "", entite_id: "taxi", details: {} };
  assert.equal(voucherBloque(course, CLIENT_SANS_HOTEL, "transfert"), true);
  const dossier = [
    { id: "r1", ...RESA },
    { id: "r2", ...RESA, lieu_pickup: "" },
    { id: "r3", ...RESA, lieu_pickup: "   " },
    { id: "r4", ...RESA, lieu_pickup: "Pier" },
  ];
  assert.deepEqual(dossier.filter((r) => voucherBloque(r, CLIENT_SANS_HOTEL, "transfert")).map((r) => r.id), ["r2", "r3"], "le blocage d'un service n'en bloque pas un autre");
  assert.deepEqual(controlesVoucher({ ...course, heure_pickup: "", date_service: null }, CLIENT_SANS_HOTEL, "transfert"), ["sans_date", "sans_heure", "sans_lieu"]);
  assert.deepEqual(controlesVoucher({ ...course, heure_pickup: "", lieu_pickup: "" }, CLIENT_SANS_HOTEL, "billet"), ["sans_heure"], "billet sans heure ni lieu : aucune prise en charge imprimée, rien ne manque");
  assert.deepEqual(controlesVoucher({ ...course, lieu_pickup: "" }, CLIENT_SANS_HOTEL, "billet"), ["sans_lieu"], "une heure sans lieu manque");
});

// ---- D19 : « Prévenu par l'hôtel » garde l'alerte --------------------------------------------------------------------------------------------
test("D19 la note n'est jamais un envoi : details.envois.client ne bouge pas, le voucher reste à envoyer partout", () => {
  const avant = { ...RESA, id: "r1", details: { envois: {}, autre: 1 } };
  const details = detailsAvecPrevenuHotel(avant.details, { reservation: avant, le: "2026-12-06", par: "u1" });
  assert.deepEqual(details.prevenu_hotel, { le: "2026-12-06", par: "u1", date: "2026-12-10", heure: "08:30", lieu: "Hotel Sunset" });
  assert.equal(details.autre, 1, "le reste des détails est gardé");
  const apres = { ...avant, details };
  // Les lecteurs de l'état d'envoi (fiche, point du soir, Assistant, feuille du jour) ne comptent PAS la note comme un envoi.
  assert.deepEqual(etatEnvoisVouchers([apres]), { total: 1, client: 0, complet: false });
  assert.equal(!!(apres.details.envois && apres.details.envois.client), false);
  assert.equal(envoiANoter({ pour: "client", issue: "prevenu_hotel", date: "2026-12-06" }), null, "« prevenu_hotel » n'est pas une issue d'envoi");
  assert.equal(envoiANoter({ pour: "client", issue: "hotel", date: "2026-12-06" }), null);
});

test("D19 la pastille : à confirmer tant que rien n'est parti ; périmée si la date, l'heure ou le lieu changent ; plus rien une fois le voucher envoyé", () => {
  const base = { ...RESA, id: "r1", details: {} };
  assert.equal(prevenuHotel(base), null, "pas de note, pas de pastille");
  const notee = { ...base, details: detailsAvecPrevenuHotel({}, { reservation: base, le: "2026-12-06", par: null }) };
  assert.deepEqual(prevenuHotel(notee), { etat: "a_confirmer", le: "2026-12-06", par: null });
  // Un changement après la note : l'hôtel a su l'ancienne version.
  for (const changement of [{ heure_pickup: "09:00" }, { date_service: "2026-12-11" }, { lieu_pickup: "Autre hôtel" }]) assert.equal(prevenuHotel({ ...notee, ...changement }).etat, "perime", JSON.stringify(changement));
  // Sans importance : le statut de paiement, les personnes, un espace en fin de lieu.
  assert.equal(prevenuHotel({ ...notee, lieu_pickup: "Hotel Sunset ", personnes: { adultes: 4 } }).etat, "a_confirmer");
  // Le voucher part vraiment (ou est marqué envoyé) : plus de pastille ; modifié depuis l'envoi : la note redevient lisible (périmée ou à confirmer).
  const envoyee = { ...notee, details: { ...notee.details, envois: { client: "2026-12-07" } } };
  assert.equal(prevenuHotel(envoyee), null);
  assert.equal(prevenuHotel(envoyee, { modifie: true }).etat, "a_confirmer");
  assert.equal(prevenuHotel({ ...envoyee, heure_pickup: "10:00" }, { modifie: true }).etat, "perime");
  assert.equal(prevenuHotel({ ...notee, statut: "annule" }), null, "un service annulé n'a plus d'alerte");
  // La note retirée (« Retirer la note ») ne laisse rien, et ne touche pas aux envois.
  const retiree = detailsSansPrevenuHotel({ ...envoyee.details });
  assert.equal("prevenu_hotel" in retiree, false);
  assert.deepEqual(retiree.envois, { client: "2026-12-07" });
  assert.equal(prevenuHotel({ ...notee, details: "n'importe quoi" }), null, "des détails illisibles ne cassent rien");
  assert.equal(prevenuHotel({ ...notee, details: { prevenu_hotel: { le: 12 } } }), null);
  assert.equal(prevenuHotel(null), null);
});

// ---- D18 : Appeler, suite d'une demande traitée -------------------------------------------------------------------------------------------------
test("D18 Appeler : le numéro de la feuille, sinon celui tapé tel quel ; jamais deviné ni complété", () => {
  assert.equal(numeroAppel({ telephone: "+447700900123" }), "+447700900123");
  assert.equal(numeroAppel({ telephone: "+447700900123", telephone_saisi: "081 234 5678" }), "+447700900123", "la feuille d'abord");
  assert.equal(numeroAppel({ telephone_saisi: "081 234 5678" }), "0812345678", "sans indicatif : tel qu'écrit, la carte dit « à vérifier »");
  assert.equal(numeroAppel({ telephone_saisi: "0041 79 123 45 67" }), "+41791234567", "« 00 » devient « + »");
  assert.equal(numeroAppel({ telephone_saisi: "+33 6 39 98 00 01" }), "+33639980001");
  assert.equal(numeroAppel({ telephone_saisi: "+41 79 123 45 67 (WhatsApp)" }), "+41791234567");
  for (const rien of [{}, null, undefined, { telephone: null }, { telephone: "" }, { telephone_saisi: "" }, { telephone_saisi: "12345" }, { telephone_saisi: "abc" }, { telephone: "0791234567" }]) assert.equal(numeroAppel(rien), "", JSON.stringify(rien));
  assert.equal(numeroWhatsApp({ telephone: "0791234567" }), "", "un numéro de la feuille sans indicatif n'est pas un numéro WhatsApp");
  assert.equal(numeroAppel({ telephone: "0791234567", telephone_saisi: "079 123 45 67" }), "0791234567");
});

test("D18 Appeler : un champ qui porte deux numéros ou trop de chiffres ne donne jamais un numéro collé ; les formats normaux restent", () => {
  for (const [saisi, attendu] of [
    ["+41 79 123 45 67", "+41791234567"], ["0041 79 123 45 67", "+41791234567"], ["079 123 45 67", "0791234567"], ["079.123.45.67", "0791234567"], ["(079) 123 45 67", "0791234567"],
    ["+66 81 234 5678", "+66812345678"], ["+41 79 123 45 67, WhatsApp", "+41791234567"], ["079 123 45 67 (soir)", "0791234567"],
  ]) assert.equal(numeroAppel({ telephone_saisi: saisi }), attendu, saisi);
  for (const deux of ["079 123 45 67 / 044 555 66 77", "079 123 45 67/044 555 66 77", "079 123 45 67 ; 044 555 66 77", "079 123 45 67, 044 555 66 77", "079 123 45 67\n044 555 66 77", "079 123 45 67 ou 044 555 66 77", "079 123 45 67 or 044 555 66 77", "079 123 45 67 et 044 555 66 77", "07912345670445556677"]) assert.equal(numeroAppel({ telephone_saisi: deux }), "", JSON.stringify(deux));
});

test("D20 la demande dit le lieu manquant seulement si son voucher en exigera un : ni location, ni activité ou billet sans heure", () => {
  const d = (o) => ({ produit_id: "4-islands", heure: null, ...o });
  assert.equal(lieuExigePourDemande(d({})), true, "tour en bateau");
  assert.equal(lieuExigePourDemande(d({ produit_id: "rental" })), false, "location");
  assert.equal(lieuExigePourDemande(d({ produit_id: "rental", heure: "09:00" })), false, "location, même avec une heure");
  assert.equal(lieuExigePourDemande(d({ produit_id: "scuba-diving" })), false, "activité sans heure");
  assert.equal(lieuExigePourDemande(d({ produit_id: "scuba-diving", heure: "08:30" })), true, "activité avec une heure");
  assert.equal(lieuExigePourDemande(d({ produit_id: "speedboat-ferry" })), false, "billet sans heure");
  assert.equal(lieuExigePourDemande(d({ produit_id: "speedboat-ferry", heure: "08:30" })), true);
  assert.equal(lieuExigePourDemande(d({ produit_id: "shared-minivan" })), true, "transfert");
  assert.equal(lieuExigePourDemande(d({ produit_id: "krabi-airport-koh-lanta", heure: "14:30" })), true, "taxi");
  assert.equal(lieuExigePourDemande(d({ produit_id: "produit-inconnu" })), true);
});

const DOSSIER = { id: "d1", ref: "INV-001", annule: false, recu: 0 };
const VOUCHER_PARTI = { id: "r1", dossier_id: "d1", statut: "confirme", details: { envois: { client: "2026-12-07" } } };
test("D18 ce que devient le dossier créé par une confirmation : jamais défait d'ici, l'écran dit où il en est", () => {
  assert.deepEqual(avancementDossier(null), { etat: "absent", raisons: [] });
  assert.deepEqual(avancementDossier({ ...DOSSIER, annule: true }), { etat: "annule", raisons: [] });
  assert.deepEqual(avancementDossier(DOSSIER, [{ id: "r2", dossier_id: "d1", statut: "confirme", details: {} }]), { etat: "ouvert", raisons: [] });
  assert.deepEqual(avancementDossier({ ...DOSSIER, recu: 1500 }, []), { etat: "avance", raisons: ["paiement"] });
  assert.deepEqual(avancementDossier(DOSSIER, [VOUCHER_PARTI]), { etat: "avance", raisons: ["voucher"] });
  assert.deepEqual(avancementDossier({ ...DOSSIER, recu: 10, devis_envoye_le: "2026-12-05" }, [VOUCHER_PARTI]), { etat: "avance", raisons: ["paiement", "voucher", "devis"] });
  // Le voucher d'un autre dossier ou d'un service annulé ne compte pas ; un montant caché (pas de droit) n'est pas deviné.
  assert.deepEqual(avancementDossier(DOSSIER, [{ ...VOUCHER_PARTI, dossier_id: "d2" }, { ...VOUCHER_PARTI, id: "r3", statut: "annule" }]), { etat: "ouvert", raisons: [] });
  assert.deepEqual(avancementDossier({ id: "d1", ref: "X" }, []), { etat: "ouvert", raisons: [] });
});

test("D18 chaque cas de demande : à traiter et liée depuis un dossier n'ont rien à ajouter, refusée et classée ne se rouvrent pas ici", () => {
  const confirmee = { id: "q1", statut: "confirmee", dossier_id: "d1", decision: { final: {} } };
  assert.equal(casDeLaDemande({ id: "q0", statut: "nouvelle" }), null);
  assert.equal(casDeLaDemande(null), null);
  assert.equal(casDeLaDemande({ ...confirmee, decision: { relie: { le: "2026-12-06" } } }, { dossier: DOSSIER }), null, "le lien posé depuis un dossier a déjà « Annuler ce lien »");
  assert.equal(casDeLaDemande(confirmee, { dossier: DOSSIER }), "confirmee_ouvert");
  assert.equal(casDeLaDemande(confirmee, { dossier: { ...DOSSIER, recu: 5 } }), "confirmee_avance");
  assert.equal(casDeLaDemande(confirmee, { dossier: DOSSIER, reservations: [VOUCHER_PARTI] }), "confirmee_avance");
  assert.equal(casDeLaDemande(confirmee, { dossier: { ...DOSSIER, annule: true } }), "confirmee_annule");
  assert.equal(casDeLaDemande(confirmee, { dossier: null }), "confirmee_absent", "dossier supprimé ou hors des droits");
  assert.equal(casDeLaDemande({ ...confirmee, dossier_id: null }, { dossier: DOSSIER }), "confirmee_absent", "dossier supprimé : la base remet dossier_id à null");
  assert.equal(casDeLaDemande({ id: "q2", statut: "refusee", decision: { motif: "complet" } }), "refusee");
  assert.equal(casDeLaDemande({ id: "q3", statut: "classee" }), "classee");
  assert.equal(casDeLaDemande({ id: "q4", statut: "inconnue" }), null);
});

test("D18 qui et quand : la date posée par la base, rien d'inventé pour une demande à traiter", () => {
  assert.deepEqual(traceTraitement({ statut: "refusee", traitee_le: "2026-12-03T07:05:00Z", traitee_par: "u1" }), { le: "2026-12-03T07:05:00.000Z", par: "u1" });
  assert.deepEqual(traceTraitement({ statut: "confirmee", traitee_le: "2026-12-03T07:05:00Z" }), { le: "2026-12-03T07:05:00.000Z", par: null });
  assert.equal(traceTraitement({ statut: "nouvelle", traitee_le: "2026-12-03T07:05:00Z" }), null);
  assert.equal(traceTraitement({ statut: "refusee", traitee_le: null }), null);
  assert.equal(traceTraitement({ statut: "refusee", traitee_le: "pas une date" }), null);
  assert.equal(traceTraitement(null), null);
});

test("anglais : chaque phrase nouvelle a sa traduction, avec ses variables", () => {
  const fr = [
    "Le voucher ne part pas sans lieu de pickup.", "La confirmation de réservation ne part pas sans lieu de prise en charge.", "Prévenu par l'hôtel", "Prévenu par l'hôtel, à confirmer",
    "Prévenu par l'hôtel avant un changement, à refaire", "Enregistrer le lieu", "Retirer la note", "paiement reçu", "voucher envoyé", "Même lieu que l'autre service : {lieu}",
    "{statut} le {quand} par {nom}", "Le dossier {ref} a déjà avancé ({raisons}). Il ne se défait pas depuis cet écran : corrigez-le depuis sa fiche.",
    "Pas de lieu de prise en charge : demandez-le au client, la confirmation de réservation ne partira pas sans lui.", "Pas d'hôtel ni de lieu de pickup : demandez-le au client, le voucher ne partira pas sans lui.",
  ];
  for (const t of fr) assert.ok(EN[t] && EN[t] !== t, t);
  assert.equal(EN["{statut} le {quand} par {nom}"], "{statut} on {quand} by {nom}");
  assert.match(EN["Le dossier {ref} a déjà avancé ({raisons}). Il ne se défait pas depuis cet écran : corrigez-le depuis sa fiche."], /^File \{ref\} has already moved on/);
  assert.equal(EN["Prévenu par l'hôtel, à confirmer"], "Told via the hotel, to be confirmed");
});


// ---- D20, les autres chemins : une seule règle, partout ------------------------------------------------------------------------------------------
test("D20 une seule expression du lieu rempli : l'écran, l'envoi rapide, le serveur et l'Assistant lisent la même", () => {
  const ref = String(/[\p{L}\p{N}]/u);
  assert.equal(String(RE_LIEU), ref, "envoi rapide (voucher-rapide-calc.mjs)");
  assert.equal(String(SERVEUR.RE_LIEU), ref, "serveur (whatsapp-envoi/calc.js)");
  assert.ok(lieuRenseigne("Pier") && !lieuRenseigne("\u200b — "));
  for (const f of ["src/gestion/js/agent-vouchers.mjs", "supabase/functions/agent/vouchers.js"]) assert.ok(fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8").includes("!/[\\p{L}\\p{N}]/u.test(texte(r.lieu_pickup, 200))"), f);
});

test("D20 envoi rapide et course collée : un lieu de prise en charge fait d'espaces insécables, de caractères invisibles ou d'un tiret est refusé", () => {
  const bon = { nom: "Essai", pickup: "Hotel Sunset", dropoff: "Airport", date: "2026-12-10", heure: "08:30", adultes: "2", prix: "1500" };
  assert.equal(erreursVoucher(bon).pickup, undefined);
  for (const vide of ["", "   ", "\u00a0\u00a0", "\u200b", "—", "...", " - "]) assert.equal(erreursVoucher({ ...bon, pickup: vide }).pickup, "e_vide", JSON.stringify(vide));
  assert.equal(erreursVoucher({ ...bon, dropoff: "" }).dropoff, "e_vide", "la dépose se contrôle comme avant");
});

test("D20 Assistant : a_completer dit « lieu_pickup » pour un lieu qui n'en est pas un", () => {
  const base = { id: "11111111-2222-3333-4444-555555555555", dossier_id: "d1", statut: "confirme", date_service: "2026-12-10", heure_pickup: "08:30", entite_id: "e1", libelle: "Transfert" };
  const dossiers = [{ id: "d1", client_id: "c1", ref: "INV-9", annule: false }];
  const clients = [{ id: "c1", prenom: "Zoé", nom: "Essai" }];
  const trouve = (lieu) => AV.trouverVouchers({ dossier: "INV-9" }, { reservations: [{ ...base, lieu_pickup: lieu }], dossiers, clients, aujourdhui: "2026-12-06" }).resultat.reservations[0];
  assert.deepEqual(trouve("—").a_completer, ["lieu_pickup"]);
  assert.deepEqual(trouve("   ").a_completer, ["lieu_pickup"]);
  assert.equal(trouve("Hotel Sunset").a_completer, undefined);
});

test("D20 point du soir : sans lieu de pickup, le voucher ne se coche pas et ne part pas ; une activité sans prise en charge part", () => {
  const resa = (o) => ({ id: "r1", dossier_id: "d1", client_id: "c1", statut: "confirme", date_service: "2026-12-07", heure_pickup: "08:30", lieu_pickup: "", entite_id: "e1", libelle: "Transfert", ...o });
  const entree = (r, type, controles) => ({ reservation: r, dossier_id: "d1", client_id: "c1", nom: "Zoé Essai", telephone: "+447700900123", rappel: null, annonce: null, voucher: { reservation: r, type, envoi: { le: null, modifie: false } }, conversation: null, fenetreOuverte: false, ecrit: false, controles, adultes: null, booking: false, renvois: {} });
  const voucher = (e) => lignesClients([e], { jours: ["2026-12-07"] })[0].services[0].voucher;
  const sans = voucher(entree(resa({}), "transfert", controlesVoucher(resa({}), {}, "transfert")));
  assert.ok(sans.doutes.includes("lieu") && sans.bloque === true && sans.coche === false, "bloqué");
  const ok = resa({ lieu_pickup: "Hotel Sunset" });
  const pret = voucher(entree(ok, "transfert", controlesVoucher(ok, {}, "transfert")));
  assert.ok(!pret.doutes.includes("lieu") && pret.bloque === false, "le lieu saisi le libère");
  // L'hôtel de la fiche client tient lieu de pickup : avertissement, pas de blocage.
  const fiche = voucher(entree(resa({}), "transfert", controlesVoucher(resa({}), { adresse: "Lanta Sand Resort" }, "transfert")));
  assert.ok(!fiche.doutes.includes("lieu") && fiche.bloque === false);
  // Une activité sans heure ni lieu n'imprime aucune prise en charge : elle n'est pas bloquée.
  const libre = resa({ heure_pickup: "" });
  const activite = voucher(entree(libre, "activite", controlesVoucher(libre, {}, "activite")));
  assert.ok(!activite.doutes.includes("lieu") && activite.bloque === false);
});

test("D20 serveur : le voucher d'un service avec une heure et sans lieu n'est pas envoyé (409 lieu_manquant), une location, un lieu ou l'hôtel de la fiche le laissent partir", async () => {
  const L = SERVEUR;
  const r = { lieu_pickup: "  ", heure_pickup: "08:30", details: {} };
  assert.equal(L.lieuManquant({ reservation: r }), true);
  assert.equal(L.lieuManquant({ reservation: { ...r, lieu_pickup: "Pier" } }), false);
  assert.equal(L.lieuManquant({ reservation: { ...r, heure_pickup: "" } }), false, "sans heure : le serveur ne juge pas (l'écran, lui, bloque un transfert)");
  assert.equal(L.lieuManquant({ reservation: r, adresseFiche: "Lanta Sand Resort" }), false, "l'hôtel de la fiche est imprimé");
  assert.equal(L.lieuManquant({ reservation: r, famille: "location" }), false);
  assert.equal(L.lieuManquant({ reservation: { ...r, details: { modele_voucher: "location" } } }), false);
  // Bout en bout : la fonction refuse avant toute attente de Telnyx, sans fichier déposé.
  const ligne = { id: "r1", entite_id: "e1", dossier_id: "d1", statut: "confirme", prestation_id: "p1", ...r };
  const lignes = { whatsapp_conversations: { id: "c1", organisation_id: "o1", telephone: "+447700900123", entite_id: "e1", client_id: "cl1", dossier_id: "d1", reponses: "oui", type_contact: "client", partenaire_id: null }, reservations: ligne, dossiers: { id: "d1", client_id: "cl1", entite_id: "e1", annule: false }, clients: { telephone: "+447700900123", adresse: "", entite_id: "e1" }, entites: { id: "e1", organisation_id: "o1" }, prestations: { famille: "excursion" } };
  const appels = [];
  const chaine = (table) => {
    const q = { select: () => q, eq: () => q, order: () => q, limit: () => q, maybeSingle: async () => (appels.push(table), { data: lignes[table] ?? null, error: null }), then: (ok) => Promise.resolve({ data: [], error: null }).then(ok) };
    return q;
  };
  const client = { from: chaine, rpc: async () => ({ data: true, error: null }) };
  const ctx = { sb: client, admin: client, fetch: async () => { throw new Error("réseau interdit"); }, cle: "t", organisationAppelant: "o1", maintenant: () => Date.parse("2026-12-06T10:00:00Z"), journal: () => {} };
  const demande = { conversation_id: "c1", reservation_id: "r1", essai_id: "x", legende: "", numero_confirme: null, octets: new Uint8Array(4), mime: "image/png", nom: "v.png" };
  const sans = await envoyerVoucherImage(ctx, demande);
  assert.deepEqual([sans.status, sans.corps.erreur], [409, "lieu_manquant"]);
  assert.ok(appels.includes("prestations"), "la famille n'est lue que dans ce cas");
  // La fiche sans entreprise connue compte comme un hôtel (comme l'écran, adresseEstHotel) ; celle d'une autre entreprise non.
  lignes.clients = { telephone: "+447700900123", adresse: "Lanta Sand Resort", entite_id: null };
  assert.notEqual((await envoyerVoucherImage(ctx, demande).catch((e) => ({ corps: { erreur: e.message } }))).corps.erreur, "lieu_manquant", "fiche sans entreprise : son adresse tient lieu de pickup");
  lignes.clients = { telephone: "+447700900123", adresse: "Rue du Lac 12", entite_id: "autre" };
  assert.equal((await envoyerVoucherImage(ctx, demande)).corps.erreur, "lieu_manquant", "fiche d'une autre entreprise : adresse postale, pas un hôtel");
  lignes.clients = { telephone: "+447700900123", adresse: "", entite_id: "e1" };
  lignes.prestations = { famille: "location" };
  const location = await envoyerVoucherImage(ctx, demande).catch((e) => ({ erreur: e.message }));
  assert.notEqual(location.corps && location.corps.erreur, "lieu_manquant", "une location passe ce contrôle");
});

// ---- Écrans, sur la démo et un DOM minimal ------------------------------------------------------------------------------------------------------
installerDom();
globalThis.location.search = "?demo";
document.baseURI = "http://127.0.0.1/gestion/";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { vueDemandesSite } = await import("../src/gestion/js/views/demandes-site.mjs");
const { afficherBlocage, afficherPrevenu, pastillePrevenu, phraseBlocage } = await import("../src/gestion/js/views/voucher-envoi-blocage.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());
const { etat } = E;
const attendre = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const secret = () => etat.brut.entites.find((e) => e.slug === "excursions" || e.slug === "secret");
// Les comptes de la démo, lus tant qu'on est l'administratrice (un autre compte ne voit pas toute la liste).
const COMPTES = new Map(etat.brut.profils.map((p) => [p.nom, p.user_id]));

test("écran Demandes du site : Appeler sur chaque demande qui a un numéro, un lien tel: de 44 px, jamais sans numéro", async () => {
  await E.changerEntite(secret().id, { naviguer: false });
  const vue = await vueDemandesSite();
  document.body.replaceChildren(vue);
  await attendre();
  const cartes = [...document.body.querySelectorAll(".dsite-carte")];
  assert.ok(cartes.length >= 4, "la démo a plusieurs demandes");
  let avec = 0;
  for (const c of cartes) {
    const d = etat.db.demandes_site.find((x) => x.id === c.getAttribute("data-id"));
    const lien = c.querySelector(".dsite-joindre a");
    if (numeroAppel(d)) {
      avec++;
      assert.ok(lien, `${d.ref} : un numéro, un bouton Appeler`);
      assert.equal(lien.getAttribute("href"), `tel:${numeroAppel(d)}`);
      assert.match(lien.getAttribute("class"), /bouton secondaire petit/, "le même geste que sur Aujourd'hui (petit = 44 px)");
      assert.match(lien.getAttribute("aria-label"), /^Appeler /);
      assert.equal(lien.textContent.trim(), "Appeler");
    } else assert.equal(lien, null, `${d.ref} : pas de numéro, pas de bouton`);
  }
  assert.ok(avec >= 3, "des demandes avec numéro, dont une traitée");
  // Le numéro tapé sans indicatif (« à vérifier ») s'appelle tel qu'écrit.
  const tom = etat.db.demandes_site.find((d) => d.telephone_saisi === "081 234 5678");
  assert.equal(document.body.querySelector(`[data-id="${tom.id}"] .dsite-joindre a`).getAttribute("href"), "tel:0812345678");
});

test("écran Demandes du site : la suite d'une demande traitée dit où est le dossier, ce qui a bougé, et que le refus ne se rouvre pas ici", async () => {
  await E.changerEntite(secret().id, { naviguer: false });
  const dossier = etat.db.dossiers[0];
  const base = { entite_id: secret().id, marque: "secret", produit_id: "4-islands", produit: "4 Islands", date_service: "2026-12-12", adultes: 2, enfants: 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), decision: {} };
  const ajout = (o) => etat.db.demandes_site.push({ id: `essai-${o.ref}`, devise: "THB", ...base, ...o });
  ajout({ ref: "ESSAI-OUVERT", statut: "confirmee", dossier_id: dossier.id, traitee_le: new Date().toISOString(), decision: { final: { date: "2026-12-12" } } });
  ajout({ ref: "ESSAI-ABSENT", statut: "confirmee", dossier_id: null, traitee_le: new Date().toISOString(), decision: { final: { date: "2026-12-12" } } });
  ajout({ ref: "ESSAI-REFUS", statut: "refusee", traitee_le: new Date().toISOString(), decision: { motif: "complet" } });
  ajout({ ref: "ESSAI-CLASSEE", statut: "classee", traitee_le: new Date().toISOString() });
  ajout({ ref: "ESSAI-SANS-LIEU", statut: "nouvelle", pickup: "  ", nom: "Essai Sans Lieu" });
  ajout({ ref: "ESSAI-TAXI-SANS-LIEU", statut: "nouvelle", marque: "taxi", entite_id: etat.brut.entites.find((e) => e.slug === "taxi").id, pickup: null, nom: "Essai Taxi" });
  ajout({ ref: "ESSAI-AVEC-LIEU", statut: "nouvelle", pickup: "Hotel Sunset" });
  etat.brut.demandes_site = etat.db.demandes_site;
  const carte = async (ref, onglet = "toutes") => {
    location.hash = `#/demandes?onglet=${onglet}`;
    document.body.replaceChildren(await vueDemandesSite());
    await attendre(80);
    return [...document.body.querySelectorAll(".dsite-carte")].find((c) => c.textContent.includes(ref));
  };
  const ouvert = await carte("ESSAI-OUVERT");
  assert.match(ouvert.querySelector(".dsite-suite").textContent, new RegExp(`Pour revenir sur cette confirmation, annulez ou corrigez le dossier ${dossier.ref} depuis sa fiche`));
  assert.equal(ouvert.querySelector(".dsite-suite a.dsite-ouvrir").getAttribute("href"), `#/dossier/${dossier.id}`);
  assert.ok(ouvert.querySelector(".dsite-trace"), "qui et quand");
  assert.match(ouvert.querySelector(".dsite-trace").textContent, /^Confirmée le /);
  assert.equal(ouvert.querySelectorAll("button").filter((b) => /Rouvrir|Remettre en attente|Annuler la confirmation|Défaire/.test(b.textContent)).length, 0, "dossier vivant : l'écran ne défait rien");
  assert.match((await carte("ESSAI-ABSENT")).querySelector(".dsite-suite").textContent, /n'est plus disponible/);
  // D18 (b), migration 280 (décision du 06.12.2026) : une demande refusée ou classée se remet en attente.
  for (const ref of ["ESSAI-REFUS", "ESSAI-CLASSEE"]) {
    const c = await carte(ref);
    assert.match(c.querySelector(".dsite-suite").textContent, ref === "ESSAI-REFUS" ? /remettez la demande en attente/ : /classée sans réponse\. Remise en attente/);
    assert.equal([...c.querySelectorAll(".dsite-suite button")].filter((b) => b.textContent === "Remettre en attente").length, 1, `${ref} : « Remettre en attente »`);
  }
  // Le lieu de pickup manquant d'une demande à traiter : dit tout de suite, par entreprise (excursions : pickup ; taxi : prise en charge).
  assert.match((await carte("ESSAI-SANS-LIEU", "a_traiter")).querySelector(".dsite-lieu-manque").textContent, /Pas d'hôtel ni de lieu de pickup/);
  assert.equal((await carte("ESSAI-AVEC-LIEU", "a_traiter")).querySelector(".dsite-lieu-manque"), null);
  await E.changerEntite(etat.brut.entites.find((e) => e.slug === "taxi").id, { naviguer: false });
  assert.match((await carte("ESSAI-TAXI-SANS-LIEU", "a_traiter")).querySelector(".dsite-lieu-manque").textContent, /Pas de lieu de prise en charge/);
  await E.changerEntite(secret().id, { naviguer: false });
  // Une demande refusée : « Revoir la réponse » et « Remettre en attente » (migration 280), aucun geste qui réécrive le refus lui-même.
  const refus = await carte("ESSAI-REFUS");
  assert.deepEqual(refus.querySelectorAll(".dsite-actions button").map((b) => b.textContent.trim()), ["Remettre en attente", "Revoir la réponse"]);
  for (const ref of ["ESSAI-OUVERT", "ESSAI-ABSENT", "ESSAI-CLASSEE"]) assert.equal((await carte(ref)).querySelectorAll(".dsite-actions button").filter((b) => /Confirmer|Refuser|Rouvrir|Classer/.test(b.textContent)).length, 0, `${ref} : rien à refaire d'ici`);
});

test("fenêtre du voucher : le blocage dit quoi remplir, enregistre le lieu avec le verrou, refuse un lieu fait d'espaces", async () => {
  await E.changerEntite(secret().id, { naviguer: false });
  const r = etat.db.reservations.find((x) => x.entite_id === secret().id && x.statut === "confirme" && x.dossier_id);
  assert.ok(r, "une réservation de la démo");
  await etat.store.modifier("reservations", r.id, { lieu_pickup: "" });
  await E.recharger();
  const noeud = document.createElement("div");
  document.body.replaceChildren(noeud);
  const { vouchersDuDossier } = await import("../src/gestion/js/views/voucher.mjs");
  const dossier = etat.db.dossiers.find((d) => d.id === r.dossier_id);
  const client = etat.db.clients.find((c) => c.id === dossier.client_id);
  const x = vouchersDuDossier(r.dossier_id).find((y) => y.reservation.id === r.id);
  assert.ok(x, "son voucher");
  let relu = 0;
  afficherBlocage({ noeud, x: { ...x, reservation: { ...x.reservation, lieu_pickup: "" } }, client: { ...client, adresse: "" }, booking: false, surEnregistre: async () => { relu++; } });
  assert.equal(noeud.hidden, false);
  assert.match(noeud.textContent, /Le voucher ne part pas sans lieu de pickup\./);
  const champ = noeud.querySelector("#voucher-lieu");
  assert.equal(champ.getAttribute("lang"), "en", "le lieu s'imprime en anglais");
  const enregistrer = noeud.querySelector("button.principal");
  assert.equal(enregistrer.textContent, "Enregistrer le lieu");
  champ.value = "   ";
  enregistrer.click();
  await attendre();
  assert.match(noeud.querySelector(".erreur-form").textContent, /des espaces ou un tiret ne suffisent pas/);
  assert.equal(etat.db.reservations.find((y) => y.id === r.id).lieu_pickup || "", "", "rien d'écrit");
  champ.value = "  Hotel   Sunset  ";
  enregistrer.click();
  await attendre(120);
  assert.equal(etat.db.reservations.find((y) => y.id === r.id).lieu_pickup, "Hotel Sunset", "lieu nettoyé et enregistré");
  assert.equal(relu, 1, "la fenêtre relit le voucher");
  assert.equal(voucherBloque(etat.db.reservations.find((y) => y.id === r.id), { ...client, adresse: "" }, x.type || ""), false, "le voucher n'est plus bloqué");
  // Taxi : la phrase parle de prise en charge.
  assert.match(phraseBlocage(true), /La confirmation de réservation ne part pas sans lieu de prise en charge/);
});

// Le temps d'un essai, un autre compte de la démo (l'accueil lit les dossiers sans pouvoir les modifier).
async function enTantQue(nom, fn) {
  const avant = etat.store.utilisateurDemo();
  etat.store.changerUtilisateurDemo(COMPTES.get(nom));
  await E.init();
  await E.changerEntite(secret().id, { naviguer: false });
  try {
    return await fn();
  } finally {
    etat.store.changerUtilisateurDemo(avant);
    await E.init();
    await E.changerEntite(secret().id, { naviguer: false });
  }
}

test("« Classer » relit la demande : traitée entre-temps, elle n'est pas réécrite et la personne le sait", async () => {
  await E.changerEntite(secret().id, { naviguer: false });
  const d = etat.db.demandes_site.find((x) => x.ref === "FOUR-7K3Q");
  assert.equal(d.statut, "nouvelle");
  location.hash = "#/demandes?onglet=a_traiter";
  document.body.replaceChildren(await vueDemandesSite());
  await attendre(80);
  const carte = [...document.body.querySelectorAll(".dsite-carte")].find((c) => c.textContent.includes("FOUR-7K3Q"));
  // Une autre personne l'a confirmée depuis (ligne locale mise à jour par la synchronisation) : « Classer » ne fait rien d'autre que le dire.
  d.statut = "confirmee";
  // Refonte fidèle (maquette D) : « Classer » est dans le menu « … » de la ligne.
  carte.querySelector(".dsite-plus-gestes").click();
  await attendre(80);
  [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Classer").click();
  await attendre(80);
  assert.equal(d.statut, "confirmee");
  assert.match(document.body.textContent + (globalThis.document.getElementById("toasts") || { textContent: "" }).textContent, /Cette demande a déjà été traitée\./);
  d.statut = "nouvelle";
});

test("droits limités : le compte en lecture seule voit le blocage et Appeler, mais aucun champ, aucun bouton d'écriture, aucune action sur les demandes", async () => {
  await enTantQue("Accueil WhatsApp démo", async () => {
    assert.equal(E.peut("dossiers.ecrire"), false, "le compte d'essai ne modifie pas les dossiers");
    const noeud = document.createElement("div");
    afficherBlocage({ noeud, x: { reservation: { id: "r", dossier_id: "d", entite_id: etat.entiteId, lieu_pickup: "" } }, client: {}, booking: false, surEnregistre: async () => {} });
    assert.match(noeud.textContent, /Le voucher ne part pas sans lieu de pickup\./);
    assert.match(noeud.textContent, /Votre rôle ne permet pas de modifier la réservation/);
    assert.equal(noeud.querySelector("input"), null);
    assert.equal(noeud.querySelector("button"), null);
    const prevenu = document.createElement("div");
    afficherPrevenu({ noeud: prevenu, x: { reservation: { id: "r", dossier_id: "d", statut: "confirme", details: {} } }, modifie: false, surEcrit: () => {} });
    assert.match(prevenu.textContent, /Ce client n'a pas de numéro WhatsApp/);
    assert.equal(prevenu.querySelector("button"), null, "pas de droit, pas de « Prévenu par l'hôtel »");
    document.body.replaceChildren(await vueDemandesSite());
    await attendre(80);
    assert.ok(document.body.querySelectorAll(".dsite-joindre a").length >= 3, "Appeler ne demande aucun droit d'écriture");
    assert.equal(document.body.querySelectorAll(".dsite-actions button").filter((b) => /Confirmer|Modifier|Refuser|Classer|Créer le dossier/.test(b.textContent)).length, 0);
  });
});

test("fenêtre d'envoi complète : lieu absent, bouton éteint, ni image ni message ni partage ; le lieu saisi relance le voucher", async () => {
  // Node 20 (la CI) n'a pas de `navigator` global : le partage de fichiers lit le navigateur, ici un navigateur sans partage.
  const posePropre = typeof globalThis.navigator === "undefined";
  if (posePropre) globalThis.navigator = { userAgent: "essai", canShare: undefined };
  after(() => { if (posePropre) delete globalThis.navigator; });
  await E.changerEntite(secret().id, { naviguer: false });
  const { envoyerVoucher } = await import("../src/gestion/js/views/voucher-envoi.mjs");
  const { vouchersDuDossier } = await import("../src/gestion/js/views/voucher.mjs");
  const r = etat.db.reservations.find((x) => x.entite_id === secret().id && x.statut === "confirme" && x.dossier_id && vouchersDuDossier(x.dossier_id).some((v) => v.reservation.id === x.id && v.type !== "location"));
  assert.ok(r, "un service de la démo qui a un voucher");
  const dossier = etat.db.dossiers.find((d) => d.id === r.dossier_id);
  await etat.store.modifier("reservations", r.id, { lieu_pickup: "", heure_pickup: r.heure_pickup || "08:30", date_service: r.date_service || "2026-12-10" });
  const client = etat.db.clients.find((c) => c.id === dossier.client_id);
  if (client && client.adresse) await etat.store.modifier("clients", client.id, { adresse: "" });
  await E.recharger();
  document.body.replaceChildren();
  const x = vouchersDuDossier(r.dossier_id).find((v) => v.reservation.id === r.id);
  envoyerVoucher(x);
  await attendre(150);
  const fenetre = document.body.querySelector("[role=dialog], .modal, dialog") || document.body;
  const texte = fenetre.textContent;
  assert.match(texte, /Le lieu de pickup n'est pas renseigné\./, "l'avertissement est toujours là");
  assert.match(texte, /Le voucher ne part pas sans lieu de pickup\./, "la phrase du blocage");
  const bouton = [...fenetre.querySelectorAll("button")].find((b) => /^Envoyer (le voucher|la confirmation de réservation)$/.test(b.textContent));
  assert.ok(bouton && bouton.disabled, "le bouton d'envoi reste là, éteint");
  assert.equal(bouton.getAttribute("aria-describedby"), "voucher-blocage");
  for (const interdit of [/Enregistrer l'image/, /Copier le message/, /Partager/, /Envoyer sur WhatsApp/, /Envoyer depuis Gestion/, /Marquer envoyé/, /^PDF$/]) assert.equal([...fenetre.querySelectorAll("button, a")].filter((b) => interdit.test(b.textContent)).length, 0, `${interdit} absent tant que le lieu manque`);
  assert.equal(fenetre.querySelectorAll("img").length, 0, "pas d'image du voucher");
  assert.match(texte, /L'image du voucher s'affichera une fois le lieu renseigné\./);
  assert.ok(fenetre.querySelector("#voucher-blocage"), "le bloc du lieu");
  const champ = fenetre.querySelector("#voucher-lieu");
  champ.value = "Hotel Sunset, Klong Dao";
  [...fenetre.querySelectorAll("button")].find((b) => b.textContent === "Enregistrer le lieu").click();
  await attendre(200);
  assert.equal(etat.db.reservations.find((y) => y.id === r.id).lieu_pickup, "Hotel Sunset, Klong Dao");
  assert.equal(fenetre.querySelector("#voucher-blocage"), null, "le blocage se retire une fois le lieu saisi");
  assert.doesNotMatch(fenetre.textContent, /Le lieu de pickup n'est pas renseigné\./, "l'avertissement aussi");
  assert.ok(!fenetre.textContent.includes("L'image du voucher s'affichera une fois le lieu renseigné."), "le voucher se fabrique (ici sans canevas : son erreur, jamais le blocage)");
  document.body.replaceChildren();
});

// Un voucher de la démo sans lieu de pickup ni hôtel sur la fiche du client : `sansLieu()` rend sa réservation et son voucher.
async function voucherSansLieu() {
  await E.changerEntite(secret().id, { naviguer: false });
  const { vouchersDuDossier } = await import("../src/gestion/js/views/voucher.mjs");
  const r = etat.db.reservations.find((x) => x.entite_id === secret().id && x.statut === "confirme" && x.dossier_id && vouchersDuDossier(x.dossier_id).some((v) => v.reservation.id === x.id && ["transfert", "bateau"].includes(v.type)));
  assert.ok(r, "un transfert ou un tour en bateau de la démo");
  const dossier = etat.db.dossiers.find((d) => d.id === r.dossier_id);
  await etat.store.modifier("reservations", r.id, { lieu_pickup: "", heure_pickup: r.heure_pickup || "08:30", date_service: r.date_service || "2026-12-10" });
  await etat.store.modifier("clients", dossier.client_id, { adresse: "" });
  // Les autres services du dossier ont leur lieu : seul celui-ci est bloqué.
  for (const autre of etat.db.reservations.filter((x) => x.dossier_id === r.dossier_id && x.id !== r.id)) await etat.store.modifier("reservations", autre.id, { lieu_pickup: "Pier", heure_pickup: autre.heure_pickup || "09:00" });
  await E.recharger();
  return { r: etat.db.reservations.find((x) => x.id === r.id), dossier, x: vouchersDuDossier(r.dossier_id).find((v) => v.reservation.id === r.id) };
}

test("D20 envoi direct dans WhatsApp : pas de fenêtre de confirmation pour un voucher sans lieu, la phrase est dite", async () => {
  const { x } = await voucherSansLieu();
  const W = await import("../src/gestion/js/views/voucher-whatsapp.mjs");
  const conversation = { id: "c-essai", telephone: "+447700900123", client_id: null };
  document.body.replaceChildren();
  await W.confirmerVoucherWhatsApp(x, { conversation, fichier: new Blob(["x"], { type: "image/png" }), legende: "Hello" });
  await attendre(120);
  assert.equal(document.body.querySelectorAll("[role=dialog]").length, 0, "aucune fenêtre d'envoi ne s'ouvre");
  const dit = (document.getElementById("toasts") || document.body).textContent;
  assert.match(dit, /ne part pas sans lieu de (pickup|prise en charge)/);
});

test("D20 cartes de l'Assistant : sans lieu, ni image, ni téléchargement, ni envoi dans la conversation, seulement « Renseigner le lieu »", async () => {
  const { r, dossier } = await voucherSansLieu();
  const { cartesVouchers } = await import("../src/gestion/js/views/agent-cartes-voucher.mjs");
  const { resultat } = AV.trouverVouchers({ dossier: dossier.ref }, { reservations: etat.brut.reservations, dossiers: etat.brut.dossiers, clients: etat.brut.clients, prestations: etat.brut.prestations || [], aujourdhui: "2026-12-06" });
  assert.ok(resultat.reservations.some((l) => l.a_completer && l.a_completer.includes("lieu_pickup")), "l'Assistant sait ce qui manque");
  const zone = cartesVouchers(resultat);
  document.body.replaceChildren(zone);
  await attendre(400);
  const carte = zone.querySelector(".agent-voucher-service .erreur-form") ? zone : null;
  assert.ok(carte, "la carte dit que le voucher ne part pas sans lieu");
  assert.match(zone.textContent, /ne part pas sans lieu de (pickup|prise en charge)/);
  // Un dossier peut avoir d'autres services, qui ont leur lieu : seul le service sans lieu perd son image et ses envois.
  const bloque = zone.querySelectorAll(".agent-voucher-service").find((n) => /ne part pas sans lieu/.test(n.textContent));
  assert.ok(bloque, "le service sans lieu");
  const boutons = bloque.querySelectorAll("button").map((b) => b.textContent.trim());
  assert.deepEqual(boutons, ["Renseigner le lieu"], boutons.join(" | "));
  assert.equal(bloque.querySelectorAll(".agent-voucher-apercu, img").length, 0, "aucune image fabriquée");
  void r;
});

test("D20 PDF de tous les vouchers du dossier : refusé avec la phrase qui dit lesquels n'ont pas de lieu, rien ne s'imprime", async () => {
  const { r, dossier } = await voucherSansLieu();
  const { imprimerTousLesVouchers } = await import("../src/gestion/js/views/voucher.mjs");
  let imprime = 0;
  const avant = window.print;
  window.print = () => imprime++;
  document.body.replaceChildren();
  imprimerTousLesVouchers(dossier.id);
  await attendre(120);
  window.print = avant;
  assert.equal(imprime, 0, "aucune impression");
  assert.match(document.body.textContent, /ne partent pas ensemble : il manque le lieu de pickup de « /);
  assert.ok(document.body.textContent.includes(r.libelle), "le service sans lieu est nommé");
});

test("D20 « Noter les envois » : « Client : marquer envoyé » est éteint pour un voucher sans lieu, actif pour les autres", async () => {
  const { r, dossier } = await voucherSansLieu();
  const { ouvrirEnvois } = await import("../src/gestion/js/views/envois-vouchers.mjs");
  const { vouchersDuDossier } = await import("../src/gestion/js/views/voucher.mjs");
  document.body.replaceChildren();
  ouvrirEnvois(vouchersDuDossier(dossier.id), () => {});
  const boutons = document.body.querySelectorAll(".envois-ligne").map((ligne) => ({ libelle: ligne.querySelector("strong").textContent, bouton: ligne.querySelector("button") }));
  const sans = boutons.find((b) => b.libelle === r.libelle);
  assert.ok(sans && sans.bouton.disabled, "éteint sans lieu");
  const autres = boutons.filter((b) => b.libelle !== r.libelle && /marquer envoyé/.test(b.bouton.textContent));
  assert.ok(autres.every((b) => !b.bouton.disabled), "les autres services restent actifs");
});

test("D20 carte de l'Assistant : le lieu saisi dans la fenêtre d'envoi refait la carte, qui n'est plus bloquée", async () => {
  const { r, dossier } = await voucherSansLieu();
  const { cartesVouchers } = await import("../src/gestion/js/views/agent-cartes-voucher.mjs");
  const { resultat } = AV.trouverVouchers({ dossier: dossier.ref }, { reservations: etat.brut.reservations, dossiers: etat.brut.dossiers, clients: etat.brut.clients, prestations: etat.brut.prestations || [], aujourdhui: "2026-12-06" });
  const zone = cartesVouchers(resultat);
  document.body.replaceChildren(zone);
  await attendre(400);
  assert.match(zone.textContent, /ne part pas sans lieu de (pickup|prise en charge)/);
  // Le lieu s'enregistre (comme la fenêtre d'envoi le fait), puis l'événement part : la carte du service se refait.
  await etat.store.modifier("reservations", r.id, { lieu_pickup: "Hotel Sunset, Klong Dao" });
  await E.recharger();
  // Le DOM minimal ne livre pas les événements de la fenêtre : on les lui route.
  globalThis.dispatchEvent = (ev) => Object.getPrototypeOf(document.createElement("div")).dispatchEvent.call(globalThis, ev);
  window.dispatchEvent(new CustomEvent("gestion:voucher-langue", { detail: { dossier_id: r.dossier_id, reservation_id: r.id } }));
  await attendre(500);
  assert.doesNotMatch(zone.textContent, /ne part pas sans lieu de (pickup|prise en charge)/, "plus de blocage");
  assert.ok(!zone.querySelectorAll("button").some((b) => b.textContent.trim() === "Renseigner le lieu"));
});

test("D20 un module du blocage qui ne se charge pas est dit (toast) et ne laisse aucun bouton d'envoi", () => {
  const lire = (f) => fs.readFileSync(new URL(`../src/gestion/js/views/${f}`, import.meta.url), "utf8");
  assert.match(lire("voucher-envoi.mjs"), /const lazy = \(\) => import\("\.\/voucher-envoi-blocage\.mjs"\)\.catch\(\(err\) => \(toast\(err\.message, true\), new Promise/);
  assert.match(lire("voucher-whatsapp.mjs"), /confirmerEnvoi\(x, options\)\)\.catch\(\(err\) => toast\(err\.message, true\)\)/);
  assert.match(lire("voucher.mjs"), /\(err\) => toast\(err\.message, true\)\);\n\}/);
});

test("D19 point du soir et réservations : « Prévenu par l'hôtel, à confirmer » à côté du voucher qui n'est pas parti", () => {
  const soir = fs.readFileSync(new URL("../src/gestion/js/views/point-soir.mjs", import.meta.url), "utf8");
  assert.match(soir, /s\.voucher && r\.details && r\.details\.prevenu_hotel \? apres\(\(m\) => m\.pastilleDeListe\(courante\(r\), s\.voucher\.etat === "modifie"\)\) : null/);
  const resa = fs.readFileSync(new URL("../src/gestion/js/views/reservations.mjs", import.meta.url), "utf8");
  assert.match(resa, /vx && r\.details && r\.details\.prevenu_hotel \? apresLazy\(\(m\) => m\.pastilleDeListe\(r, voucherModifie\)\) : null/);
});

test("D15 saisie rapide du net : un net au-dessus du prix de vente est dit sous le champ, sans rien bloquer", async () => {
  const { avertir } = await import("../src/gestion/js/views/saisie-net-avertissement.mjs");
  const zone = document.createElement("div");
  const champ = (valeur) => ({ value: valeur });
  avertir(zone, champ("5000"), { montant_vente: 3000 });
  assert.match(zone.textContent, /Net au-dessus du prix de vente\./);
  avertir(zone, champ("1000"), { montant_vente: 3000 });
  assert.equal(zone.querySelector(".nd-avert"), null, "un net sous le prix : rien à dire");
  avertir(zone, champ("1.800"), { montant_vente: 1000 });
  assert.match(zone.textContent, /Net au-dessus/, "« 1.800 » est mille huit cents");
  for (const [valeur, vente] of [["abc", 3000], ["", 3000], ["5000", null], ["5000", 0]]) {
    avertir(zone, champ(valeur), { montant_vente: vente });
    assert.equal(zone.querySelector(".nd-avert"), null, `${valeur} / ${vente}`);
  }
  assert.equal(zone.querySelectorAll(".saisie-avert").length, 1, "une seule zone, réécrite");
});

test("D15 éditeur de document : date passée, net au-dessus du prix et contrat échu sous la ligne du service, le contrat une fois par partenaire", async () => {
  const { poserAverts } = await import("../src/gestion/js/views/editeur-avertissements.mjs");
  const liste = document.createElement("div");
  const zone = (id) => { const z = document.createElement("div"); z.setAttribute("data-avert", id); liste.append(z); return z; };
  const zones = { a: zone("a"), b: zone("b"), c: zone("c") };
  const lignes = [
    { id: "a", kind: "ligne", libelle: "Tour", date_service: "2020-01-01", unite: 1000, qte: 1, net: 1500 },
    { id: "b", kind: "ligne", libelle: "Autre", date_service: "2099-01-01", unite: 1000, qte: 2, net: 400 },
    { id: "c", kind: "texte", libelle: "Note" },
  ];
  poserAverts(liste, lignes, "THB");
  assert.match(zones.a.textContent, /Date passée\./);
  assert.match(zones.a.textContent, /Net au-dessus du prix de vente\./);
  assert.equal(zones.b.textContent, "", "une ligne en règle n'a rien");
  assert.equal(zones.c.textContent, "");
  // Un document qui change : les phrases d'avant disparaissent.
  lignes[0] = { ...lignes[0], date_service: "2099-01-01", net: 500 };
  poserAverts(liste, lignes, "THB");
  assert.equal(zones.a.textContent, "");
});

test("fenêtre du voucher : « Prévenu par l'hôtel » note sans compter comme envoyé, se retire, et se périme quand la réservation change", async () => {
  await E.changerEntite(secret().id, { naviguer: false });
  const r = etat.db.reservations.find((x) => x.entite_id === secret().id && x.statut === "confirme" && x.dossier_id && !(x.details && x.details.envois && x.details.envois.client));
  assert.ok(r, "une réservation de la démo dont le voucher n'est pas parti");
  await etat.store.modifier("reservations", r.id, { lieu_pickup: "Hotel Sunset", details: detailsSansPrevenuHotel(r.details) });
  await E.recharger();
  const noeud = document.createElement("div");
  document.body.replaceChildren(noeud);
  let ecrits = 0;
  const courante = () => etat.db.reservations.find((y) => y.id === r.id);
  const monter = () => afficherPrevenu({ noeud, x: { reservation: courante() }, modifie: false, surEcrit: () => ecrits++ });
  monter();
  assert.match(noeud.textContent, /Ce client n'a pas de numéro WhatsApp/);
  const bouton = () => [...noeud.querySelectorAll("button")].find((b) => b.textContent === "Prévenu par l'hôtel");
  assert.ok(bouton());
  bouton().click();
  await attendre(120);
  const note = courante().details.prevenu_hotel;
  assert.ok(note && note.le, "la note est écrite sur la réservation");
  assert.equal(!!(courante().details.envois && courante().details.envois.client), false, "le voucher n'est PAS compté comme envoyé");
  assert.equal(prevenuHotel(courante()).etat, "a_confirmer");
  assert.equal(ecrits, 1);
  assert.match(noeud.textContent, /Prévenu par l'hôtel, à confirmer/);
  assert.match(noeud.textContent, /Le voucher n'est pas encore parti/);
  assert.ok(pastillePrevenu(courante()), "la pastille des listes");
  assert.equal(pastillePrevenu(courante()).textContent, "Prévenu par l'hôtel, à confirmer");
  // La réservation change après la note : l'hôtel doit être prévenu de nouveau, la pastille le dit.
  await etat.store.modifier("reservations", r.id, { heure_pickup: "11:45" });
  await E.recharger();
  assert.equal(pastillePrevenu(courante()).textContent, "Prévenu par l'hôtel avant un changement, à refaire");
  monter();
  assert.match(noeud.textContent, /il faut le prévenir de nouveau/);
  // « Retirer la note » : annulable.
  bouton().click();
  await attendre(120);
  const retirer = [...noeud.querySelectorAll("button")].find((b) => b.textContent === "Retirer la note");
  assert.ok(retirer, "la note à jour se retire");
  retirer.click();
  await attendre(120);
  assert.equal("prevenu_hotel" in (courante().details || {}), false);
  assert.equal(pastillePrevenu(courante()), null);
  // Le voucher est vraiment parti : plus de pastille, même avec une note.
  await etat.store.modifier("reservations", r.id, { details: { ...detailsAvecPrevenuHotel(courante().details, { reservation: courante(), le: "2026-12-06" }), envois: { client: "2026-12-06" } } });
  await E.recharger();
  assert.equal(pastillePrevenu(courante()), null);
});

test("les gestes ne s'écrivent pas par-dessus une autre personne : verrou de version sur le lieu et sur la note", () => {
  const blocage = fs.readFileSync(new URL("../src/gestion/js/views/voucher-envoi-blocage.mjs", import.meta.url), "utf8");
  assert.equal((blocage.match(/verrou: true, version: maintenant\.updated_at/g) || []).length, 2, "deux écritures, deux verrous");
  assert.match(blocage, /err\.conflit/);
  const suite = fs.readFileSync(new URL("../src/gestion/js/views/demandes-site-suite.mjs", import.meta.url), "utf8");
  assert.match(suite, /modifier\("demandes_site", d\.id, \{ statut: "classee" \}, \{ verrou: true, version: d\.updated_at \}\)/, "« Classer » relit la version comme « Refuser »");
});
