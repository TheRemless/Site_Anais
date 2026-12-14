// Lot C de l'Assistant : « lire_donnees » (lecture.js, lecture-source.js) et les procédures métier (procedures.js, migration 310).
// Données fictives, aucun appel réseau. La base elle-même (RLS, refus, limites) est vérifiée par docs/gestion/verif-procedures.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { executer, memoDepuis, outilsDuContexte, outilsPour, refDe } from "../supabase/functions/agent/outils.js";
import { SELECTS, TABLES, NOMS_TABLES, lireDonnees, outilLecture, peutLireDonnees } from "../supabase/functions/agent/lecture.js";
import { creerLireTable, lireProcedures } from "../supabase/functions/agent/lecture-source.js";
import { blocProcedures, consulterProcedure, outilsProcedures, proposerProcedure } from "../supabase/functions/agent/procedures.js";
import { raisonRefus, validerProcedure } from "../supabase/functions/agent/procedures-regles.js";
import { proceduresDemo, proceduresLocales, procedureDemandee } from "../src/gestion/js/procedures-local.mjs";
import { outilsWhatsapp } from "../supabase/functions/whatsapp/proposer.js";

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const u = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const A = { id: u(1), slug: "secret", nom: "Excursions Exemple" };
const B = { id: u(2), slug: "taxi", nom: "Courses Exemple" };
const AUTRE = u(3);
const P1 = u(11);
const P2 = u(12);

// Une ligne par table et par entreprise, tous les champs remplis, plus une ligne d'une troisième entreprise qui ne doit jamais sortir.
function donnees() {
  const t = Object.fromEntries(Object.keys(SELECTS).map((k) => [k, []]));
  for (const [i, e] of [A.id, B.id, AUTRE].entries()) {
    const n = (base) => u(base + i);
    t.clients.push({ id: n(100), entite_id: e, civilite: "Mme", prenom: `Zoé${i}`, nom: `Dupont${i}`, adresse: "Rue du Lac 1", telephone: "+41 79 000 00 00", email: `zoe${i}@exemple.test`, notes: "Compte 123-4-56789-0, fidèle", created_at: "2026-11-01T00:00:00Z" });
    t.dossiers.push({ id: n(200), entite_id: e, ref: `X-2026-000${i}`, client_id: n(100), pays: "TH", date_depart: `2026-12-1${i}`, date_retour: "2026-12-20", accepte_le: "2026-11-02", devis_envoye_le: "2026-11-01", annule: false, sans_suite_le: "2026-11-03", notes: "À rappeler", created_at: "2026-11-01T00:00:00Z" });
    t.dossiers_resume.push({ dossier_id: n(200), entite_id: e, total: 8000, recu: 3000, devise: "THB", trop_percu: 45, a_rembourser: 123 });
    t.partenaires.push({ id: i === 0 ? P1 : i === 1 ? P2 : u(13), entite_id: e, nom: `Bateau Exemple ${i}`, nom_thai: "เรือ", categorie: "bateau", groupe: "iles", role: "capitaine", actif: true, contact: { personne: "Khun Test", telephones: ["081 000 0000"], line: "exemple", emails: "a@exemple.test", web: "exemple.test", adresse: "Pier", embarcadere: "Nord", guichets: "1", licence: "00" }, regles: { mode_reglement: "sur_place", annulation: "24 h", enfants: "4 à 11 ans", checkin: "30 min", points_embarquement: "pier" }, notes: "Paie à la fin du mois", contrat: { statut: "secret" } });
    t.partenaires_prives.push({ partenaire_id: i === 0 ? P1 : i === 1 ? P2 : u(13), entite_id: e, commission_regle: { type: "pourcent_vente", valeur: 10 }, commissions: ["10 %"], banque: { iban: "CH9300762011623852957" }, paiement: "virement" });
    const partenaire = i === 0 ? P1 : i === 1 ? P2 : u(13);
    t.prestations.push({ id: n(300), entite_id: e, partenaire_id: partenaire, famille: "excursion", groupe: "4 îles", libelle: `4 îles ${i}`, libelle_en: "4 islands", unite: "pp", sur_place: false, actif: true, prix_vente: 1500, duree: "8 h", horaires: "9-17", inclus: "repas", conditions: "mer calme", capacite: "30", formule: "speedboat", parc: "400", guide: "oui", saisons: [{ id: "h", du: "11-01", au: "04-30", annuel: true, prix: 1800 }] });
    t.prestations_nets.push({ prestation_id: n(300), entite_id: e, net: 1100, net_enfant: 700, saisons: [{ id: "h", net: 1200 }] });
    t.trajets.push({ id: n(400), entite_id: e, partenaire_id: partenaire, de: "Koh Exemple", vers: "Phi Exemple", mode: "ferry", depart: "08:00", arrivee: "09:30", duree: "1 h 30", periode: "toute l'année", bebe: "gratuit", actif: true, prix_adulte: 900, prix_enfant: 600 });
    t.trajets_nets.push({ trajet_id: n(400), entite_id: e, net_adulte: 650, net_enfant: 400 });
    t.reservations.push({ id: n(500), entite_id: e, dossier_id: n(200), prestation_id: n(300), trajet_id: null, partenaire_id: partenaire, libelle: `Tour ${i}`, date_service: "2026-12-12", heure_pickup: "09:00", lieu_pickup: "Hôtel Exemple", personnes: { adultes: 2, enfants: 1 }, statut: "confirme", montant_vente: 4000, paye_sur_place: true, notes: "Sous le net", vol: "FD3217", drop_off: "Hôtel Exemple", sieges: "1", sieges_bebe: "0", bagages: "2", remarques: "Meet at the pier.", modele_voucher: null, created_at: "2026-11-01T00:00:00Z" });
    t.reservations_nets.push({ reservation_id: n(500), entite_id: e, net_prevu: 2800, net_paye: 2800, paye_le: "2026-12-01", commission_prevue: 400, commission_recue: 100, commission_recue_le: "2026-12-02" });
    t.documents.push({ id: n(600), entite_id: e, dossier_id: n(200), type: "facture", date_emission: "2026-11-05", envoye_le: "2026-11-06", contenu: { lignes: [{ kind: "prestation", titre: "Tour 4 îles", qte: 2, unite: 1500, date_service: "2026-12-12", partenaire_id: partenaire }, { kind: "texte", titre: "Merci" }, { kind: "autre", titre: "Remise", montant: -200, offert: false }] } });
    t.paiements.push({ id: n(700), entite_id: e, dossier_id: n(200), date: "2026-11-07", montant: 3000, type: "acompte", moyen: "virement", origine_montant: 80, origine_devise: "CHF", note: "reçu par Wise" });
  }
  return t;
}
const TOUS = ["clients.lire", "dossiers.lire", "dossiers.ecrire", "partenaires.lire", "partenaires.nets", "finances.voir", "reglages.ecrire"];
const contexte = (permissions = TOUS, o = {}) => {
  const base = donnees();
  return { lecture: true, entiteId: A.id, permissions, charger: async (t) => base[t] || [], vouchers: { permis: true, entites: [{ id: A.id, fonctionnement: "excursions" }, { id: B.id, fonctionnement: "taxi" }] }, ...o };
};
const unifie = (permA = TOUS, permB = TOUS) => contexte(permA, { entites: [A, B], permissionsPar: { [A.id]: permA, [B.id]: permB } });
const demande = (table, o = {}) => ({ table, filtres: [], colonnes: "", tri: "", sens: "", limite: 0, debut: 0, ...o });
const toutes = (table) => Object.keys(TABLES[table].colonnes).join(",");
const lis = async (table, ctx, o = {}, memo = {}) => (await lireDonnees(demande(table, o), ctx, memo)).resultat;

