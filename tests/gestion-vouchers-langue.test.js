// tests/gestion-vouchers-langue.test.js : la langue des vouchers (V3, 02.12.2026).
// Un voucher, une Booking confirmation, son message et son image sortent dans la langue du client (anglais ou français), les textes se règlent par
// langue, un voucher déjà parti garde sa langue et son texte. L'instantané de l'anglais est dans gestion-vouchers-instantane.test.js.
import test, { mock } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
const lire = (c) => readFileSync(new URL(`../${c}`, import.meta.url), "utf8");
import assert from "node:assert/strict";

mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-02T08:00:00Z") });
const { instantane, CAS, SECRET, TAXI } = await import("./aides-voucher-instantane.mjs");
const { TABLES, LANGUES_VOUCHER, GROUPES_VOUCHER, GROUPES_BOOKING, GROUPES_BOOKING_SECRET, textesVoucher, textesAEnregistrer, cleReglageTextes } = await import("../src/gestion/js/textes-voucher.mjs");
const L = await import("../src/gestion/js/voucher-langue-calc.mjs");
const { MOTS } = await import("../src/gestion/js/voucher-mots.mjs");
const { variablesVoucher } = await import("../src/gestion/js/message-voucher-calc.mjs");

const enFrancais = (cas = CAS, extra = {}) => instantane(cas, ([n, regl, r, ...reste]) => [n, extra.regl || regl, { ...r, details: { ...r.details, langue_voucher: "fr", ...(extra.details || {}) } }, ...reste]);
const texte = (html) => html.replace(/<\/(p|h1|h2|div|li)>/g, "\n").replace(/<[^>]+>/g, "").replace(/\n+/g, "\n").replaceAll("\u00a0", " ");

test("tables : le français a exactement les clés de l'anglais, et chaque langue du registre a sa table et ses formats", () => {
  assert.deepEqual(Object.keys(TABLES.fr).sort(), Object.keys(TABLES.en).sort());
  for (const l of LANGUES_VOUCHER) {
    assert.ok(TABLES[l.code], `table de textes ${l.code}`);
    assert.ok(MOTS[l.code], `formats ${l.code}`);
    assert.equal(MOTS[l.code].mois.length, 12);
  }
  const clesDesGroupes = [...GROUPES_VOUCHER, ...GROUPES_BOOKING, ...GROUPES_BOOKING_SECRET].flatMap((g) => g.cles.map(([k]) => k));
  for (const k of clesDesGroupes) assert.ok(k in TABLES.fr, `clé ${k} en français`);
});

test("français livré : aucun mot anglais ni tiret d'incise, aucune virgule avant « et », aucun double espace", () => {
  const anglais = /\b(the|your|please|thank(?:s)?|payment|pickup|pick-up|booking|guest|children|infants?|luggage|paid|kind regards|let us know|contact us|price|room)\b/i;
  for (const [k, v] of Object.entries(TABLES.fr)) {
    if (k.startsWith("message_") || k === "msg_pickup") continue;
    assert.ok(!anglais.test(v), `${k} : « ${v} » contient un mot anglais`);
  }
  for (const [k, v] of Object.entries(TABLES.fr)) {
    assert.ok(!/, et /.test(v), `${k} : virgule avant « et »`);
    assert.ok(!/ [–—-] /.test(v), `${k} : tiret d'incise`);
    assert.ok(!/  /.test(v), `${k} : double espace`);
  }
});

