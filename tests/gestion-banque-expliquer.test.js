// Banque, « Expliquer autrement » (défauts vus en production le 02.12.2026). Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const FICHES = () => import("../src/gestion/js/banque-fiches.mjs");
const VUE = fs.readFileSync(require.resolve("../src/gestion/js/views/banque.mjs"), "utf8");
const LOCAL = () => import("../src/gestion/js/banque-local.mjs");

// Deux entreprises d'une organisation (le compte est sous la première, les commissions sous la seconde) et une autre organisation.
const brut = {
  entites: [{ id: "e-agence", organisation_id: "o-1" }, { id: "e-excursions", organisation_id: "o-1" }, { id: "e-autre", organisation_id: "o-2" }],
  partenaires: [{ id: "p-bateaux", nom: "Bateaux Exemple" }, { id: "p-taxi", nom: "Taxi Exemple" }],
  clients: [{ id: "c-1", prenom: "Anne", nom: "Exemple" }, { id: "c-2", prenom: "Paul", nom: "Essai" }],
  dossiers: [{ id: "d-1", ref: "EX-101", client_id: "c-1" }, { id: "d-2", ref: "EX-102", client_id: "c-2" }, { id: "d-3", ref: "AUTRE-1", client_id: null }],
  reservations: [
    { id: "r-1", entite_id: "e-excursions", dossier_id: "d-1", partenaire_id: "p-bateaux", libelle: "Tour des îles", date_service: "2026-11-14", statut: "confirme" },
    { id: "r-2", entite_id: "e-excursions", dossier_id: "d-2", partenaire_id: "p-bateaux", libelle: "Plongée", date_service: "2026-11-20", statut: "confirme" },
    { id: "r-3", entite_id: "e-agence", dossier_id: "d-2", partenaire_id: "p-taxi", libelle: "Transfert", date_service: "2026-11-02", statut: "annule" },
    { id: "r-4", entite_id: "e-autre", dossier_id: "d-3", partenaire_id: "p-bateaux", libelle: "Tour", date_service: "2026-11-14", statut: "confirme" },
  ],
  reservations_nets: [
    { id: "n-1", entite_id: "e-excursions", reservation_id: "r-1", commission_prevue: 200, commission_recue: null, net_prevu: 1800 },
    { id: "n-2", entite_id: "e-excursions", reservation_id: "r-2", commission_prevue: 350, commission_recue: 200, net_prevu: 900, net_paye: 900 },
    { id: "n-3", entite_id: "e-agence", reservation_id: "r-3", commission_prevue: 200 },
    { id: "n-4", entite_id: "e-autre", reservation_id: "r-4", commission_prevue: 200 },
  ],
};

test("les commissions viennent de toute l'organisation, jamais d'une autre, ni d'un service annulé", async () => {
  const { fichesCandidates, entitesOrganisation } = await FICHES();
  const entites = entitesOrganisation(brut, "o-1");
  const l = fichesCandidates(brut, { cible: "commission", entites, montant: 200, date: "2026-11-15" });
  assert.deepEqual(l.map((f) => f.id), ["n-1", "n-2"]);
  // Le montant que la base compte : le reçu s'il est noté, sinon le prévu (banque_valider_ligne).
  assert.equal(l[1].attendu, 200);
  assert.equal(l[0].partenaire, "Bateaux Exemple");
  assert.equal(l[0].ref, "EX-101");
  assert.equal(l[0].client, "Anne Exemple");
});

test("recherche par partenaire, dossier, client ou montant ; reste après les parts déjà validées", async () => {
  const { fichesCandidates, entitesOrganisation } = await FICHES();
  const entites = entitesOrganisation(brut, "o-1");
  assert.deepEqual(fichesCandidates(brut, { cible: "commission", entites, montant: 25, recherche: "ex-102" }).map((f) => f.id), ["n-2"]);
  assert.deepEqual(fichesCandidates(brut, { cible: "commission", entites, montant: 25, recherche: "paul" }).map((f) => f.id), ["n-2"]);
  assert.deepEqual(fichesCandidates(brut, { cible: "commission", entites, montant: 25, recherche: "plongee" }).map((f) => f.id), ["n-2"]);
  const deja = new Map([["commission:n-1", 20000]]);
  const [f] = fichesCandidates(brut, { cible: "commission", entites, montant: 200, recherche: "EX-101", deja });
  assert.equal(f.reste, 0);
  assert.equal(f.deja, 200);
  // Les nets payés aux partenaires : le payé s'il est noté, sinon le prévu.
  const nets = fichesCandidates(brut, { cible: "net", entites, montant: 900, date: "2026-11-20" });
  assert.equal(nets[0].id, "n-2");
  assert.equal(nets[0].attendu, 900);
});

