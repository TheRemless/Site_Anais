// Demandes et bandeau du site secrettravelandtour.com (migration 30) : fonction publique, boîte « Demandes du site », bandeau.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { siteDeRepli, repliPour, tableAbsente, organisationDeRepli } from "../supabase/functions/demande-site/repli.js";
import { origineAdmise, origineLisible, lireOrigines, reglageTurnstile, jetonValide, lireDemande, dateValide, adresseIP, notification, destinataires, REPONSES, reponseInvalide, choisirEntite, LIMITE_APPAREIL, LIMITE_TOTALE, TAILLE_MAX } from "../supabase/functions/demande-site/calc.js";
import { reponsePublique, bandeauPublic, choisirBandeau, enLigne, resumeWhatsApp } from "../supabase/functions/bandeau-site/calc.js";
import { texteDemande, changements, reponseConfirmation, reponseRefus, imposerTotal, chiffresDemandes, trierDemandes, dateAnglaise, montantAnglais, cheminPage, titreOption, nomProduit } from "../src/gestion/js/demandes-site-calc.mjs";
import { MODELES, texteBandeau, verifierBandeau, finProposee, etiquetteCarte, ligneBandeau, etatBandeau, libelleLien, pagesLien, TEXTE_MAX, TEXTE_REPLIE, estLong, nettoyerTexteLibre, longueurTexte } from "../src/gestion/js/bandeau-calc.mjs";
import { PRODUITS_SITE } from "../src/gestion/js/site-produits.mjs";
import { lireMessage } from "../src/gestion/js/demande-calc.mjs";

const AJD = "2026-11-16";
const corps = (o) => JSON.stringify({ brand: "secret", product_id: "4-islands", product: "4 Islands", option: "join-in-longtail", option_label: "Join-in longtail", date: "2026-11-18", adults: 2, children: 1, pickup: "Lanta Sand Resort", name: "Anna Keller", estimated_total: 3000, currency: "THB", ref: "FOUR-7K3Q", page_url: "https://secrettravelandtour.com/tours/4-islands/", message: "Booking request: 4 Islands – Join-in longtail\nDate: Wed 18 Nov 2026\nGuests: 2 adults, 1 child (age 7)\nName: Anna Keller", ...o });
const erreurDe = (f) => { try { f(); return null; } catch (e) { return { code: e.code, champ: e.champ }; } };
// Un site public de la table « sites » (migration 159), marques ouvertes : le contrôle de forme seul décide ici.
const SITE = { id: "site-1", organisation_id: "00000000-0000-0000-0000-00000000a000", origines: ["https://secrettravelandtour.com", "https://www.secrettravelandtour.com"], marques: null, pages_privees: [], turnstile: false, turnstile_obligatoire: false };

test("demande-site : seules les origines du site reconnu sont admises (la machine de développement, pour le repli seulement)", () => {
  assert.ok(origineAdmise("https://secrettravelandtour.com", SITE));
  assert.ok(origineAdmise("https://www.secrettravelandtour.com", SITE));
  assert.equal(origineAdmise("http://localhost:8080", SITE), false);
  const repli = siteDeRepli({ organisation: SITE.organisation_id, origines: "https://secrettravelandtour.com" });
  assert.ok(origineAdmise("http://localhost:8080", repli));
  assert.ok(origineAdmise("http://127.0.0.1:3000", repli));
  for (const o of [null, "", "https://secrettravelandtour.com.evil.example", "http://secrettravelandtour.com", "https://evil.example", "http://localhost.evil.example", "null"]) {
    assert.equal(origineAdmise(o, SITE), false, o);
    assert.equal(origineAdmise(o, repli), false, o);
  }
});

test("demande-site : une demande correcte donne la ligne à écrire, rien de plus", () => {
  const l = lireDemande(corps({ extra: "ignoré", ip_empreinte: "x", statut: "confirmee", entite_id: "y" }), { aujourdhui: AJD, site: SITE });
  assert.deepEqual(Object.keys(l).sort(), ["adultes", "date_service", "devise", "enfants", "heure", "marque", "message", "nom", "option_id", "option_titre", "page_privee", "page_url", "pickup", "produit", "produit_id", "ref", "telephone", "telephone_saisi", "total_estime"].sort());
  assert.equal(l.page_privee, null, "une demande du site public n'est pas d'une page privée");
  assert.equal(l.marque, "secret");
  assert.equal(l.date_service, "2026-11-18");
  assert.equal(l.adultes, 2);
  assert.equal(l.total_estime, 3000);
  assert.equal(l.message.split("\n").length, 4, "le message garde ses lignes");
  assert.equal(lireDemande(corps({ brand: "taxi", product_id: "krabi-airport-koh-lanta", time: "14:30" }), { aujourdhui: AJD, site: SITE }).heure, "14:30");
});

test("demande-site : formats, tailles et types sont contrôlés", () => {
  const o = { aujourdhui: AJD, site: SITE };
  // La forme seulement : l'existence de la marque (entreprise de l'organisation qui publie sur le site) est vérifiée dans la base.
  for (const brand of ["Secret", "../x", "a b", "x".repeat(41), 42, ["secret"]]) assert.deepEqual(erreurDe(() => lireDemande(corps({ brand }), o)), { code: "marque", champ: "brand" }, String(brand));
  assert.equal(lireDemande(corps({ brand: "ride-co" }), o).marque, "ride-co", "une marque d'un autre client passe le contrôle de forme");
  assert.deepEqual(erreurDe(() => lireDemande(corps({ product_id: "../etc" }), o)), { code: "produit", champ: "product_id" });
  assert.deepEqual(erreurDe(() => lireDemande(corps({ date: "2026-02-30" }), o)), { code: "date", champ: "date" });
  assert.deepEqual(erreurDe(() => lireDemande(corps({ date: "2028-01-01" }), o)), { code: "date", champ: "date" }, "plus de 400 jours");
  assert.deepEqual(erreurDe(() => lireDemande(corps({ time: "25:00" }), o)), { code: "format", champ: "time" });
  assert.deepEqual(erreurDe(() => lireDemande(corps({ adults: 2.5 }), o)), { code: "nombre", champ: "adults" });
  assert.deepEqual(erreurDe(() => lireDemande(corps({ adults: 500 }), o)), { code: "nombre", champ: "adults" });
  assert.deepEqual(erreurDe(() => lireDemande(corps({ estimated_total: -1 }), o)), { code: "nombre", champ: "estimated_total" });
  assert.deepEqual(erreurDe(() => lireDemande(corps({ name: "x".repeat(121) }), o)), { code: "trop_long", champ: "name" });
  assert.deepEqual(erreurDe(() => lireDemande(corps({ name: { a: 1 } }), o)), { code: "type", champ: "name" });
  assert.deepEqual(erreurDe(() => lireDemande(corps({ ref: "four<script>" }), o)), { code: "format", champ: "ref" });
  assert.equal(erreurDe(() => lireDemande("{pas du json", o)).code, "json");
  assert.equal(erreurDe(() => lireDemande("[1,2]", o)).code, "json");
  assert.equal(erreurDe(() => lireDemande("x".repeat(TAILLE_MAX + 1), o)).code, "trop_gros");
  // Caractères de contrôle et d'inversion de sens retirés, espaces resserrés.
  assert.equal(lireDemande(corps({ name: "  Anna\u0000\u202e  Keller " }), o).nom, "Anna Keller");
  // Une adresse de page hors du site n'est pas gardée.
  assert.equal(lireDemande(corps({ page_url: "https://evil.example/tours/" }), o).page_url, null);
  assert.equal(lireDemande(corps({ page_url: "javascript:alert(1)" }), o).page_url, null);
});

test("demande-site : le champ piège rempli par un robot donne « ok » sans rien écrire", () => {
  assert.deepEqual(lireDemande(corps({ website: "http://spam.example" }), { aujourdhui: AJD, site: SITE }), { piege: true });
});

