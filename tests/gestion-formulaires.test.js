// MR-14 et MR-15 (audit du 29.11.2026) : validation champ par champ, ordre des erreurs, garde de double envoi, reprise après un échec,
// libellés par modèle métier. Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");

const calc = () => import("../src/gestion/js/formulaires-calc.mjs");
const libelles = () => import("../src/gestion/js/libelles-modele.mjs");

test("client : choisir ou créer ; le message dit quoi faire, selon ce qui est tapé", async () => {
  const { erreurClient, erreurNomClient } = await calc();
  assert.equal(erreurClient({ choisi: "c1" }), "");
  assert.equal(erreurClient({ nouveau: true }), "");
  assert.equal(erreurClient({}), "Choisissez un client, ou créez-en un.");
  assert.equal(erreurClient({ tape: " Jan " }), "Choisissez un client dans la liste, ou créez-en un.");
  assert.equal(erreurNomClient("  "), "Indiquez le nom de famille du client.");
  assert.equal(erreurNomClient("Example"), "");
});

test("téléphone : facultatif, refusé sans indicatif, l'erreur disparaît dès que le numéro devient valide", async () => {
  const { erreurTelephone } = await calc();
  assert.equal(erreurTelephone(""), "");
  assert.match(erreurTelephone("079 123 45 67"), /indicatif/);
  assert.notEqual(erreurTelephone("+41 7"), "");
  assert.equal(erreurTelephone("+41 79 123 45 67"), "");
});

test("nombres : vide accepté, négatif, décimale d'un nombre de personnes et saisie illisible refusés", async () => {
  const { erreurNombre } = await calc();
  assert.equal(erreurNombre("", { entier: true }), "");
  assert.equal(erreurNombre("2", { entier: true }), "");
  assert.equal(erreurNombre("-1", { entier: true }), "Saisissez un nombre entier, 0 ou plus.");
  assert.equal(erreurNombre("1.5", { entier: true }), "Saisissez un nombre entier, 0 ou plus.");
  assert.equal(erreurNombre(0, { min: 1, entier: true }), "Saisissez un nombre entier, 1 ou plus.");
  assert.equal(erreurNombre("12,5"), "", "un prix à décimales est un prix");
  assert.equal(erreurNombre("-3"), "Saisissez un nombre, 0 ou plus.");
  assert.equal(erreurNombre("", { illisible: true }), "Saisissez un nombre.");
  assert.equal(erreurNombre("deux"), "Saisissez un nombre.");
});

test("date et heure à moitié saisies : le message dit de compléter ou de vider", async () => {
  const { erreurNavigateur } = await calc();
  assert.equal(erreurNavigateur({ type: "date", illisible: true }), "Complétez la date, ou videz le champ.");
  assert.equal(erreurNavigateur({ type: "time", illisible: true }), "Complétez l'heure, ou videz le champ.");
  assert.equal(erreurNavigateur({ type: "text", motif: true }), "Saisissez un nombre entier, 0 ou plus.");
  assert.equal(erreurNavigateur({ type: "date" }), "");
});

test("numéro : manquant, déjà pris, refusé par la base tant qu'il n'a pas changé", async () => {
  const { erreurNumero } = await calc();
  const existe = (r) => r === "2026-0001";
  assert.equal(erreurNumero(" ", { manquant: "Indiquez le numéro de facture." }), "Indiquez le numéro de facture.");
  assert.equal(erreurNumero("2026-0001", { existe }), "Ce numéro existe déjà. Modifiez-le.");
  const refus = { valeur: "2026-0002", message: "Ce numéro existe déjà. Modifiez-le." };
  assert.equal(erreurNumero("2026-0002", { existe, refus }), refus.message);
  assert.equal(erreurNumero("2026-0003", { existe, refus }), "");
});

