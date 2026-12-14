// Corriger ses erreurs (14.12.2026) : hausse de plusieurs tarifs, fusion de fiches, et les règles de la démo (les mêmes que les migrations
// 340 à 343, contrôlées en base par docs/gestion/verif-340-corrections.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { nouveauPrix, preparerLot, inverserLot } from "../src/gestion/js/lot-tarifs-calc.mjs";
import { fusionFiches, fusionPrive, fusionListes, doublonsPartenaire, lignesRattachees } from "../src/gestion/js/fusion-partenaires-calc.mjs";
import { methodesCorrections } from "../src/gestion/js/store-local-corrections.mjs";

const regle = (o) => ({ sens: 1, mode: "pct", valeur: 10, pas: 0.01, haut: false, ...o });

test("hausse : pour cent ou montant, arrondi au plus proche ou vers le haut, prix absent ou offert intouché", () => {
  assert.equal(nouveauPrix(1000, regle({})), 1100);
  assert.equal(nouveauPrix(1150, regle({ pas: 100 })), 1300);
  assert.equal(nouveauPrix(1140, regle({ pas: 100 })), 1300);
  assert.equal(nouveauPrix(1100, regle({ pas: 10 })), 1210);
  assert.equal(nouveauPrix(100, regle({ valeur: 15, pas: 5, haut: true })), 115, "115 reste 115, l'erreur de virgule n'arrondit pas plus haut");
  assert.equal(nouveauPrix(101, regle({ pas: 5, haut: true })), 115);
  assert.equal(nouveauPrix(1000, regle({ sens: -1, mode: "montant", valeur: 50 })), 950);
  assert.equal(nouveauPrix(19.9, regle({ valeur: 5 })), 20.9);
  assert.equal(nouveauPrix(0, regle({ mode: "montant", valeur: 100 })), 0);
  assert.equal(nouveauPrix(null, regle({})), null);
});

const tarifs = [
  { id: "a", libelle: "A", prix_vente: 1000, groupe: "G", actif: true, details: { enfant: 500 } },
  { id: "b", libelle: "B", prix_vente: null, groupe: "", actif: true, details: {} },
  { id: "c", libelle: "C", prix_vente: 2000, groupe: "G", actif: false, details: { genre: "g_aaaaaa" } },
];
const nets = { a: { net: 600, net_enfant: null } };

test("lot : seules les valeurs qui changent sont envoyées, avec celles d'avant, et l'inverse les rend", () => {
  const p = preparerLot(tarifs, (x) => nets[x.id] || null, { prix: { regle: regle({}), champs: ["prix_vente", "enfant", "net", "net_enfant"] } });
  assert.deepEqual(p.lignes.map((l) => l.id), ["a", "c"]);
  assert.deepEqual(p.lignes[0].valeurs, { prix_vente: 1100, enfant: 550, net: 660 });
  assert.deepEqual(p.lignes[0].attendu, { prix_vente: 1000, enfant: 500, net: 600 });
  assert.equal(p.sansPrix, 1);
  assert.equal(p.inchanges, 1);
  assert.deepEqual(inverserLot(p.lignes)[0], { id: "a", libelle: "A", attendu: p.lignes[0].valeurs, valeurs: p.lignes[0].attendu });
  const q = preparerLot(tarifs, () => null, { genre: "g_bbbbbb", actif: true });
  assert.deepEqual(q.lignes.find((l) => l.id === "c").valeurs, { genre: "g_bbbbbb", actif: true });
  assert.deepEqual(q.lignes.find((l) => l.id === "a").valeurs, { genre: "g_bbbbbb" });
  assert.equal(preparerLot(tarifs, () => null, { prix: { regle: regle({ sens: -1, mode: "montant", valeur: 5000 }), champs: ["prix_vente"] } }).negatifs, 2);
});