// ---- Une lecture par table de la liste blanche ---------------------------------------------------------------------------------------
const ATTENDU = {
  clients: { client: refDe("C", u(100)), prenom: "Zoé0", nom: "Dupont0" },
  dossiers: { dossier: refDe("D", u(200)), reference: "X-2026-0000", client_nom: "Zoé0 Dupont0", annule: false },
  reservations: { reservation: refDe("R", u(500)), dossier_reference: "X-2026-0000", libelle: "Tour 0", date: "2026-12-12" },
  partenaires: { partenaire: refDe("S", P1), nom: "Bateau Exemple 0", categorie: "bateau" },
  prestations: { ref: refDe("P", u(300)), famille: "excursion", libelle: "4 îles 0" },
  trajets: { ref: refDe("T", u(400)), de: "Koh Exemple", vers: "Phi Exemple", mode: "ferry" },
  lignes_facture: { dossier: refDe("D", u(200)), type: "facture", titre: "Tour 4 îles", qte: 2, montant: 3000 },
  paiements: { dossier: refDe("D", u(200)), date: "2026-11-07", montant: 3000, moyen: "virement" },
  vouchers: { reservation: refDe("R", u(500)), lieu_pickup: "Hôtel Exemple", drop_off: "Hôtel Exemple" },
};
for (const table of NOMS_TABLES) {
  test(`lire_donnees : ${table} se lit, avec les colonnes habituelles et rien d'une autre entreprise`, async () => {
    const r = await lis(table, contexte());
    assert.equal(r.erreur, undefined, JSON.stringify(r));
    assert.equal(r.total, table === "lignes_facture" ? 2 : 1, "la seule ligne de l'entreprise active (deux lignes de facture)");
    for (const [k, v] of Object.entries(ATTENDU[table])) assert.deepEqual(r.lignes[0][k], v, `${table}.${k}`);
    assert.doesNotMatch(JSON.stringify(r), /Zoé1|Zoé2|X-2026-000[12]|Bateau Exemple [12]|4 îles [12]|Tour [12]/, "jamais une autre entreprise");
    assert.equal(ATTENDU[table] && Object.keys(ATTENDU).length, NOMS_TABLES.length, "un attendu par table de la liste blanche");
  });
}

