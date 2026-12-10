// Lot C de l'audit du 07.12.2026, « Retrouver et circuler » : recherche par vol et référence, même écran après un changement d'entreprise,
// journal (liens, dates, suite d'une page), règles à copier pour le client, rubriques des Réglages dans la palette.
const test = require("node:test");
const assert = require("node:assert/strict");

const charger = (nom) => import(`../src/gestion/js/${nom}.mjs`);

const resume = (id, ref, client = { prenom: "Ana", nom: "Test" }) => ({ dossier: { id, ref }, client });
const nomClient = (c) => `${c.prenom} ${c.nom}`;

test("recherche : un dossier se retrouve par son vol et par la référence du prestataire, écrits avec ou sans espace ni tiret", async () => {
  const { lignesTrouvees, codeTrouve } = await charger("dossiers-recherche-calc");
  const resumes = [resume("d1", "VT-2026-001"), resume("d2", "VT-2026-002", { prenom: "Bo", nom: "Autre" })];
  const reservations = [
    { dossier_id: "d1", libelle: "Transfert", details: { vol: "FD 3217 (lands 14:05)", drop_off: "Villa Kantiang" }, lieu_pickup: "Krabi Airport" },
    { dossier_id: "d2", libelle: "Tour", reference_partenaire: "LT-2211", details: {} },
  ];
  const ids = (q, options = {}) => lignesTrouvees(resumes, q, { reservations, nomClient, avecLieux: true, ...options }).map((r) => r.dossier.id);
  for (const q of ["FD3217", "fd 3217", "FD-3217", "3217"]) assert.deepEqual(ids(q), ["d1"], q);
  for (const q of ["LT-2211", "lt2211", "LT 2211"]) assert.deepEqual(ids(q), ["d2"], q);
  assert.deepEqual(ids("kantiang"), ["d1"], "l'hôtel du drop-off compte aussi");
  assert.deepEqual(ids("kantiang", { avecLieux: false }), [], "sans les lieux (agence sur mesure), ni pickup ni drop-off");
  assert.deepEqual(ids("--"), [], "un tiret seul ne trouve pas tout");
  assert.deepEqual(codeTrouve([reservations[0]], "fd3217", "Ana Test VT-2026-001"), { type: "vol", valeur: "FD 3217 (lands 14:05)" });
  assert.deepEqual(codeTrouve([reservations[1]], "lt2211", "Bo Autre VT-2026-002"), { type: "reference", valeur: "LT-2211" });
  assert.equal(codeTrouve([reservations[0]], "ana", "Ana Test VT-2026-001"), null, "trouvé par le nom : rien à expliquer");
});

test("changement d'entreprise : la liste reste, une fiche ouvre sa liste, les filtres de l'adresse ne suivent pas", async () => {
  const { adresseApresEntreprise } = await charger("coque-calc");
  const cas = {
    "": "#/",
    "#/": "#/",
    "#/partenaires": "#/partenaires",
    "#/clients": "#/clients",
    "#/partenaire/abc?x=1": "#/partenaires",
    "#/client/abc": "#/clients",
    "#/dossier/abc": "#/dossiers",
    "#/doc/abc": "#/dossiers",
    "#/dossiers/nouveau?client=abc": "#/dossiers",
    "#/reservation/abc": "#/reservations",
    "#/reservations?partenaire=abc": "#/reservations",
    "#/tarifs?famille=frais": "#/tarifs",
    "#/salaires/abc/def": "#/salaires",
    "#/agent/abc": "#/agent",
    "#/analyses/ventes": "#/analyses/ventes",
    "#/whatsapp?c=abc": "#/",
    "#/fiduciaire/releves/2026-11/abc": "#/fiduciaire/releves",
  };
  for (const [avant, apres] of Object.entries(cas)) assert.equal(adresseApresEntreprise(avant), apres, avant);
});

