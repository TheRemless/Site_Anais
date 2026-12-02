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
  assert.deepEqual(l.map((f) => f.id).sort(), ["n-1", "n-2"]);
  // Jusqu'où la base laisse rapprocher (migration 217) : commission 350 dont 200 notés reçus, pas soldée → 350.
  assert.equal(l.find((f) => f.id === "n-2").attendu, 350);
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
  assert.match(refusLisible("deadlock detected"), /au même instant/);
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
  // Les quatre chemins (panneau, case de la ligne, clavier, lots) passent par le même contrôle : blocage(p).
  assert.match(VUE, /autreDevise: propositionAutreDevise/);
  assert.match(VUE, /const coche = agit && !bloque \?/);
  assert.match(VUE, /bloque \? null : h\("button", \{ type: "button", class: "principal"/);
  assert.match(VUE, /const choisissable = agit && p && m\.statut === "propose" && !bloque;/);
  assert.match(VUE, /if \(!p \|\| blocage\(p\)\) return;/);
  assert.match(VUE, /lotsSurs\(new Map\(\[\.\.\.utiles\(parMvt\)\]/);
  assert.match(VUE, /lotsIaAffiches\(utiles\(parMvt\)/);
  const { paiementsCandidats } = await FICHES();
  const p = [{ id: "x", entite_id: "e-inconnue", dossier_id: "d-1", date: "2026-11-02", montant: 200 }];
  assert.deepEqual(paiementsCandidats(brut, p, { montant: 200, devise: "THB", deviseDe: () => "" }), []);
  assert.equal(paiementsCandidats(brut, p, { montant: 200, devise: "", deviseDe: () => "" }).length, 1);
});

test("plafond d'une fiche, comme la base (migration 217) : RB-01, versement partiel", async () => {
  const { attenduFiche } = await FICHES();
  assert.equal(attenduFiche("net", { net_prevu: 600, net_paye: 250, paye_le: "2026-11-12" }), 600);
  assert.equal(attenduFiche("net", { net_prevu: 600, net_paye: 700 }), 700);
  assert.equal(attenduFiche("net", { net_prevu: null, net_paye: 300 }), 300);
  assert.equal(attenduFiche("net", { net_prevu: "600.00", net_paye: null }), 600);
  assert.equal(attenduFiche("net", {}), null);
  assert.equal(attenduFiche("commission", { commission_prevue: 225, commission_recue: 100 }), 225);
  assert.equal(attenduFiche("commission", { commission_prevue: 225, commission_recue: 200, commission_recue_le: "2026-11-12" }), 200);
  // La sortie du solde (350) trouve sa fiche, et la part se préremplit avec le reste.
  const { fichesCandidates } = await FICHES();
  const b = { reservations: [{ id: "r", entite_id: "e", date_service: "2026-11-10", statut: "confirme" }], reservations_nets: [{ id: "n", entite_id: "e", reservation_id: "r", net_prevu: 600, net_paye: 250 }] };
  const [f] = fichesCandidates(b, { cible: "net", entites: new Set(["e"]), montant: 350, date: "2026-11-20", deja: new Map([["net:n", 25000]]) });
  assert.deepEqual([f.attendu, f.reste], [600, 350]);
  // Le solde de 200 rapproché avant le versement noté de 400 : la sortie de 400 désigne la fiche.
  b.reservations_nets[0].net_paye = 400;
  const [g] = fichesCandidates(b, { cible: "net", entites: new Set(["e"]), montant: 400, date: "2026-11-20", deja: new Map([["net:n", 20000]]) });
  assert.equal(g.exact, true);
});

test("devise d'un paiement : celle de son dossier, sinon celle de l'entreprise", async () => {
  const { paiementsCandidats } = await FICHES();
  const b = { dossiers: [{ id: "d-thb", devise: "THB" }, { id: "d-sans" }], clients: [] };
  const p = [{ id: "a", entite_id: "e-chf", dossier_id: "d-thb", date: "2026-11-02", montant: 900 }, { id: "b", entite_id: "e-chf", dossier_id: "d-sans", date: "2026-11-02", montant: 900 }];
  assert.deepEqual(paiementsCandidats(b, p, { montant: 900, date: "2026-11-02", devise: "THB", deviseDe: () => "CHF" }).map((x) => x.id), ["a"]);
});

test("les règles et l'IA ne proposent que des fiches dans la devise du compte, jusqu'au bon plafond", async () => {
  const { preparerCandidats } = await import("../supabase/functions/banque/rapprocher.js");
  const n = (id, devise, x) => ({ id, devise, ...x });
  const c = preparerCandidats({
    devise: "THB", deja: new Map([["net:n1", 25000]]),
    paiements: [n("p1", "CHF", { montant: 200 }), n("p2", "thb", { montant: 200 }), n("p3", "", { montant: 200 })],
    nets: [n("n1", "THB", { net_prevu: 600, net_paye: 250 }), n("n2", "CHF", { net_prevu: 600 })],
    commissions: [n("c1", "THB", { commission_prevue: 225, commission_recue: 100 }), n("c2", "THB", { commission_prevue: 225, commission_recue: 200, commission_recue_le: "2026-11-12" })],
  });
  // Sans devise réglée : pas proposée, l'écran ne la laisserait pas valider.
  assert.deepEqual(c.P.map((x) => x.id), ["p2"]);
  assert.deepEqual(c.N.map((x) => [x.id, x.montantC, x.libreC]), [["n1", 60000, 35000]]);
  assert.deepEqual(c.C.map((x) => [x.id, x.montantC]), [["c1", 22500], ["c2", 20000]]);
});

test("relecture de la 217 : un versement partiel se reconnaît par son montant noté ou par le solde, jamais par le prévu entier", async () => {
  const { preparerCandidats, reglesDuCode, montantsReconnus } = await import("../supabase/functions/banque/rapprocher.js");
  assert.deepEqual(montantsReconnus(25000, 60000, 60000), [25000, 35000]);
  assert.deepEqual(montantsReconnus(25000, 60000, 35000), [35000]); // 250 déjà rapprochés
  assert.deepEqual(montantsReconnus(40000, 60000, 35000), [15000, 20000]); // 400 notés, 250 rapprochés : 150 encore, ou le solde de 200
  assert.deepEqual(montantsReconnus(55000, 60000, 35000), [30000, 5000]); // payé 550 en 250 puis 300
  assert.deepEqual(montantsReconnus(25000, 60000, 25000), [25000]); // le solde de 350 rapproché d'abord : restent les 250
  assert.deepEqual(montantsReconnus(30000, 60000, 60000), [30000, 30000]); // moitié notée : les deux montants restent dits à l'IA
  assert.deepEqual(montantsReconnus(0, 60000, 60000), [60000]);
  assert.deepEqual(montantsReconnus(20000, 22500, 20000, true), [20000]); // commission soldée
  const jouer = (montants, net) => {
    const candidats = preparerCandidats({ devise: "THB", nets: [{ id: "n1", devise: "THB", partenaire_id: "pa", partenaire: "Essai", date_service: "2026-11-10", net_prevu: 600, ...net }] });
    const mouvements = montants.map((m, i) => ({ id: `m${i}`, rang: i + 1, date: "2026-11-12", montant: -m, description: "", contrepartie: { compte: "9990002222" } }));
    return reglesDuCode({ mouvements, candidats, connues: [{ banque: "", compte: "9990002222", genre: "partenaire", partenaire_id: "pa" }], categories: [] }).propositions.map((p) => [p.mouvement_id, p.parts[0].montant]);
  };
  assert.deepEqual(jouer([250], { net_paye: 250 }), [["m0", 250]]);
  assert.deepEqual(jouer([350], { net_paye: 250 }), [["m0", 350]]);
  assert.deepEqual(jouer([250, 350], { net_paye: 250 }), [["m0", 250], ["m1", 350]]);
  assert.deepEqual(jouer([350, 250], { net_paye: 250 }), [["m0", 350], ["m1", 250]]);
  assert.deepEqual(jouer([300, 300], { net_paye: 300 }), [["m0", 300], ["m1", 300]]);
  assert.deepEqual(jouer([600], { net_paye: 250 }), [], "600 alors que 250 sont notés : à la personne de dire");
  assert.deepEqual(jouer([550], { net_paye: 550 }), [["m0", 550]], "soldé moins cher : reconnu");
  assert.deepEqual(jouer([600], {}), [["m0", 600]]);
  // À l'écran, la sortie de 250 met en tête le net dont 250 sont notés payés, devant un net de 240.
  const { fichesCandidates } = await FICHES();
  const r = (id) => ({ id, entite_id: "e", date_service: "2026-11-10", statut: "confirme" });
  const b = { reservations: [r("r1"), r("r2")], reservations_nets: [{ id: "n240", entite_id: "e", reservation_id: "r1", net_prevu: 240 }, { id: "n600", entite_id: "e", reservation_id: "r2", net_prevu: 600, net_paye: 250 }] };
  for (const montant of [250, 350]) assert.equal(fichesCandidates(b, { cible: "net", entites: new Set(["e"]), montant, date: "2026-11-12" })[0].id, "n600", String(montant));
});