// ---- Matrice des droits ---------------------------------------------------------------------------------------------------------------
const CLASSE = {
  montant: ["finances.voir"],
  partenaire: ["partenaires.lire"],
  net: ["partenaires.lire", "partenaires.nets", "finances.voir"],
  libre: ["partenaires.lire", "partenaires.nets", "finances.voir"],
  "": [],
};
const ROLES = {
  administratrice: TOUS,
  sans_nets: TOUS.filter((d) => d !== "partenaires.nets"),
  sans_finances: TOUS.filter((d) => d !== "finances.voir"),
  sans_partenaires: TOUS.filter((d) => d !== "partenaires.lire"),
  sans_dossiers: TOUS.filter((d) => !d.startsWith("dossiers.")),
  sans_clients: TOUS.filter((d) => !d.startsWith("clients.")),
  vouchers_seul: [...TOUS, "vouchers.seul"],
  rien: [],
};
const lisible = (perms, t) => !perms.includes("vouchers.seul") && TABLES[t].droits.every((g) => g.some((d) => perms.includes(d)));

test("matrice rôle × table × colonne : une colonne ne sort que si la personne a tous ses droits", async () => {
  for (const [role, perms] of Object.entries(ROLES)) {
    for (const table of NOMS_TABLES) {
      const r = await lis(table, contexte(perms), { colonnes: toutes(table) });
      if (!lisible(perms, table) || (table === "vouchers" && perms.includes("vouchers.seul"))) {
        assert.equal(r.erreur, "table_non_permise", `${role} / ${table}`);
        continue;
      }
      const sorties = new Set(r.lignes.flatMap((l) => Object.keys(l)));
      for (const [nom, col] of Object.entries(TABLES[table].colonnes)) {
        const permise = CLASSE[col.classe].every((d) => perms.includes(d));
        if (!permise) assert.ok(!sorties.has(nom), `${role} / ${table}.${nom} ne sort pas`);
      }
      assert.deepEqual((r.colonnes_indisponibles || []).slice().sort(), Object.entries(TABLES[table].colonnes).filter(([, c]) => !CLASSE[c.classe].every((d) => perms.includes(d))).map(([n]) => n).sort(), `${role} / ${table} : les colonnes refusées sont dites`);
    }
  }
});

test("matrice : avec tous les droits, chaque colonne remplie sort (la liste blanche n'a pas de colonne morte)", async () => {
  for (const table of NOMS_TABLES) {
    const r = await lis(table, contexte(), { colonnes: toutes(table) });
    const sorties = new Set(r.lignes.flatMap((l) => Object.keys(l)));
    const jamais = Object.keys(TABLES[table].colonnes).filter((n) => !sorties.has(n) && !["offre"].includes(n));
    assert.deepEqual(jamais, [], table);
  }
});

test("sans « finances.voir » aucun montant, sans « partenaires.nets » aucun net ni commission : aucun nombre interdit dans le résultat", async () => {
  // Les montants du jeu d'essai (ventes, totaux, paiements) et les nets et commissions.
  const MONTANTS = [8000, 3000, 5000, 4000, 1500, 900, 600, 80, 45, 123];
  const NETS = [1100, 700, 650, 2800, 400, 100];
  for (const table of NOMS_TABLES) {
    for (const [perms, interdits] of [[ROLES.sans_finances, [...MONTANTS, ...NETS]], [ROLES.sans_nets, NETS]]) {
      const r = await lis(table, contexte(perms), { colonnes: toutes(table) });
      for (const l of r.lignes || []) {
        for (const [k, v] of Object.entries(l)) if (typeof v === "number") assert.ok(!interdits.includes(v), `${table}.${k} = ${v}`);
        assert.doesNotMatch(Object.keys(l).join(" "), perms === ROLES.sans_nets ? /\bnet|commission/ : /montant|prix|total|recu|reste|devise|\bnet|commission_/, table);
      }
    }
  }
});

test("jamais de coordonnées bancaires, de contrat ni de texte de paiement, quel que soit le droit", async () => {
  for (const table of NOMS_TABLES) {
    const r = await lis(table, contexte(), { colonnes: toutes(table) });
    assert.doesNotMatch(JSON.stringify(r), /CH93|56789|"banque"|"iban"|"contrat"/, table);
  }
  assert.doesNotMatch(Object.values(SELECTS).join(" "), /banque|contrat|\bpaiement\b/, "les colonnes ne sont même pas lues en base");
  assert.match((await lis("clients", contexte(), { colonnes: "notes" })).lignes[0].notes, /numéro masqué/);
});