test("voucher français : pas un mot d'étiquette anglaise sur les quatorze cas, et l'anglais n'a pas un mot de français", () => {
  const fr = enFrancais();
  for (const [nom, { html }] of Object.entries(fr)) {
    const t = texte(html);
    for (const [cle, en] of Object.entries(TABLES.en)) {
      if (cle.startsWith("message_") || cle.startsWith("msg_") || cle.startsWith("fichier_") || en.length < 4 || Object.values(TABLES.fr).includes(en) || /\{|\n/.test(en)) continue;
      assert.ok(!t.includes(en), `${nom} : « ${en} » (${cle}) reste en anglais`);
    }
  }
  const en = instantane();
  for (const [nom, { html }] of Object.entries(en)) {
    const t = texte(html);
    for (const [cle, f] of Object.entries(TABLES.fr)) {
      if (cle.startsWith("message_") || cle.startsWith("msg_") || cle.startsWith("fichier_") || f.length < 5 || Object.values(TABLES.en).some((v) => v.includes(f)) || /\{|\n/.test(f)) continue;
      assert.ok(!t.includes(f), `${nom} : « ${f} » (${cle}) en français sur un voucher anglais`);
    }
  }
});

test("voucher français : les dates, heures, personnes, sièges, bagages et durées sont écrits en français", () => {
  assert.equal(L.dateLongue("2026-12-10", "en"), "10 December 2026");
  assert.equal(L.dateLongue("2026-12-10", "fr"), "10 décembre 2026");
  assert.equal(L.dateBookingTexte("2026-12-01", "fr"), "1er décembre 2026");
  assert.equal(L.dateBookingTexte("2026-12-02", "fr"), "2 décembre 2026");
  assert.equal(L.dateBookingTexte("2026-12-01", "en"), "December 1st 2026");
  assert.equal(L.dateBookingTexte("2026-12-12", "en"), "December 12th 2026");
  assert.equal(L.heureBooking("14:30", "fr"), "14 h 30");
  assert.equal(L.heureBooking("08:00", "fr"), "8 h");
  assert.equal(L.heureBooking("14:30", "en"), "2:30 pm");
  assert.equal(L.heureBooking("après le vol", "fr"), "après le vol", "un texte qui n'est pas une heure reste tel quel");
  assert.equal(L.passagersTexte({ adultes: 2, enfants: 1, bebes: 1 }, "3", { enfant: 1, bebe: 1 }, "fr"), "2 adultes, 1 enfant, 1 bébé (1 siège enfant, 1 siège bébé) + 3 bagages");
  assert.equal(L.passagersTexte({ adultes: 2, enfants: 1, bebes: 1 }, "3", { enfant: 1, bebe: 1 }, "en"), "2 adults, 1 child, 1 baby (1 child seat, 1 baby seat) + 3 pieces of luggage");
  assert.equal(L.passagersTexte({ adultes: 1, enfants: 0, bebes: 0 }, "1", 0, "fr"), "1 adulte + 1 bagage");
  assert.equal(L.siegesTexte({ aucun: true }, "fr"), "pas de siège enfant nécessaire");
  assert.equal(L.bagagesLigne("oui", "fr"), "Oui");
  assert.equal(L.bagagesLigne("2 grandes valises", "fr"), "2 grandes valises", "le texte saisi n'est jamais traduit");
  assert.equal(L.dureeCourse(3, "fr"), "environ 3 heures");
  assert.equal(L.dureeCourse(1, "fr"), "environ 1 heure");
  assert.equal(L.dureeCourse(1.5, "fr"), "environ 1,5 heure");
  assert.equal(L.dureeCourse(1.5, "en"), "about 1.5 hours");
  assert.equal(L.dureeCourse(1, "en"), "about 1 hour");
  const lieux = L.lieuxAvecVol("Hôtel", "Aéroport de Krabi", "FD3217", "fr");
  assert.equal(lieux.dropoff, "Aéroport de Krabi, vol FD3217");
});

test("voucher français : les cas de Zwald en français, mot à mot", () => {
  const fr = enFrancais();
  const bateau = texte(fr["secret-bateau-join-around-parc"].html);
  for (const attendu of ["Voucher d'excursion en bateau", "Nom du client : Test Client", "Date : 10 décembre 2026", "Heure de prise en charge : vers 8 h", "Nombre de passagers : Adultes : 2Enfants : 1", "☒ Excursion collective ☐ Excursion privée", "Statut du paiement : ☒ Payé", "Droit d'entrée du parc à payer le jour même : THB 1'000 (2 adultes × THB 400 + 1 enfant × THB 200)", "Merci d'avoir réservé avec Agence Exemple."]) assert.ok(bateau.includes(attendu), `manque : ${attendu}\n${bateau}`);
  const transfert = texte(fr["secret-transfert-sieges-vol"].html);
  for (const attendu of ["Voucher de transfert", "Numéro de vol : FD3217", "Enfants : 1 (1 siège enfant, 1 siège bébé)", "Bagages : 3", "Type de transfert : ☐ Taxi privé ☒ Minivan privé ☐ Minivan partagé"]) assert.ok(transfert.includes(attendu), `manque : ${attendu}\n${transfert}`);
  const billet = texte(fr["secret-billet-passeport"].html);
  assert.ok(!/Enregistrement|\d+ minutes/.test(billet), "sans consigne sur la fiche, aucun délai inventé : " + billet);
  const booking = texte(fr["taxi-booking-aller-retour"].html);
  for (const attendu of ["CONFIRMATION", "DE RÉSERVATION", "PRISE EN CHARGE ET RETOUR", "8 h", "environ 3 heures", "2 adultes, 1 enfant, 1 bébé", "3'600 THB (tous frais compris)", "L'équipe TAXI EXEMPLE", "CONTACT :"]) assert.ok(booking.includes(attendu), `manque : ${attendu}\n${booking}`);
  const direct = texte(fr["secret-booking-direct-sur-place"].html);
  assert.ok(direct.includes("Le transfert se règle en espèces directement à votre chauffeur"), direct);
  assert.ok(direct.includes("1 siège bébé"), direct);
  const acompte = texte(fr["taxi-booking-acompte"].html);
  assert.ok(acompte.includes("DÉJÀ PAYÉ") && acompte.includes("RESTE À PAYER"), acompte);
});

test("langue : le choix de la réservation, puis ce qui est parti, puis le dossier, puis le défaut de l'entreprise", () => {
  const r = (details = {}) => ({ id: "R", dossier_id: "D", details });
  const regl = (langue) => ({ voucher: langue ? { langue } : {} });
  assert.equal(L.langueDuVoucher({ reservation: r(), regl: regl() }), "en", "rien de choisi : l'anglais");
  assert.equal(L.langueDuVoucher({ reservation: r(), regl: regl("fr") }), "fr", "défaut de l'entreprise");
  assert.equal(L.langueDuVoucher({ reservation: r({ langue_voucher: "en" }), regl: regl("fr") }), "en", "le choix passe avant le défaut");
  assert.equal(L.langueDuVoucher({ reservation: r(), voisines: [r({ langue_voucher: "fr" })], regl: regl() }), "fr", "le dossier la force pour toutes ses réservations");
  assert.equal(L.langueDuVoucher({ reservation: r({ langue_voucher: "en" }), voisines: [r({ langue_voucher: "fr" })], regl: regl() }), "en", "le choix de la réservation passe avant le dossier");
  assert.equal(L.langueDuVoucher({ reservation: r({ voucher_fige: { valeurs: { langue: "en" } } }), voisines: [r({ langue_voucher: "fr" })], regl: regl("fr") }), "en", "un voucher parti garde sa langue");
  assert.equal(L.langueDuVoucher({ reservation: r({ voucher_fige: { valeurs: {} } }), regl: regl("fr") }), "en", "un voucher parti avant le lot est anglais, même si l'entreprise passe au français");
  assert.equal(L.langueDuVoucher({ reservation: r({ langue_voucher: "xx" }), regl: regl("yy") }), "en", "une langue inconnue vaut l'anglais");
  assert.equal(L.origineLangue({ reservation: r({ langue_voucher: "fr" }) }), "choisie");
  assert.equal(L.origineLangue({ reservation: r({ voucher_fige: { valeurs: { langue: "fr" } } }) }), "envoyee");
  assert.equal(L.origineLangue({ reservation: r(), voisines: [r({ langue_voucher: "fr" })] }), "dossier");
  assert.equal(L.origineLangue({ reservation: r() }), "defaut");
});

test("langue par défaut de l'entreprise : le français sort sans choix sur la réservation, l'anglais reste celui de Zwald", () => {
  const regl = { ...SECRET, voucher: { ...SECRET.voucher, langue: "fr" } };
  const cas = CAS.filter(([n]) => n === "secret-bateau-join-around-parc").map(([n, , ...reste]) => [n, regl, ...reste]);
  assert.ok(texte(instantane(cas)["secret-bateau-join-around-parc"].html).includes("Voucher d'excursion en bateau"));
  const zwald = CAS.filter(([n]) => n === "secret-bateau-join-around-parc");
  assert.ok(texte(instantane(zwald)["secret-bateau-join-around-parc"].html).includes("Boat Tour Voucher"), "sans réglage : anglais");
});

test("textes par langue : un texte de l'agence en français ne change pas l'anglais, et l'inverse ; un champ vidé revient au texte livré", () => {
  const regl = { ...SECRET, voucher: { ...SECRET.voucher, textes: { titre_bateau: "Island Tour Voucher" }, textes_fr: { titre_bateau: "Bon d'excursion" } } };
  const un = CAS.filter(([n]) => n === "secret-bateau-join-around-parc").map(([n, , ...reste]) => [n, regl, ...reste]);
  assert.ok(texte(instantane(un)["secret-bateau-join-around-parc"].html).includes("Island Tour Voucher"));
  assert.ok(texte(enFrancais(un)["secret-bateau-join-around-parc"].html).includes("Bon d'excursion"));
  const seulEn = { ...SECRET, voucher: { ...SECRET.voucher, textes: { titre_bateau: "Island Tour Voucher" } } };
  const deux = CAS.filter(([n]) => n === "secret-bateau-join-around-parc").map(([n, , ...reste]) => [n, seulEn, ...reste]);
  assert.ok(texte(enFrancais(deux)["secret-bateau-join-around-parc"].html).includes("Voucher d'excursion en bateau"), "texte personnalisé dans une seule langue : l'autre garde le texte livré");
  assert.equal(cleReglageTextes("en"), "textes", "l'anglais reste là où Zwald a déjà ses textes");
  assert.equal(cleReglageTextes("fr"), "textes_fr");
  assert.deepEqual(textesAEnregistrer({ titre_bateau: "Voucher d'excursion en bateau", numero: "Bon n°" }, "fr"), { numero: "Bon n°" }, "un texte identique au livré suit le livré");
  assert.deepEqual(textesAEnregistrer({ titre_bateau: "Boat Tour Voucher" }, "en"), {});
  assert.equal(textesVoucher({ voucher: { textes_fr: { numero: "   " } } }, "fr")("numero"), "Voucher n°", "un texte d'espaces vaut le livré");
});

test("voucher déjà parti : il garde sa langue et son texte quand l'entreprise change ses réglages", () => {
  const figes = { ...textesVoucher(SECRET, "fr")("titre_bateau") && Object.fromEntries(Object.keys(TABLES.fr).map((k) => [k, textesVoucher(SECRET, "fr")(k)])) };
  const envoye = { voucher_fige: { le: "2026-12-01", valeurs: { langue: "fr", textes: figes } } };
  const regl = { ...SECRET, voucher: { ...SECRET.voucher, langue: "en", textes_fr: { titre_bateau: "Titre changé après l'envoi" } } };
  const cas = CAS.filter(([n]) => n === "secret-bateau-join-around-parc").map(([n, , r, ...reste]) => [n, regl, { ...r, details: { ...r.details, ...envoye } }, ...reste]);
  const t = texte(instantane(cas)["secret-bateau-join-around-parc"].html);
  assert.ok(t.includes("Voucher d'excursion en bateau"), "le texte du jour de l'envoi");
  assert.ok(!t.includes("Titre changé après l'envoi"), "pas de réécriture rétroactive");
  assert.ok(t.includes("Nom du client"), "la langue d'envoi malgré le défaut anglais");
  // Le français choisi après un envoi en anglais prend les textes d'aujourd'hui.
  const apres = CAS.filter(([n]) => n === "secret-bateau-join-around-parc").map(([n, , r, ...reste]) => [n, regl, { ...r, details: { ...r.details, voucher_fige: { le: "2026-12-01", valeurs: { langue: "en", textes: { titre_bateau: "Vieux titre" } } }, langue_voucher: "fr" } }, ...reste]);
  const t2 = texte(instantane(apres)["secret-bateau-join-around-parc"].html);
  assert.ok(t2.includes("Titre changé après l'envoi") && !t2.includes("Vieux titre"));
});

test("l'anglais choisi explicitement sort comme l'anglais par défaut, et les voucher thaï ne sont pas touchés", () => {
  const defaut = instantane();
  const explicite = instantane(CAS, ([n, regl, r, ...reste]) => [n, regl, { ...r, details: { ...r.details, langue_voucher: "en" } }, ...reste]);
  for (const k of Object.keys(defaut)) assert.equal(explicite[k].html, defaut[k].html, k);
});

test("message qui accompagne : en français, avec les phrases de la table, jamais un mot d'anglais", () => {
  const t = textesVoucher(SECRET, "fr");
  const r = { heure_pickup: "08:00", lieu_pickup: "Hôtel Exemple" };
  const v = variablesVoucher({ reservation: r, type: "bateau", partage: true, paiement: "sur_place", devise: "THB", entreprise: "Agence Exemple", langue: "fr", t });
  assert.equal(v.pickup, "Votre prise en charge est prévue vers 8 h. Lieu de rendez-vous : Hôtel Exemple. Le chauffeur passe prendre d'autres clients en route et peut arriver un peu plus tôt ou un peu plus tard. Merci d'être sur place quelques minutes avant.");
  assert.equal(v.paiement, "Le paiement se fait en espèces, directement auprès du chauffeur.");
  assert.equal(v.jour, "excursion");
  assert.equal(variablesVoucher({ reservation: r, type: "transfert", paiement: "paye", langue: "fr", t }).paiement, "Votre transfert est déjà payé.");
  assert.equal(variablesVoucher({ reservation: r, type: "transfert", paiement: "acompte", solde: 2600, devise: "THB", langue: "fr", t }).paiement, "Il reste 2 600 THB à régler en espèces, directement auprès du chauffeur.");
  assert.equal(variablesVoucher({ reservation: { heure_pickup: "", lieu_pickup: "" }, type: "bateau", langue: "fr", t }).pickup, "", "sans pickup, la ligne disparaît");
  // L'anglais ne change pas.
  assert.equal(variablesVoucher({ reservation: r, type: "bateau", partage: true, paiement: "sur_place" }).pickup, "Your pickup will be around 08:00 at Hôtel Exemple. The driver picks up other guests along the way and may come a little earlier or later, so please be ready a few minutes before.");
});

test("troisième langue : une table de textes et une entrée de formats suffisent, aucun code", () => {
  // Une langue de plus se déclare dans le registre, avec sa table et ses formats : le même contrôle de clés vaut pour elle.
  const exigees = Object.keys(TABLES.en);
  const manquantes = exigees.filter((k) => !(k in TABLES.fr));
  assert.deepEqual(manquantes, []);
  assert.deepEqual(Object.keys(MOTS.fr).filter((k) => !["exemple", "decimalesFixes"].includes(k)).sort(), Object.keys(MOTS.en).sort(), "mêmes rubriques de formats dans chaque langue (les exemples de l'aperçu sont facultatifs)");
});

test("catalogue sans libellé dans la langue : le voucher français garde le libellé du catalogue, sans traduction automatique", () => {
  const cas = [["x", SECRET, { id: "R1", dossier_id: "D1", entite_id: "E", libelle: "Cours de cuisine", date_service: "2026-12-10", heure_pickup: "09:00", lieu_pickup: "Hôtel Exemple", personnes: { adultes: 2, enfants: 0, bebes: 0 }, statut: "confirme", montant_vente: 3600, details: { langue_voucher: "fr" } }, "activite", { famille: "activite", groupe: "Cours de cuisine", libelle: "Cours de cuisine", libelle_en: "Cooking class", details: { duree: "2 heures (1h+1h)", horaires: "09h00 - 12h00 (Journée)" } }, { total: 3600, recu: 3600 }, null]];
  const fr = texte(instantane(cas).x.html);
  assert.ok(fr.includes("Activité / excursion : Cours de cuisine"), fr);
  assert.ok(fr.includes("Durée : 2 heures (1h+1h)"), fr);
  const en = texte(instantane(cas.map(([n, rg, r, ...reste]) => [n, rg, { ...r, details: {} }, ...reste])).x.html);
  assert.ok(en.includes("Activity / Tour: Cooking class"), en);
  assert.ok(en.includes("Duration: 2 hours (1h+1h)"), en);
});

test("R447-01 : la consigne de check-in de la compagnie n'est jamais remplacée par la consigne générale (45 minutes ne deviennent pas 30)", async () => {
  const { renderVoucher } = await import("../src/gestion/js/views/voucher.mjs");
  const { installerDom } = await import("./aides-dom.mjs");
  installerDom();
  const r = { id: "R1", dossier_id: "D1", entite_id: "E", libelle: "Speedboat", date_service: "2026-12-10", heure_pickup: "", lieu_pickup: "", personnes: { adultes: 2, enfants: 0, bebes: 0 }, statut: "confirme", montant_vente: 3600, details: { langue_voucher: "fr" } };
  // La fiche de la compagnie arrive par ce que le voucher a figé à l'envoi (même chemin que la base).
  const rendre = (partenaire) => texte(renderVoucher({ reservation: { ...r, details: { ...r.details, voucher_fige: { le: "2026-12-01", valeurs: { langue: "fr", prestation: null, trajet: { de: "Hotel", vers: "Pier", depart: "10:30", arrivee: "13:30", mode: "Speedboat" }, partenaire } } } }, prestation: null, type: "billet", index: 1 }, { reglages: SECRET, dossier: { ref: "INV-2026-099" }, client: { prenom: "Test", nom: "Client" }, resume: { total: 3600, recu: 3600 } }).outerHTML);
  assert.ok(!rendre({ nom: "Cie", regles: { checkin_voucher: "Check-in at counter 4, 60 minutes before departure.", points_embarquement: [] }, checkin_passeport: "" }).includes("30 minutes"), "la fiche à 60 minutes");
  assert.ok(rendre({ nom: "Cie", regles: { checkin_voucher: "Check-in at counter 4, 60 minutes before departure." } }).includes("60 minutes before departure"), "imprimée telle qu'écrite");
  assert.ok(rendre({ nom: "Cie", regles: { checkin_voucher: "x", checkin_voucher_fr: "Enregistrement au comptoir 4, 60 minutes avant le départ." } }).includes("Enregistrement au comptoir 4"), "la consigne française de la fiche");
});

test("R447-02, R447-04, R447-06 : « 1er décembre », pas de « à vers », date d'émission dans la langue", () => {
  assert.equal(L.dateLongue("2026-12-01", "fr"), "1er décembre 2026");
  assert.equal(L.dateLongue("2026-12-02", "fr"), "2 décembre 2026");
  assert.equal(L.dateLongue("2026-12-01", "en"), "1 December 2026", "l'anglais ne change pas");
  const regl = { ...SECRET, voucher: { ...SECRET.voucher, pickup_environ: true } };
  const billet = CAS.filter(([n]) => n === "secret-bateau-join-around-parc").map(([n, , r, ...reste]) => [n, regl, { ...r, details: { ...r.details, langue_voucher: "fr" } }, ...reste]);
  const t = texte(instantane(billet)["secret-bateau-join-around-parc"].html);
  assert.ok(t.includes("Date : 2 décembre 2026"), "date d'émission en français, jamais 12/02/2026");
  assert.ok(!/à vers/.test(t) && t.includes("vers 8 h"), t);
});

test("R447-10 : les heures du message et du voucher s'écrivent de la même façon", () => {
  const t = textesVoucher(SECRET, "fr");
  const v = variablesVoucher({ reservation: { heure_pickup: "14:30", lieu_pickup: "Krabi Airport" }, type: "transfert", langue: "fr", t });
  assert.equal(v.pickup, "Votre prise en charge est prévue à 14 h 30. Lieu de rendez-vous : Krabi Airport.");
});

test("troisième langue réelle : une table et une entrée de formats, aucun autre code (le voucher n'imprime ni français ni anglais)", async () => {
  const { MOTS } = await import("../src/gestion/js/voucher-mots.mjs");
  LANGUES_VOUCHER.push({ code: "de", nom: "Deutsch" });
  MOTS.de = { ...MOTS.en, traduitDuCatalogue: false, locale: "de-DE", mois: ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"], date: "{j}. {mois} {a}", dateOrdinale: "{j}. {mois} {a}", suffixes: { defaut: "", fin: {}, sauf: [], exact: {} }, deuxPoints: ": ", personnes: { adulte: ["Erwachsener", "Erwachsene"], enfant: ["Kind", "Kinder"], bebe: ["Baby", "Babys"], liaison: ", ", siege: "{liste} ({sieges})" } };
  TABLES.de = Object.fromEntries(Object.entries(TABLES.en).map(([k, v]) => [k, /^[A-Za-z]/.test(v) && v.length > 3 && !/[{\n]/.test(v) ? `DE ${k}` : v]));
  try {
    const de = instantane(CAS.filter(([n]) => ["secret-bateau-join-around-parc", "secret-transfert-sieges-vol", "taxi-booking-standard"].includes(n)), ([n, regl, r, ...reste]) => [n, regl, { ...r, details: { ...r.details, langue_voucher: "de" } }, ...reste]);
    for (const [nom, { html }] of Object.entries(de)) {
      const t = texte(html);
      assert.ok(t.includes("DE "), `${nom} : la table allemande est lue`);
      for (const mot of ["Adults", "Children", "Boat Tour", "Droit d'entrée", "décembre", "December"]) assert.ok(!t.includes(mot), `${nom} : « ${mot} » reste dans un voucher allemand\n${t}`);
    }
    assert.ok(texte(de["secret-bateau-join-around-parc"].html).includes("10. Dezember 2026"));
    const parc = texte(de["secret-bateau-join-around-parc"].html);
    assert.ok(parc.includes("Adulte étranger: 400 ฿") && !parc.includes("à régler"), "R447-08 : le texte du catalogue est imprimé tel quel, sans mise en forme française : " + parc);
  } finally {
    LANGUES_VOUCHER.pop();
    delete MOTS.de;
    delete TABLES.de;
  }
});

test("R447-09 : le nom du fichier suit la langue du voucher", () => {
  assert.equal(L.nomFichierLangue("INV-1-1", "Jane Doe", true, textesVoucher(TAXI, "fr")), "Confirmation de réservation INV-1-1 - Jane.png");
  assert.equal(L.nomFichierLangue("INV-1-1", "Jane Doe", true, textesVoucher(TAXI, "en")), "Booking confirmation INV-1-1 - Jane.png");
  assert.equal(L.nomFichierLangue("INV-1-1", "", false, textesVoucher(SECRET, "fr")), "Voucher INV-1-1 - client.png");
});

test("le message en français ne contient aucun mot anglais des phrases de la table", () => {
  const t = textesVoucher(SECRET, "fr");
  const anglais = /\b(the|your|please|pickup|payment|driver|thank)\b/i;
  for (const k of ["message_voucher", "message_booking", "msg_pickup_heure", "msg_pickup_lieu", "msg_reste", "msg_deja_paye"]) assert.ok(!anglais.test(t(k).replace(/\{\w+\}/g, "")), `${k} : ${t(k)}`);
});

test("règle des faits : aucun délai, heure, durée ni montant dans la table française ; les mentions de fait sont listées et suivent l'anglais", () => {
  for (const [k, v] of Object.entries(TABLES.fr)) assert.ok(!/\d/.test(v.replace(/\{\w+\}/g, "")), `${k} : « ${v} » contient un chiffre`);
  assert.ok(!("checkin_defaut" in TABLES.fr) && !("checkin_passeport_defaut" in TABLES.fr), "aucune consigne de check-in par défaut");
  // Les seules phrases qui disent un fait de l'agence (paiement, frais, ramassage) : réglables dans Réglages, miroir exact de l'anglais livré.
  const faits = ["b_paiement", "b_tous_frais", "bs_paiement", "b_attente", "bs_rencontre", "m_paiement", "phrase_ramassage", "lobby"];
  for (const k of faits) assert.ok(k in TABLES.en && TABLES.fr[k], k);
  const jamais = /\b(gratuit|gratuite|offert|offerte|garanti|garantie|remboursé|sans frais)\b/i;
  for (const [k, v] of Object.entries(TABLES.fr)) assert.ok(!jamais.test(v), `${k} : « ${v} » promet un fait`);
});

test("R447-07 : le français livré reprend les propositions de la relecture", () => {
  const attendu = { titre_bateau: "Voucher d'excursion en bateau", titre_transfert: "Voucher de transfert", titre_activite: "Voucher d'activité ou d'excursion", titre_location: "Voucher de location", titre_billet: "Voucher de traversée en bateau", prise: "Prise du véhicule", retour: "Retour du véhicule", sur_place_bateau: "À payer au quai ou auprès du prestataire", b_contact: "CONTACT :", bs_assistance: "En cas de changement urgent ou de retard de vol, écrivez-nous tout de suite sur WhatsApp.", bs_rencontre: "Votre chauffeur vous attendra au point de rendez-vous prévu, avec une pancarte à votre nom." };
  for (const [k, v] of Object.entries(attendu)) assert.equal(TABLES.fr[k], v, k);
  for (const [k, v] of Object.entries(TABLES.fr)) {
    assert.ok(!/, et /.test(v) && !/ [–—-] /.test(v), `${k} : style`);
    if (!k.startsWith("b_titre") && !k.startsWith("message_")) assert.ok((v.match(/ : /g) || []).length <= 1, `${k} : deux-points`);
  }
});

test("R447-05 : l'écran d'envoi prévient dans les deux sens et quand une consigne manque", async () => {
  // replisLangue vit dans voucher-envoi-blocage.mjs (chargé à la demande, poids du premier écran) : on lit les deux fichiers.
  const src = (lire("src/gestion/js/views/voucher-envoi.mjs") + lire("src/gestion/js/views/voucher-envoi-blocage.mjs"));
  assert.match(src, /const sansLibelle = langue === "en" \? !p \|\| !p\.libelle_en/, "alerte aussi pour l'anglais");
  assert.match(src, /Aucune consigne de check-in sur la fiche de la compagnie/, "consigne absente");
  assert.match(src, /if \(note \|\| langueChangee\) naviguer\(location\.hash\)/, "R447-03 : l'écran qui a ouvert la fenêtre se redessine");
});

test("R447-06 : la date d'émission suit la langue pour les mots et la locale seulement en anglais", async () => {
  // Règle : en anglais, formatDate (locale de l'organisation, V0, Zwald identique) ; dans une autre langue, dateLongue (mots de la langue).
  const regl = { ...SECRET, voucher: { ...SECRET.voucher } };
  const cas = CAS.filter(([n]) => n === "secret-bateau-join-around-parc").map(([n, , r, ...reste]) => [n, regl, { ...r, details: { ...r.details, langue_voucher: "fr" } }, ...reste]);
  const t = texte(instantane(cas)["secret-bateau-join-around-parc"].html);
  assert.ok(!/\d{2}\/\d{2}\/\d{4}/.test(t), "aucune date numérique américaine ou européenne sur un voucher français");
  assert.ok(/Date : 2 décembre 2026/.test(t));
});

test("R447-11 : l'aperçu des réglages garde son modèle et ses exemples français", async () => {
  const { voucherExemple } = await import("../src/gestion/js/views/voucher.mjs");
  assert.match(texte(voucherExemple(SECRET, "billet", "fr").outerHTML), /Bagages : 2 valises/);
  assert.match(lire("src/gestion/js/views/reglages-vouchers.mjs"), /choixApercuVoucher\.value = taxi \? "transfert" : "bateau"/);
});

test("R447-13 : les clés envoyées par la fiche partenaire sont des colonnes de la table (la démo accepte n'importe quelle clé, la base non)", () => {
  const source = lire("src/gestion/js/views/partenaires.mjs");
  const bloc = source.slice(source.indexOf("const valeurs = {\n          nom: nom.value.trim()"), source.indexOf("        };\n        try {", source.indexOf("const valeurs = {\n          nom: nom.value.trim()")));
  const envoyees = [...bloc.matchAll(/^ {10}(\w+):/gm)].map((m) => m[1]);
  assert.ok(envoyees.length > 10 && envoyees.includes("regles"), envoyees.join(","));
  const sql = ["schema.sql", ...readdirSync(new URL("../docs/gestion/", import.meta.url)).filter((f) => /^migration-.*\.sql$/.test(f))].map((f) => lire(`docs/gestion/${f}`)).join("\n");
  const creation = (/create table (?:if not exists )?partenaires \(([\s\S]*?)\n\);/.exec(sql) || [])[1] || "";
  const colonnes = new Set([...creation.matchAll(/^\s{2}(\w+) /gm)].map((m) => m[1]));
  for (const m of sql.matchAll(/alter table (?:if exists )?partenaires\s+([^;]*);/gi)) for (const a of m[1].matchAll(/add column (?:if not exists )?(\w+)/gi)) colonnes.add(a[1]);
  const inconnues = envoyees.filter((k) => !colonnes.has(k));
  assert.deepEqual(inconnues, [], "colonnes inexistantes envoyées à la base : " + inconnues.join(", "));
  assert.match(source, /regles: \{[^}]*checkin_passeport_fr:/, "la consigne passeport française est rangée dans regles");
});

test("R447-14 : les rôles d'un service à quad s'écrivent dans la langue, même saisis à la création", () => {
  assert.equal(L.rolesTexte("1 driver + 1 passenger", "fr"), "1 conducteur + 1 passager");
  assert.equal(L.rolesTexte("2 drivers + 2 passengers", "fr"), "2 conducteurs + 2 passagers");
  assert.equal(L.rolesTexte("1 conducteur + 1 passager", "en"), "1 driver + 1 passenger");
  assert.equal(L.rolesTexte("1 driver + 1 passenger", "en"), "1 driver + 1 passenger", "l'anglais ne change pas");
  const cas = [["quad", SECRET, { id: "R1", dossier_id: "D1", entite_id: "E", libelle: "ATV 1h", date_service: "2026-12-10", heure_pickup: "08:00", lieu_pickup: "Hôtel", personnes: { adultes: 2, enfants: 0, bebes: 0 }, statut: "confirme", montant_vente: 3600, details: { langue_voucher: "fr", roles: "1 driver + 1 passenger" } }, "activite", { famille: "activite", groupe: "ATV", libelle: "ATV 1h" }, { total: 3600, recu: 3600 }, null]];
  const t = texte(instantane(cas).quad.html);
  assert.ok(t.includes("ATV 1h, 1 conducteur + 1 passager") && !/driver|passenger/.test(t), t);
});

test("R447-15 : un montant non rond du message a deux décimales en français, l'anglais ne change pas", () => {
  assert.equal(L.nombreLangue(1034.5, "fr"), "1 034,50");
  assert.equal(L.nombreLangue(2600, "fr"), "2 600");
  assert.equal(L.nombreLangue(1034.5, "en"), "1,034.5");
  assert.equal(variablesVoucher({ reservation: {}, type: "transfert", paiement: "acompte", solde: 1034.5, devise: "EUR", langue: "fr", t: textesVoucher(SECRET, "fr") }).paiement, "Il reste 1 034,50 EUR à régler en espèces, directement auprès du chauffeur.");
});

test("R447-16 : l'alerte de consigne suit la consigne réellement imprimée (passeport ou ordinaire)", async () => {
  const { etatConsigne } = await import("../src/gestion/js/views/voucher.mjs");
  const regl = { ...SECRET, destinations_passeport: [{ lieux: ["phuket"], mentions: [] }] };
  const x = (partenaire, vers) => ({ reservation: { id: "R", dossier_id: "D", details: { voucher_fige: { valeurs: { prestation: null, trajet: { de: "Koh Lanta", vers }, partenaire, langue: "fr" } } } }, prestation: null });
  const ordinaire = { nom: "C", regles: { checkin_voucher: "45 minutes before" }, checkin_passeport: "" };
  const passeport = { nom: "C", regles: {}, checkin_passeport: "Check-in 90 minutes before. Passport required." };
  assert.equal(etatConsigne(x(ordinaire, "Krabi"), "fr", regl), "autre");
  assert.equal(etatConsigne(x(passeport, "Krabi"), "fr", regl), "absente", "trajet ordinaire : la consigne passeport ne s'imprime pas");
  assert.equal(etatConsigne(x(ordinaire, "Phuket"), "fr", regl), "absente", "trajet à passeport : la consigne ordinaire ne s'imprime pas");
  assert.equal(etatConsigne(x(passeport, "Phuket"), "fr", regl), "autre");
  assert.equal(etatConsigne(x({ nom: "C", regles: { checkin_voucher_fr: "Au comptoir." } }, "Krabi"), "fr", regl), "propre");
});

test("R447-03 : la carte de vouchers de l'Assistant change de signature avec la langue des réservations citées", () => {
  const src = lire("src/gestion/js/views/agent.mjs");
  assert.match(src, /if \(it\.genre === "vouchers"\) return signatureCarteVouchers\(it\.vouchers, etat\.brut\.reservations\)/, "signature de la carte de vouchers");
});

test("retouches du français : virgule avant « vers », lieu de prise du véhicule, heures écrites d'une seule façon", async () => {
  assert.equal(TABLES.fr.titre_billet, "Voucher de traversée en bateau");
  assert.equal(TABLES.fr.lieu_pickup_location, "Lieu de prise du véhicule");
  assert.equal(TABLES.en.lieu_pickup_location, "Pickup Location", "l'anglais ne change pas");
  assert.equal(L.heuresDansTexte("08:00 - 15:30 (departure 09:00)", "fr"), "8 h - 15 h 30 (departure 9 h)");
  const loc = CAS.filter(([n]) => n === "secret-location-jours").map(([n, , r, ...reste]) => [n, SECRET, { ...r, details: { ...r.details, langue_voucher: "fr" } }, ...reste]);
  const t = texte(instantane(loc)["secret-location-jours"].html);
  assert.ok(t.includes("Lieu de prise du véhicule : Hotel Exemple") && t.includes("Retour du véhicule : 13 décembre 2026, 10 h") && !/\d{2}:\d{2}/.test(t.replace(/Voucher n°.*\n/, "")), t);
  const { etat } = await import("../src/gestion/js/etat.mjs");
  const avant = etat.db;
  etat.db = { trajets: [], reservations: [], dossiers: [], clients: [], prestations: [], documents: [], partenaires: [] };
  try {
    const trajet = { de: "Lanta", vers: "Krabi", depart: "10:30", arrivee: "13:30", mode: "Speedboat" };
    const fige = { le: "2026-12-01", trajet_id: "T", valeurs: { langue: "fr", prestation: null, trajet, partenaire: null } };
    const hotel = CAS.filter(([n]) => n === "secret-billet-passeport").map(([n, , r, ...reste]) => [n, { ...SECRET, voucher: { ...SECRET.voucher, pickup_environ: true } }, { ...r, trajet_id: "T", heure_pickup: "07:15", lieu_pickup: "Lanta Demo Villas, Kantiang", details: { ...r.details, voucher_fige: fige } }, ...reste]);
    const th = texte(instantane(hotel)["secret-billet-passeport"].html);
    assert.ok(/Kantiang, vers 7 h 15/.test(th), th);
  } finally {
    etat.db = avant;
  }
});

test("R447-17 : un texte personnalisé en anglais sans français est signalé ; Wise et 3 % ne sont jamais dans la table livrée", async () => {
  const { textesSeulementEn } = await import("../src/gestion/js/textes-voucher.mjs");
  const { HISTORIQUE_190 } = await import("../src/gestion/js/textes-voucher.mjs");
  for (const langue of ["en", "fr"]) for (const v of Object.values(TABLES[langue])) assert.ok(!/wise|\d\s?%/i.test(v), `fait de l'agence dans la table livrée : ${v}`);
  // Zwald : la migration 190 a écrit Wise avec 3 % dans les textes anglais de l'entreprise.
  const zwald = { ...TAXI, voucher: { textes: { b_paiement_wise: HISTORIQUE_190.b_paiement_wise, m_paiement: HISTORIQUE_190.m_paiement } } };
  assert.deepEqual(textesSeulementEn(zwald, "fr", true).map((x) => x.cle).sort(), ["b_paiement_wise", "m_paiement"]);
  assert.ok(textesSeulementEn(zwald, "fr", true).every((x) => /Wise/.test(x.texte)));
  assert.deepEqual(textesSeulementEn(zwald, "en", true), [], "rien à signaler en anglais");
  // Le français saisi (ou repris tel quel) fait disparaître l'alerte.
  const repris = { ...zwald, voucher: { ...zwald.voucher, textes_fr: { b_paiement_wise: "Wise, 3 % de frais.", m_paiement: "Paiement par Wise possible." } } };
  assert.deepEqual(textesSeulementEn(repris, "fr", true), []);
  // Les trois textes de fin de Secret et les réglages d'avant la migration 190.
  const secret = { ...SECRET, voucher: { merci: "Thanks!", note_transfert: "Driver waits." } };
  assert.deepEqual(textesSeulementEn(secret, "fr", false).map((x) => x.cle).sort(), ["merci", "note_transfert"]);
  const avant = { fonctionnement: "taxi", voucher: {} };
  assert.deepEqual(textesSeulementEn(avant, "fr", true), [], "sans texte saisi, rien à signaler, même sans bloc documents (démo locale d'avant la migration 190)");
});

test("R447-17 : m_paiement est dans la liste affichée chez Secret, et l'alerte est dite aux réglages et à l'envoi", () => {
  assert.match(lire("src/gestion/js/views/reglages-vouchers.mjs"), /k === "m_paiement"/);
  assert.match(lire("src/gestion/js/views/reglages-vouchers.mjs"), /textesSeulementEn\(r, langueEdition/);
  assert.match((lire("src/gestion/js/views/voucher-envoi.mjs") + lire("src/gestion/js/views/voucher-envoi-blocage.mjs")), /textesSeulementEn\(reglages\(\), langue/);
});

test("R447-03 : la signature d'une carte de vouchers (références courtes R-xxxxxxxx) change avec la langue, et pas avec une autre réservation", async () => {
  const { signatureCarteVouchers } = await import("../src/gestion/js/agent-cartes-voucher-calc.mjs");
  const { refCourte } = await import("../src/gestion/js/agent-vouchers.mjs");
  const id1 = "5f3c9a10-1111-4222-8333-444455556666";
  const id2 = "7a8b9c10-aaaa-4bbb-8ccc-ddddeeeeffff";
  // Ce que la carte cite : une ligne par service, avec sa référence courte (jamais l'identifiant complet).
  const vouchers = { reservations: [{ reservation: refCourte("R", id1), dossier: refCourte("D", "d1d1d1d1-0000-4000-8000-000000000001"), reference: "EX-1", date: "2026-12-10" }] };
  const a = signatureCarteVouchers(vouchers, [{ id: id1, updated_at: "t1", details: {} }, { id: id2, updated_at: "t9", details: { langue_voucher: "fr" } }]);
  const b = signatureCarteVouchers(vouchers, [{ id: id1, updated_at: "t1", details: { langue_voucher: "fr" } }, { id: id2, updated_at: "t9", details: {} }]);
  const c = signatureCarteVouchers(vouchers, [{ id: id1, updated_at: "t1", details: {} }, { id: id2, updated_at: "t10", details: {} }]);
  assert.notEqual(a, b, "la langue de la réservation citée change la signature");
  assert.equal(a, c, "une réservation non citée ne la change pas");
  assert.ok(a.startsWith(id1), "la réservation est retrouvée par sa référence courte : " + a);
  assert.match(lire("src/gestion/js/views/agent.mjs"), /signatureCarteVouchers\(it\.vouchers/);
  assert.match(lire("src/gestion/js/views/agent-cartes-voucher.mjs"), /frais === v\.cle/, "l'image se refait à la source avant l'envoi dans la conversation");
});

test("R447-18 : sur une location, l'intitulé de l'agence est gardé (anglais) ; en français, la phrase livrée sauf si l'agence a réglé lieu_pickup en français", () => {
  const loc = (regl, langue) => CAS.filter(([n]) => n === "secret-location-jours").map(([n, , r, ...reste]) => [n, regl, { ...r, details: { ...r.details, ...(langue ? { langue_voucher: langue } : {}) } }, ...reste]);
  const rendre = (regl, langue) => texte(instantane(loc(regl, langue))["secret-location-jours"].html);
  assert.ok(rendre({ ...SECRET, voucher: { ...SECRET.voucher, textes: { lieu_pickup: "Collect from" } } }).includes("Collect from: Hotel Exemple"), "anglais personnalisé");
  assert.ok(rendre(SECRET, "fr").includes("Lieu de prise du véhicule : Hotel Exemple"), "français livré");
  assert.ok(rendre({ ...SECRET, voucher: { ...SECRET.voucher, textes_fr: { lieu_pickup: "Où récupérer" } } }, "fr").includes("Où récupérer : Hotel Exemple"), "français personnalisé");
  assert.ok(rendre({ ...SECRET, voucher: { ...SECRET.voucher, textes: { lieu_pickup: "Collect from" } } }, "fr").includes("Lieu de prise du véhicule"), "l'anglais personnalisé ne passe pas dans le français");
});

test("R447-19 : l'alerte de consigne lit le trajet saisi à la main (details.de, details.vers) comme le voucher", async () => {
  const { etatConsigne } = await import("../src/gestion/js/views/voucher.mjs");
  const regl = { ...SECRET, destinations_passeport: [{ lieux: ["langkawi"], mentions: [] }] };
  const partenaire = { nom: "C", regles: { checkin_voucher: "45 minutes before" }, checkin_passeport: "Check-in 90 minutes before. Passport required." };
  const x = (details) => ({ reservation: { id: "R", dossier_id: "D", libelle: "Boat", details: { ...details, voucher_fige: { valeurs: { prestation: null, trajet: null, partenaire, langue: "fr" } } } }, prestation: null });
  assert.equal(etatConsigne(x({ de: "Koh Lanta", vers: "Pier" }), "fr", regl), "autre", "trajet ordinaire : la consigne ordinaire");
  assert.equal(etatConsigne(x({ de: "Koh Lanta", vers: "Langkawi" }), "fr", regl), "autre", "vers Langkawi : la consigne passeport anglaise, signalée");
  assert.equal(etatConsigne(x({ de: "Koh Lanta", vers: "Langkawi" }), "fr", { ...regl, destinations_passeport: [] }), "autre", "sans destination à passeport réglée : la consigne ordinaire");
  const sansPasseport = { nom: "C", regles: { checkin_voucher: "45 minutes before" }, checkin_passeport: "" };
  const y = { reservation: { id: "R", dossier_id: "D", libelle: "Boat", details: { de: "Koh Lanta", vers: "Langkawi", voucher_fige: { valeurs: { prestation: null, trajet: null, partenaire: sansPasseport, langue: "fr" } } } }, prestation: null };
  assert.equal(etatConsigne(y, "fr", regl), "absente", "vers Langkawi sans consigne passeport : rien ne s'imprime, l'agence est prévenue");
});


test("R447-20 : une entreprise neuve n'a aucune alerte « personnalisé en anglais », et on ne signale que ce que l'écran de l'entreprise affiche", async () => {
  const { textesSeulementEn, clesAffichees } = await import("../src/gestion/js/textes-voucher.mjs");
  const { reglagesNeutre } = await import("../src/gestion/js/defauts.mjs");
  for (const langue of ["fr", "en"]) {
    for (const fonctionnement of ["excursions", "taxi", "sur_mesure"]) {
      const neuf = { ...reglagesNeutre(langue), fonctionnement };
      for (const booking of [null, true, false]) assert.deepEqual(textesSeulementEn(neuf, "fr", booking), [], `entreprise neuve (${langue}, ${fonctionnement}, ${booking})`);
    }
  }
  // Un texte de fin égal au texte livré n'est pas « personnalisé » ; un texte changé l'est.
  const neuf = { ...reglagesNeutre("en"), fonctionnement: "excursions" };
  assert.deepEqual(textesSeulementEn({ ...neuf, voucher: { ...neuf.voucher, merci: TABLES.en.merci } }, "fr", false), []);
  assert.deepEqual(textesSeulementEn({ ...neuf, voucher: { ...neuf.voucher, merci: "Thanks a lot!" } }, "fr", false).map((x) => x.cle), ["merci"]);
  // Secret n'affiche ni b_paiement_wise ni b_merci : un texte anglais sur ces clés ne se signale pas ; Taxi les affiche.
  const secret = { ...neuf, voucher: { ...neuf.voucher, textes: { b_paiement_wise: "Wise, 3 % fee", b_merci: "Thanks", bs_merci: "Thanks!" } } };
  assert.deepEqual(textesSeulementEn(secret, "fr", null).map((x) => x.cle), ["bs_merci"]);
  assert.ok(!clesAffichees(secret).includes("b_paiement_wise") && clesAffichees({ ...secret, fonctionnement: "taxi" }).includes("b_paiement_wise"));
  assert.deepEqual(textesSeulementEn({ ...secret, fonctionnement: "taxi" }, "fr", true).map((x) => x.cle).sort(), ["b_merci", "b_paiement_wise"]);
  // Les clés signalées existent toutes comme champs des réglages de l'entreprise (« Reprendre tel quel » ne tombe jamais dans le vide).
  const champsSecret = new Set(clesAffichees({ fonctionnement: "excursions" }));
  assert.ok(["merci", "m_paiement", "lobby"].every((k) => champsSecret.has(k) || ["merci"].includes(k)));
});

test("R447-21 : le nom d'une langue dans une phrase de l'écran n'est jamais « en english »", () => {
  assert.equal(L.nomDansPhrase("en", "fr"), "anglais");
  assert.equal(L.nomDansPhrase("fr", "fr"), "français");
  assert.equal(L.nomDansPhrase("en", "en"), "English");
  assert.equal(L.nomDansPhrase("fr", "en"), "French");
  assert.match((lire("src/gestion/js/views/voucher-envoi.mjs") + lire("src/gestion/js/views/voucher-envoi-blocage.mjs")), /nomDansPhrase\(code, langueActive\(\)\)/);
});


test("retouches du français validées : « Voici votre voucher », « Voici votre confirmation », point de rendez-vous prévu, directement au chauffeur, remerciement de Taxi", () => {
  assert.match(TABLES.fr.message_voucher, /Voici votre voucher\. Gardez-le/);
  assert.match(TABLES.fr.message_booking, /Voici votre confirmation\. Montrez-la/);
  assert.ok(!/pièce jointe/.test(TABLES.fr.message_voucher + TABLES.fr.message_booking));
  assert.equal(TABLES.fr.bs_paiement, "Le transfert se règle en espèces directement à votre chauffeur, à l'arrivée ou à la prise en charge.");
  assert.equal(TABLES.fr.b_merci, "Merci d'avoir choisi {ENTREPRISE}. Nous serons ravis de vous conduire à destination.", "R447-22 : la phrase de Zwald (« en sécurité et confortablement ») se saisit dans ses réglages, elle n'est pas promise à toutes les agences");
  assert.ok(!/sécurité|confortablement/.test(TABLES.fr.b_merci));
});


test("R447-22 : le français et l'anglais livrés par défaut ne promettent rien que l'autre ne dit pas", () => {
  // Chaque promesse ou condition est cherchée dans les deux langues, clé par clé : si l'une la dit, l'autre aussi.
  const PAIRES = [[/sécurité/i, /safe/i], [/confort/i, /comfort/i], [/gratuit/i, /free of charge|\bfree\b/i], [/garanti/i, /guarantee/i], [/offert/i, /complimentary/i], [/tous frais compris/i, /all fees included/i], [/rapide|rapidement/i, /quick|fast|promptly/i], [/ponctuel/i, /punctual|on time/i], [/pancarte/i, /sign\b/i], [/espèces/i, /\bcash\b/i], [/emoji/i, /emoji/i]];
  for (const cle of Object.keys(TABLES.fr)) {
    if (cle === "m_paiement" || cle === "b_paiement_wise") continue; // phrases de paiement : comparées ci-dessous
    for (const [fr, en] of PAIRES) {
      assert.equal(fr.test(TABLES.fr[cle]), en.test(TABLES.en[cle]), `${cle} : « ${TABLES.fr[cle]} » / « ${TABLES.en[cle]} » ne promettent pas la même chose (${fr})`);
    }
  }
  for (const cle of ["m_paiement", "b_paiement_wise"]) for (const [fr, en] of PAIRES) assert.equal(fr.test(TABLES.fr[cle]), en.test(TABLES.en[cle]), cle);
  assert.ok(!/🚐|✨(?!\s*$)/.test(TABLES.fr.b_merci) && !/🚐/.test(TABLES.en.b_merci), "pas d'emoji de Zwald dans le remerciement livré");
});

// ---- « Renvoyer avec les textes à jour » (R447-23 à 28) ----------------------------------------------------------------------------------------------
const lancer = async () => {
  const { etat } = await import("../src/gestion/js/etat.mjs");
  const V = await import("../src/gestion/js/views/voucher.mjs");
  const cas = CAS.find(([n]) => n === "secret-bateau-join-around-parc");
  const [, , r, type, prestation] = cas;
  const regl = (textes) => ({ ...SECRET, voucher: { ...SECRET.voucher, ...(textes ? { textes } : {}) } });
  const figes = (rg, extra = {}) => ({ ...Object.fromEntries(Object.keys(TABLES.en).map((k) => [k, textesVoucher(rg, "en")(k)])), merci: TABLES.en.merci, merci_transfert: TABLES.en.merci, note_transfert: "", ...extra });
  // Un voucher parti hier avec « Boat Tour Voucher » ; l'agence l'a changé depuis en « Island Tour Voucher ».
  const parti = (details = {}, avant = regl(null)) => ({ ...r, id: "R1", entite_id: "E", dossier_id: "D1", prestation_id: "P1", details: { ...r.details, ...details, voucher_fige: { le: "2026-12-01", premier_le: "2026-12-01", index: 1, numero: "INV-2026-099-1", prestation_id: "P1", trajet_id: null, partenaire_id: null, empreinte: "x", valeurs: { langue: "en", modele: type, prestation, trajet: null, partenaire: null, textes: figes(avant) } } } });
  const installer = (resa, rg) => {
    etat.db = { reservations: [resa], dossiers: [{ id: "D1", ref: "INV-2026-099", client_id: "C1", entite_id: "E" }], clients: [{ id: "C1", prenom: "Test", nom: "Client", entite_id: "E" }], prestations: [], trajets: [], documents: [], paiements: [], partenaires: [], reglages: rg };
    return { reservation: resa, prestation, type, index: 1 };
  };
  return { etat, V, parti, installer, regl };
};

test("R447-25 : « Confirmer » n'écrit rien ; les textes d'aujourd'hui ne sont figés qu'avec l'envoi noté", async () => {
  const { etat, V, parti, installer, regl } = await lancer();
  const apres = regl({ titre_bateau: "Island Tour Voucher" });
  const resa = parti();
  const x = installer(resa, apres);
  const avant = JSON.stringify(etat.db.reservations[0]);
  try {
    // Fenêtre : le choix « textes à jour » ne touche ni la base ni la trace ; l'image se lit avec les textes d'aujourd'hui seulement dans la fenêtre.
    assert.deepEqual(V.textesPerimes(x, apres), ["titre_bateau"]);
    assert.match(texte(V.renderVoucher(x, { textesAJour: true }).outerHTML), /Island Tour Voucher/);
    assert.match(texte(V.renderVoucher(x).outerHTML), /Boat Tour Voucher/, "hors de la fenêtre, le voucher envoyé garde ses textes");
    assert.equal(JSON.stringify(etat.db.reservations[0]), avant, "rien n'est écrit tant que l'envoi n'est pas noté");
    // L'envoi noté sans le choix garde les textes du premier envoi ; avec le choix, il fige ceux d'aujourd'hui.
    assert.equal(V.figerVoucher(x, "2026-12-02").valeurs.textes.titre_bateau, "Boat Tour Voucher");
    assert.equal(V.figerVoucher(x, "2026-12-02", { textesAJour: true }).valeurs.textes.titre_bateau, "Island Tour Voucher");
    assert.equal(V.figerVoucher(x, "2026-12-02", { textesAJour: true }).numero, "INV-2026-099-1", "le numéro reste celui du premier envoi");
  } finally {
    etat.db = null;
  }
  const src = lire("src/gestion/js/views/voucher-envoi.mjs");
  assert.ok(!/retirerTextesFiges/.test(src), "plus aucune écriture à « Confirmer »");
  assert.match(src, /noterEnvoi\(courante, cible, date, \{ textesAJour: textesAJour && courante\.id === r\.id \}\)/);
  assert.match(src, /\|\| \(textesAJour && y\.id === r\.id\)/, "le renvoi du même jour refige (R447-23)");
  assert.match(src, /textesAJour = false;\n      langueChangee = true;[\s\S]{0,400}Object\.assign\(x, moi\);\n      majTextes\(\);/, "après l'envoi noté, le bandeau se relit sur la trace d'aujourd'hui");
});

test("R447-26 : « Confirmer » ne se débloque qu'après un délai et la page ne remonte pas", () => {
  const src = lire("src/gestion/js/views/voucher-envoi.mjs");
  assert.match(src, /class: "principal", disabled: true, onclick/, "Confirmer démarre désactivé");
  assert.match(src, /setTimeout\(\(\) => \(confirmer\.disabled = false\), 800\)/);
  assert.match(src, /texte\.focus\(\{ preventScroll: true \}\)/);
});

test("R447-27 : service changé après l'envoi, les textes ne se gardent que si la trace vaut encore", async () => {
  const { etat, V, parti, installer, regl } = await lancer();
  const apres = regl({ titre_bateau: "Island Tour Voucher" });
  const resa = parti();
  try {
    assert.equal(V.figerVoucher(installer(resa, apres), "2026-12-02").valeurs.textes.titre_bateau, "Boat Tour Voucher", "même service : textes du premier envoi");
    const change = { ...resa, prestation_id: "P2" };
    assert.equal(V.figerVoucher(installer(change, apres), "2026-12-02").valeurs.textes.titre_bateau, "Island Tour Voucher", "autre service : la trace reprend les textes d'aujourd'hui, comme l'image");
  } finally {
    etat.db = null;
  }
});

test("R447-28 : service annulé ou supprimé pendant que la fenêtre est ouverte, un message clair", () => {
  const src = lire("src/gestion/js/views/voucher-envoi.mjs");
  assert.match(src, /const relireVoucher = \(\) => \{[\s\S]{0,400}if \(!moi\) \{[\s\S]{0,300}Ce service n'existe plus ou n'a plus de voucher/);
  assert.equal((src.match(/relireVoucher\(\)/g) || []).length >= 3, true, "changement de langue, « Confirmer » et « Annuler » passent par la même relecture");
  assert.match(src, /boutonTous\.hidden = true;/);
});

test("R447-24 : le bandeau suit la langue et le choix « textes à jour » ne survit pas à un changement de langue", () => {
  const src = lire("src/gestion/js/views/voucher-envoi.mjs");
  assert.match(src, /majLangue\(\);\n    \/\/ Le bandeau[^\n]*\n    confirmerTextes = false;\n    majTextes\(\);/);
  assert.match(src, /textesAJour = false;\n      if \(relireVoucher\(\)\) fabriquer\(\);/);
});

test("R447-30 : service disparu pendant que la fenêtre est ouverte, plus aucun bouton d'envoi derrière le message", () => {
  const src = lire("src/gestion/js/views/voucher-envoi.mjs");
  assert.match(src, /Ce service n'existe plus ou n'a plus de voucher[\s\S]{0,300}actions\.replaceChildren\(\);\n      aide\.textContent = "";\n      choixLangue\.disabled = true;\n      blocTextes\.hidden = true;\n      return false;/);
});