test("demande-site : date valide entre hier et 400 jours ; IP posée par Cloudflare avant celle que le client peut écrire", () => {
  assert.ok(dateValide("2026-11-15", AJD));
  assert.ok(!dateValide("2026-11-14", AJD));
  assert.equal(adresseIP(new Map([["x-forwarded-for", "203.0.113.5, 10.0.0.1"]])), "203.0.113.5");
  assert.equal(adresseIP(new Map([["x-forwarded-for", "1.2.3.4"], ["cf-connecting-ip", "198.51.100.7"]])), "198.51.100.7");
  assert.equal(adresseIP(new Map([["x-forwarded-for", "1.2.3.4"], ["x-real-ip", "198.51.100.8"]])), "198.51.100.8");
  assert.equal(adresseIP(new Map()), "");
});

test("demande-site : la notification dit la sortie, les personnes et le jour, jamais le nom ni l'hôtel", () => {
  const l = lireDemande(corps(), { aujourdhui: AJD, site: SITE });
  const n = notification(l, AJD);
  assert.equal(n.titre, "Nouvelle demande du site");
  assert.equal(n.corps, "4 Islands (Join-in longtail), 2 adultes, 1 enfant, mercredi 18 novembre");
  assert.ok(!/Anna|Keller|Lanta Sand/.test(JSON.stringify(n)));
  assert.equal(notification({ ...l, date_service: AJD }, AJD).corps.endsWith("aujourd'hui"), true);
  assert.match(notification({ ...l, date_service: "2027-01-05", option_titre: null }, AJD).corps, /mardi 5 janvier 2027$/);
  // 7.12.2026 : le mois est toujours dit, même pour une date proche (« mardi 18 » ne dit pas si c'est décembre ou janvier).
  assert.match(notification({ ...l, date_service: "2026-11-20" }, AJD).corps, /vendredi 20 novembre$/);
  assert.match(notification({ ...l, date_service: "2026-12-04" }, AJD).corps, /vendredi 4 décembre$/);
  assert.equal(notification({ marque: "taxi", produit_id: "x", produit: "Krabi Airport to Koh Lanta", adultes: 1, date_service: "2026-11-17" }, AJD, "VIP Taxi Lanta").titre, "Nouvelle demande VIP Taxi Lanta");
  assert.equal(notification({ marque: "ride-co", produit_id: "x", adultes: 1 }, AJD, "Ride Co").titre, "Nouvelle demande Ride Co", "le titre vient du nom de l'entreprise, pas de la marque");
});

test("demande-site : la notification va à qui lit les demandes de l'entreprise, jamais à l'écran voucher seul", () => {
  const roles = [{ id: "ed", portee: "toute", permissions: ["dossiers.lire", "dossiers.ecrire"] }, { id: "mes", portee: "mes_dossiers", permissions: ["dossiers.lire"] }, { id: "vs", portee: "toute", permissions: ["dossiers.lire", "vouchers.seul"] }];
  const profils = [{ user_id: "anais", actif: true }, { user_id: "stag", actif: true }, { user_id: "mook", actif: true }, { user_id: "root", actif: true, super_admin: true }, { user_id: "parti", actif: false, super_admin: true }, { user_id: "ztp", actif: true }];
  const membres = [{ user_id: "anais", entite_id: "S", role_id: "ed" }, { user_id: "stag", entite_id: "S", role_id: "mes" }, { user_id: "mook", entite_id: "S", role_id: "vs" }, { user_id: "ztp", entite_id: "Z", role_id: "ed" }];
  assert.deepEqual(destinataires({ entiteId: "S", profils, membres, roles }), ["anais", "root"]);
});

test("demande-site : réponses courtes, sans détail interne", () => {
  assert.deepEqual(REPONSES.ok, { status: 202, corps: { ok: true } });
  assert.deepEqual(reponseInvalide({ code: "date", champ: "date" }), { status: 400, corps: { ok: false, error: "invalid", field: "date" } });
  for (const r of Object.values(REPONSES)) assert.ok(!/stack|sql|supabase/i.test(JSON.stringify(r.corps)));
});

// ---- Boîte « Demandes du site » -------------------------------------------------------------------------------------------
const D = { id: "d1", marque: "secret", statut: "nouvelle", ref: "FOUR-7K3Q", produit_id: "4-islands", produit: "4 Islands", option_id: "join-in-longtail", option_titre: "Join-in longtail", date_service: "2026-11-18", adultes: 2, enfants: 1, pickup: "Lanta Sand Resort", nom: "Anna Keller", total_estime: 3000, devise: "THB", page_url: "https://secrettravelandtour.com/tours/4-islands/?x=1", message: "Booking request: 4 Islands – Join-in longtail\nDate: Wed 18 Nov 2026\nGuests: 2 adults, 1 child (age 7)\nPickup: Lanta Sand Resort\nName: Anna Keller\nEstimated total: 3,000 THB", created_at: "2026-11-16T03:00:00Z" };

test("texteDemande : le message du site, relu tel quel par « Coller une demande »", () => {
  const lu = lireMessage(texteDemande(D), AJD);
  assert.equal(lu.date, "2026-11-18");
  assert.equal(lu.adultes, 2);
  assert.equal(lu.enfants, 1);
  assert.equal(lu.nom, "Anna Keller");
});

test("une ligne « Ref: » ajoutée au message du site ne change rien à la lecture", () => {
  const sans = lireMessage(texteDemande(D), AJD);
  const avec = lireMessage(`${texteDemande(D)}\nRef: FOUR-7K3Q`, AJD);
  for (const k of ["date", "adultes", "enfants", "nom", "hotel", "option", "prixSite"]) assert.deepEqual(avec[k], sans[k], k);
});

test("texteDemande : les changements de « Modifier » sont posés sur le message", () => {
  const t = texteDemande(D, { date: "2026-11-19", heure: "08:30", option_titre: "Private longtail" });
  assert.match(t, /^Booking request: 4 Islands – Private longtail$/m);
  assert.match(t, /^Date: Thu 19 Nov 2026$/m);
  assert.match(t, /^Pickup time: 08:30$/m);
  const lu = lireMessage(t, AJD);
  assert.equal(lu.date, "2026-11-19");
  assert.equal(lu.heure, "08:30");
});

test("texteDemande : sans message (ancien site), le message est reconstruit au format du site", () => {
  const t = texteDemande({ ...D, message: null });
  assert.equal(t.split("\n")[0], "Booking request: 4 Islands – Join-in longtail");
  const lu = lireMessage(t, AJD);
  assert.equal(lu.date, "2026-11-18");
  assert.equal(lu.adultes, 2);
  const taxi = texteDemande({ ...D, marque: "taxi", produit: "Krabi Airport to Koh Lanta", option_titre: null, option_id: null, heure: "14:30", message: "" });
  assert.match(taxi, /^Transfer request: Krabi Airport to Koh Lanta$/m);
  assert.match(taxi, /^Pickup time: 14:30$/m);
});

test("changements : ce qui diffère de la demande ; une heure que le site n'a pas demandée n'en est pas un", () => {
  const final = { date: "2026-11-19", heure: "08:30", option_titre: "Join-in longtail", adultes: 2, enfants: 1, total: 3200 };
  assert.deepEqual(changements(D, final).map((c) => c.champ), ["date", "prix"]);
  assert.deepEqual(changements(D, { ...final, date: D.date_service, total: 3000 }), []);
  assert.deepEqual(changements({ ...D, heure: "14:30" }, { ...final, date: D.date_service, total: 3000, heure: "15:00" }).map((c) => c.champ), ["heure"]);
});