test("paiements de clients : le montant exact puis la date la plus proche", async () => {
  const { paiementsCandidats } = await FICHES();
  const p = [
    { id: "x-1", entite_id: "e-excursions", dossier_id: "d-1", date: "2026-10-01", montant: 4500 },
    { id: "x-2", entite_id: "e-excursions", dossier_id: "d-2", date: "2026-11-02", montant: 4500 },
    { id: "x-3", entite_id: "e-agence", dossier_id: "d-2", date: "2026-11-03", montant: 4400 },
    { id: "x-4", entite_id: "e-agence", dossier_id: "d-2", date: "2026-11-03", montant: -200 },
  ];
  assert.deepEqual(paiementsCandidats(brut, p, { montant: 4500, date: "2026-11-03" }).map((x) => x.id), ["x-2", "x-1", "x-3"]);
  assert.deepEqual(paiementsCandidats(brut, p, { montant: 4500, date: "2026-11-03", recherche: "anne" }).map((x) => x.id), ["x-1"]);
  // Relecture : un paiement déjà rapproché ce mois passe après les autres et porte son reste.
  const l = paiementsCandidats(brut, p, { montant: 4500, date: "2026-11-03", deja: new Map([["paiement:x-2", 450000]]) });
  assert.equal(l[0].id, "x-1");
  assert.equal(l.find((x) => x.id === "x-2").reste, 0);
});

test("relecture : le montant pèse plus qu'un écart de quelques jours", async () => {
  const { fichesCandidates, entitesOrganisation } = await FICHES();
  const b = JSON.parse(JSON.stringify(brut));
  b.reservations_nets[0].commission_prevue = 190; // r-1, le 14.11
  b.reservations.push({ id: "r-5", entite_id: "e-excursions", dossier_id: "d-1", partenaire_id: "p-taxi", libelle: "Taxi", date_service: "2026-11-21", statut: "confirme" });
  b.reservations_nets.push({ id: "n-5", entite_id: "e-excursions", reservation_id: "r-5", commission_prevue: 20 });
  const l = fichesCandidates(b, { cible: "commission", entites: entitesOrganisation(b, "o-1"), montant: 200, date: "2026-11-22" });
  const ids = l.map((f) => f.id);
  assert.ok(ids.indexOf("n-1") < ids.indexOf("n-5"), ids.join());
});

test("numéro de compte : jamais en clair, quatre derniers chiffres seulement", async () => {
  const { masquerNumeros } = await FICHES();
  assert.equal(masquerNumeros("TR fr 014-7000011111 FOO"), "TR fr …1111 FOO");
  assert.equal(masquerNumeros("TR to 123-4-56789-0 Exemple"), "TR to …7890 Exemple");
  assert.equal(masquerNumeros("TR to 7000022222 BATEAUX 20261106005000000001"), "TR to …2222 BATEAUX …0001");
  // Montants, heures et dates restent.
  assert.equal(masquerNumeros("1 600.00 le 14/11/2026 à 16:31"), "1 600.00 le 14/11/2026 à 16:31");
  // Relecture : un espace sépare deux nombres, jamais une fin de compte fausse ni un montant masqué.
  assert.equal(masquerNumeros("TR fr 014-7000011111 25"), "TR fr …1111 25");
  assert.equal(masquerNumeros("12 345 678"), "12 345 678");
  // Relecture indépendante : même masque que le prompt de l'IA (carte, IBAN, chèque), dates intactes.
  assert.equal(masquerNumeros("CARTE 4111 1111 1111 1234"), "CARTE …1234");
  assert.equal(masquerNumeros("CH93 0076 2011 6238 5295 7"), "…2957");
  assert.equal(masquerNumeros("CHQ 4567890"), "CHQ …90");
  assert.equal(masquerNumeros("du 02-12-2026 et du 2026-12-02"), "du 02-12-2026 et du 2026-12-02");
  // La ligne sans contrepartie lue et les questions de l'IA passent aussi par le masque.
  assert.match(VUE, /\|\| masquerNumeros\(m\.description\);/);
  assert.match(VUE, /: masquerNumeros\(m\.description\)\)\)\)\)\),/);
  // La fenêtre « Expliquer » et la liste passent par le masque.
  // Le panneau du mouvement (refonte) passe le libellé du relevé par le masque ; aucun libellé brut ne s'affiche.
  assert.match(VUE, /`\$\{m\.code\} · \$\{masquerNumeros\(m\.description\)\}`/);
  assert.doesNotMatch(VUE, /, m\.description\)/);
});