test("espace unifié : les droits sont ceux de l'entreprise de chaque ligne, qui est marquée", async () => {
  const ctx = unifie(TOUS, ROLES.sans_nets);
  const r = await lis("prestations", ctx, { colonnes: "libelle,prix_vente,net,partenaire", tri: "libelle" });
  assert.equal(r.total, 2);
  assert.deepEqual(r.lignes.map((l) => [l.entreprise, l.net, l.partenaire]), [["Secret", 1100, "Bateau Exemple 0"], ["Taxi", undefined, "Bateau Exemple 1"]]);
  // Un filtre sur une colonne interdite d'une entreprise écarte ses lignes : un net caché ne se devine pas.
  const f = await lis("prestations", ctx, { filtres: [{ colonne: "net", op: "entre", valeur: "0", jusqua: "99999" }], colonnes: "libelle,net" });
  assert.deepEqual(f.lignes.map((l) => l.entreprise), ["Secret"]);
  // Aucun droit dans une entreprise : ses lignes ne sortent pas.
  const seule = await lis("reservations", unifie(TOUS, ROLES.sans_dossiers));
  assert.deepEqual(seule.lignes.map((l) => l.entreprise), ["Secret"]);
});

test("filtrer ou trier sur une colonne non permise est refusé", async () => {
  const sans = contexte(ROLES.sans_finances);
  for (const o of [{ filtres: [{ colonne: "total", op: "egal", valeur: "8000", jusqua: "" }] }, { tri: "total" }]) assert.equal((await lis("dossiers", sans, o)).erreur, "colonne_non_permise");
  assert.equal((await lis("dossiers", sans, { filtres: [{ colonne: "mot_de_passe", op: "egal", valeur: "x", jusqua: "" }] })).erreur, "colonne_inconnue");
  assert.equal((await lis("dossiers", sans, { colonnes: "dossier,secret" })).erreur, "colonne_inconnue");
  assert.equal((await lis("journal", sans)).erreur, "table_inconnue");
});

test("une conversation WhatsApp lue dans l'échange ferme les nets, commissions et textes libres, pas le reste", async () => {
  const memo = { boiteLue: true };
  const r = await lis("reservations", contexte(), { colonnes: "libelle,prix_vente,net_prevu,notes" }, memo);
  assert.deepEqual(Object.keys(r.lignes[0]).sort(), ["libelle", "prix_vente", "reservation"]);
  assert.equal((await lis("prestations", contexte(), { filtres: [{ colonne: "net", op: "entre", valeur: "0", jusqua: "" }] }, memo)).erreur, "colonne_fermee");
});

test("lignes de facture : les remises en négatif, en pourcentage sur ce qui nous est payé ; le reste jamais négatif ni dû sur un dossier annulé", async () => {
  const contenu = { lignes: [{ kind: "prestation", titre: "Tour", qte: 2, unite: 1500 }, { kind: "prestation", titre: "Sur place", montant: 900, paye_sur_place: true }, { kind: "remise", titre: "Fidélité", pct: 10 }, { kind: "remise", titre: "Geste", montant: 200 }] };
  const base = { documents: [{ entite_id: A.id, dossier_id: u(200), type: "facture", contenu }], dossiers: [{ id: u(200), entite_id: A.id, annule: false }, { id: u(201), entite_id: A.id, annule: true }, { id: u(202), entite_id: A.id, annule: false }], dossiers_resume: [{ dossier_id: u(200), entite_id: A.id, total: 8000, recu: 3000 }, { dossier_id: u(201), entite_id: A.id, total: 8000, recu: 3000, a_rembourser: 3000 }, { dossier_id: u(202), entite_id: A.id, total: 1000, recu: 1200, trop_percu: 200 }] };
  const ctx = contexte(TOUS, { charger: async (t) => base[t] || [] });
  const l = await lis("lignes_facture", ctx, { colonnes: "titre,montant", tri: "numero_ligne" });
  assert.deepEqual(l.lignes.map((x) => x.montant), [3000, 900, -300, -200]);
  const d = await lis("dossiers", ctx, { colonnes: "reste,trop_percu,a_rembourser", tri: "dossier" });
  assert.deepEqual(d.lignes.map((x) => [x.reste, x.trop_percu, x.a_rembourser]), [[5000, undefined, undefined], [0, undefined, 3000], [0, 200, undefined]]);
});

test("une discussion liée à WhatsApp ferme les nets et les notes, pas le reste", async () => {
  const ctx = contexte(TOUS, { lieeWhatsApp: true });
  assert.equal((await lis("prestations", ctx, { colonnes: "libelle,net" })).erreur, undefined);
  assert.deepEqual(Object.keys((await lis("prestations", ctx, { colonnes: "libelle,prix_vente,net" })).lignes[0]).sort(), ["libelle", "prix_vente", "ref"]);
  assert.equal((await lis("reservations", ctx, { tri: "net_prevu" })).erreur, "colonne_fermee");
});

test("même titre dans les deux entreprises : la référence est demandée, jamais choisie ; sans la table, les consignes ne citent pas l'outil", () => {
  const deux = [PROC[0], { ...PROC[1], titre: "Tour à la journée" }];
  const ctx = { ...unifie(), procedures: deux };
  assert.equal(consulterProcedure({ procedure: "Tour à la journée" }, ctx).resultat.erreur, "plusieurs_procedures");
  assert.equal(proposerProcedure({ procedure: "Tour à la journée", titre: "Tour à la journée", quand: "Un tour", corps: "Un nouveau texte du tour.", raison: "" }, ctx).erreur, "plusieurs_procedures");
  assert.equal(consulterProcedure({ procedure: Q(901) }, ctx).resultat.entreprise, "Taxi");
  assert.doesNotMatch(blocProcedures(contexte(), { lecture: true }), /proposer_procedure/);
});