test("fusion : le vide se complète, les listes s'ajoutent, ce qui diffère va dans les notes, rien ne se perd", () => {
  const a = { nom: "Ferry Co", nom_thai: "", role: "", contact: { personne: "Ann", telephones: [{ numero: "+66 81 000 0001" }], emails: ["a@example.test"] }, regles: { checkin: ["30 min"] }, contrat: {}, notes: "Une" };
  const b = { nom: "Ferry Company", nom_thai: "เรือ", role: "Ferries", contact: { personne: "Bob", telephones: [{ numero: "+66810000001" }, { numero: "+66 81 000 0002" }], emails: ["A@example.test"], line: "ferry" }, regles: { checkin: ["30 MIN", "Passeport"], annulation: "48 h" }, contrat: { fin: "2027-04-30" }, notes: "Deux" };
  const f = fusionFiches(a, b);
  assert.equal(f.role, "Ferries");
  assert.equal(f.contact.personne, "Ann");
  assert.equal(f.contact.line, "ferry");
  assert.equal(f.contact.telephones.length, 2);
  assert.equal(f.contact.emails.length, 1);
  assert.deepEqual(f.regles.checkin, ["30 min", "Passeport"]);
  assert.equal(f.contrat.fin, "2027-04-30");
  assert.equal(f.notes, "Une\nDeux\n(Ferry Company)\npersonne : Bob");
  const p = fusionPrive({ banque: { compte: "111" }, paiement: "virement", commissions: ["10 %"] }, { banque: { compte: "222", banque: "KBank" }, paiement: "espèces", commissions: ["10 %", "5 %"] }, "Autre");
  assert.deepEqual(p.banque, { compte: "111", banque: "KBank", autre: "(Autre) 222" });
  assert.equal(p.paiement, "virement\nespèces");
  assert.deepEqual(p.commissions, ["10 %", "5 %"]);
  assert.deepEqual(fusionListes([], [{ numero: "" }, { numero: "" }], "numero").length, 1);
});

test("doublon : même nom sans accents ni espaces, ou même numéro, dans la même entreprise", () => {
  const p = { id: "1", entite_id: "e", nom: "Lanta Étoile", contact: { telephones: [{ numero: "081 234 5678" }] } };
  const tous = [p, { id: "2", entite_id: "e", nom: "lanta  etoile" }, { id: "3", entite_id: "e", nom: "Autre", contact: { telephones: [{ numero: "+66 81 234 5678" }] } }, { id: "4", entite_id: "x", nom: "Lanta Étoile" }];
  assert.deepEqual(doublonsPartenaire(p, tous).map((d) => [d.partenaire.id, d.raison]), [["2", "nom"], ["3", "telephone"]]);
});

// Une petite démo : deux entreprises, les droits de l'administratrice générale.
function monde(droitsRole = null) {
  let data = {
    entites: [{ id: "S", organisation_id: "o" }, { id: "T", organisation_id: "o" }],
    reglages: { S: { devise: "THB", fonctionnement: "excursions" }, T: { devise: "THB", fonctionnement: "taxi", taxi: { chauffeur_id: "p1" } } },
    membres: ["S", "T"].map((e) => ({ user_id: "u", entite_id: e, role_id: e })),
    roles: ["S", "T"].map((e) => ({ id: e, entite_id: e, permissions: droitsRole || [] })),
    partenaires: [{ id: "p1", entite_id: "T", nom: "Bateaux", groupe: "transport", contact: {}, regles: {}, contrat: {}, notes: "", ordre: 1, actif: true, taxi_defaut: true }, { id: "p2", entite_id: "S", nom: "Autre", contact: {}, regles: {}, contrat: {}, notes: "", ordre: 1, actif: true }],
    partenaires_prives: [{ id: "v1", entite_id: "T", partenaire_id: "p1", banque: { compte: "1" }, paiement: "", commissions: [] }],
    prestations: [
      { id: "a", entite_id: "T", partenaire_id: "p1", libelle: "Tour", prix_vente: 100, unite: "pp", groupe: "", actif: true, details: {}, option_de: [], ordre: 1 },
      { id: "o", entite_id: "T", partenaire_id: "p1", libelle: "Repas", prix_vente: 20, unite: "pp", groupe: "", actif: true, details: {}, option_de: ["a"], ordre: 2 },
    ],
    prestations_nets: [{ id: "n", entite_id: "T", prestation_id: "a", net: 70 }],
    trajets: [{ id: "t", entite_id: "T", partenaire_id: "p1", de: "A", vers: "B", numero: 3, prix_adulte: 50 }],
    trajets_nets: [{ id: "tn", entite_id: "T", trajet_id: "t", net_adulte: 30 }],
    taches: [{ id: "k", entite_id: "T", partenaire_id: "p1", dossier_id: null }],
    reservations: [], reservations_nets: [], dossiers: [],
  };
  const profil = { user_id: "u", actif: true, super_admin: !droitsRole };
  let n = 0;
  const m = methodesCorrections({ data: () => data, remplacer: (d) => (data = d), sauve: () => {}, uid: () => `neuf${++n}`, contexte: () => ({ profil, membres: data.membres, roles: data.roles }), journaliser: () => {}, utilisateur: () => profil });
  return { m, d: () => data };
}

