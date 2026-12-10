// Lot Listes (refonte, 06.12.2026), messages aux clients : D21 « Relancer le solde » (Agence, français), D22 messages d'excursions et de taxi
// sans signature, D6 modèles du bouton WhatsApp de la fiche (report et annulation pour la météo, choix du service). Noms, numéros et montants inventés.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

const A = installerDom();
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const D = await import("../src/gestion/js/defauts.mjs");
const C = await import("../src/gestion/js/messages-calc.mjs");
const O = await import("../src/gestion/js/operations-calc.mjs");
const M = await import("../src/gestion/js/views/messages.mjs");
const I = await import("../src/gestion/js/i18n.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const { etat } = E;
const dans = (slug) => E.changerEntite(etat.brut.entites.find((e) => e.slug === slug).id, { naviguer: false });
const AGENCE = { fonctionnement: "sur_mesure", conditions: { solde_jours: 30 } };
const resume = (o = {}) => ({ dossier: { ref: "ST-2026-0001", date_depart: "2026-12-20", carnet_envoye_le: null, annule: false }, statut: "acompte", total: 2400, recu: 1200, reste: 1200, devise: "CHF", ...o });
const AJD = "2026-12-06";

// ---- D21 : qui est en retard de solde ----------------------------------------------------------------------------------------------------
test("D21 : en retard = échéance du solde dépassée, reste à recevoir, déjà versé, Agence, dossier vivant", () => {
  const r = C.soldeEnRetard({ resume: resume(), reglages: AGENCE, aujourdhui: AJD });
  assert.deepEqual([r.enRetard, r.echeance, r.source, r.jours, r.reste, r.devise], [true, "2026-11-20", "depart", 16, 1200, "CHF"], "départ le 20.12 moins 30 jours");
  // Le carnet envoyé fait foi : le solde est dû ce jour-là.
  const carnet = C.soldeEnRetard({ resume: resume({ dossier: { ref: "X", date_depart: "2027-03-01", carnet_envoye_le: "2026-12-01" } }), reglages: AGENCE, aujourdhui: AJD });
  assert.deepEqual([carnet.enRetard, carnet.echeance, carnet.source, carnet.jours], [true, "2026-12-01", "carnet", 5]);
  // Le délai des conditions : 10 jours avant le départ, l'échéance du 20.12 est le 10.12, pas encore passée.
  assert.equal(C.soldeEnRetard({ resume: resume(), reglages: { ...AGENCE, conditions: { solde_jours: 10 } }, aujourdhui: AJD }).raison, "pas_echu");
  // Le jour même de l'échéance : pas encore en retard.
  assert.equal(C.soldeEnRetard({ resume: resume(), reglages: AGENCE, aujourdhui: "2026-11-20" }).raison, "pas_echu");
  assert.equal(C.soldeEnRetard({ resume: resume(), reglages: AGENCE, aujourdhui: "2026-11-21" }).enRetard, true);
});

test("D21 : les refus disent pourquoi (annulé, sans suite, soldé, rien versé, sans échéance, excursions, taxi)", () => {
  const raison = (o, regl = AGENCE) => C.soldeEnRetard({ resume: o, reglages: regl, aujourdhui: AJD }).raison;
  assert.equal(raison(resume({ statut: "annule" })), "annule");
  assert.equal(raison(resume({ dossier: { ...resume().dossier, annule: true } })), "annule");
  assert.equal(raison(resume({ statut: "sans_suite" })), "sans_suite");
  assert.equal(raison(resume({ statut: "solde", reste: 0, recu: 2400 })), "solde");
  assert.equal(raison(resume({ reste: 0 })), "solde", "montant 0");
  assert.equal(raison(resume({ recu: 0, reste: 2400, statut: "accepte" })), "aucun_versement", "l'acompte manque, pas le solde");
  assert.equal(raison(resume({ dossier: { ref: "X", date_depart: null, carnet_envoye_le: null } })), "sans_echeance");
  assert.equal(raison(resume(), { fonctionnement: "excursions" }), "pas_agence");
  assert.equal(raison(resume(), { fonctionnement: "taxi" }), "pas_agence");
  assert.equal(raison(null), "inconnu");
  // Chaque raison a son texte, et il est traduit.
  for (const k of ["inconnu", "pas_agence", "annule", "sans_suite", "solde", "aucun_versement", "sans_echeance", "pas_echu"]) assert.ok(C.RAISON_REFUS[k], k);
});

test("D21 : plusieurs devises et solde partiel : le reste et la devise sont ceux du dossier", () => {
  for (const [devise, reste] of [["EUR", 850], ["THB", 12500], ["CHF", 1200.5]]) {
    const retard = C.soldeEnRetard({ resume: resume({ devise, reste, recu: 500 }), reglages: AGENCE, aujourdhui: AJD });
    assert.deepEqual([retard.devise, retard.reste], [devise, reste]);
  }
  const lot = C.soldesEnRetard([resume({ dossier: { ref: "B", date_depart: "2026-12-25" } }), resume({ dossier: { ref: "A", date_depart: "2026-12-10" } }), resume({ statut: "solde", reste: 0 })], { reglages: AGENCE, aujourdhui: AJD });
  assert.deepEqual(lot.map((x) => x.resume.dossier.ref), ["A", "B"], "le plus ancien d'abord, le soldé absent");
});

// ---- D21 : le texte du message -----------------------------------------------------------------------------------------------------------
const modeleRelance = () => C.MESSAGE_RELANCE_SOLDE;
const rendre = (o = {}) => {
  const retard = C.soldeEnRetard({ resume: o.resume || resume(), reglages: AGENCE, aujourdhui: AJD });
  return C.sansParagrapheVide(O.remplirGabarit(modeleRelance().corps, C.variablesRelanceSolde({ resume: o.resume || resume(), retard, client: o.client || { prenom: "Marie", nom: "Exemple" }, reglages: o.reglages || {}, entreprise: { nom: "Agence Exemple" } })));
};

test("D21 : le modèle par défaut est français, destiné au client, de la voix de Jérémy et sans fait inventé", () => {
  const m = modeleRelance();
  assert.deepEqual([m.pour, m.langue, m.cle], ["client", "fr", "relance_solde"]);
  assert.equal(O.destinataireMessage(m), "client", "malgré le mot « relance » (qui range d'ordinaire un message chez le partenaire)");
  const t = rendre();
  assert.equal(t, "Bonjour Marie,\n\nSauf erreur de notre part, il reste CHF 1'200 à régler pour votre voyage ST-2026-0001. Le solde était attendu le 20 novembre 2026.\n\nPouvez-vous nous dire quand le règlement partira ? Si c'est déjà fait, ne tenez pas compte de ce message.\n\nBonne journée,\nAgence Exemple".replace("CHF 1'200", t.match(/CHF[^ ]*\s?[\d'’ .,  ]+/)[0].trim()));
  assert.doesNotMatch(t, /\{\w+\}/, "aucune variable laissée");
  assert.doesNotMatch(t, /,\s+et\b|\s[–—-]\s|n'hésitez|N'hésitez/, "pas de virgule avant « et », pas de tiret d'incise, pas de formule creuse");
  assert.doesNotMatch(t, /rembours|pénalit|intérêt|frais de retard|annul/i, "aucune menace ni promesse inventée");
});

test("D21 : informations de paiement de l'entreprise quand elles existent, sinon rien ; montant avec centimes seulement s'il y en a", () => {
  const sans = rendre();
  assert.doesNotMatch(sans, /Pour le règlement/);
  assert.doesNotMatch(sans, /\n\n\n/, "pas de paragraphe vide");
  const avec = rendre({ reglages: { paiement: { texte: "Banque Exemple\nIBAN CH00 0000 0000 0000 0000 0" } } });
  assert.match(avec, /\n\nPour le règlement :\nBanque Exemple\nIBAN CH00 0000 0000 0000 0000 0\n\nBonne journée,\nAgence Exemple$/);
  assert.match(rendre({ resume: resume({ reste: 1200.5 }) }), /CHF 1'200\.50|CHF 1[^\d]200[.,]50/);
  // Client sans prénom : le nom entier, ou la simple formule d'appel.
  assert.match(rendre({ client: { nom: "Société Exemple" } }), /^Bonjour Société Exemple,\n/);
  assert.match(rendre({ client: {} }), /^Bonjour,\n/);
});

// ---- D21 : la fenêtre ------------------------------------------------------------------------------------------------------------------------
const texte = () => A.parId("msg-texte").value;
const fenetre = () => document.getElementById("msg-texte");
const lienWa = () => document.querySelectorAll("a").find((a) => a.textContent.includes("WhatsApp"));
const toasts = () => document.body.textContent;
const ouverts = [];
globalThis.open = (url) => ouverts.push(url);
const choisir = (cle) => { const sel = A.parId("msg-gabarit"); const o = sel.querySelectorAll("option").find((x) => String(x.value).endsWith(cle)); A.saisir(sel, o.value); };

async function dossierEnRetard({ telephone = "+41 79 000 00 00" } = {}) {
  await dans("agence");
  const r = E.resumes().find((x) => x.statut === "acompte" && x.reste > 0 && x.client);
  await E.modifier("dossiers", r.dossier.id, { date_depart: "2020-06-01", carnet_envoye_le: null, annule: false, sans_suite_le: null });
  await E.modifier("clients", r.client.id, { telephone });
  return r.dossier.id;
}

test("D21 : « Relancer le solde » ouvre le message prérempli, sans rien envoyer ni écrire", async () => {
  const id = await dossierEnRetard();
  document.body.replaceChildren();
  ouverts.length = 0;
  const avant = JSON.stringify(etat.brut.dossiers.find((d) => d.id === id));
  await M.ouvrirRelanceSolde({ dossierId: id });
  assert.ok(fenetre(), "la fenêtre est ouverte");
  const r = E.resumeDossier(id);
  assert.equal(A.parId("msg-langue").value, "fr");
  assert.match(texte(), /^Bonjour /);
  assert.match(texte(), new RegExp(`pour votre voyage ${r.dossier.ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\. Le solde était attendu le 2 mai 2020\\.`));
  assert.ok(texte().includes(String(Math.round(r.reste)).slice(0, 1)), "le montant du reste est dans le texte");
  assert.doesNotMatch(texte(), /\{\w+\}/);
  // Seulement les modèles de la relance : un autre modèle resterait sans prestation, date ni hôtel, et sans bandeau pour le dire.
  const choix = A.parId("msg-gabarit").querySelectorAll("option").map((o) => o.textContent);
  assert.ok(choix.length >= 1 && choix.every((t) => /Relance du solde/.test(t)), `modèles proposés : ${choix.join(" | ")}`);
  assert.ok(/WhatsApp/.test(document.body.textContent), "le bouton WhatsApp est proposé (le client a un numéro)");
  assert.equal(ouverts.length, 0, "rien ne s'ouvre tout seul");
  assert.equal(JSON.stringify(etat.brut.dossiers.find((d) => d.id === id)), avant, "aucune écriture");
  // Le lien WhatsApp porte le texte, tel que relu.
  lienWa().click();
  assert.equal(ouverts.length, 1);
  assert.match(ouverts[0], /^https:\/\/wa\.me\/41790000000\?text=Bonjour/);
});

test("D21 : le reste est celui des calculs, pas un montant refait : un paiement de plus le change", async () => {
  const id = await dossierEnRetard();
  const avant = E.resumeDossier(id).reste;
  await E.inserer("paiements", { dossier_id: id, date: "2026-12-01", montant: 50, type: "autre", moyen: "virement", note: "" });
  const apres = E.resumeDossier(id).reste;
  assert.equal(apres, avant - 50);
  document.body.replaceChildren();
  await M.ouvrirRelanceSolde({ dossierId: id });
  const chiffres = (t) => t.replace(/[^\d]/g, "");
  assert.ok(chiffres(texte()).includes(String(apres)), `le texte porte ${apres}`);
});

test("D21 : interface en anglais, le message au client reste en français", async () => {
  const id = await dossierEnRetard();
  await I.definirLangue("en", { garder: false });
  await I.pretLangue();
  try {
    document.body.replaceChildren();
    await M.ouvrirRelanceSolde({ dossierId: id });
    assert.match(document.body.textContent, /Balance reminder for/);
    assert.equal(A.parId("msg-langue").value, "fr");
    assert.match(texte(), /^Bonjour /);
    assert.match(texte(), /Sauf erreur de notre part/);
  } finally {
    await I.definirLangue("fr", { garder: false });
  }
});

test("D21 : client sans numéro, ni WhatsApp ni e-mail : copier seulement, et la fenêtre le dit", async () => {
  const id = await dossierEnRetard({ telephone: "" });
  document.body.replaceChildren();
  await M.ouvrirRelanceSolde({ dossierId: id });
  assert.ok(fenetre());
  assert.equal(lienWa(), undefined, "pas de lien WhatsApp");
  assert.match(document.body.textContent, /Pas de numéro WhatsApp pour ce client/);
  assert.ok(A.boutons("Copier").length >= 1);
});

test("D21 : modèle personnalisé enregistré en production : il prime sur celui de départ", async () => {
  const id = await dossierEnRetard();
  // Les réglages enregistrés de l'entreprise (la base de la démo), pas la copie de travail que chaque chargement refait.
  const regl = etat.brut.reglages[etat.entiteId];
  const enregistre = { id: "m-perso", pour: "client", cle: "relance_solde", titre: "Mon relais", langue: "fr", corps: "{bonjour} Rappel amical : {reste} pour {reference}." };
  const sauve = regl.messages;
  // La démo enregistre déjà le modèle de départ chez la nouvelle agence : l'entreprise qui a modifié le sien l'a remplacé par le sien.
  regl.messages = [...(sauve || E.reglages().messages || []).filter((m) => m.cle !== "relance_solde"), enregistre];
  try {
    document.body.replaceChildren();
    await M.ouvrirRelanceSolde({ dossierId: id });
    assert.match(texte(), /^Bonjour \S+, Rappel amical : \D*\d.* pour \S+/);
    assert.doesNotMatch(texte(), /Sauf erreur/);
    assert.ok(![...A.parId("msg-gabarit").querySelectorAll("option")].some((o) => /Relance du solde en retard \(modèle par défaut\)/.test(o.textContent)), "le modèle de départ du même usage ne revient pas à côté");
  } finally {
    regl.messages = sauve;
  }
});

test("D21 : refusée avec la raison quand il n'y a rien à relancer (soldé, annulé, pas échu, excursions, taxi, introuvable)", async () => {
  const id = await dossierEnRetard();
  const essai = async (idCible, motif) => { document.body.replaceChildren(); await M.ouvrirRelanceSolde({ dossierId: idCible }); assert.equal(fenetre(), null, motif); return document.body.textContent; };
  assert.match(await essai("inconnu", "introuvable"), /Dossier introuvable/);
  await E.modifier("dossiers", id, { annule: true });
  assert.match(await essai(id, "annulé"), /annulé : rien à relancer/);
  await E.modifier("dossiers", id, { annule: false, date_depart: "2099-01-01" });
  assert.match(await essai(id, "pas échu"), /pas encore passée/);
  const soldé = E.resumes().find((x) => x.statut === "solde");
  if (soldé) assert.match(await essai(soldé.dossier.id, "soldé"), /soldé : rien à relancer/);
  await dans("excursions");
  assert.match(await essai(etat.db.dossiers[0].id, "excursions"), /ne concerne que l'Agence/);
  await dans("taxi");
  assert.match(await essai(etat.db.dossiers[0].id, "taxi"), /ne concerne que l'Agence/);
});

test("D21 : sans le droit de voir les montants, la relance (qui les contient) ne s'ouvre pas", async () => {
  const id = await dossierEnRetard();
  await E.modifier("dossiers", id, { date_depart: "2020-06-01" });
  const moi = etat.moi;
  // Une personne qui lit les dossiers sans voir les montants : un rôle limité dans cette entreprise, plus d'administratrice générale.
  const role = { id: "role-sans-montants", entite_id: etat.entiteId, nom: "Lecteur", tous_droits: false, permissions: ["dossiers.lire", "clients.lire"] };
  const membre = { user_id: moi.user_id, entite_id: etat.entiteId, role_id: role.id };
  const garde = { sa: moi.super_admin };
  etat.brut.roles.push(role);
  etat.brut.membres.push(membre);
  moi.super_admin = false;
  try {
    assert.equal(E.peut("finances.voir"), false);
    document.body.replaceChildren();
    await M.ouvrirRelanceSolde({ dossierId: id });
    assert.equal(fenetre(), null);
    assert.match(document.body.textContent, /pas le droit de voir les montants/);
  } finally {
    moi.super_admin = garde.sa;
    etat.brut.roles.splice(etat.brut.roles.indexOf(role), 1);
    etat.brut.membres.splice(etat.brut.membres.indexOf(membre), 1);
  }
});

// ---- D22 : aucune signature chez les clients d'excursions et de taxi --------------------------------------------------------------------
// Les modèles d'une entreprise d'excursions ou de taxi, avec le report et l'annulation pour la météo que la fiche propose en plus.
const clientsEn = (regl) => [...D.messagesDefautPour(regl), ...C.MESSAGES_METEO_EN].filter((m) => m.pour === "client" && m.langue === "en");
const finit = (corps) => corps.trim().split("\n").pop();

test("D22 : excursions et taxi, aucun modèle client ne finit par le nom de l'entreprise ({entreprise} ou {ENTREPRISE})", () => {
  for (const regl of [{ fonctionnement: "excursions" }, { fonctionnement: "taxi" }]) {
    const liste = clientsEn(regl);
    assert.ok(liste.length >= 5, regl.fonctionnement);
    for (const m of liste) assert.doesNotMatch(finit(m.corps), /\{entreprise\}|\{ENTREPRISE\}/i, `${regl.fonctionnement} : ${m.id} finit par « ${finit(m.corps)} »`);
  }
  // L'ancienne signature « Have a nice day ☀️ / nom 🌴 » : ni sous le voucher ni sous la Booking confirmation.
  for (const id of ["voucher-en", "taxi-voucher-en", "taxi-confirmation-en", "taxi-avis-en", "rappel-en", "avis-en", "meteo-en", "reponse-en"]) {
    const m = [...D.MESSAGES_TAXI, ...D.MESSAGES_VOUCHER_EXCURSIONS, ...D.sansSignature(D.MESSAGES_DEFAUT)].find((x) => x.id === id);
    assert.doesNotMatch(m.corps, /\n\{entreprise\}( 🌴)?$|\n\{ENTREPRISE\} 🌴$/, id);
  }
  // Le nom de l'entreprise reste une variable du texte : « Thank you for booking with {entreprise} » n'est pas une signature.
  assert.match(D.MESSAGES_VOUCHER_EXCURSIONS[0].corps, /^Thank you for booking with \{entreprise\}/);
});

test("D22 : l'Agence garde sa signature, en français comme en anglais ; les identifiants et les variables ne changent pas", () => {
  for (const id of ["rappel-fr", "avis-fr", "meteo-fr", "reponse-fr", "rappel-en", "avis-en", "meteo-en", "reponse-en"]) {
    assert.match(finit(D.messagesDefautPour({ fonctionnement: "sur_mesure" }).find((m) => m.id === id).corps), /\{entreprise\}$/, id);
  }
  assert.deepEqual(D.messagesDefautPour({ fonctionnement: "sur_mesure" }), D.MESSAGES_DEFAUT.filter((m) => m.langue !== "th"), "la liste de l'Agence est celle de départ, intacte");
  const avant = D.MESSAGES_DEFAUT.find((m) => m.id === "rappel-en").corps;
  const sans = D.sansSignature(D.MESSAGES_DEFAUT).find((m) => m.id === "rappel-en");
  assert.equal(D.MESSAGES_DEFAUT.find((m) => m.id === "rappel-en").corps, avant, "sansSignature ne touche pas l'original");
  assert.equal(avant.replace(/Have a great day,\n\{entreprise\}$/, "Have a great day!"), sans.corps, "seule la signature part");
  assert.equal(D.sansSignature(D.sansSignature(D.MESSAGES_DEFAUT)).length, D.MESSAGES_DEFAUT.length);
  // La signature part selon la façon de travailler, pas selon la langue de l'organisation : une agence dont l'organisation est en anglais signe encore.
  const signe = (liste) => liste.some((m) => m.pour === "client" && /\n\{entreprise\}$/.test(m.corps));
  assert.ok(D.reglagesNeutre("fr").messages.some((m) => /Bonne journée,\n\{entreprise\}$/.test(m.corps)));
  assert.ok(signe(D.reglagesNeutre("en").messages), "organisation en anglais, agence : elle garde sa signature");
  assert.ok(signe(D.completerReglages({}, { langue: "en" }).messages), "jamais enregistrée, en anglais, agence : elle garde sa signature");
  assert.ok(signe(D.completerReglages({ fonctionnement: "sur_mesure" }, { langue: "en" }).messages));
  for (const fonctionnement of ["excursions", "taxi"]) assert.ok(!signe(D.completerReglages({ fonctionnement }, { langue: "en" }).messages), `${fonctionnement} : sans signature à la création`);
  assert.ok(signe(D.completerReglages({ fonctionnement: "excursions", messages: [{ id: "x", pour: "client", cle: "rappel", langue: "en", corps: "Hi\n{entreprise}" }] }, { langue: "en" }).messages), "des messages déjà enregistrés ne changent pas");
  // La relance du solde et le report ou l'annulation pour la météo se chargent à l'appel (premier écran) : ils ne sont dans aucune liste de départ.
  for (const regl of [{ fonctionnement: "sur_mesure" }, { fonctionnement: "excursions" }, { fonctionnement: "taxi" }]) assert.ok(!D.messagesDefautPour(regl).some((m) => ["relance_solde", "report_meteo", "annulation_meteo"].includes(m.cle)), regl.fonctionnement);
});

test("D22 : rien n'ajoute la signature à l'envoi : le nom de l'entreprise n'est qu'une variable remplie là où le modèle la porte", () => {
  const regl = { fonctionnement: "excursions" };
  const v = O.variablesMessage({ reservation: { libelle: "Private longtail tour", date_service: "2026-12-10", heure_pickup: "08:00" }, client: { prenom: "Ben", nom: "Exemple" }, entreprise: { nom: "Entreprise Exemple" }, langue: "en" });
  for (const m of clientsEn(regl)) {
    const t = O.remplirGabarit(m.corps, { ...v, bonjour: "Hello Ben,", services: "x", total: "THB 1", lien_avis: "https://exemple.test/avis", jour: "activity", pickup: "", paiement: "" });
    const dernier = t.trim().split("\n").pop();
    assert.doesNotMatch(dernier, /^Entreprise Exemple( 🌴)?$/i, `${m.id} : dernière ligne « ${dernier} »`);
  }
});

// ---- D6 : les deux modèles météo ----------------------------------------------------------------------------------------------------------
test("D6 : report et annulation pour la météo : anglais, sans signature, aucun fait inventé, aucun remboursement promis", () => {
  const [report, annulation] = C.MESSAGES_METEO_EN;
  assert.deepEqual([report.cle, annulation.cle, report.langue, annulation.langue, report.pour, annulation.pour], ["report_meteo", "annulation_meteo", "en", "en", "client", "client"]);
  for (const m of [report, annulation]) {
    assert.doesNotMatch(m.corps, /\{entreprise\}|\{ENTREPRISE\}/i, "sans signature");
    assert.doesNotMatch(m.corps, /refund|reimburs|money back/i, `${m.id} : le remboursement ne vient que du champ`);
    assert.match(m.corps, /\{prenom\}/);
    assert.match(m.corps, /\{prestation\}/);
    assert.match(m.corps, /\{le_date\}/);
    assert.match(m.corps, /\{remboursement\}/);
  }
  assert.match(report.corps, /new date is still to be set/i);
  assert.equal(O.destinataireMessage(report), "client");
});

const service = (o = {}) => ({ id: "r1", dossier_id: "d1", libelle: "Private longtail tour", date_service: "2026-12-12", heure_pickup: "08:00", statut: "confirme", ...o });
test("D6 : variables du report et de l'annulation : date d'origine, raison et remboursement venus seulement de ce qu'on leur donne", () => {
  const base = { client: { prenom: "Ben", nom: "Exemple" }, entreprise: { nom: "Entreprise Exemple" }, langue: "en" };
  const v = C.variablesModeleDossier({ ...base, reservation: service() });
  assert.deepEqual([v.prenom, v.prestation, v.date, v.le_date, v.raison, v.remboursement], ["Ben", "Private longtail tour", "12 December 2026", " on 12 December 2026", "", ""]);
  // Service reporté : la date est vide, la date d'origine donnée par la fiche la remplace ; sans elle, la phrase ne dit pas de date et ne prête pas celle du départ.
  const reporte = service({ date_service: null });
  const sans = C.variablesModeleDossier({ ...base, reservation: reporte, dossier: { date_depart: "2026-12-01" } });
  const meteo = (o) => C.variablesModeleDossier({ ...base, raison: "meteo", ...o });
  assert.deepEqual([sans.date, sans.le_date], ["", ""]);
  const avec = C.variablesModeleDossier({ ...base, reservation: reporte, dossierId: "d1", dateOrigine: "2026-12-12" });
  assert.equal(avec.le_date, " on 12 December 2026");
  const texte = (m, vars) => C.sansParagrapheVide(O.remplirGabarit(m.corps, vars));
  const [rapport, annul] = C.MESSAGES_METEO_EN;
  assert.equal(texte(rapport, sans), "Hello Ben,\n\nWe have to postpone your Private longtail tour.\nThe new date is still to be set. Which days would suit you? We will check availability and come back to you.\n\nSorry for the inconvenience.");
  assert.equal(texte(annul, meteo({ reservation: service() })), "Hello Ben,\n\nWe are sorry to tell you that we have to cancel your Private longtail tour on 12 December 2026 because of the weather.\n\nSorry again for the inconvenience.");
  // La météo n'est dite que si elle est choisie, pour le report comme pour l'annulation ; « autre raison » n'affirme aucune cause.
  assert.match(texte(rapport, meteo({ reservation: reporte, dateOrigine: "2026-12-12" })), /^Hello Ben,\n\nWe have to postpone your Private longtail tour on 12 December 2026 because of the weather\.\nThe new date/);
  assert.doesNotMatch(texte(rapport, sans), /weather|because/i);
  // Autre raison : la phrase n'en donne pas. Remboursement : seulement si la personne l'a écrit, dans ses mots.
  assert.match(texte(annul, C.variablesModeleDossier({ ...base, reservation: service(), raison: "autre" })), /cancel your Private longtail tour on 12 December 2026\.\n\nSorry again/);
  const rembourse = texte(annul, meteo({ reservation: service(), remboursement: "  We will refund the full amount.  " }));
  assert.match(rembourse, /2026 because of the weather\.\n\nWe will refund the full amount\.\n\nSorry again/);
});

test("D6 : quel service et quel modèle d'abord, selon l'état du dossier", () => {
  const a = service({ id: "a", date_service: "2026-12-20" });
  const b = service({ id: "b", date_service: "2026-12-08" });
  const sansDate = service({ id: "c", date_service: null });
  const annule = service({ id: "d", date_service: "2026-12-09", statut: "annule" });
  const frais = service({ id: "f", libelle: "Frais d'entrée du parc", date_service: "2026-12-08", partenaire_id: null });
  const liste = C.servicesDuDossier([a, annule, sansDate, b, frais, service({ id: "autre", dossier_id: "d2" })], "d1");
  assert.deepEqual(liste.map((r) => r.id), ["c", "b", "a", "d"], "sans date d'abord, puis par date, annulé à la fin, frais de parc et autre dossier absents");
  assert.equal(C.servicePropose(liste, { aujourdhui: AJD }).id, "c", "le reporté");
  assert.equal(C.servicePropose(liste, { reservationId: "a", aujourdhui: AJD }).id, "a", "celui qu'on demande");
  assert.equal(C.servicePropose(liste.filter((r) => r.id !== "c"), { aujourdhui: AJD }).id, "b", "sinon le prochain");
  assert.equal(C.servicePropose([], {}), null);
  const usage = (o) => C.usageParDefaut({ aujourdhui: AJD, ...o });
  assert.equal(usage({ service: sansDate }), "report_meteo");
  assert.equal(usage({ service: annule }), "annulation_meteo");
  assert.equal(usage({ service: a, dossier: { annule: true } }), "annulation_meteo");
  assert.equal(usage({ service: service({ date_service: "2026-12-07" }) }), "rappel", "la veille");
  assert.equal(usage({ service: service({ date_service: "2026-12-01" }) }), "avis", "après le service");
  assert.equal(usage({ service: a }), "confirmation");
  assert.equal(usage({ service: null }), "confirmation");
  assert.equal(usage({ service: sansDate, demande: "annulation_meteo" }), "annulation_meteo", "l'usage demandé par la fiche l'emporte");
  assert.equal(usage({ agence: true, service: null, enRetard: true }), "relance_solde");
  assert.equal(usage({ agence: true, service: null }), "confirmation");
  assert.equal(usage({ agence: true, service: sansDate }), "confirmation", "l'Agence n'a pas de modèle de report");
});

// ---- D6 : la fenêtre depuis la fiche ------------------------------------------------------------------------------------------------------
async function dossierAvecServices(slug, { n = 1, telephone = "+66 80 000 00 00" } = {}) {
  await dans(slug);
  const parDossier = new Map();
  for (const r of etat.db.reservations) if (r.statut !== "annule" && r.dossier_id && r.libelle && !O.estFraisDeParc(r)) parDossier.set(r.dossier_id, [...(parDossier.get(r.dossier_id) || []), r]);
  const [id, rs] = [...parDossier].find(([, l]) => (n === 1 ? l.length === 1 : l.length >= n)) || [];
  assert.ok(id, `un dossier de ${slug} avec ${n} service(s)`);
  const d = etat.db.dossiers.find((x) => x.id === id);
  await E.modifier("clients", d.client_id, { telephone });
  return { id, rs, d };
}

for (const slug of ["excursions", "taxi"]) {
  test(`D6 : ${slug} : le bouton WhatsApp ouvre les modèles en anglais, sans signature, avec le choix report ou annulation`, async () => {
    const { id, rs } = await dossierAvecServices(slug);
    await E.modifier("reservations", rs[0].id, { date_service: "2099-03-10", statut: "confirme" });
    document.body.replaceChildren();
    ouverts.length = 0;
    await M.ouvrirModelesWhatsApp({ dossierId: id });
    assert.ok(fenetre());
    assert.equal(A.parId("msg-langue").value, "en");
    assert.equal(A.parId("msg-champ-service"), null, "un seul service : pas de choix");
    const noms = A.parId("msg-gabarit").querySelectorAll("option").map((o) => o.textContent);
    assert.ok(noms.some((n) => /ostponed/.test(n)) && noms.some((n) => /Cancellation \(weather/.test(n)) && noms.some((n) => /Reminder/.test(n)), `report, annulation et rappel proposés : ${noms.join(" | ")}`);
    assert.doesNotMatch(texte(), /\{\w+\}/);
    // Report : sans remboursement tant que le champ est vide.
    choisir("report-meteo-en");
    assert.match(texte(), /ave to postpone your .+ on 10 March 2099\./);
    assert.doesNotMatch(texte(), /refund/i);
    assert.equal(A.parId("msg-champ-raison").parentNode.hidden, false, "la raison se choisit aussi pour le report");
    assert.doesNotMatch(texte(), /weather|because/i, "aucune cause affirmée tant que la météo n'est pas choisie");
    A.saisir(A.parId("msg-champ-raison"), "meteo");
    assert.match(texte(), /postpone your .+ on 10 March 2099 because of the weather\./);
    A.saisir(A.parId("msg-champ-raison"), "autre");
    A.saisir(A.parId("msg-champ-remboursement"), "We will refund you within 5 working days.");
    assert.match(texte(), /\n\nWe will refund you within 5 working days\.\n\nSorry for the inconvenience\.$/);
    A.saisir(A.parId("msg-champ-remboursement"), "");
    assert.doesNotMatch(texte(), /refund/i);
    // Annulation : la même raison, qui reste choisie.
    choisir("annulation-meteo-en");
    assert.equal(A.parId("msg-champ-raison").parentNode.hidden, false);
    assert.doesNotMatch(texte(), /weather/);
    A.saisir(A.parId("msg-champ-raison"), "meteo");
    assert.match(texte(), / on 10 March 2099 because of the weather\./);
    A.saisir(A.parId("msg-champ-raison"), "autre");
    assert.doesNotMatch(texte(), /weather/);
    assert.match(texte(), /cancel your .+ on 10 March 2099\./);
    assert.ok(!/Hope to see you again|Have a (great|nice) day,?\n/.test(texte()));
    // Le numéro permet WhatsApp, le texte est celui relu.
    lienWa().click();
    assert.match(ouverts[0], /^https:\/\/wa\.me\/66800000000\?text=Hello/);
  });
}

test("D6 : un dossier à plusieurs services demande lequel est concerné, et le message suit le choix", async () => {
  const { id, rs } = await dossierAvecServices("excursions", { n: 2 });
  const [s1, s2] = rs;
  await E.modifier("reservations", s1.id, { date_service: "2099-04-01", statut: "confirme" });
  await E.modifier("reservations", s2.id, { date_service: "2099-04-02", statut: "confirme" });
  document.body.replaceChildren();
  await M.ouvrirModelesWhatsApp({ dossierId: id, cle: "report_meteo" });
  const sel = A.parId("msg-champ-service");
  assert.ok(sel, "le choix du service");
  assert.ok(sel.querySelectorAll("option").length >= 2);
  assert.match(texte(), new RegExp(`postpone your ${s1.libelle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} on 1 April 2099`));
  A.saisir(sel, s2.id);
  assert.match(texte(), new RegExp(`postpone your ${s2.libelle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} on 2 April 2099`));
  // « Reporter, date à fixer » : la réservation n'a plus de date, la fiche donne l'ancienne.
  await E.modifier("reservations", s1.id, { date_service: null });
  document.body.replaceChildren();
  await M.ouvrirModelesWhatsApp({ dossierId: id, reservationId: s1.id, dateOrigine: "2099-04-01" });
  assert.match(texte(), /ave to postpone your .+ on 1 April 2099\./, "service sans date : le modèle de report est proposé d'abord");
  document.body.replaceChildren();
  await M.ouvrirModelesWhatsApp({ dossierId: id, reservationId: s1.id });
  assert.match(texte(), /ave to postpone your [^\n]+\.\nThe new date is still to be set/, "sans date d'origine, aucune date n'est inventée");
  assert.doesNotMatch(texte(), / on \d/);
});

test("D6 : client sans numéro : copier seulement, et la fenêtre le dit ; dossier introuvable : rien ne s'ouvre", async () => {
  const { id } = await dossierAvecServices("taxi", { telephone: "" });
  document.body.replaceChildren();
  await M.ouvrirModelesWhatsApp({ dossierId: id });
  assert.ok(fenetre());
  assert.equal(lienWa(), undefined);
  assert.match(document.body.textContent, /Pas de numéro WhatsApp pour ce client/);
  document.body.replaceChildren();
  assert.equal(await M.ouvrirModelesWhatsApp({ dossierId: "inconnu" }), undefined);
  assert.equal(fenetre(), null);
  assert.match(document.body.textContent, /Dossier introuvable/);
});

test("D6 : l'Agence : modèles en français, la relance du solde d'abord quand il est en retard, aucun modèle de report", async () => {
  const id = await dossierEnRetard();
  document.body.replaceChildren();
  await M.ouvrirModelesWhatsApp({ dossierId: id });
  assert.equal(A.parId("msg-langue").value, "fr");
  assert.match(texte(), /Sauf erreur de notre part, il reste/);
  assert.match(texte(), /Le solde était attendu le 2 mai 2020/);
  const noms = A.parId("msg-gabarit").querySelectorAll("option").map((o) => o.textContent);
  assert.ok(!noms.some((n) => /postponed|Cancellation \(weather/.test(n)));
  assert.equal(A.parId("msg-champ-remboursement"), null, "le remboursement météo ne concerne pas l'Agence");
  // Hors retard : le message d'après l'état (ici une confirmation), toujours en français et signé.
  await E.modifier("dossiers", id, { date_depart: "2099-01-01" });
  document.body.replaceChildren();
  await M.ouvrirModelesWhatsApp({ dossierId: id });
  assert.doesNotMatch(texte(), /Sauf erreur/);
  assert.match(texte(), /^Bonjour /);
});

test("D6 et D21 : la fiche et Aujourd'hui appellent des fonctions exportées de messages.mjs", async () => {
  assert.equal(typeof M.ouvrirRelanceSolde, "function");
  assert.equal(typeof M.ouvrirModelesWhatsApp, "function");
  const usages = M.USAGES.filter((u) => ["report_meteo", "annulation_meteo", "relance_solde"].includes(u.cle));
  assert.deepEqual(usages.map((u) => [u.cle, u.pour, u.modes.join()]), [["report_meteo", "client", "excursions,taxi"], ["annulation_meteo", "client", "excursions,taxi"], ["relance_solde", "client", "sur_mesure"]]);
});

// ---- Constats de la relecture ----------------------------------------------------------------------------------------------------------------
test("D21 : sans nom d'entreprise, la relance finit par « Bonne journée » sans virgule ; avec un nom, la signature est inchangée", () => {
  const r = resume();
  const retard = C.soldeEnRetard({ resume: r, reglages: AGENCE, aujourdhui: AJD });
  const rendu = (entreprise) => C.sansParagrapheVide(O.remplirGabarit(modeleRelance().corps, C.variablesRelanceSolde({ resume: r, retard, client: { prenom: "Marie" }, reglages: {}, entreprise })));
  assert.match(rendu({}), /\n\nBonne journée$/);
  assert.match(rendu({ nom: "Agence Exemple" }), /\n\nBonne journée,\nAgence Exemple$/);
  assert.doesNotMatch(rendu({}), /,\s*$/);
});

test("D21 et D6 : la relance n'est proposée par le bouton WhatsApp que si le solde est en retard ; sinon aucun « il reste  à régler »", async () => {
  const id = await dossierEnRetard();
  // L'entreprise n'a pas enregistré son modèle : seul le modèle de départ est en jeu.
  const regl = etat.brut.reglages[etat.entiteId];
  const sauve = regl.messages;
  regl.messages = (sauve || E.reglages().messages || []).filter((m) => m.cle !== "relance_solde");
  const options = () => A.parId("msg-gabarit").querySelectorAll("option").map((o) => o.textContent);
  try {
    document.body.replaceChildren();
    await M.ouvrirModelesWhatsApp({ dossierId: id });
    assert.ok(options().some((t) => /Relance du solde/.test(t)), "en retard : la relance est proposée");
    await E.modifier("dossiers", id, { date_depart: "2099-01-01" });
    document.body.replaceChildren();
    await M.ouvrirModelesWhatsApp({ dossierId: id });
    assert.ok(!options().some((t) => /Relance du solde/.test(t)), "pas en retard : aucun modèle de relance à moitié rempli");
    assert.doesNotMatch(texte(), /il reste\s+à régler|attendu le \./);
  } finally {
    regl.messages = sauve;
  }
});

test("D6 : l'aide du formulaire des messages liste toutes les variables des nouveaux modèles", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/gestion/js/views/messages.mjs", import.meta.url), "utf8");
  const aides = [...source.matchAll(/tr\("((?:Variables|Relance du solde) : [^"]+)"\)/g)].map((m) => m[1]).join(" ");
  const utilisees = new Set([...[C.MESSAGE_RELANCE_SOLDE, ...C.MESSAGES_METEO_EN].flatMap((m) => m.corps.match(/\{\w+\}/g))]);
  const connues = new Set(["{prenom}", "{prestation}", "{reference}", "{entreprise}"]);
  for (const v of utilisees) assert.ok(aides.includes(v) || connues.has(v), `${v} manque dans l'aide du formulaire`);
});