test("réponse de confirmation : anglais, récapitulatif, référence, changements dits", () => {
  const sans = reponseConfirmation(D, { date: "2026-11-18", heure: "08:30", adultes: 2, enfants: 1, total: 3000, devise: "THB" }, { aujourdhui: AJD, site: SITE });
  assert.equal(sans, ["Hi Anna,", "", "Your booking is confirmed.", "", "4 Islands – Join-in longtail", "Wednesday 18 November, pickup 08:30", "2 adults, 1 child", "Pickup: Lanta Sand Resort", "Total: 3,000 THB", "", "Reference: FOUR-7K3Q"].join("\n"));
  const avec = reponseConfirmation(D, { date: "2026-11-19", adultes: 2, enfants: 1, total: 3200, devise: "THB" }, { aujourdhui: AJD, site: SITE });
  assert.match(avec, /confirmed with these changes:\nDate: Thursday 19 November instead of Wednesday 18 November\nPrice: 3,200 THB instead of 3,000 THB/);
  const taxi = reponseConfirmation({ ...D, marque: "taxi", produit: "Krabi Airport to Koh Lanta", option_titre: null, option_id: null }, { date: "2026-11-18", heure: "14:30", adultes: 2, enfants: 1, total: null }, { aujourdhui: AJD, site: SITE });
  assert.match(taxi, /Your transfer is confirmed\./);
  assert.match(taxi, /Payment in cash to the driver on the day\./);
  assert.ok(!/Total:/.test(taxi), "pas de total inventé");
  assert.ok(!/wa\.me|http/.test(sans + avec + taxi), "aucun lien : le numéro du client n'est pas connu");
});

test("réponse de confirmation à plusieurs services : chacun sa ligne, aucun faux changement", () => {
  const final = { services: [{ titre: "4 Islands", date: "2026-11-18", heure: "08:30", adultes: 2 }, { titre: "Koh Rok", date: "2026-11-20", adultes: 2 }], date: "2026-11-18", adultes: 2, total: 5000, devise: "THB" };
  assert.deepEqual(changements(D, final), []);
  const r = reponseConfirmation(D, final, { aujourdhui: AJD, site: SITE });
  assert.match(r, /Your booking is confirmed\.\n\n4 Islands, Wednesday 18 November, pickup 08:30, 2 adults\nKoh Rok, Friday 20 November, 2 adults\nPickup: Lanta Sand Resort\nTotal: 5,000 THB/);
});

test("réponse de refus : motif, autre date ou autre sortie, référence", () => {
  const r = reponseRefus(D, { motif: "mer", alternative: { date: "2026-11-20", produit_id: "koh-phi-phi" } }, { aujourdhui: AJD, site: SITE });
  assert.match(r, /^Hi Anna,\n\nThank you for your request for 4 Islands on Wednesday 18 November\.\nUnfortunately the sea is too rough for this trip that day\.\nWe can offer Koh Phi Phi on Friday 20 November instead\.\nWould that work for you\?\n\nReference: FOUR-7K3Q$/);
  assert.match(reponseRefus({ ...D, nom: "", ref: null }, {}, { aujourdhui: AJD, site: SITE }), /^Hi,\n[\s\S]*We hope to see you another time\.$/);
});

test("imposerTotal : le prix convenu devient le total des lignes, l'écart sur la première ligne chiffrée", () => {
  const lignes = [{ id: "a", kind: "ligne", unite: 1200, qte: 2 }, { id: "t", kind: "texte" }, { id: "b", kind: "ligne", unite: 900, qte: 1 }];
  const somme = (ls) => ls.filter((l) => l.kind !== "texte").reduce((s, l) => s + l.unite * l.qte, 0);
  assert.equal(somme(imposerTotal(lignes, 3500)), 3500);
  assert.equal(imposerTotal(lignes, 3500)[0].qte, 2, "division juste : la quantité reste");
  assert.equal(imposerTotal(lignes, 3301)[0].unite, 1200.5, "au centime près, la quantité reste");
  assert.equal(Math.round(somme(imposerTotal(lignes, 3300.01)) * 100) / 100, 3300.01);
  assert.equal(imposerTotal(lignes, 3300.01)[0].qte, 1, "division non juste : une ligne au total");
  assert.equal(imposerTotal(lignes, 3300), lignes, "même total : rien ne change");
  assert.equal(imposerTotal(lignes, null), lignes);
});

test("chiffres : reçues, confirmées, refusées par sortie et par page, sans les classées", () => {
  const ds = [D, { ...D, id: "2", statut: "confirmee" }, { ...D, id: "3", statut: "refusee", produit_id: "koh-phi-phi", produit: "Koh Phi Phi", page_url: "https://secrettravelandtour.com/" }, { ...D, id: "4", statut: "classee" }, { ...D, id: "5", statut: "confirmee", created_at: "2026-01-01T00:00:00Z" }];
  const c = chiffresDemandes(ds, { depuis: "2026-10-17" });
  assert.equal(c.recues, 3);
  assert.equal(c.confirmees, 1);
  assert.equal(c.refusees, 1);
  assert.equal(c.taux, 50);
  assert.deepEqual(c.parProduit.map((p) => [p.nom, p.recues]), [["4 Islands", 2], ["Koh Phi Phi", 1]]);
  assert.deepEqual(c.parPage.map((p) => p.cle), ["/tours/4-islands/", "/"]);
  assert.equal(chiffresDemandes(ds).recues, 4);
  assert.equal(chiffresDemandes([]).taux, null);
});

test("liste : les demandes à traiter d'abord, les plus récentes en tête", () => {
  const ds = [{ id: "a", statut: "confirmee", created_at: "2026-11-16T05:00:00Z" }, { id: "b", statut: "nouvelle", created_at: "2026-11-15T05:00:00Z" }, { id: "c", statut: "nouvelle", created_at: "2026-11-16T04:00:00Z" }];
  assert.deepEqual(trierDemandes(ds).map((d) => d.id), ["c", "b", "a"]);
});

test("utilitaires : dates et montants en anglais, chemin de page, nom et option repris du site", () => {
  assert.equal(dateAnglaise("2026-11-18", AJD), "Wednesday 18 November");
  assert.equal(dateAnglaise("2027-01-05", AJD), "Tuesday 5 January 2027");
  assert.equal(montantAnglais(12500), "12,500 THB");
  assert.equal(cheminPage("https://secrettravelandtour.com/taxi/x/?a=1"), "/taxi/x/");
  assert.equal(cheminPage("pas une adresse"), "");
  assert.equal(nomProduit({ produit_id: "koh-phi-phi" }), "Koh Phi Phi");
  assert.equal(titreOption({ produit_id: "4-islands", option_id: "private-longtail" }), "Private longtail");
});

// ---- Bandeau -------------------------------------------------------------------------------------------------------------
test("produits du site : identifiants uniques, marques et sections connues, adresses du site", () => {
  const ids = PRODUITS_SITE.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const p of PRODUITS_SITE) {
    assert.ok(["secret", "taxi"].includes(p.marque), p.id);
    assert.ok(["islands", "activities", "transfers", "rental", "taxi"].includes(p.section), p.id);
    assert.match(p.url, /^\/[a-z0-9/-]*$/, p.id);
    assert.match(p.id, /^[a-z0-9-]{1,60}$/);
  }
  assert.ok(PRODUITS_SITE.some((p) => p.marque === "taxi") && PRODUITS_SITE.some((p) => p.id === "4-islands"));
});

test("modèles : chaque texte tient en 140 caractères (rendu d'un bloc sur le site, jamais replié) avec la sortie au nom le plus long et des dates lointaines", () => {
  const long = [...PRODUITS_SITE].sort((a, b) => b.nom.length - a.nom.length)[0];
  const opt = [...PRODUITS_SITE].flatMap((p) => p.options.map((o) => ({ p, o }))).sort((a, b) => b.o.titre.length - a.o.titre.length)[0];
  for (const m of MODELES.filter((x) => x.id !== "libre")) {
    const valeurs = { trip: m.champs.includes("option") ? opt.p.id : long.id, option: opt.o.id, date: "2026-12-30", date2: "2026-12-31", de: "08:00", a: "20:00" };
    const { texte, manque } = texteBandeau(m.id, valeurs, AJD);
    assert.deepEqual(manque, [], m.id);
    assert.ok(texte.length <= TEXTE_REPLIE, `${m.id} : ${texte.length} caractères`);
    assert.equal(estLong(texte), false, m.id);
    assert.ok(!/\{\w+\}/.test(texte), `${m.id} : variable restée`);
  }
});