test("démo : déplacer un partenaire emmène tout, et un refus n'écrit rien", async () => {
  const { m, d } = monde();
  const a = await m.rpc("transferer_partenaire", { p_partenaire: "p1", p_vers: "S", p_apercu: true });
  assert.deepEqual([a.tarifs, a.trajets, a.taches, a.nets, a.prive, a.deplacer.length], [2, 1, 1, true, true, 0]);
  assert.equal(d().partenaires[0].entite_id, "T");
  await m.rpc("transferer_partenaire", { p_partenaire: "p1", p_vers: "S" });
  for (const t of ["prestations", "prestations_nets", "trajets", "trajets_nets", "taches", "partenaires_prives"]) assert.ok(d()[t].every((x) => x.entite_id === "S"), t);
  assert.equal(d().partenaires[0].taxi_defaut, false);
  assert.equal(d().reglages.T.taxi.chauffeur_id, undefined);
  assert.deepEqual(d().prestations[1].option_de, ["a"]);
  d().reservations.push({ id: "r", entite_id: "S", partenaire_id: "p1", prestation_id: "a" });
  await assert.rejects(m.rpc("transferer_partenaire", { p_partenaire: "p1", p_vers: "T" }), /transfert:reservations/);
  assert.equal(d().partenaires[0].entite_id, "S");
  const c = await m.rpc("transferer_partenaire", { p_partenaire: "p1", p_vers: "T", p_copier: true });
  assert.equal(d().partenaires.find((p) => p.id === "p1").actif, false);
  const copies = d().prestations.filter((x) => x.partenaire_id === c.id);
  assert.equal(copies.length, 2);
  assert.deepEqual(copies.find((x) => x.libelle === "Repas").option_de, [copies.find((x) => x.libelle === "Tour").id]);
});

test("démo : supprimer puis récupérer rend les nets, les trajets et le lien d'option", async () => {
  const { m, d } = monde();
  const p = d().partenaires[0];
  m.archiver("partenaires", p);
  d().partenaires = d().partenaires.filter((x) => x.id !== "p1");
  assert.equal(d().prestations.length, 0);
  assert.equal(d().taches[0].partenaire_id, null);
  const liste = await m.rpc("corbeille_catalogue", { p_entite: "T" });
  assert.equal(liste[0].tarifs, 2);
  assert.ok(!JSON.stringify(liste).includes('"net"'), "la liste ne porte aucun net");
  await m.rpc("restaurer_catalogue", { p_id: liste[0].id });
  assert.equal(d().prestations.length, 2);
  assert.equal(d().prestations_nets[0].net, 70);
  assert.equal(d().trajets_nets[0].net_adulte, 30);
  assert.equal(d().taches[0].partenaire_id, "p1");
  assert.deepEqual(d().prestations.find((x) => x.id === "o").option_de, ["a"]);
  assert.equal((await m.rpc("corbeille_catalogue", { p_entite: "T" })).length, 0);
});