test("services : tous les champs bloquants de tous les services, dans l'ordre", async () => {
  const { erreursServices } = await import("../src/gestion/js/creation-voucher-calc.mjs");
  const r = erreursServices([
    { ligneIds: ["a"], details: {} },
    { ligneIds: ["b"], details: { type_trajet: "retour_depart", duree_h: "trois" } },
    { ligneIds: ["c"], details: {}, siegesRequis: true, personnes: { adultes: 2, enfants: 1 } },
  ]);
  assert.deepEqual(r.map((e) => [e.index, e.ligneIds[0], e.suffixe]), [[1, "b", "programme-trajet"], [1, "b", "duree-h"], [2, "c", "sieges"]]);
});

test("double envoi : tant qu'un envoi court, les suivants sont ignorés ; après un échec, on peut réessayer", async () => {
  const { gardeEnvoi } = await calc();
  const garde = gardeEnvoi();
  let n = 0;
  let finir;
  const premier = garde.lancer(() => new Promise((r) => { n++; finir = r; }));
  assert.equal(garde.occupe, true);
  assert.equal(await garde.lancer(async () => n++), false);
  assert.equal(await garde.lancer(async () => n++), false);
  finir();
  assert.equal(await premier, true);
  assert.equal(n, 1);
  await assert.rejects(garde.lancer(async () => { throw new Error("coupure"); }));
  assert.equal(garde.occupe, false);
  assert.equal(await garde.lancer(async () => n++), true);
  assert.equal(n, 2);
});