test("texte du bandeau : modèle rempli, dates proches lisibles, champs manquants signalés", () => {
  assert.equal(texteBandeau("sea-today", {}, AJD).texte, "Rough sea today: island trips are moved to tomorrow.");
  assert.equal(texteBandeau("season-until", { trip: "sunset-dinner-raft", date: "2026-12-01" }, AJD).texte, "Sunset dinner raft does not run until 1 December.");
  assert.equal(texteBandeau("sea-trip-date", { trip: "4-islands", date: "2026-11-17" }, AJD).texte, "Rough sea: 4 Islands does not run tomorrow.");
  assert.equal(texteBandeau("sea-trip-moved", { trip: "koh-phi-phi", date: "2026-11-19", date2: "2026-11-20" }, AJD).texte, "Rough sea: Koh Phi Phi on Thursday 19 November is moved to Friday 20 November.");
  assert.equal(texteBandeau("new-option", { trip: "4-islands", option: "private-longtail" }, AJD).texte, "New on 4 Islands: Private longtail.");
  assert.equal(texteBandeau("info-full", { trip: "koh-rok-koh-haa", date: "2027-02-02" }, AJD).texte, "Koh Rok & Koh Haa is fully booked on 2 February 2027.");
  assert.deepEqual(texteBandeau("season-until", {}, AJD).manque, ["trip", "date"]);
});

test("vérification du bandeau : texte trop long, cible vide, lien hors du site, dates à l'envers", () => {
  const base = { modele: "sea-today", valeurs: {}, marques: ["secret"], cible: "tout", sections: [], produits: [], lien: "aucun", debut: "2026-11-16T01:00:00Z", fin: null };
  assert.deepEqual(verifierBandeau(base, AJD), []);
  assert.deepEqual(verifierBandeau({ ...base, modele: "libre", valeurs: { texte: "x".repeat(600) } }, AJD), [], "600 caractères passent (migration 126)");
  assert.deepEqual(verifierBandeau({ ...base, modele: "libre", valeurs: { texte: "x".repeat(601) } }, AJD)[0], { code: "trop_long", longueur: 601 });
  assert.equal(verifierBandeau({ ...base, marques: [] }, AJD)[0].code, "marque");
  assert.equal(verifierBandeau({ ...base, cible: "produits" }, AJD)[0].code, "produits");
  assert.equal(verifierBandeau({ ...base, lien: "page", lien_page: "https://evil.example/" }, AJD)[0].code, "lien");
  assert.equal(verifierBandeau({ ...base, fin: "2026-11-16T00:00:00Z" }, AJD)[0].code, "dates");
  // Dates en fuseaux différents : la comparaison se fait sur l'instant, pas sur le texte.
  assert.equal(verifierBandeau({ ...base, debut: "2026-11-16T20:00:00.000Z", fin: "2026-11-17T00:00:00+07:00" }, AJD)[0].code, "dates");
  assert.deepEqual(verifierBandeau({ ...base, debut: "2026-11-16T15:00:00.000Z", fin: "2026-11-16T23:59:59+07:00" }, AJD), []);
  assert.equal(verifierBandeau({ ...base, modele: "season-until", valeurs: {} }, AJD)[0].code, "champ_vide");
});

test("fin automatique : fin de journée à Bangkok, veille d'une réouverture, rien pour une nouveauté", () => {
  assert.equal(finProposee("sea-today", {}, AJD), "2026-11-16T23:59:59+07:00");
  assert.equal(finProposee("sea-trip-moved", { date: "2026-11-19", date2: "2026-11-20" }, AJD), "2026-11-20T23:59:59+07:00");
  assert.equal(finProposee("season-until", { date: "2026-12-01" }, AJD), "2026-12-01T00:00:00+07:00");
  assert.equal(finProposee("new-trip", { trip: "atv" }, AJD), null);
  assert.equal(etiquetteCarte("season-until", { date: "2026-12-01" }), "From 1 Dec");
  assert.equal(etiquetteCarte("sea-today", {}), "Rough sea");
  assert.equal(etiquetteCarte("new-trip", {}), "");
});

test("ligne enregistrée, puis JSON public : texte, lien, cible, étiquette ; rien d'interne", () => {
  const b = { modele: "season-until", valeurs: { trip: "sunset-dinner-raft", date: "2026-12-01" }, marques: ["secret"], cible: "produits", sections: [], produits: ["sunset-dinner-raft"], lien: "page", lien_page: "/tours/sunset-dinner-raft/", debut: "2026-11-16T01:00:00.000Z", fin: finProposee("season-until", { date: "2026-12-01" }, AJD), fermable: true, priorite: 2 };
  const ligne = { id: "b1", entite_id: "SECRET", cree_par: "u1", actif: true, ...ligneBandeau(b, AJD) };
  assert.equal(ligne.type, "season");
  assert.equal(ligne.texte, "Sunset dinner raft does not run until 1 December.");
  assert.equal(ligne.valeurs.lien_libelle, "See Sunset dinner raft");
  const pub = bandeauPublic(ligne);
  assert.deepEqual(pub, { id: "b1", brands: ["secret"], type: "season", text: "Sunset dinner raft does not run until 1 December.", link: { kind: "page", href: "/tours/sunset-dinner-raft/", label: "See Sunset dinner raft" }, target: { kind: "products", products: ["sunset-dinner-raft"] }, closable: true, priority: 2, starts_at: "2026-11-16T01:00:00.000Z", ends_at: "2026-11-30T17:00:00.000Z", card_label: "From 1 Dec" });
  assert.ok(!/SECRET|u1|entite|cree_par|valeurs/.test(JSON.stringify(pub)));
  const sansLibelle = { ...ligne, valeurs: {}, lien: "whatsapp", lien_page: null };
  assert.deepEqual(bandeauPublic(sansLibelle).link, { kind: "whatsapp", label: "Ask on WhatsApp", text: "Hi, I have a question about this: Sunset dinner raft does not run until 1 December." });
});

test("en ligne : allumé, commencé, pas fini ; la réponse publique ne garde que ceux-là, triés", () => {
  const t = Date.parse("2026-11-16T05:00:00Z");
  const b = (id, o) => ({ id, marques: ["secret"], type: "info", texte: id, cible: "tout", debut: "2026-11-16T00:00:00Z", fin: null, actif: true, priorite: 2, ...o });
  const lignes = [b("eteint", { actif: false }), b("futur", { debut: "2026-11-17T00:00:00Z" }), b("fini", { fin: "2026-11-16T04:00:00Z" }), b("info"), b("urgent", { type: "urgent" }), b("haute", { priorite: 1, type: "new" })];
  assert.ok(enLigne(lignes[3], t) && !enLigne(lignes[0], t) && !enLigne(lignes[1], t) && !enLigne(lignes[2], t));
  const r = reponsePublique(lignes, t);
  assert.equal(r.version, 1);
  assert.deepEqual(r.banners.map((x) => x.id), ["haute", "urgent", "info"]);
});

test("un seul bandeau par page : marque, cible, priorité, puis gravité ; un bandeau fermé par le visiteur ne revient pas", () => {
  const t = Date.parse("2026-11-16T05:00:00Z");
  const p = (id, o) => ({ id, brands: ["secret"], type: "info", text: id, link: null, target: { kind: "all" }, closable: true, priority: 2, starts_at: "2026-11-16T00:00:00Z", ends_at: null, card_label: null, ...o });
  const liste = [p("tout"), p("taxi", { brands: ["taxi"], type: "urgent" }), p("mer-4i", { type: "sea", target: { kind: "products", products: ["4-islands"] } }), p("iles", { type: "season", target: { kind: "sections", sections: ["islands"] } })];
  assert.equal(choisirBandeau(liste, { brand: "secret", section: "islands", product: "4-islands" }, t).id, "mer-4i");
  assert.equal(choisirBandeau(liste, { brand: "secret", section: "islands", product: "koh-phi-phi" }, t).id, "iles");
  assert.equal(choisirBandeau(liste, { brand: "secret", section: "activities", product: "atv" }, t).id, "tout");
  assert.equal(choisirBandeau(liste, { brand: "taxi", section: "taxi" }, t).id, "taxi");
  assert.equal(choisirBandeau(liste, { brand: "secret", section: "islands", product: "4-islands", fermes: ["mer-4i"] }, t).id, "iles");
  assert.equal(choisirBandeau([p("x", { closable: false })], { brand: "secret", fermes: ["x"] }, t).id, "x", "un bandeau non fermable reste");
  assert.equal(choisirBandeau([p("fini", { ends_at: "2026-11-16T04:00:00Z" })], { brand: "secret" }, t), null, "le site respecte aussi la fin (cache)");
});