test("démo : fusionner puis annuler la fusion", async () => {
  const { m, d } = monde();
  await m.rpc("transferer_partenaire", { p_partenaire: "p1", p_vers: "S" });
  d().reservations.push({ id: "r", entite_id: "S", partenaire_id: "p1", prestation_id: "a" });
  d().reservations_nets.push({ id: "rn", reservation_id: "r", net_prevu: 70 });
  const r = await m.rpc("fusionner_partenaires", { p_garder: "p2", p_absorbe: "p1" });
  assert.equal(d().reservations[0].partenaire_id, "p2");
  assert.equal(d().reservations_nets[0].net_prevu, 70);
  assert.equal(d().prestations.filter((x) => x.partenaire_id === "p2").length, 2);
  assert.equal(d().partenaires.length, 1);
  await m.rpc("restaurer_catalogue", { p_id: r.corbeille });
  assert.equal(d().reservations[0].partenaire_id, "p1");
  assert.equal(d().prestations.filter((x) => x.partenaire_id === "p1").length, 2);
  assert.equal(d().partenaires_prives.find((x) => x.partenaire_id === "p2"), undefined);
});

test("démo : la modification en lot exige les droits et n'écrase pas une valeur changée entre-temps", async () => {
  const sans = monde(["partenaires.lire", "partenaires.ecrire"]);
  await assert.rejects(sans.m.rpc("tarifs_en_lot", { p_entite: "T", p_lignes: [{ id: "a", attendu: { prix_vente: 100 }, valeurs: { prix_vente: 110 } }] }), /lot:prix/);
  await assert.rejects(sans.m.rpc("tarifs_en_lot", { p_entite: "T", p_lignes: [{ id: "a", attendu: { net: 70 }, valeurs: { net: 80 } }] }), /lot:droit/);
  const { m, d } = monde();
  const lignes = [{ id: "a", attendu: { prix_vente: 100, net: 70 }, valeurs: { prix_vente: 110, net: 77 } }, { id: "o", attendu: { prix_vente: 25 }, valeurs: { prix_vente: 30 } }];
  await assert.rejects(m.rpc("tarifs_en_lot", { p_entite: "T", p_lignes: lignes }), /lot:change:Repas/);
  assert.equal(d().prestations[0].prix_vente, 100, "tout ou rien");
  const r = await m.rpc("tarifs_en_lot", { p_entite: "T", p_lignes: lignes, p_strict: false });
  assert.deepEqual([r.modifies, r.sautes], [1, ["o"]]);
  assert.equal(d().prestations_nets[0].net, 77);
});

// ---- Défauts trouvés à la relecture : la démo se comporte comme la base (verif-340-corrections.mjs) ------------------------------
const service = (d, extra = {}) => {
  d.dossiers.push({ id: "d1", entite_id: "T" });
  d.reservations.push({ id: "r", entite_id: "T", dossier_id: "d1", partenaire_id: "p1", prestation_id: "a", ...extra });
  d.reservations_nets.push({ id: "rn", entite_id: "T", reservation_id: "r", net_prevu: 70, net_prevu_auto: 70, net_paye: null, paye_le: null });
};
const supprimerFiche = (m, d) => {
  m.archiver("partenaires", d().partenaires.find((x) => x.id === "p1"));
  d().partenaires = d().partenaires.filter((x) => x.id !== "p1");
};

test("démo : récupérer un partenaire supprimé relie ses services, dossier supprimé entre-temps compris", async () => {
  const { m, d } = monde();
  service(d());
  supprimerFiche(m, d);
  assert.equal(d().reservations[0].partenaire_id, null);
  const [x] = await m.rpc("corbeille_catalogue", { p_entite: "T" });
  await m.rpc("restaurer_catalogue", { p_id: x.id });
  assert.deepEqual([d().reservations[0].partenaire_id, d().reservations[0].prestation_id], ["p1", "a"]);
  assert.equal(d().reservations_nets[0].net_prevu, 70);
});