test("filtres : contient sans accents, parmi, entre dates, référence et heure", async () => {
  const ctx = contexte();
  const un = async (table, colonne, op, valeur, jusqua = "") => (await lis(table, ctx, { filtres: [{ colonne, op, valeur, jusqua }] })).total;
  assert.equal(await un("clients", "prenom", "contient", "zoe"), 1);
  assert.equal(await un("clients", "prenom", "egal", "ZOÉ0"), 1);
  assert.equal(await un("reservations", "statut", "parmi", "demande | confirme"), 1);
  assert.equal(await un("reservations", "date", "entre", "2026-12-01", "2026-12-31"), 1);
  assert.equal(await un("reservations", "date", "entre", "2026-12-13"), 0);
  assert.equal(await un("reservations", "date", "contient", "2026-12"), 1);
  assert.equal(await un("reservations", "dossier", "egal", refDe("D", u(200))), 1);
  assert.equal(await un("trajets", "depart", "entre", "07:00", "08:30"), 1);
  assert.equal(await un("dossiers", "annule", "egal", "non"), 1);
  for (const mauvais of [["date", "egal", "12.12.2026"], ["adultes", "egal", "deux"], ["date", "entre", ""], ["adultes", "contient", "2"]]) {
    assert.equal((await lis("reservations", ctx, { filtres: [{ colonne: mauvais[0], op: mauvais[1], valeur: mauvais[2], jusqua: "" }] })).erreur, "filtre_invalide", mauvais.join(" "));
  }
});

test("pagination : 50 lignes au plus, « suite » donne la page d'après, un balayage tronqué le dit", async () => {
  const lignes = Array.from({ length: 130 }, (_, i) => ({ id: u(1000 + i), entite_id: A.id, de: `Lieu ${i}`, vers: "Là", mode: "ferry", depart: "08:00", arrivee: "09:00", actif: true }));
  const ctx = contexte(TOUS, { charger: async (t) => (t === "trajets" ? lignes : []) });
  const p1 = await lis("trajets", ctx, { limite: 500, tri: "de" });
  assert.deepEqual([p1.total, p1.rendues, p1.suite], [130, 50, 50]);
  assert.equal(p1.lignes[0].de, "Lieu 0");
  const p3 = await lis("trajets", ctx, { limite: 50, debut: 100, tri: "de" });
  assert.deepEqual([p3.rendues, p3.suite], [30, undefined]);
  assert.equal((await lis("trajets", contexte(TOUS, { lireTable: async () => ({ lignes, tronque: true }) }))).tronque, true);
});

// ---- Par la boucle d'outils : définition, droits, montants ------------------------------------------------------------------------------
test("outils : lire_donnees et les procédures n'existent que posés par la fonction, jamais dans la préparation WhatsApp", () => {
  const noms = (ctx) => outilsDuContexte(ctx).map((o) => o.name);
  assert.ok(!noms({ permissions: TOUS }).includes("lire_donnees"));
  assert.ok(!noms({ permissions: TOUS }).includes("consulter_procedure"));
  const ctx = contexte(TOUS, { procedures: [] });
  assert.ok(["lire_donnees", "consulter_procedure", "proposer_procedure"].every((n) => noms(ctx).includes(n)));
  assert.ok(!noms(contexte(ROLES.sans_nets.filter((d) => d !== "reglages.ecrire"), { procedures: [] })).includes("proposer_procedure"));
  assert.ok(!noms(contexte(ROLES.vouchers_seul)).includes("lire_donnees"));
  assert.ok(!outilsPour(TOUS).some((o) => ["lire_donnees", "consulter_procedure"].includes(o.name)));
  assert.ok(!outilsWhatsapp().some((o) => ["lire_donnees", "consulter_procedure", "proposer_procedure"].includes(o.name)));
});

test("définition : une table ou une colonne que la personne ne voit pas n'est pas annoncée", () => {
  const d = (perms) => outilLecture(perms, { vouchers: true }).description;
  assert.match(d(TOUS), /paiements.*montant/);
  assert.match(d(TOUS), /net_prevu/);
  assert.doesNotMatch(d(ROLES.sans_finances), /paiements|lignes_facture|prix_vente|net_prevu|total/);
  assert.doesNotMatch(d(ROLES.sans_nets), /net_prevu|commission|\bnotes\b/);
  assert.equal(outilLecture([]), null);
  assert.deepEqual(outilLecture(ROLES.sans_finances).input_schema.properties.table.enum.includes("paiements"), false);
  assert.equal(peutLireDonnees({ lecture: true, entiteId: A.id, permissions: [] }), false);
});