test("état et liens : en ligne, programmé, terminé, éteint ; pages proposées selon les marques", () => {
  const t = Date.parse("2026-11-16T05:00:00Z");
  assert.equal(etatBandeau({ actif: true, debut: "2026-11-16T00:00:00Z" }, t), "en_ligne");
  assert.equal(etatBandeau({ actif: true, debut: "2026-11-17T00:00:00Z" }, t), "programme");
  assert.equal(etatBandeau({ actif: true, debut: "2026-11-15T00:00:00Z", fin: "2026-11-16T01:00:00Z" }, t), "termine");
  assert.equal(etatBandeau({ actif: false, debut: "2026-11-16T00:00:00Z" }, t), "eteint");
  assert.equal(libelleLien("/tours/4-islands/"), "See 4 Islands");
  assert.equal(libelleLien("/taxi/", { taxi: "VIP Taxi Lanta" }), "See VIP Taxi Lanta", "le nom de l'entreprise qui publie (migration 44)");
  assert.equal(libelleLien("/taxi/"), "See the page", "sans nom : neutre");
  assert.ok(pagesLien(["taxi"]).every((p) => p.href.startsWith("/taxi/")));
  assert.ok(!pagesLien(["secret"]).some((p) => p.href.startsWith("/taxi/")));
});

test("migration 30 : le public n'a aucun droit d'écriture, l'outil ne modifie que le traitement", () => {
  const sql = fs.readFileSync(new URL("../docs/gestion/migration-30-site.sql", import.meta.url), "utf8");
  assert.match(sql, /revoke all on demandes_site, bandeaux_site from anon, authenticated;/);
  assert.match(sql, /grant update \(statut, dossier_id, decision\) on demandes_site to authenticated;/);
  assert.ok(!/grant[^;]*insert[^;]*on demandes_site/i.test(sql), "aucune insertion de demande hors de la fonction");
  assert.ok(!/to anon/i.test(sql.replace(/from anon/g, "")), "rien n'est accordé à anon");
});

test("contrats du site : les deux documents existent et donnent l'adresse des fonctions", () => {
  const demandes = fs.readFileSync(new URL("../docs/gestion/demandes-site.md", import.meta.url), "utf8");
  const bandeau = fs.readFileSync(new URL("../docs/gestion/bandeau-site.md", import.meta.url), "utf8");
  assert.match(demandes, /functions\/v1\/demande-site/);
  assert.match(demandes, /keepalive: true/);
  assert.match(bandeau, /functions\/v1\/bandeau-site/);
});

test("demande-site : repli transitoire SITE_ORGANISATION et SITE_ORIGINES, sans organisation ni adresse par défaut", () => {
  assert.deepEqual(lireOrigines(undefined), []);
  assert.deepEqual(lireOrigines("http://ride.example, https://ride.example/chemin, javascript:x"), [], "rien de valable");
  assert.deepEqual(lireOrigines(" https://Ride.example/ ,https://www.ride.example,https://ride.example"), ["https://ride.example", "https://www.ride.example"]);
  assert.equal(siteDeRepli({}), null, "sans SITE_ORGANISATION, pas de repli");
  assert.equal(siteDeRepli({ organisation: "zwald" }), null, "un identifiant qui n'est pas un uuid non plus");
  const repli = siteDeRepli({ organisation: "11111111-1111-1111-1111-111111111111", origines: "https://ride.example" });
  assert.equal(repli.marques, null, "le repli sert toutes les entreprises de l'organisation qui publient, comme avant");
  assert.equal(repliPour(repli, "https://ride.example"), repli);
  assert.equal(repliPour(repli, "http://localhost:8080"), repli);
  assert.equal(repliPour(repli, "https://secrettravelandtour.com"), null, "un client ne reçoit pas les demandes d'un autre site");
  assert.equal(repliPour(null, "https://ride.example"), null);
  const site = { ...SITE, origines: ["https://ride.example"] };
  const page = (url, s = site, origine = null) => lireDemande(corps({ page_url: url }), { aujourdhui: AJD, site: s, origine }).page_url;
  assert.equal(page("https://ride.example/tours/a/?x=1"), "https://ride.example/tours/a/?x=1");
  assert.equal(page("https://ride.example.evil.example/"), null);
  assert.equal(page("https://secrettravelandtour.com/tours/"), null);
  assert.equal(page("https://secrettravelandtour.com/tours/", SITE), "https://secrettravelandtour.com/tours/");
  assert.equal(page("https://ride.example/x/", null), null, "sans site, aucune page n'est gardée");
});

test("demande-site : les marques du site bornent la demande", () => {
  const site = { ...SITE, marques: ["secret"] };
  assert.equal(lireDemande(corps({}), { aujourdhui: AJD, site }).marque, "secret");
  assert.deepEqual(erreurDe(() => lireDemande(corps({ brand: "taxi" }), { aujourdhui: AJD, site })), { code: "marque", champ: "brand" });
  const entites = [{ id: "e1", nom: "A", slug: "secret" }, { id: "e2", nom: "B", slug: "taxi" }];
  assert.equal(choisirEntite({ marque: "taxi", entites, marques: ["secret"] }).reponse.corps.field, "brand", "une entreprise qui publie mais hors du site ne reçoit rien");
  assert.equal(choisirEntite({ marque: "taxi", entites, marques: null }).entite, entites[1]);
});

test("demande-site : clé Turnstile par site (Vault), le secret d'environnement seulement en repli pour son organisation", () => {
  const env = { organisation: SITE.organisation_id, secret: "cle-env", obligatoire: "1" };
  assert.deepEqual(reglageTurnstile({ ...SITE, turnstile: true }, {}), { source: "vault", obligatoire: false });
  assert.deepEqual(reglageTurnstile({ ...SITE, turnstile: true, turnstile_obligatoire: true }, {}), { source: "vault", obligatoire: true });
  assert.deepEqual(reglageTurnstile(SITE, env), { source: "env", obligatoire: true }, "Zwald garde TURNSTILE_SECRET tant que sa clé n'est pas dans Vault");
  assert.deepEqual(reglageTurnstile({ ...SITE, organisation_id: "11111111-1111-1111-1111-111111111111" }, env), { source: null, obligatoire: false }, "un autre client n'hérite jamais de la clé de Zwald");
  assert.deepEqual(reglageTurnstile(SITE, {}), { source: null, obligatoire: false });
  // R378-05 : obligatoire sans clé, tout est refusé (la fonction rend « turnstile »), jamais laissé passer.
  assert.deepEqual(reglageTurnstile({ ...SITE, turnstile_obligatoire: true }, {}), { source: null, obligatoire: true });
  assert.deepEqual(reglageTurnstile(SITE, { organisation: SITE.organisation_id, obligatoire: "1" }), { source: null, obligatoire: false }, "TURNSTILE_OBLIGATOIRE sans TURNSTILE_SECRET : comme master, la demande passe");
  assert.match(fs.readFileSync("supabase/functions/demande-site/serveur.js", "utf8"), /if \(!r\.source\) return !r\.obligatoire;/);
  assert.deepEqual(reglageTurnstile(null, env), { source: null, obligatoire: false });
});