test("démo : un dossier supprimé qui utilise la fiche bloque son déplacement", async () => {
  const { m, d } = monde();
  service(d());
  m.garderDossier("d1");
  d().reservations = [];
  const a = await m.rpc("transferer_partenaire", { p_partenaire: "p1", p_vers: "S", p_apercu: true });
  assert.ok(a.deplacer.some((b) => b.code === "corbeille"));
});

test("démo : la fusion réécrit les devis et l'annulation rend comptes chauffeur, réglages et lignes", async () => {
  const { m, d } = monde();
  d().partenaires.push({ id: "p3", entite_id: "T", nom: "Gardée", contact: {}, regles: {}, contrat: {}, notes: "", ordre: 2, actif: true });
  d().partenaires_acces = [{ user_id: "c", partenaire_id: "p1" }];
  d().documents = [{ id: "doc", entite_id: "T", dossier_id: "d1", type: "devis", contenu: { lignes: [{ id: "l1", partenaire_id: "p1" }, { id: "l2", partenaire_id: "p3" }] } }];
  d().partenaires[0].checkin_passeport = "X";
  const r = await m.rpc("fusionner_partenaires", { p_garder: "p3", p_absorbe: "p1" });
  assert.equal(d().documents[0].contenu.lignes[0].partenaire_id, "p3");
  await m.rpc("restaurer_catalogue", { p_id: r.corbeille });
  assert.deepEqual(d().documents[0].contenu.lignes.map((l) => l.partenaire_id), ["p1", "p3"]);
  assert.equal(d().partenaires_acces[0].partenaire_id, "p1");
  assert.equal(d().reglages.T.taxi.chauffeur_id, "p1");
  const g = d().partenaires.find((x) => x.id === "p3");
  assert.deepEqual([g.checkin_passeport, g.taxi_defaut], ["", false]);
});

test("démo : annuler d'abord la première de deux fusions est refusé ; sans le droit des nets, pas de données bancaires écrites", async () => {
  const { m, d } = monde();
  for (const id of ["p3", "p4"]) d().partenaires.push({ id, entite_id: "T", nom: id, contact: {}, regles: {}, contrat: {}, notes: "", ordre: 2, actif: true });
  const un = await m.rpc("fusionner_partenaires", { p_garder: "p3", p_absorbe: "p1" });
  await m.rpc("fusionner_partenaires", { p_garder: "p4", p_absorbe: "p3" });
  await assert.rejects(m.rpc("restaurer_catalogue", { p_id: un.corbeille }), /fusion_suite:p3/);
  assert.ok(d().corbeille_catalogue.some((c) => c.id === un.corbeille), "la trace n'est pas consommée");
  const sans = monde(["partenaires.lire", "partenaires.ecrire", "partenaires.supprimer"]);
  sans.d().partenaires.push({ id: "p3", entite_id: "T", nom: "p3", contact: {}, regles: {}, contrat: {}, notes: "" });
  await assert.rejects(sans.m.rpc("fusionner_partenaires", { p_garder: "p3", p_absorbe: "p1" }), /fusion:droit_nets/);
});