test("executer : l'outil passe par la boucle, les nets rendus deviennent des montants internes, les prix une source", async () => {
  const ctx = contexte(TOUS, { procedures: [] });
  const memo = memoDepuis([]);
  const r = await executer("lire_donnees", demande("prestations", { colonnes: "libelle,prix_vente,net" }), ctx, memo);
  assert.equal(r.erreur, false);
  assert.ok(memo.internes.has(1100), "le net lu ne passe jamais dans une réponse au client");
  assert.ok(memo.prix.has(1500));
  assert.ok(memo.refs.has(refDe("P", u(300))));
  assert.equal((await executer("lire_donnees", demande("paiements"), contexte(ROLES.sans_finances), memoDepuis([]))).erreur, true);
  assert.equal((await executer("lire_donnees", { table: "prestations" }, contexte(), memoDepuis([]))).erreur, false, "les champs oubliés sont posés vides");
  assert.equal((await executer("lire_donnees", demande("prestations"), { permissions: TOUS, entiteId: A.id }, memoDepuis([]))).contenu.erreur, "outil_non_permis");
});

// ---- La lecture en base (lecture-source.js), sur un faux client Supabase -------------------------------------------------------------
function fauxSb(reponses = {}) {
  const appels = [];
  const from = (table) => {
    const a = { table, filtres: [] };
    appels.push(a);
    const q = new Proxy(
      {},
      {
        get(_, k) {
          if (k === "then") return (ok) => ok(reponses[table] ? reponses[table](a) : { data: [], error: null });
          return (...args) => {
            if (k === "select") a.select = args[0];
            else if (k === "range") a.range = args;
            else a.filtres.push([k, ...args]);
            return q;
          };
        },
      }
    );
    return q;
  };
  return { sb: { from }, appels };
}

test("lecture en base : colonnes de la liste blanche, entreprises filtrées, référence en intervalle, jamais d'écriture", async () => {
  const { sb, appels } = fauxSb();
  const ctx = contexte(TOUS, { lireTable: creerLireTable(sb) });
  await lis("reservations", ctx, { filtres: [{ colonne: "dossier", op: "egal", valeur: "D-0000000a", jusqua: "" }, { colonne: "date", op: "entre", valeur: "2026-12-01", jusqua: "" }, { colonne: "libelle", op: "contient", valeur: "Île verte", jusqua: "" }] });
  const a = appels.find((x) => x.table === "reservations");
  assert.equal(a.select, SELECTS.reservations);
  assert.deepEqual(a.filtres.find((f) => f[0] === "in"), ["in", "entite_id", [A.id]]);
  assert.ok(a.filtres.some((f) => f[0] === "gte" && f[1] === "dossier_id" && f[2].startsWith("0000000a-")));
  assert.ok(a.filtres.some((f) => f[0] === "gte" && f[1] === "date_service" && f[2] === "2026-12-01"));
  assert.ok(a.filtres.filter((f) => f[0] === "ilike" && f[1] === "libelle").every((f) => /^%[a-z0-9_]+%$/.test(f[2])), "motifs larges, sans caractère spécial");
  assert.ok(appels.every((x) => !x.filtres.some((f) => ["insert", "update", "delete", "upsert", "rpc"].includes(f[0]))));
  await assert.rejects(creerLireTable(sb)({ table: "profils" }), /table_inconnue/);
});

test("lecture en base : un montant ou un net n'est jamais filtré côté base, la fiche client partagée reste lisible", async () => {
  const partage = { ...donnees().clients[2], id: u(150), entite_id: AUTRE, dossiers: [{ entite_id: A.id }] };
  const { sb, appels } = fauxSb({ clients: (a) => ({ data: a.filtres.some((f) => f[0] === "not") ? [partage] : [], error: null }) });
  const ctx = contexte(TOUS, { lireTable: creerLireTable(sb) });
  const r = await lis("clients", ctx, { colonnes: "nom" });
  assert.equal(r.total, 1, "le client d'une autre entreprise qui a un dossier ici");
  assert.ok(appels.some((x) => x.select.includes("dossiers!dossiers_client_fkey!inner(entite_id)")));
  await lis("prestations", ctx, { filtres: [{ colonne: "prix_vente", op: "egal", valeur: "1500", jusqua: "" }] });
  assert.ok(appels.filter((x) => x.table === "prestations").every((x) => !x.filtres.some((f) => f[1] === "prix_vente")));
});

test("lecture en base : la table des procédures absente rend null, une autre panne une liste vide", async () => {
  const avec = (error) => fauxSb({ agent_procedures: () => ({ data: null, error }) }).sb;
  assert.equal(await lireProcedures(avec({ code: "42P01", message: 'relation "agent_procedures" does not exist' }), [A.id]), null);
  assert.deepEqual(await lireProcedures(avec({ code: "500", message: "panne" }), [A.id]), []);
});