test("demande-site : notification dans la langue de la personne", () => {
  const l = lireDemande(corps(), { aujourdhui: AJD, site: SITE });
  assert.deepEqual(notification(l, AJD, "Ride Co", { langue: "en" }), { titre: "New request Ride Co", corps: "4 Islands (Join-in longtail), 2 adults, 1 child, Wednesday 18 November", tag: "demande-site-secret" });
  assert.equal(notification({ ...l, date_service: "2026-11-17" }, AJD, "", { langue: "en" }).corps.endsWith("tomorrow"), true);
  assert.equal(notification(l, AJD, "", { langue: "en" }).titre, "New website request");
  // Lot L16 (R421-04) : une langue choisie sans texte (le thaï) lit l'anglais, comme son interface ; sans langue, le français.
  assert.equal(notification(l, AJD, "Ride Co", { langue: "th" }).titre, "New request Ride Co", "une langue sans texte : l'anglais");
  assert.equal(notification(l, AJD, "Ride Co", { langue: null }).titre, "Nouvelle demande Ride Co", "sans langue : le français");
  assert.match(notification({ ...l, date_service: "2027-01-05" }, AJD, "", { langue: "en" }).corps, /Tuesday 5 January 2027$/);
  const src = fs.readFileSync("supabase/functions/demande-site/serveur.js", "utf8");
  assert.match(src, /select\("user_id, actif, super_admin, langue"\)\.eq\("organisation_id", organisation\)/, "la langue est lue avec le profil, dans l'organisation du site");
});