test("démo : annuler un changement d'entreprise rend genre, chauffeur, numéro de trajet et liens ; un devis en attente le bloque", async () => {
  const { m, d } = monde();
  d().prestations[0].details = { genre: "g_x" };
  d().trajets.push({ id: "t2", entite_id: "S", partenaire_id: "p2", numero: 3 });
  d().whatsapp_conversations = [{ id: "w", entite_id: "T", partenaire_id: "p1" }];
  d().banque_contreparties = [{ id: "bq", partenaire_id: "p1" }];
  const r = await m.rpc("transferer_partenaire", { p_partenaire: "p1", p_vers: "S", p_genres: { g_x: null } });
  assert.equal(d().banque_contreparties[0].partenaire_id, null);
  assert.equal(d().trajets.find((t) => t.id === "t").numero, 4);
  await m.rpc("annuler_transfert", { p_id: r.annulation });
  assert.equal(d().prestations[0].details.genre, "g_x");
  assert.equal(d().reglages.T.taxi.chauffeur_id, "p1");
  assert.equal(d().trajets.find((t) => t.id === "t").numero, 3);
  assert.deepEqual([d().whatsapp_conversations[0].partenaire_id, d().banque_contreparties[0].partenaire_id, d().partenaires[0].taxi_defaut], ["p1", "p1", true]);
  d().dossiers = [{ id: "d1", entite_id: "T" }];
  d().documents = [{ id: "doc", entite_id: "T", dossier_id: "d1", type: "devis", contenu: { lignes: [{ id: "l1", kind: "ligne", prestation_id: "a" }] } }];
  const a = await m.rpc("transferer_partenaire", { p_partenaire: "p1", p_vers: "S", p_apercu: true });
  assert.ok(a.deplacer.some((b) => b.code === "devis"));
});

test("démo : « Annuler » rend le net d'un service supprimé, et la mémoire et les liens d'un client", async () => {
  const { m, d } = monde();
  service(d(), {});
  const r = d().reservations[0];
  m.retirerService(r);
  d().reservations = [];
  assert.equal(d().reservations_nets.length, 0);
  d().reservations.push(r);
  m.temoinRetrait("reservations", "r");
  await m.rpc("rendre_retrait", { p_id: "r" });
  assert.equal(d().reservations_nets[0].net_prevu, 70);
  d().agent_memoire = [{ id: "m", client_id: "c" }];
  d().agent_memoire_journal = [{ id: "j", client_id: "c" }];
  d().whatsapp_conversations = [{ id: "w", client_id: "c" }];
  d().banque_contreparties = [{ id: "bq", client_id: "c" }];
  m.retirerClient("c");
  d().agent_memoire = [];
  d().agent_memoire_journal = [];
  d().clients = [{ id: "c" }];
  await m.rpc("rendre_retrait", { p_id: "c" });
  assert.deepEqual([d().agent_memoire.length, d().agent_memoire_journal.length, d().whatsapp_conversations[0].client_id, d().banque_contreparties[0].client_id], [1, 1, "c", "c"]);
});

test("démo : un tarif utilisé comme option d'un service, corbeille comprise, ne change pas d'entreprise", async () => {
  const { m, d } = monde();
  d().partenaires.push({ id: "p3", entite_id: "T", nom: "Autre", contact: {}, regles: {}, contrat: {}, notes: "", ordre: 2, actif: true });
  d().prestations.push({ id: "opt", entite_id: "S", partenaire_id: "p2", libelle: "Déjeuner", details: {}, option_de: [] });
  d().reservations = [{ id: "r", entite_id: "S", dossier_id: "d1", partenaire_id: "p9", prestation_id: "autre", details: { options: [{ prestation_id: "opt", qte: 2 }] } }];
  const apercu = () => m.rpc("transferer_tarifs", { p_ids: ["opt"], p_vers: "p3", p_apercu: true });
  assert.ok((await apercu()).deplacer.some((b) => b.code === "reservations"));
  assert.ok((await m.rpc("transferer_partenaire", { p_partenaire: "p2", p_vers: "T", p_apercu: true })).deplacer.some((b) => b.code === "reservations"));
  m.garderDossier("d1");
  d().reservations = [];
  assert.ok((await apercu()).deplacer.some((b) => b.code === "reservations"), "dossier en corbeille");
  assert.ok((await m.rpc("transferer_partenaire", { p_partenaire: "p2", p_vers: "T", p_apercu: true })).deplacer.some((b) => b.code === "corbeille"));
});