// ---- Procédures ------------------------------------------------------------------------------------------------------------------------
const PROC = [
  { id: u(900), entite_id: A.id, titre: "Tour à la journée", quand: "Un tour avec un chauffeur", corps: "Pickup et dépose au même hôtel.", actif: true, modifie_le: "2026-12-01T00:00:00Z" },
  { id: u(901), entite_id: B.id, titre: "Course de nuit", quand: "Une course après 22 h", corps: "Demander le numéro de chambre.", actif: true, modifie_le: "2026-12-01T00:00:00Z" },
  { id: u(902), entite_id: AUTRE, titre: "Secret d'ailleurs", quand: "Jamais", corps: "Contenu d'une autre entreprise.", actif: true, modifie_le: "2026-12-01T00:00:00Z" },
  { id: u(903), entite_id: A.id, titre: "Ancienne méthode", quand: "Avant", corps: "Ne plus faire.", actif: false, modifie_le: "2026-12-01T00:00:00Z" },
];
const Q = (n) => `Q-${u(n).replace(/-/g, "").slice(0, 8)}`;

test("consulter_procedure : le corps de la sienne seulement, jamais d'une autre entreprise ni d'une désactivée", () => {
  const ctx = contexte(TOUS, { procedures: PROC });
  assert.equal(consulterProcedure({ procedure: Q(900) }, ctx).resultat.corps, "Pickup et dépose au même hôtel.");
  assert.equal(consulterProcedure({ procedure: "tour a la journee" }, ctx).resultat.titre, "Tour à la journée");
  for (const autre of [Q(901), Q(902), Q(903), "Secret d'ailleurs"]) {
    const r = consulterProcedure({ procedure: autre }, ctx).resultat;
    assert.equal(r.erreur, "procedure_introuvable", autre);
    assert.doesNotMatch(JSON.stringify(r), /ailleurs|Course de nuit|Ancienne/);
  }
  const deux = contexte(TOUS, { entites: [A, B], permissionsPar: { [A.id]: TOUS, [B.id]: TOUS }, procedures: PROC });
  assert.equal(consulterProcedure({ procedure: Q(901) }, deux).resultat.entreprise, "Taxi", "les deux entreprises de l'espace unifié");
  assert.equal(consulterProcedure({ procedure: Q(902) }, deux).resultat.erreur, "procedure_introuvable");
});

test("consignes : les titres et la ligne « quand » seulement, jamais le corps", () => {
  const bloc = blocProcedures(contexte(TOUS, { procedures: PROC }), { lecture: true });
  assert.match(bloc, /Tour à la journée : Un tour avec un chauffeur/);
  assert.doesNotMatch(bloc, /même hôtel|Course de nuit|ailleurs|Ancienne méthode/);
  assert.match(bloc, /ne devine jamais/);
  assert.match(bloc, /proposer_procedure/);
  assert.doesNotMatch(blocProcedures(contexte(ROLES.sans_nets.filter((d) => d !== "reglages.ecrire"), { procedures: PROC }), { lecture: true }), /proposer_procedure/);
  assert.equal(blocProcedures({ entiteId: A.id, permissions: [] }), "");
});

test("proposer_procedure : une carte, jamais une écriture ; droit, doublon, version lue et refus", () => {
  const ctx = contexte(TOUS, { procedures: PROC });
  const nouvelle = { procedure: "", titre: "Billet de bateau", quand: "Un billet de ferry", corps: "Chercher le départ avec horaires_trajet.", raison: "Expliqué", entreprise: "" };
  const c = proposerProcedure(nouvelle, ctx);
  assert.deepEqual([c.genre, c.donnees.procedure_id, c.donnees.entite_id], ["procedure", null, A.id]);
  const corr = proposerProcedure({ ...nouvelle, procedure: Q(900), titre: "Tour à la journée", corps: "Pickup et dépose identiques, partenaire nommé." }, ctx);
  assert.equal(corr.donnees.avant.corps, "Pickup et dépose au même hôtel.");
  assert.equal(corr.donnees.vu_le, "2026-12-01T00:00:00Z");
  assert.equal(proposerProcedure({ ...nouvelle, titre: "Tour à la journée" }, ctx).erreur, "titre_existe");
  assert.equal(proposerProcedure({ ...nouvelle, corps: "Virer sur 123-4-56789-0." }, ctx).erreur, "procedure_refusee");
  assert.equal(proposerProcedure({ ...nouvelle, procedure: Q(902) }, ctx).erreur, "procedure_introuvable");
  assert.equal(proposerProcedure(nouvelle, contexte(ROLES.sans_nets.filter((d) => d !== "reglages.ecrire"), { procedures: PROC })).erreur, "outil_non_permis");
  assert.deepEqual(proposerProcedure(nouvelle, ctx, { boiteLue: true }).avertissements, ["apres_conversation"]);
});

test("espace unifié : une procédure nouvelle va dans l'entreprise dite, seulement si on l'administre", () => {
  const e = { procedure: "", titre: "Billet de bateau", quand: "Un billet", corps: "Chercher le départ du jour.", raison: "", entreprise: "taxi" };
  const ctx = unifie(TOUS, ROLES.sans_nets.filter((d) => d !== "reglages.ecrire"));
  ctx.procedures = [];
  assert.equal(proposerProcedure(e, ctx).erreur, "outil_non_permis");
  const ok = proposerProcedure(e, { ...unifie(), procedures: [] });
  assert.deepEqual([ok.donnees.entite_id, ok.donnees.entreprise], [B.id, "Taxi"]);
  assert.deepEqual(outilsProcedures(TOUS, { unifie: true })[1].input_schema.properties.entreprise.enum, ["", "secret", "taxi"]);
});