test("échec d'enregistrement : une coupure de réseau se dit en clair, le reste garde son message", async () => {
  const { messageEchec, estDoublon } = await calc();
  for (const m of ["Failed to fetch", "TypeError: Load failed", "NetworkError when attempting to fetch resource."]) assert.match(messageEchec(new Error(m)), /rien de ce que vous avez saisi n'est perdu/, m);
  assert.equal(messageEchec(new Error("droit refusé")), "Enregistrement impossible : droit refusé");
  assert.equal(messageEchec(new Error('new row violates row-level security policy for table "dossiers"')), "Votre rôle ne permet pas cet enregistrement.");
  assert.equal(messageEchec(Object.assign(new Error("refus"), { code: "42501" })), "Votre rôle ne permet pas cet enregistrement.");
  for (const m of ['new row for relation "clients" violates check constraint "x"', "PGRST116", 'column "x" does not exist']) assert.equal(messageEchec(new Error(m)), "Enregistrement refusé. Réessayez, et signalez-le si cela continue.", m);
  assert.equal(estDoublon(new Error('duplicate key value violates unique constraint "dossiers_ref"')), true);
  assert.equal(estDoublon(new Error("Failed to fetch")), false);
});

test("reprise : le client et le dossier déjà écrits par l'essai raté sont réutilisés, jamais ceux d'avant", async () => {
  const { aReprendre } = await calc();
  const avant = { clients: new Set(["ancien"]), dossiers: new Set(["d-ancien"]) };
  const nouveau = { prenom: "Ada ", nom: "Example", telephone: "+41 79 123 45 67" };
  const homonyme = { id: "ancien", prenom: "Ada", nom: "Example", telephone: "+41791234567" };
  // Rien d'écrit : rien à reprendre, même avec un homonyme ancien.
  assert.deepEqual(aReprendre({ avant, clients: [homonyme], nouveau, ref: "F-2" }), { clientId: "", dossier: null });
  // Le client seul a été écrit : il est réutilisé.
  const cree = { ...homonyme, id: "neuf" };
  assert.deepEqual(aReprendre({ avant, clients: [homonyme, cree], nouveau, ref: "F-2" }), { clientId: "neuf", dossier: null });
  // Le dossier aussi : on l'ouvre au lieu d'en créer un second.
  const dossier = { id: "d-neuf", ref: "F-2", client_id: "neuf" };
  assert.equal(aReprendre({ avant, clients: [cree], dossiers: [dossier], nouveau, ref: "F-2" }).dossier, dossier);
  // Un dossier au même numéro pour un autre client n'est pas le nôtre ; un dossier d'avant non plus.
  assert.equal(aReprendre({ avant, clients: [cree], dossiers: [{ ...dossier, client_id: "x" }], nouveau, ref: "F-2" }).dossier, null);
  assert.equal(aReprendre({ avant, dossiers: [{ id: "d-ancien", ref: "F-2", client_id: "c1" }], clientChoisi: "c1", ref: "F-2" }).dossier, null);
});

test("numéro refusé : seul un doublon de numéro renvoie au numéro, et le client déjà écrit est repris avant le second envoi", async () => {
  const { estDoublonNumero, aReprendre } = await calc();
  assert.equal(estDoublonNumero(new Error('duplicate key value violates unique constraint "dossiers_entite_id_ref_key"')), true);
  assert.equal(estDoublonNumero(Object.assign(new Error("refus"), { code: "23505" })), true);
  assert.equal(estDoublonNumero(new Error('duplicate key value violates unique constraint "clients_telephone_key"')), false);
  const avant = { clients: new Set(), dossiers: new Set() };
  const nouveau = { prenom: "Ada", nom: "Example", telephone: "" };
  const clients = [{ id: "neuf", prenom: "Ada", nom: "Example", telephone: "" }];
  // Après le refus, le choix passe au client écrit : le second envoi n'a plus de client à créer.
  assert.equal(aReprendre({ avant, clients, nouveau, ref: "F-1" }).clientId, "neuf");
  const vue = require("node:fs").readFileSync("src/gestion/js/views/nouveau-excursions.mjs", "utf8");
  assert.ok(vue.indexOf("if (reprendre()) return;\n    if (estDoublonNumero(err))") > 0, "la reprise passe avant le message sur le numéro");
});

test("reprise : une relecture ignorée est redemandée ; sans vraie relecture, on ne crée rien", async () => {
  const { relireVraiment } = await calc();
  const sans = { attendre: async () => {} };
  let reponses = ["ignore", "ignore", "propre"];
  assert.equal(await relireVraiment(async () => reponses.shift(), sans), true);
  let n = 0;
  assert.equal(await relireVraiment(async () => (n++, "ignore"), { ...sans, essais: 4 }), false);
  assert.equal(n, 4);
  assert.equal(await relireVraiment(async () => { throw new Error("Failed to fetch"); }, sans), false);
});

test("sans réponse : au bout du délai on le sait, et la même promesse peut être attendue de nouveau", async () => {
  const { avecDelai } = await calc();
  let echoir, finir;
  const promesse = new Promise((r) => (finir = r));
  const horloge = { planifier: (f) => ((echoir = f), 1), deplanifier: () => {} };
  const premier = avecDelai(promesse, 10000, horloge);
  echoir();
  assert.deepEqual(await premier, { fini: false });
  const second = avecDelai(promesse, 10000, horloge);
  finir("dossier");
  assert.deepEqual(await second, { fini: true, valeur: "dossier" });
  await assert.rejects(avecDelai(Promise.reject(new Error("coupure")), 10, horloge), /coupure/);
});

test("un seul état « en cours » : celui du lot de style, lancé par boutonEnCours, sans indicateur propre sur le bouton", () => {
  const fs = require("node:fs");
  const lire = (f) => fs.readFileSync(`src/gestion/${f}`, "utf8");
  const js = lire("js/erreurs-formulaire.mjs");
  assert.match(js, /import \{ enCours \} from "\.\/mouvement\.mjs"/);
  assert.match(js, /enCours\(bouton, new Promise/);
  assert.doesNotMatch(js, /classList\.(add|remove)\("(en-cours|envoi-en-attente)"\)|bouton\.disabled/);
  // Aucune pastille dessinée par la feuille du lot sur un bouton : la commune (app.css) suffit.
  assert.doesNotMatch(lire("css/formulaires-taches.css"), /button[^{,]*::(before|after)|@keyframes formulaire-/);
  assert.doesNotMatch(lire("css/formulaires-taches.css"), /var\(--(duree|duree-court|cycle-attente|courbe-attente), /);
  assert.equal(lire("js/views/nouveau-excursions.mjs").match(/"data-sans-attente": ""/g).length, 1);
  assert.equal(lire("js/views/taches.mjs").match(/"data-sans-attente": ""/g).length, 2);
});

// Une base avec sa clé primaire, dont la réponse peut se perdre après l'écriture.
function base() {
  const lignes = new Map();
  let perdre = 0, hors = false;
  return {
    lignes,
    perdreLaReponse: () => perdre++,
    couper: (v) => (hors = v),
    async inserer(l) {
      if (hors) throw new Error("Failed to fetch");
      if (lignes.has(l.id)) throw Object.assign(new Error('duplicate key value violates unique constraint "clients_pkey"'), { code: "23505" });
      lignes.set(l.id, l);
      if (perdre) { perdre--; throw new Error("Failed to fetch"); }
    },
  };
}

test("R386-01 et R386-03, côté base : réponse perdue, hors ligne et double envoi n'écrivent qu'une ligne", async () => {
  const { ecrireUneFois, estDoublonCle } = await calc();
  const b = base();
  const envoyer = () => ecrireUneFois({ inserer: () => b.inserer({ id: "u-1" }) });
  b.couper(true);
  await assert.rejects(envoyer(), /Failed to fetch/);
  assert.equal(b.lignes.size, 0);
  b.couper(false);
  b.perdreLaReponse();
  await assert.rejects(envoyer(), /Failed to fetch/);
  // La page ne sait pas que c'est écrit : le nouvel essai est refusé par la clé, donc réussi.
  assert.equal(await envoyer(), "deja");
  const deux = await Promise.all([envoyer(), envoyer()]);
  assert.deepEqual(deux, ["deja", "deja"]);
  assert.equal(b.lignes.size, 1);
  assert.equal(await ecrireUneFois({ existe: async () => true, inserer: () => assert.fail("rien à écrire") }), "deja");
  assert.equal(estDoublonCle(new Error('duplicate key value violates unique constraint "dossiers_entite_id_ref_key"')), false);
});

test("sortie d'écran et rechargement : l'envoi non confirmé garde son identifiant pour la même personne", async () => {
  const { envoiGarde, identifiantPour } = await calc();
  const m = new Map();
  const stockage = () => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) });
  const personne = ["Ada", "Example", ""];
  envoiGarde(stockage, "c").garder({ id: "u-1", personne: JSON.stringify(personne) });
  // Un autre écran, ou la page rechargée.
  const relu = envoiGarde(stockage, "c").lire();
  assert.equal(identifiantPour(relu, personne, () => "neuf"), "u-1");
  assert.equal(identifiantPour(relu, ["Bo", "Example", ""], () => "neuf"), "neuf");
  envoiGarde(stockage, "c").oublier();
  assert.equal(identifiantPour(envoiGarde(stockage, "c").lire(), personne, () => "neuf"), "neuf");
  assert.deepEqual(envoiGarde(() => { throw new Error("refusé"); }, "c").lire(), null);
});

test("R386-21 : l'exemple d'hôtel passe par exemple(cle), propre à chaque organisation", async () => {
  const vue = require("node:fs").readFileSync("src/gestion/js/views/nouveau-excursions.mjs", "utf8");
  assert.match(vue, /id: "hotel", autocapitalize: "words", placeholder: exemple\("hotel"\)/);
  const { exempleDe } = await import("../src/gestion/js/exemples.mjs");
  assert.equal(exempleDe("hotel", "00000000-0000-4000-8000-000000000001"), "Hotel Sunset, Beach Road");
});

test("défilement : sous l'en-tête collant ; à la souris seulement si le champ est hors de vue, au toucher toujours en haut", async () => {
  const { cibleDefilement } = await calc();
  assert.equal(cibleDefilement({ haut: 200, bas: 270, y: 500, enTete: 56, hauteur: 844 }), null);
  assert.equal(cibleDefilement({ haut: 200, bas: 270, y: 500, enTete: 56, hauteur: 844, tactile: true }), 500 + 200 - 56 - 16);
  assert.equal(cibleDefilement({ haut: 20, bas: 90, y: 500, enTete: 56, hauteur: 844 }), 448);
  assert.equal(cibleDefilement({ haut: 800, bas: 870, y: 0, enTete: 56, piedFixe: 64, hauteur: 844 }), 728);
  assert.equal(cibleDefilement({ haut: 10, bas: 80, y: 0, enTete: 56, hauteur: 400 }), null, "déjà tout en haut : rien à faire");
});

test("attente : le libellé montré reste 400 ms au moins ; non montré, aucune attente", async () => {
  const { attenteRestante, ATTENTE } = await calc();
  assert.deepEqual(ATTENTE, { apres: 200, minimum: 400, long: 10000 });
  assert.equal(attenteRestante(null, 1000), 0);
  assert.equal(attenteRestante(1000, 1100), 300);
  assert.equal(attenteRestante(1000, 2000), 0);
});

test("libellés par modèle métier : ils suivent la façon de travailler des modèles, jamais une entreprise", async () => {
  const { libellesDossier, LIBELLES_DOSSIER } = await libelles();
  const { departModele } = await import("../src/gestion/js/modeles-metier.mjs");
  const excursions = libellesDossier(departModele("tour_agency", { nom: "Agence Bleue" }).reglages);
  const transferts = libellesDossier(departModele("transfers", { nom: "Agence Bleue" }).reglages);
  assert.notEqual(excursions, transferts);
  assert.deepEqual(Object.keys(excursions), Object.keys(transferts), "les mêmes clés dans chaque modèle");
  assert.equal(excursions.serviceManquant, "Ajoutez au moins un service.");
  assert.equal(transferts.serviceManquant, "Ajoutez au moins une course.");
  assert.equal(transferts.services, "Courses");
  assert.equal(transferts.hotel, "Hôtel ou adresse");
  // Aucun mot d'un modèle dans l'autre.
  for (const [k, v] of Object.entries(transferts)) if (typeof v === "string") assert.doesNotMatch(v, /facture|voucher|excursion/i, k);
  for (const [k, v] of Object.entries(excursions)) if (typeof v === "string") assert.doesNotMatch(v, /Booking confirmation|chauffeur|course/i, k);
  for (const mots of Object.values(LIBELLES_DOSSIER)) for (const v of Object.values(mots)) assert.doesNotMatch(String(v), /Lanta|Klong|Saladan|Krabi|Phuket|Zwald|Secret|\bTHB\b/);
});

test("libellés : chaque mot d'écran a son anglais, « Last name » pour le nom de famille, « Due date » pour l'échéance", async () => {
  const { EN } = await import("../src/gestion/js/i18n-en.mjs");
  const { LIBELLES_DOSSIER } = await libelles();
  for (const mots of Object.values(LIBELLES_DOSSIER)) for (const v of Object.values(mots)) if (typeof v === "string") assert.ok(EN[v], v);
  assert.equal(EN["Nom de famille"], "Last name");
  assert.equal(EN["Indiquez le nom de famille du client."], "Enter the client's last name.");
  assert.equal(EN["Pour le"], "Due date");
  assert.equal(EN["Pour le {date}"], "Due {date}");
});

// R386-15 : les deux textes de réservations vides ne parlent plus des « lignes de partenaires du devis » chez une agence qui n'a pas de devis.
test("réservations vides : le texte suit le modèle métier (transferts, excursions, devis)", async () => {
  const { reservationsVides } = await libelles();
  const { departModele } = await import("../src/gestion/js/modeles-metier.mjs");
  const { EN } = await import("../src/gestion/js/i18n-en.mjs");
  const de = (modele) => reservationsVides(departModele(modele, { nom: "Agence Bleue" }).reglages);
  const taxi = de("transfers");
  const exc = de("tour_agency");
  for (const t of [taxi, exc]) for (const cle of [t.fiche, t.liste]) {
    assert.ok(cle in EN, `traduction manquante : ${cle}`);
    assert.doesNotMatch(cle + EN[cle], /devis|quote|partner lines/i);
  }
  assert.match(taxi.liste, /course/);
  assert.match(exc.liste, /Ajouter un service/);
  assert.notEqual(taxi.fiche, exc.fiche);
  assert.ok(!Object.values(EN).some((v) => /on site or pending/i.test(v)), "« To pay on site or pending » n'existe plus");
});