test("journal : une ligne ouvre le dossier, le client ou le partenaire qui existe encore, selon les droits", async () => {
  const { cibleJournal } = await charger("journal-calc");
  const ctx = {
    dossiers: [{ id: "d1", ref: "EX-2026-0001" }],
    clients: [{ id: "c1" }, { id: "c2", nom_seul: true }],
    partenaires: [{ id: "p1" }],
    reservations: [{ id: "r1", dossier_id: "d1" }],
    nets: [{ id: "n1", reservation_id: "r1" }],
    taches: [{ id: "t1", dossier_id: "d1" }, { id: "t2", partenaire_id: "p1" }],
    clientsLisibles: true,
    partenairesLisibles: true,
  };
  const dossier = { type: "dossier", id: "d1" };
  const ligne = (table_name, cible, libelle = "") => ({ table_name, cible, libelle });
  assert.deepEqual(cibleJournal(ligne("dossiers", "d1"), ctx), dossier);
  assert.equal(cibleJournal(ligne("dossiers", "efface"), ctx), null);
  assert.deepEqual(cibleJournal(ligne("clients", "c1"), ctx), { type: "client", id: "c1" });
  assert.equal(cibleJournal(ligne("clients", "c2"), ctx), null, "un client dont on ne voit que le nom n'a pas de fiche");
  assert.equal(cibleJournal(ligne("clients", "c1"), { ...ctx, clientsLisibles: false }), null);
  assert.deepEqual(cibleJournal(ligne("partenaires", "p1"), ctx), { type: "partenaire", id: "p1" });
  assert.equal(cibleJournal(ligne("partenaires", "p1"), { ...ctx, partenairesLisibles: false }), null);
  for (const l of [ligne("reservations", "r1"), ligne("reservations_nets", "r1"), ligne("reservations_nets", "n1")]) assert.deepEqual(cibleJournal(l, ctx), dossier);
  assert.deepEqual(cibleJournal(ligne("documents", "doc-efface", "facture EX-2026-0001"), ctx), dossier);
  assert.deepEqual(cibleJournal(ligne("paiements", "x", "1200 EX-2026-0001"), ctx), dossier);
  assert.equal(cibleJournal(ligne("documents", "x", "facture EX-2026-00019"), ctx), null);
  assert.deepEqual(cibleJournal(ligne("taches", "t1"), ctx), dossier);
  assert.deepEqual(cibleJournal(ligne("taches", "t2"), ctx), { type: "partenaire", id: "p1" });
  assert.equal(cibleJournal(ligne("reglages", "x"), ctx), null);
});

test("journal : « du, au » compte les jours de l'organisation, les deux compris", async () => {
  const { bornesJournal } = await charger("journal-calc");
  const bangkok = { fuseau: "Asia/Bangkok" };
  assert.deepEqual(bornesJournal("2026-12-01", "2026-12-01", bangkok), { depuis: "2026-11-30T17:00:00.000Z", jusque: "2026-12-01T17:00:00.000Z" });
  assert.deepEqual(bornesJournal("", "2026-12-31", bangkok), { depuis: null, jusque: "2026-12-31T17:00:00.000Z" });
  assert.deepEqual(bornesJournal("0020-01-01", "pas une date", bangkok), { depuis: null, jusque: null }, "une année à moitié tapée ne borne pas");
  // Heure d'été : le 29 mars 2026 n'a que 23 heures à Zurich.
  assert.deepEqual(bornesJournal("2026-03-29", "2026-03-29", { fuseau: "Europe/Zurich" }), { depuis: "2026-03-28T23:00:00.000Z", jusque: "2026-03-29T22:00:00.000Z" });
});

test("journal, base : la page suivante repart de l'instant et du numéro de la dernière ligne", async () => {
  const fs = require("node:fs");
  const store = fs.readFileSync(require("node:path").join(__dirname, "../src/gestion/js/store-supabase.mjs"), "utf8");
  const journal = store.slice(store.indexOf("async journal({ entiteId"), store.indexOf("async retirerAcces("));
  assert.match(journal, /\.order\("created_at", \{ ascending: false \}\)\.order\("id", \{ ascending: false \}\)/);
  assert.match(journal, /q\.or\(`created_at\.lt\."\$\{avant\}",and\(created_at\.eq\."\$\{avant\}",id\.lt\.\$\{Number\(avantId\)\}\)`\)/);
  assert.match(journal, /q\.gte\("created_at", depuis\)/);
  assert.match(journal, /q\.lt\("created_at", jusque\)/);
});