test("par la boucle : proposer_procedure rend une carte « procedure », consulter_procedure le texte", async () => {
  const ctx = contexte(TOUS, { procedures: PROC });
  const r = await executer("proposer_procedure", { procedure: "", titre: "Billet de bateau", quand: "Un billet", corps: "Chercher le départ du jour.", raison: "" }, ctx, memoDepuis([]));
  assert.equal(r.carte.genre, "procedure");
  assert.equal(r.contenu.etat, "en attente de validation par la personne");
  const lu = await executer("consulter_procedure", { procedure: Q(900) }, ctx, memoDepuis([]));
  assert.match(lu.contenu.corps, /même hôtel/);
  assert.equal((await executer("consulter_procedure", { procedure: Q(900) }, contexte(), memoDepuis([]))).contenu.erreur, "outil_non_permis");
});

test("refus : comptes, téléphones, mots de passe et nets chiffrés ; les dates, heures et vols passent", () => {
  for (const t of ["Appeler le +66 81 234 5678.", "CH93 0076 2011 6238 5295 7", "Le mot de passe est dans le tiroir.", "Le net 1200 du tour.", "Commission de 300 par personne."]) assert.ok(raisonRefus(t), t);
  for (const t of ["Départ du 09.12.2026 à 14:00.", "Le 2026-12-09 à 9:00, 12 personnes.", "Vol FD3217, 2 bagages.", "Le prix net ne se dit jamais au client."]) assert.equal(raisonRefus(t), null, t);
  assert.equal(validerProcedure({ titre: "Ok", quand: "Quand", corps: "Un corps assez long." }).erreur, "titre_court");
  assert.equal(validerProcedure({ titre: "Titre", quand: "Quand", corps: "x".repeat(2001) }).champ, "corps");
});

test("démonstration : droits, titre unique, version lue, limites, et la phrase qui fait proposer", () => {
  const data = {};
  let n = 0;
  const lp = (perms) => proceduresLocales({ data, permsDe: () => perms, userId: () => "moi", uid: () => u(2000 + n++) });
  const admin = lp(["reglages.ecrire", "dossiers.ecrire"]);
  data.agent_procedures = proceduresDemo({ entiteId: A.id, uid: () => u(3000 + n++) });
  assert.equal(admin.lister(A.id).length, 3);
  assert.equal(lp(["dossiers.ecrire"]).lister(A.id).length, 3);
  assert.equal(lp(["dossiers.lire"]).lister(A.id).length, 0);
  assert.throws(() => lp(["dossiers.ecrire"]).creer(A.id, { titre: "Autre", quand: "Quand", corps: "Un corps assez long." }), /non_permise/);
  const p = admin.creer(A.id, { titre: "Autre", quand: "Quand", corps: "Un corps assez long." });
  assert.throws(() => admin.creer(A.id, { titre: " autre ", quand: "Quand", corps: "Un corps assez long." }), /titre_existe/);
  admin.modifier(p.id, { corps: "Un nouveau corps assez long." }, p.modifie_le);
  assert.throws(() => admin.modifier(p.id, { corps: "Encore un corps assez long." }, p.modifie_le), /changee/);
  for (let i = 0; i < 40; i++) {
    try {
      admin.creer(A.id, { titre: `Procédure ${i}`, quand: "Quand", corps: "Un corps assez long." });
    } catch (err) {
      assert.match(err.message, /trop_actives/);
    }
  }
  assert.equal(admin.lister(A.id).filter((x) => x.actif).length, 30);
  assert.equal(admin.supprimer(p.id), true);
  assert.deepEqual(procedureDemandee("Ajoute la procédure : Billet de bateau. Chercher le départ du jour."), { titre: "Billet de bateau", quand: "Quand la demande parle de « Billet de bateau »", corps: "Chercher le départ du jour." });
  assert.equal(procedureDemandee("Quel est le prix du bateau ?"), null);
});

test("les règles sont le même fichier côté fonction et côté écran ; la fonction lit tout avec la session", () => {
  assert.equal(lire("supabase/functions/agent/procedures-regles.js"), lire("src/gestion/js/procedures-calc.mjs"));
  const index = lire("supabase/functions/agent/index.ts");
  assert.match(index, /lireTable: creerLireTable\(sb\)/);
  assert.match(index, /await lireProcedures\(sb, idsEntites\)/);
  assert.doesNotMatch(lire("supabase/functions/agent/lecture-source.js"), /admin|SERVICE_ROLE|\.(insert|update|delete|upsert|rpc)\(/);
  for (const f of ["lecture.js", "procedures.js"]) assert.doesNotMatch(lire(`supabase/functions/agent/${f}`), /\.(insert|update|delete|upsert|rpc)\(|SERVICE_ROLE/, f);
});