test("démo : la fusion ne récrit pas les lignes d'un document envoyé qui ont leur service", async () => {
  const { m, d } = monde();
  d().partenaires.push({ id: "p3", entite_id: "T", nom: "Gardée", contact: {}, regles: {}, contrat: {}, notes: "", ordre: 2, actif: true });
  d().documents = [{ id: "doc", entite_id: "T", dossier_id: "d1", type: "facture", envoye_le: "2026-12-01", contenu: { lignes: [{ id: "l1", partenaire_id: "p1" }, { id: "l2", partenaire_id: "p1" }] } }];
  d().reservations = [{ id: "r", entite_id: "T", dossier_id: "d1", ligne_id: "l1", partenaire_id: "p1", details: {} }];
  const r = await m.rpc("fusionner_partenaires", { p_garder: "p3", p_absorbe: "p1" });
  assert.deepEqual(d().documents[0].contenu.lignes.map((l) => l.partenaire_id), ["p1", "p3"]);
  await m.rpc("restaurer_catalogue", { p_id: r.corbeille });
  assert.deepEqual(d().documents[0].contenu.lignes.map((l) => l.partenaire_id), ["p1", "p1"]);
});

test("démo : « Annuler » ne rejoue pas un ancien paiement", async () => {
  const { m, d } = monde();
  service(d(), {});
  const r = d().reservations[0];
  // Comme la démo : supprimer met les nets de côté, recréer note l'état de la ligne.
  const supprimer = () => (m.retirerService(r), (d().reservations = []));
  const recreer = (nets) => {
    d().reservations.push(r);
    d().reservations_nets.push({ reservation_id: "r", ...nets });
    m.temoinRetrait("reservations", "r");
  };
  const paye = { net_prevu: 70, net_paye: 70, paye_le: "2026-12-01" };
  d().reservations_nets[0] = { reservation_id: "r", ...paye };
  supprimer();
  recreer({ net_prevu: 70, net_paye: null });
  d().reservations_nets[0].net_paye = 30;
  await assert.rejects(m.rpc("rendre_retrait", { p_id: "r" }), /corbeille:change/);
  assert.equal(d().reservations_nets[0].net_paye, 30, "le paiement noté depuis reste");
  d().reservations_nets[0].net_paye = null;
  // Noté puis annulé : les mêmes valeurs, mais la ligne a été récrite.
  m.ligneChangee("r");
  await assert.rejects(m.rpc("rendre_retrait", { p_id: "r" }), /corbeille:change/);
  // Une nouvelle suppression oublie l'instantané d'avant.
  supprimer();
  recreer({ net_prevu: 70, net_paye: null });
  assert.equal(await m.rpc("rendre_retrait", { p_id: "r" }), true);
  assert.equal(d().reservations_nets[0].net_paye, null);
  // Cinq minutes, pas plus.
  d().reservations_nets[0] = { reservation_id: "r", ...paye };
  supprimer();
  recreer({ net_prevu: 70, net_paye: null });
  d().retraits[0].le = Date.now() - 6 * 60000;
  assert.equal(await m.rpc("rendre_retrait", { p_id: "r" }), false);
});

test("une ligne envoyée restée sur la fiche fusionnée garde un nom imprimé et se réserve sur une fiche qui existe", async () => {
  const { partenaireDeLigne } = await import("../src/gestion/js/document.mjs");
  const reservations = [{ dossier_id: "d", partenaire_id: "g", details: { lignes_ids: ["l1"] } }];
  const l = { id: "l1", partenaire_id: "a", prestation_id: "t" };
  const existe = (id) => id === "g";
  assert.equal(partenaireDeLigne(l, "d", reservations, existe), "g");
  assert.equal(partenaireDeLigne(l, "autre", reservations, existe), "a");
  const db = { partenaires: [{ id: "g" }], prestations: [{ id: "t", partenaire_id: "g" }] };
  assert.deepEqual(lignesRattachees([l, { id: "l2", partenaire_id: "a" }, { id: "l3", partenaire_id: "g" }], db).map((x) => x.partenaire_id), ["g", null, "g"]);
});