test("règles : ce qui cite un partenaire ou le prix d'achat est signalé avant d'être copié", async () => {
  const { aRetirer, fraisPourClient, texteRegle } = await charger("regles-calc");
  const partenaires = [{ nom: "Corail Tour" }, { nom: "Longtail démo", nom_thai: "เรือหางยาว" }];
  assert.deepEqual(aRetirer("Free cancellation up to 24 hours before departure, then 100%.", partenaires), []);
  assert.deepEqual(aRetirer("Annulation : prévenir Corail la veille.", partenaires), ["Corail Tour"]);
  assert.deepEqual(aRetirer("Appeler เรือหางยาว avant 18 h", partenaires), ["Longtail démo"]);
  assert.deepEqual(aRetirer("100 % du prix net après 18 h, commission perdue", partenaires), ["net", "commission"]);
  assert.deepEqual(aRetirer("Nett price 800", []), ["net"]);
  assert.deepEqual(aRetirer("Prix d'achat 800", []), ["prix d'achat"]);
  assert.deepEqual(aRetirer("Cost price for us: 500", []), ["prix d'achat"]);
  assert.deepEqual(aRetirer("Com. 20% on site", []), ["commission"]);
  assert.deepEqual(aRetirer("Free change at no extra cost until 01-11-2026.", []), [], "ni « cost » seul, ni une date");
  assert.deepEqual(aRetirer("Meet at the Mangobay pier", [{ nom: "Mango Bay" }]), ["Mango Bay"]);
  assert.deepEqual(aRetirer("Call Khun Nok on 081-234-5678", [{ nom: "X", contact: { personne: "Khun Nok" } }]), ["Khun Nok", "081-234-5678"]);
  assert.deepEqual(aRetirer("Check-in at Koh Lanta pier", [{ nom: "Zebra Quad Lanta" }], ["Koh Lanta"]), [], "un nom de lieu ne désigne pas un prestataire");
  assert.deepEqual(aRetirer("Ask for Zebra at the pier", [{ nom: "Zebra Quad Lanta" }], ["Koh Lanta"]), ["Zebra Quad Lanta"]);
  const comptoir = { nom: "Corail Speedboat", regles: { points_embarquement: [{ lieu: "Corail counter", ou: "Pier 2" }] } };
  assert.deepEqual(aRetirer("Corail counter : Pier 2", [comptoir]), ["Corail Speedboat"], "son propre embarquement n'excuse pas son nom");
  const voisin = { nom: "Mango Bay", regles: { points_embarquement: [{ lieu: "Koh Ngai", ou: "Beach" }] } };
  assert.deepEqual(aRetirer("Pickup at Koh Ngai", [{ nom: "Ngai Longtail" }, voisin]), [], "le lieu d'un autre reste un lieu");
  assert.deepEqual(aRetirer("Internet booking only, tour cancelled at the margin of the park.", []).filter((m) => m === "net"), [], "« internet » n'est pas « net »");
  assert.equal(fraisPourClient({ libelle: "4 Islands", groupe: "National park fees", adulte: "THB 200", enfant: "THB 100" }, "en"), "National park fees, 4 Islands: THB 200 per adult, THB 100 per child, to be paid in cash on site.");
  assert.equal(fraisPourClient({ libelle: "Frais de parc", adulte: "200 THB" }, "fr"), "Frais de parc : 200 THB par adulte, à payer en espèces sur place.");
  assert.equal(fraisPourClient({ libelle: "Frais de parc Koh Rok", groupe: "Frais de parc", adulte: "400 THB" }, "fr"), "Frais de parc Koh Rok : 400 THB par adulte, à payer en espèces sur place.", "le groupe déjà dit ne se répète pas");
  assert.equal(texteRegle(["a", " ", "b"]), "a\nb");
  assert.equal(texteRegle([{ lieu: "Koh Lanta", ou: "Saladan Pier" }]), "Koh Lanta : Saladan Pier");
});

test("palette : « devise », « corbeille » et « sauvegarde » mènent aux Réglages, selon l'entreprise et les droits", async () => {
  const { rubriquesTrouvees } = await charger("reglages-recherche-calc");
  const tr = (t) => t;
  const admin = { admin: true, superAdmin: false, enTaxi: false, surMesure: false, exports: true, corbeille: true };
  const titres = (q, ctx = admin) => rubriquesTrouvees(q, ctx, tr).map((r) => r.titre);
  assert.deepEqual(titres("devise"), ["Devise et paiement", "Listes et moyens de paiement"]);
  assert.deepEqual(titres("devise", { ...admin, enTaxi: true }), ["Devise"]);
  assert.deepEqual(titres("corbeille"), ["Corbeille : dossiers supprimés"]);
  assert.deepEqual(titres("sauveg"), ["Sauvegarde et exports"]);
  assert.deepEqual(titres("egarde"), [], "le début des mots seulement");
  const { debutsDeMots } = await charger("reglages-recherche-calc");
  assert.equal(debutsDeMots("art", "Nouveau partenaire créer ajouter"), false);
  assert.equal(debutsDeMots("nouv part", "Nouveau partenaire créer ajouter"), true);
  assert.deepEqual(titres("sauvegarde"), ["Sauvegarde et exports"]);
  assert.deepEqual(titres("sauvegarde", { ...admin, exports: false }), []);
  assert.deepEqual(titres("corbeille", { ...admin, corbeille: false }), []);
  assert.deepEqual(titres("devise", { ...admin, admin: false }), [], "les Réglages sont réservés aux administrateurs");
  assert.deepEqual(titres("utilisateurs"), []);
  assert.equal(rubriquesTrouvees("inviter", { ...admin, superAdmin: true }, tr)[0].href, "#/admin?s=utilisateurs");
});

test("palette : chaque bloc visé existe sous ce titre dans l'écran des Réglages", async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const { RUBRIQUES_REGLAGES, SECTIONS_ADMIN } = await charger("reglages-recherche-calc");
  const lire = (f) => fs.readFileSync(path.join(__dirname, "../src/gestion/js/views", f), "utf8");
  const reglages = lire("reglages.mjs");
  for (const r of RUBRIQUES_REGLAGES) if (r.cible) assert.ok(reglages.includes(`tr("${r.cible}")`), r.cible);
  const admin = lire("admin.mjs");
  for (const s of SECTIONS_ADMIN) assert.ok(s.section === "organisation" ? admin.includes('dataset.section = "organisation"') : admin.includes(`"data-section": "${s.section}"`), s.section);
});