test("demande du site : limite par organisation, puis marque de l'organisation (choisirEntite, fonction demande-site)", () => {
  const entites = [{ id: "e1", nom: "Secret Travel & Tour", slug: "secret" }, { id: "e2", nom: "VIP Taxi Lanta", slug: "taxi" }];
  assert.deepEqual(choisirEntite({ marque: "taxi", entites, appareil: 0, organisation: 0 }), { entite: entites[1] });
  assert.deepEqual(choisirEntite({ marque: "ride-co", entites }), { reponse: reponseInvalide({ champ: "brand" }) }, "marque d'une autre organisation");
  assert.deepEqual(choisirEntite({ marque: "secret", entites: [] }).reponse.corps.field, "brand", "organisation sans site");
  assert.equal(choisirEntite({ marque: "secret", entites, organisation: LIMITE_TOTALE.nombre }).reponse, REPONSES.limite);
  assert.equal(choisirEntite({ marque: "secret", entites, appareil: LIMITE_APPAREIL.nombre }).reponse, REPONSES.limite);
  assert.deepEqual(choisirEntite({ marque: "secret", entites, organisation: LIMITE_TOTALE.nombre - 1 }).entite, entites[0]);
  // La fonction compte les demandes des seules entreprises de l'organisation et passe par choisirEntite.
  const src = fs.readFileSync("supabase/functions/demande-site/serveur.js", "utf8");
  assert.match(src, /\.in\("entite_id", ids\)\.gte\("created_at", depuis\(LIMITE_TOTALE\.minutes\)\)/);
  assert.match(src, /choisirEntite\(\{ marque: ligne\.marque, entites: entites\.data, marques: site\.marques/);
  assert.doesNotMatch(src, /entite\.data/);
});

// ---- Bandeau long (migration 126, 24.11.2026) : 600 caractères, retours à la ligne, replié par le site au-delà de 140 ----
test("bandeau long : limite 600, seuil de repli 140, retours à la ligne gardés dans le texte libre", () => {
  assert.equal(TEXTE_MAX, 600);
  assert.equal(TEXTE_REPLIE, 140);
  assert.equal(estLong("x".repeat(140)), false);
  assert.equal(estLong("x".repeat(141)), true);
  assert.equal(estLong("Christmas week\nTransfers run as usual."), true, "un retour à la ligne : replié comme un texte long");
  assert.equal(nettoyerTexteLibre("  Christmas   week \r\n\r\n\r\n\t Transfers\trun.  "), "Christmas week\n\nTransfers run.", "une ligne vide au plus, espaces en trop retirés");
  assert.equal(texteBandeau("libre", { texte: "rough sea\nAll boats stay in today." }, AJD).texte, "Rough sea\nAll boats stay in today.");
  // Un texte libre de 140 caractères sur une ligne : inchangé, comme avant.
  const court = "Koh Rok trips run again from 1 December. Boats leave Saladan pier at 08:30 and come back around 16:30, so plan a light brunch before you go.";
  assert.equal(court.length, 140);
  assert.equal(texteBandeau("libre", { texte: court }, AJD).texte, court);
  const base = { modele: "libre", marques: ["secret"], cible: "tout", sections: [], produits: [], lien: "aucun", debut: "2026-11-16T01:00:00Z", fin: null };
  const ligne = ligneBandeau({ ...base, valeurs: { texte: "Christmas week\n" + "y".repeat(500) } }, AJD);
  assert.equal(ligne.texte.length, 515);
  assert.ok(JSON.stringify(ligne.valeurs).length <= 2500, "valeurs sous la contrainte de la migration 126");
});

test("bandeau long : le message WhatsApp prérempli reste court (première ligne, 140 caractères au plus)", () => {
  assert.equal(resumeWhatsApp("Sunset dinner raft does not run until 1 December."), "Sunset dinner raft does not run until 1 December.", "texte court : tel quel, comme avant");
  assert.equal(resumeWhatsApp("x".repeat(140)), "x".repeat(140));
  assert.equal(resumeWhatsApp("Christmas week\nTransfers run as usual."), "Christmas week…");
  assert.equal(resumeWhatsApp("Rough sea:\nAll boats stay in."), "Rough sea…");
  const long = "Christmas and New Year on Koh Lanta are our busiest weeks. From 20 December to 5 January, island trips fill up three or four days ahead, so book as soon as your dates are set.";
  const r = resumeWhatsApp(long);
  assert.ok(r.length <= 140, r.length);
  assert.ok(r.endsWith("ahead…"), r);
  const b = bandeauPublic({ id: "x", marques: ["secret"], type: "info", texte: long, valeurs: {}, lien: "whatsapp", cible: "tout", debut: "2026-11-16T00:00:00Z" });
  assert.equal(b.text, long, "le site reçoit le texte entier");
  assert.equal(b.link.text, `Hi, I have a question about this: ${r}`);
});

test("bandeau long : migration 126 (texte 600, valeurs 2500), écran avec compteur, repli et aperçu téléphone et ordinateur", () => {
  const sql = fs.readFileSync(new URL("../docs/gestion/migration-126-bandeau-long.sql", import.meta.url), "utf8");
  assert.match(sql, /add constraint bandeaux_site_texte_check check \(length\(texte\) between 1 and 600\);/);
  assert.match(sql, /add constraint bandeaux_site_valeurs_check check \(jsonb_typeof\(valeurs\) = 'object' and length\(valeurs::text\) <= 2500\);/);
  assert.match(sql, /drop constraint if exists bandeaux_site_texte_check;/);
  assert.match(sql, /^begin;$/m);
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/bandeau-site.mjs", import.meta.url), "utf8");
  assert.match(vue, /trop_long: N_\("Le texte fait \{n\} caractères : \{max\} au plus\."\)/);
  assert.match(vue, /tr\("\{n\} caractères sur \{max\}", \{ n, max: TEXTE_MAX \}\)/);
  assert.match(vue, /"aria-describedby": "bsite-compteur"/);
  assert.doesNotMatch(vue, /maxlength/, "pas de maxlength : le compteur et trop_long refusent un texte trop long, même collé");
  assert.match(vue, /const compteur = h\("p", \{ class: "bsite-compteur", id: "bsite-compteur", "aria-live": "polite" \}\);/);
  assert.equal((vue.match(/aria-live/g) || []).length, 1, "aria-live sur le compteur seulement, jamais sur l'aperçu");
  assert.match(vue, /const n = longueurTexte\(t\);/, "compteur en caractères visibles (points de code)");
  assert.match(vue, /mettez l'essentiel dans une première ligne courte, puis un retour à la ligne/);
  assert.match(vue, /apercu\(\{ \.\.\.b, texte: t \}, \{ complet: true \}\)/);
  assert.match(vue, /"data-largeur": "377"/);
  assert.match(vue, /"data-largeur": "1284"/);
  assert.match(vue, /"aria-expanded": String\(ouvert\)/);
  assert.doesNotMatch(vue, /140 au plus/);
  const en = fs.readFileSync(new URL("../src/gestion/js/i18n-en.mjs", import.meta.url), "utf8");
  assert.match(en, /"Le texte fait \{n\} caractères : \{max\} au plus\.": "The text has \{n\} characters: \{max\} at most\."/);
  const css = fs.readFileSync(new URL("../src/gestion/css/app.css", import.meta.url), "utf8");
  assert.match(css, /\.site-notice--long \.site-notice__text \{ white-space: pre-line; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;/);
  for (const f of ["manrope-latin-600-normal.woff2", "manrope-latin-700-normal.woff2", "bai-jamjuree-500-normal-latin.woff2", "bai-jamjuree-600-normal-latin.woff2"]) {
    assert.ok(fs.existsSync(new URL(`../src/gestion/assets/fonts/${f}`, import.meta.url)), f);
    assert.match(css, new RegExp(f.replace(/\./g, "\\.")));
  }
});

test("bandeau long : caractères comptés en points de code (emoji, drapeaux), comme Postgres et le site ; refus au-delà de 600", () => {
  const vague = "\u{1F30A}", drapeau = "\u{1F1F9}\u{1F1ED}", famille = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
  assert.equal(longueurTexte(vague), 1, "un emoji compte 1 (2 unités UTF-16)");
  assert.equal(longueurTexte(drapeau), 2, "un drapeau : deux points de code, comme length() de Postgres");
  assert.equal(longueurTexte(famille), 5);
  assert.equal(longueurTexte("Café"), 4);
  assert.equal(estLong(vague.repeat(140)), false, "140 emoji : rendu d'un bloc");
  assert.equal(estLong(vague.repeat(141)), true);
  const base = { modele: "libre", marques: ["secret"], cible: "tout", sections: [], produits: [], lien: "aucun", debut: "2026-11-16T01:00:00Z", fin: null };
  assert.deepEqual(verifierBandeau({ ...base, valeurs: { texte: vague.repeat(600) } }, AJD), [], "600 emoji passent (1200 unités UTF-16)");
  assert.deepEqual(verifierBandeau({ ...base, valeurs: { texte: vague.repeat(601) } }, AJD)[0], { code: "trop_long", longueur: 601 });
  assert.deepEqual(verifierBandeau({ ...base, valeurs: { texte: drapeau.repeat(301) } }, AJD)[0], { code: "trop_long", longueur: 602 });
  assert.deepEqual(verifierBandeau({ ...base, valeurs: { texte: "x".repeat(650) } }, AJD)[0], { code: "trop_long", longueur: 650 }, "texte collé de 650 caractères : refusé");
  assert.equal(resumeWhatsApp(vague.repeat(140)), vague.repeat(140), "140 emoji : message tel quel");
  const r = resumeWhatsApp(`${"Rough sea ".repeat(20)}${vague}`);
  assert.ok(Array.from(r).length <= 140 && r.endsWith("…"), r);
});

// R378-02 : fenêtre de déploiement. Le repli reproduit master, carnet de ZTP et ses règles compris ; avant la migration 159, les défauts de master.
test("R378-02 : repli des secrets et chemin d'avant la migration 159, identiques à master pour Zwald", () => {
  const ZWALD = "00000000-0000-0000-0000-00000000a000";
  const AJD2 = "2026-11-29";
  const carnet = JSON.stringify({ brand: "secret", product_id: "x", page_url: "https://zwaldtravelplanner.com/carnet/koh-samui-abc123/", message: "Voir https://zwaldtravelplanner.com/carnet/koh-samui-abc123/" });
  const taxiCarnet = JSON.stringify({ brand: "taxi", product_id: "x", page_url: "https://zwaldtravelplanner.com/carnet/koh-samui-abc123/" });
  // (a) SITE_ORIGINES = les deux adresses Secret : le carnet passe quand même, avec ses règles.
  const r2 = siteDeRepli({ organisation: ZWALD, origines: "https://secrettravelandtour.com,https://www.secrettravelandtour.com" });
  assert.equal(repliPour(r2, "https://zwaldtravelplanner.com"), r2);
  const l = lireDemande(carnet, { aujourdhui: AJD2, site: r2, origine: "https://zwaldtravelplanner.com" });
  assert.equal(l.page_url, "https://zwaldtravelplanner.com/carnet/koh-samui/", "code d'accès effacé comme sur master");
  assert.doesNotMatch(l.message, /abc123/);
  assert.equal(l.page_privee, "Carnet ZTP");
  // (b) Carnet listé dans SITE_ORIGINES : mêmes règles, taxi refusé.
  const r4 = siteDeRepli({ organisation: ZWALD, origines: "https://secrettravelandtour.com,https://zwaldtravelplanner.com" });
  assert.deepEqual(erreurDe(() => lireDemande(taxiCarnet, { aujourdhui: AJD2, site: r4, origine: "https://zwaldtravelplanner.com" })), { code: "marque", champ: "brand" });
  // Un autre client du repli n'a jamais le carnet de Zwald.
  assert.equal(repliPour(siteDeRepli({ organisation: "11111111-1111-1111-1111-111111111111", origines: "https://ride.example" }), "https://zwaldtravelplanner.com"), null);
  // (c) Table absente (migration pas encore appliquée), sans aucun secret : le chemin de master, Zwald et le site Secret par défaut.
  assert.equal(siteDeRepli({}), null, "table présente, sans SITE_ORGANISATION : pas de repli");
  const avant = siteDeRepli({}, { avant159: true });
  assert.equal(avant.organisation_id, ZWALD);
  for (const o of ["https://secrettravelandtour.com", "https://www.secrettravelandtour.com", "https://zwaldtravelplanner.com", "https://www.zwaldtravelplanner.com", "http://localhost:8080"]) assert.equal(repliPour(avant, o), avant, o);
  assert.equal(repliPour(avant, "https://evil.example"), null);
  // La fonction ne prend ce chemin que sur « fonction introuvable », jamais sur une autre erreur.
  assert.ok(tableAbsente({ code: "PGRST202", message: "Could not find the function public.site_de_l_origine" }));
  assert.ok(tableAbsente({ code: "42883", message: "function site_de_l_origine(text) does not exist" }));
  assert.equal(tableAbsente({ code: "57014", message: "canceling statement due to statement timeout" }), false);
  assert.equal(tableAbsente(null), false);
});

test("R378-03 : un jeton Turnstile valide ne tombe jamais sous la limite de l'organisation, la limite par appareil reste", () => {
  const entites = [{ id: "e1", nom: "A", slug: "secret" }];
  assert.equal(choisirEntite({ marque: "secret", entites, organisation: LIMITE_TOTALE.nombre }).reponse, REPONSES.limite);
  assert.equal(choisirEntite({ marque: "secret", entites, organisation: LIMITE_TOTALE.nombre, verifie: true }).entite, entites[0]);
  assert.equal(choisirEntite({ marque: "secret", entites, appareil: LIMITE_APPAREIL.nombre, verifie: true }).reponse, REPONSES.limite);
  const src = fs.readFileSync("supabase/functions/demande-site/serveur.js", "utf8");
  assert.match(src, /verifie: turnstile === "verifie"/);
  assert.match(src, /return jetonValide\(res, origine\) \? "verifie" : false;/);
  const m159 = fs.readFileSync("docs/gestion/migration-159-sites.sql", "utf8");
  assert.match(m159, /turnstile_obligatoire boolean not null default true/, "un nouveau site exige Turnstile");
});

test("R378-06 : un jeton Turnstile n'est valide que sur le nom d'hôte de la requête", () => {
  assert.ok(jetonValide({ success: true, hostname: "secrettravelandtour.com" }, "https://www.secrettravelandtour.com"));
  assert.ok(jetonValide({ success: true, hostname: "www.secrettravelandtour.com" }, "https://secrettravelandtour.com"));
  assert.equal(jetonValide({ success: true, hostname: "autre-site.example" }, "https://secrettravelandtour.com"), false, "même widget, autre nom d'hôte");
  assert.equal(jetonValide({ success: true }, "https://secrettravelandtour.com"), false, "sans nom d'hôte : refus");
  assert.equal(jetonValide({ success: false, hostname: "secrettravelandtour.com" }, "https://secrettravelandtour.com"), false);
  assert.ok(jetonValide({ success: true, hostname: "example.com" }, "http://localhost:8080"), "essais en local");
  assert.equal(jetonValide(null, "https://secrettravelandtour.com"), false);
});

test("R378-07 : seule une origine lisible déclenche une lecture en base ; méthode contrôlée avant", () => {
  for (const o of ["https://secrettravelandtour.com", "https://agence-test.example:8443", "http://localhost:8080", "http://127.0.0.1:3000"]) assert.ok(origineLisible(o), o);
  for (const o of [null, "", "null", "http://secrettravelandtour.com", "https://x", "https://a.example/chemin", "file://", `https://${"a".repeat(200)}.example`, "HTTPS://SECRETTRAVELANDTOUR.COM"]) assert.equal(origineLisible(o), false, String(o));
  const src = fs.readFileSync("supabase/functions/demande-site/serveur.js", "utf8");
  assert.ok(src.indexOf('req.method !== "OPTIONS" && req.method !== "POST"') < src.indexOf("await siteDe(origine)"), "la méthode est contrôlée avant la lecture du site");
  assert.match(src, /if \(!origineLisible\(origine\)\) return null;/);
  assert.doesNotMatch(src, /CACHE\.clear\(\)/);
});

test("R378-09 : bandeau-site sans paramètre ni origine connue, avant et après la migration 159", () => {
  const ZWALD = "00000000-0000-0000-0000-00000000a000";
  assert.equal(organisationDeRepli({}, { avant159: true }), ZWALD, "avant la 159 : les bandeaux de Zwald, comme master");
  assert.equal(organisationDeRepli({ organisation: ZWALD }, { avant159: false }), ZWALD, "après : SITE_ORGANISATION");
  assert.equal(organisationDeRepli({}, { avant159: false }), null, "après, sans secret : liste vide (à relever avant le déploiement)");
  const src = fs.readFileSync("supabase/functions/bandeau-site/serveur.js", "utf8");
  assert.match(src, /organisationDeRepli\(env, \{ avant159: tableAbsente\(lu\.error\) \}\)/);
});

test("liens libres du bandeau : libellé et message WhatsApp écrits, lien https:// libre, sinon valeurs de départ", () => {
  const base = { id: "b2", modele: "libre", valeurs: { texte: "Boat trips are moved to tomorrow." }, marques: ["secret"], cible: "tout", sections: [], produits: [], debut: "2026-11-16T00:00:00Z" };
  // WhatsApp : libellé et message écrits.
  const wa = ligneBandeau({ ...base, type: "info", lien: "whatsapp", valeurs: { ...base.valeurs, lien_libelle: "  Message Nani  ", lien_texte: " Hello, is the 4 islands trip still on? " } }, AJD);
  assert.equal(wa.valeurs.lien_libelle, "Message Nani");
  assert.deepEqual(bandeauPublic({ ...wa, id: "b2" }).link, { kind: "whatsapp", label: "Message Nani", text: "Hello, is the 4 islands trip still on?" });
  // WhatsApp sans rien d'écrit : libellé et message de départ.
  const wa0 = ligneBandeau({ ...base, type: "info", lien: "whatsapp" }, AJD);
  assert.ok(!("lien_libelle" in wa0.valeurs) && !("lien_texte" in wa0.valeurs));
  assert.equal(bandeauPublic(wa0).link.label, "Ask on WhatsApp");
  // Page : libellé écrit, sinon celui de la sortie.
  const pg = ligneBandeau({ ...base, type: "info", lien: "page", lien_page: "/tours/4-islands/", valeurs: { ...base.valeurs, lien_libelle: "Book now" } }, AJD);
  assert.equal(bandeauPublic(pg).link.label, "Book now");
  // Lien libre : https seulement, libellé obligatoire ; message WhatsApp et page ne suivent pas.
  const ok = { ...base, type: "info", lien: "url", valeurs: { ...base.valeurs, lien_libelle: "Weather forecast", lien_url: " https://www.tmd.go.th/en " } };
  assert.deepEqual(verifierBandeau(ok, AJD), []);
  const url = ligneBandeau({ ...ok, valeurs: { ...ok.valeurs, lien_texte: "x" } }, AJD);
  assert.equal(url.valeurs.lien_url, "https://www.tmd.go.th/en");
  assert.ok(!("lien_texte" in url.valeurs));
  assert.deepEqual(bandeauPublic(url).link, { kind: "url", href: "https://www.tmd.go.th/en", label: "Weather forecast" });
  const codes = (v) => verifierBandeau({ ...ok, valeurs: { ...ok.valeurs, ...v } }, AJD).map((e) => e.code);
  assert.deepEqual(codes({ lien_url: "http://example.com" }), ["lien_url"]);
  assert.deepEqual(codes({ lien_url: "javascript:alert(1)" }), ["lien_url"]);
  assert.deepEqual(codes({ lien_url: "https://exa mple.com" }), ["lien_url"]);
  assert.deepEqual(codes({ lien_libelle: "" }), ["lien_libelle_vide"]);
  assert.deepEqual(codes({ lien_libelle: "x".repeat(41) }), ["lien_libelle_long"]);
  assert.deepEqual(verifierBandeau({ ...base, type: "info", lien: "whatsapp", valeurs: { ...base.valeurs, lien_texte: "x".repeat(301) } }, AJD).map((e) => e.code), ["lien_texte_long"]);
  // La fonction publique ne laisse jamais passer une adresse qui n'est pas https://, même écrite en base.
  assert.equal(bandeauPublic({ ...url, id: "b3", valeurs: { ...url.valeurs, lien_url: "javascript:alert(1)" } }).link, null);
  assert.equal(bandeauPublic({ ...url, id: "b3", valeurs: { ...url.valeurs, lien_url: "http://example.com" } }).link, null);
});

test("bandeau : un libellé d'émojis accepté par Gestion arrive entier sur le site", async () => {
  const { bandeauPublic } = await import("../supabase/functions/bandeau-site/calc.js");
  const lien = bandeauPublic({ lien: "url", texte: "x", debut: "2026-12-10T00:00:00Z", valeurs: { lien_url: "https://example.com/", lien_libelle: "🌊".repeat(40) } }).link;
  assert.equal(lien.label, "🌊".repeat(40));
});

test("bandeau : le libellé venu de la page se reconnaît, celui d'Anaïs reste le sien", () => {
  const base = { type: "info", modele: "libre", valeurs: { texte_libre: "News" }, marques: ["secret"], cible: "tout", sections: [], produits: [], lien: "page", lien_page: "/tours/4-islands/", debut: "2026-12-10T00:00:00Z", fin: null, fermable: true, priorite: 2, actif: true };
  const auto = ligneBandeau(base, AJD);
  assert.equal(auto.valeurs.lien_auto, true);
  const sien = ligneBandeau({ ...base, valeurs: { ...base.valeurs, lien_libelle: "Book now", lien_auto: true } }, AJD);
  assert.ok(!("lien_auto" in sien.valeurs) && sien.valeurs.lien_libelle === "Book now");
  assert.ok(!("lien_auto" in ligneBandeau({ ...base, lien: "aucun", valeurs: { ...base.valeurs, lien_auto: true } }, AJD).valeurs));
});