test("refus de la base : jamais d'erreur SQL brute", async () => {
  const { refusLisible } = await FICHES();
  const brute = 'new row for relation "banque_rapprochements" violates check constraint "banque_rapprochements_check"';
  assert.equal(refusLisible(brute), "Cette sorte d'explication demande de choisir la fiche qu'elle règle.");
  assert.doesNotMatch(refusLisible('insert or update on table "x" violates foreign key constraint "y"'), /violates|constraint/);
  assert.doesNotMatch(refusLisible("permission denied for table banque_comptes"), /permission denied/);
  // Les refus écrits pour l'écran passent tels quels (traduits ensuite par tr).
  assert.equal(refusLisible("Cette fiche est déjà rapprochée pour tout son montant"), "Cette fiche est déjà rapprochée pour tout son montant");
});

test("relecture indépendante : un dossier annulé ne propose plus sa commission ; Entrée dans la recherche n'envoie rien", async () => {
  const { fichesCandidates, entitesOrganisation } = await FICHES();
  const b = JSON.parse(JSON.stringify(brut));
  b.dossiers[0].annule = true;
  assert.deepEqual(fichesCandidates(b, { cible: "commission", entites: entitesOrganisation(b, "o-1"), montant: 200 }).map((f) => f.id), ["n-2"]);
  assert.match(VUE, /recherche\.onkeydown = \(e\) => \{/);
  assert.match(VUE, /await Promise\.all\(parts\.map\(\(p\) => p\.finir\(\)\)\)/);
  // Une fiche épuisée ne s'enregistre pas ; seule une commission se choisit encore, pour la corriger (cas des 25 THB).
  assert.match(VUE, /const epuisee = \(f\) => f\.deja > 0 && f\.reste === 0;/);
  assert.match(VUE, /if \(parts\.some\(\(p\) => p\.epuisee\(\)\)\) return toast\(/);
});

test("l'écran exige la fiche d'une commission, d'un net ou d'un paiement avant l'envoi", () => {
  // Seul un remboursement peut se passer de fiche (migration 216), avec un libellé.
  assert.match(VUE, /const libre = \(p\) => NATURES\[p\.type\.value\]\.cible\.startsWith\("rembourse_"\);/);
  assert.match(VUE, /const sansFiche = parts\.find\(\(p\) => NATURES\[p\.type\.value\]\.fiche && !p\.fiche && !\(libre\(p\) && p\.libelle\.value\.trim\(\)\)\)/);
  assert.match(VUE, /cible_id: n\.fiche \? p\.fiche : null/);
  // Plus de liste de paiements lue dans la seule entreprise active.
  assert.doesNotMatch(VUE, /etat\.db && etat\.db\.paiements/);
});

test("démo : la commission sans fiche est refusée comme en base, une commission ne s'explique pas au-delà de son montant", async () => {
  const { methodesBanque } = await LOCAL();
  const data = {
    organisations: [{ id: "o-1", options: ["banque"] }],
    entites: [{ id: "e-agence", organisation_id: "o-1" }, { id: "e-excursions", organisation_id: "o-1" }],
    banque_comptes: [{ id: "k-1", entite_id: "e-agence", organisation_id: "o-1", devise: "THB", actif: true }],
    banque_imports: [{ id: "i-1", statut: "garde" }],
    banque_mouvements: [
      { id: "m-1", import_id: "i-1", compte_id: "k-1", organisation_id: "o-1", entite_id: "e-agence", montant: 200, statut: "a_expliquer", contrepartie: {} },
      { id: "m-2", import_id: "i-1", compte_id: "k-1", organisation_id: "o-1", entite_id: "e-agence", montant: 200, statut: "a_expliquer", contrepartie: {} },
    ],
    banque_rapprochements: [], banque_questions: [], banque_categories: [], banque_depenses: [], banque_contreparties: [],
    reservations_nets: [{ id: "n-1", entite_id: "e-excursions", reservation_id: "r-1", commission_prevue: 200 }],
  };
  const b = methodesBanque({ data: () => data, sauve: () => {}, uid: (() => { let i = 0; return () => `u-${++i}`; })(), droit: () => true, optionPrise: () => true, utilisateur: () => ({ user_id: "moi" }) });
  const rpc = (nom, args) => b.banqueRpc(nom, args);
  await assert.rejects(rpc("banque_classer", { p_mouvement: "m-1", p_parts: [{ cible: "commission", montant: 200 }] }), /banque_rapprochements_check/);
  await rpc("banque_classer", { p_mouvement: "m-1", p_parts: [{ cible: "commission", cible_id: "n-1", montant: 200 }] });
  assert.equal(data.banque_mouvements[0].statut, "rapproche");
  assert.equal(data.banque_rapprochements[0].cible_entite_id, "e-excursions");
  // Cas réel du 02.12 : le second virement de 200 sur une commission de 200 est refusé.
  await assert.rejects(rpc("banque_classer", { p_mouvement: "m-2", p_parts: [{ cible: "commission", cible_id: "n-1", montant: 200 }] }), /déjà rapprochée/);
});

test("devises (défaut du 02.12.2026) : une fiche d'une autre devise que le compte n'est proposée que sur demande, jamais choisissable", async () => {
  const { paiementsCandidats, fichesCandidates, entitesOrganisation } = await FICHES();
  const deviseDe = (id) => ({ "e-agence": "CHF", "e-excursions": "THB" })[id] || "";
  const p = [
    { id: "chf", entite_id: "e-agence", dossier_id: "d-2", date: "2026-10-29", montant: 200, origine_montant: 7500, origine_devise: "THB" },
    { id: "thb", entite_id: "e-excursions", dossier_id: "d-1", date: "2026-11-02", montant: 200 },
  ];
  assert.deepEqual(paiementsCandidats(brut, p, { montant: 200, date: "2026-11-03", devise: "THB", deviseDe }).map((x) => x.id), ["thb"]);
  const tous = paiementsCandidats(brut, p, { montant: 200, date: "2026-11-03", devise: "THB", deviseDe, autresDevises: true });
  assert.deepEqual(tous.map((x) => [x.id, x.devise, x.autreDevise]), [["thb", "THB", false], ["chf", "CHF", true]]);
  assert.deepEqual(tous[1].origine, { montant: 7500, devise: "THB" });
  const b = JSON.parse(JSON.stringify(brut));
  b.reservations[2].statut = "confirme"; // r-3 sous e-agence (CHF)
  const l = fichesCandidates(b, { cible: "commission", entites: entitesOrganisation(b, "o-1"), montant: 200, devise: "THB", deviseDe });
  assert.ok(!l.some((f) => f.id === "n-3"), "commission en CHF cachée sur un compte THB");
  assert.ok(fichesCandidates(b, { cible: "commission", entites: entitesOrganisation(b, "o-1"), montant: 200, devise: "THB", deviseDe, autresDevises: true }).find((f) => f.id === "n-3").autreDevise);
  assert.match(VUE, /disabled: \(epuisee\(f\) && !\([^\n]*peutCorriger\(f\.entite_id\)\)\) \|\| f\.autreDevise/);
  assert.match(VUE, /formatMontant\(f\.montant, f\.devise \|\| devise\(\)\)/);
});

test("singulier sans nombre : plus de « 1 Ask the AI… »", () => {
  assert.match(VUE, /unOuPlusieurs\(pourIa, N_\("Demander à l'IA pour le mouvement restant"\)/);
  assert.doesNotMatch(VUE, /pluriel\([^,]+, N_\("(Demander à l'IA pour le mouvement restant|J'ai lu l'alerte, importer quand même)"\)/);
});

test("relecture de la PR 429 : une proposition dont la fiche est dans une autre devise ne se valide ni seule ni en lot ; devise inconnue = autre devise", async () => {
  assert.match(VUE, /const coche = agit && !epuise && !autreDev \?/);
  assert.match(VUE, /epuise \|\| autreDev \? null :/);
  assert.match(VUE, /lotsSurs\(new Map\(\[\.\.\.sansAutreDevise\(parMvt\)\]/);
  assert.match(VUE, /lotsIaAffiches\(sansAutreDevise\(parMvt\)/);
  const { paiementsCandidats } = await FICHES();
  const p = [{ id: "x", entite_id: "e-inconnue", dossier_id: "d-1", date: "2026-11-02", montant: 200 }];
  assert.deepEqual(paiementsCandidats(brut, p, { montant: 200, devise: "THB", deviseDe: () => "" }), []);
  assert.equal(paiementsCandidats(brut, p, { montant: 200, devise: "", deviseDe: () => "" }).length, 1);
});
