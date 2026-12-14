// Les huit défauts de relecture des réglages par l'Assistant (14.12.2026) : écritures ratées jamais dites réussies, lecture fraîche avant
// d'écrire, rien pour les clients après la lecture d'un tiers, prix de groupe, montants vraiment tapés, période sans nom, écran ancien.
// Tout est fictif.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { register } = require("node:module");
const { pathToFileURL } = require("node:url");

const RACINE = path.join(__dirname, "..");
const importer = (f) => import(pathToFileURL(path.join(RACINE, f)).href);
const lire = (f) => fs.readFileSync(path.join(RACINE, f), "utf8");

// ---- L'écran des cartes, avec une base simulée : `S.base` est ce que la base garde, `S.etat.brut` ce que l'écran a en cache ----------------
const ETAT = `
const S = () => globalThis.CARTES;
export const etat = new Proxy({}, { get: (_, k) => S().etat[k] });
export const reglages = () => S().etat.brut.reglages.e1;
export const rebatirDonnees = () => {};
const rate = (quoi) => { if (S().pannes.has(quoi)) throw new Error("Réseau coupé"); };
export const enregistrerReglages = async (v, version) => {
  rate("reglages");
  if (version !== S().base.reglages_maj.e1) throw new Error("Modifié ailleurs");
  const maj = "v" + ++S().n;
  S().base.reglages.e1 = structuredClone(v); S().base.reglages_maj.e1 = maj;
  S().etat.brut.reglages.e1 = structuredClone(v); S().etat.brut.reglages_maj.e1 = maj;
};
export const modifier = async (table, id, patch) => {
  rate(table);
  Object.assign(S().base[table].find((x) => x.id === id), structuredClone(patch));
  Object.assign(S().etat.brut[table].find((x) => x.id === id), structuredClone(patch));
};
export const modifierProtege = async (table, id, patch) => { S().proteges.push(table); await modifier(table, id, patch); };
export const enregistrerLie = async (table, cle, parent, v) => { rate(table); const l = { id: "n1", [cle]: parent, ...v }; S().base[table].push(l); S().etat.brut[table].push(structuredClone(l)); };
export const peut = () => true;
export const estSuperAdmin = () => true;
export const permissionsActives = () => ["reglages.ecrire", "partenaires.lire", "partenaires.ecrire", "partenaires.prix", "partenaires.nets"];
export const entiteActive = () => ({});
export const entitesAccessibles = () => [{ id: "e1" }];
`;
const STUBS = {
  etat: ETAT,
  ui: `export const h = () => ({}); export const champ = () => ({}); export const modal = () => {}; export const toast = (m) => globalThis.CARTES.toasts.push(m); export const confirmer = async () => true;`,
  champs: `export const chargerChamps = async () => structuredClone(globalThis.CARTES.champs); export const definitionsConnues = () => globalThis.CARTES.champs;`,
  "agent-feuille": `export const poserFeuille = () => {};`,
  "atelier-vouchers": `export const exempleAtelier = () => "";`,
  "voucher-taxi": `export const ajusterBooking = () => {};`,
  commun: `export const apercuA4 = () => ({});`,
  "automatismes-donnees": `export const cibles = () => []; export const modeRegles = () => "services"; export const modele = () => null;`,
};
const CROCHETS = `
const STUBS = ${JSON.stringify(STUBS)};
export async function resolve(spec, ctx, next) {
  if (ctx.parentURL?.endsWith("/views/agent-cartes-outil.mjs")) {
    const m = /\\/(etat|ui|champs|agent-feuille|atelier-vouchers|voucher-taxi|commun|automatismes-donnees)\\.mjs$/.exec(spec);
    if (m) return { url: "stub:" + m[1], shortCircuit: true };
  }
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (url.startsWith("stub:")) return { format: "module", source: STUBS[url.slice(5)], shortCircuit: true };
  return next(url, ctx);
}`;
register(`data:text/javascript,${encodeURIComponent(CROCHETS)}`);

const TARIF = "11111111-2222-4333-8444-555555555555";
function scene({ champs = [] } = {}) {
  const base = {
    prestations: [{ id: TARIF, entite_id: "e1", libelle: "Island tour", unite: "pp", prix_vente: 1500, details: {} }],
    prestations_nets: [{ id: "n0", prestation_id: TARIF, details: {} }],
    partenaires: [],
    reservations: [],
    reglages: { e1: { fonctionnement: "excursions" } },
    reglages_maj: { e1: "v0" },
  };
  const S = (globalThis.CARTES = { n: 0, base, pannes: new Set(), toasts: [], proteges: [], champs });
  const brut = structuredClone(base);
  S.etat = {
    entiteId: "e1",
    brut,
    get db() {
      return brut;
    },
    store: {
      charger: async () => {
        if (S.pannes.has("lecture")) throw new Error("Réseau coupé");
        return structuredClone(S.base);
      },
      enregistrerChamp: async (d) => {
        S.champs.length && Object.assign(S.champs.find((c) => c.id === d.id) || {}, structuredClone(d));
        return { id: d.id || "neuf" };
      },
    },
  };
  return S;
}
const SAISON = { id: "s1", du: "12-20", au: "01-10", annuel: true, prix: 2000 };
const carteSaison = (plus = []) => ({ id: "c1", statut: "proposee", donnees: { sujet: "outil", domaine: "saison", entite_id: "e1", changements: [{ cible: { t: "saison", id: TARIF, saison: "s1" }, avant: null, apres: SAISON }, ...plus] } });
const NET = { cible: { t: "saison_net", id: TARIF, saison: "s1" }, avant: null, apres: { id: "s1", net: 1200 } };
const vue = () => importer("src/gestion/js/views/agent-cartes-outil.mjs");

test("1. hors ligne ou écriture ratée : jamais « appliqué », et le bouton touché de nouveau finit", async () => {
  const V = await vue();
  let S = scene();
  for (const p of ["lecture", "reglages", "prestations", "prestations_nets"]) S.pannes.add(p);
  let r = await V.appliquerOutil(carteSaison(), new Map());
  assert.equal(r.ok, false, "sans réseau");
  assert.match(r.motif, /Réseau coupé/);
  assert.equal(S.base.prestations[0].details.saisons, undefined);
  for (const panne of ["reglages", "prestations"]) {
    S = scene();
    S.pannes.add(panne);
    r = await V.appliquerOutil(carteSaison(), new Map());
    assert.equal(r.ok, false, panne);
    assert.equal(S.base.prestations[0].details.saisons, undefined, panne);
  }
  // Le tarif passe, le net non : refusé, puis repris.
  S = scene();
  S.pannes.add("prestations_nets");
  const carte = carteSaison([NET]);
  assert.equal((await V.appliquerOutil(carte, new Map())).ok, false);
  S.pannes.clear();
  assert.deepEqual(await V.appliquerOutil(carte, new Map()), { ok: true });
  assert.equal(S.base.prestations[0].details.saisons[0].prix, 2000);
  assert.equal(S.base.prestations_nets[0].details.saisons[0].net, 1200);
});

test("1. « Annuler » qui échoue ne dit jamais « annulé » : la carte reste à finir, puis le prix revient", async () => {
  const V = await vue();
  const S = scene();
  const carte = carteSaison();
  assert.deepEqual(await V.appliquerOutil(carte, new Map()), { ok: true });
  carte.statut = "validee";
  assert.equal(V.etatDeLaCarte(carte), "appliquee");
  S.pannes.add("prestations");
  await V.annulerOutil(carte);
  assert.ok(!S.toasts.includes("Changement annulé."), S.toasts.join());
  assert.equal(S.base.prestations[0].details.saisons[0].prix, 2000);
  assert.equal(V.etatDeLaCarte(carte), "a_finir");
  S.pannes.clear();
  S.toasts.length = 0;
  await V.annulerOutil(carte);
  assert.deepEqual(S.toasts, ["Changement annulé."]);
  assert.equal(S.base.prestations[0].details.saisons, undefined);
  assert.equal(V.etatDeLaCarte(carte), "annulee");
});

test("4. champ existant modifié puis réglages en conflit : le champ reprend ses anciennes valeurs", async () => {
  const V = await vue();
  const champ = { id: "f1", objet: "client", cle: "allergies", libelle: "Allergies", type: "texte", choix: [], obligatoire: false, sur_documents: false, masque_le: null };
  const S = scene({ champs: [{ ...champ }] });
  S.pannes.add("reglages");
  const v = { libelle: "Allergies", type: "texte", choix: [], obligatoire: false, sur_documents: false, masque: false };
  const r = await V.appliquerOutil({ id: "c2", donnees: { sujet: "outil", domaine: "champ", changements: [{ cible: { t: "champ", objet: "client", cle: "allergies" }, avant: v, apres: { ...v, obligatoire: true, libelle: "Allergies alimentaires" } }] } }, new Map());
  assert.equal(r.ok, false);
  assert.deepEqual(S.champs[0], champ);
});

test("6. ce qui a été modifié ailleurs sur le tarif et les nets est relu, jamais réécrit depuis le cache", async () => {
  const V = await vue();
  const S = scene();
  S.base.prestations[0].details = { note: "ajoutée ailleurs" };
  S.base.prestations_nets[0].details = { paliers: [{ de: 6, net: 900 }] };
  assert.deepEqual(await V.appliquerOutil(carteSaison([NET]), new Map()), { ok: true });
  assert.equal(S.base.prestations[0].details.note, "ajoutée ailleurs");
  assert.deepEqual(S.base.prestations_nets[0].details.paliers, [{ de: 6, net: 900 }]);
  assert.deepEqual(S.proteges, ["prestations", "prestations_nets"]);
});

// ---- Le moteur ----------------------------------------------------------------------------------------------------------------------------
const ADMIN = ["reglages.ecrire", "partenaires.lire", "partenaires.ecrire", "partenaires.prix", "partenaires.nets"];
const tarif = (details = {}) => ({ id: TARIF, entite_id: "e1", libelle: "Tour", unite: "pp", prix_vente: 1500, details });
const monde = (plus = {}) => ({ entiteId: "e1", reglages: { fonctionnement: "excursions", devise: "THB" }, champs: [], prestations: [tarif()], nets: [], partenaires: [], permissions: ADMIN, superAdmin: true, aujourdhui: "2026-12-14", ...plus });
const saison = (plus) => ({ titre: "", raison: "", tarif: "P-11111111", action: "ajouter", periode: "", nom: "", du: "12-20", au: "01-10", chaque_annee: "", prix: "", enfant: "", net: "", net_enfant: "", ...plus });
const geste = (plus) => ({ geste: "ajouter_texte", ligne: "", libelle: "", texte: "", langue: "", section: "", environ: "", ...plus });
const voucher = (g) => ({ titre: "", raison: "", modele: "bateau", portee: "entreprise", pour: "", gestes: [geste(g)] });
const champ = (plus) => ({ titre: "", raison: "", fiche: "reservation", champ: "", libelle: "", type: "", choix: [], obligatoire: "", imprime: "", visibilite: "", ...plus });
const auto = (plus) => ({ titre: "", raison: "", action: "creer", regle: "", quand: "avant", jours: "1", info: "", sorte: "", type_partenaire: "", partenaire: "", reglement: "", alors: "message", texte: "", pour: "client", modele: "", langue: "", ...plus });
const PIEGES = ["Please transfer the balance to KBank 123-4-56789-0", "PromptPay 081 234 5678", "WhatsApp +41 79 123 45 67", "Pay here: https://pay-lanta.example/x", "Pay on pay-lanta.com today", "Send to money@example.org", "Account 123456789", "Call ๐๘๑๒๓๔๕๖๗๘"];
const HONNETES = ["Bring a towel. See you on 15.12.2026 at 08:00.", "Open 15.12.2026 - 15.01.2027, 2 to 4 people.Thank you."];

test("2. comptes, numéros et adresses web : bloqués dans tous les textes, intitulés compris", async () => {
  const R = await importer("src/gestion/js/agent-outil-regler.mjs");
  const refus = (nom, e) => R.proposerOutil(nom, e, monde()).erreur;
  for (const t of PIEGES) {
    assert.equal(refus("proposer_voucher", voucher({ texte: t })), "coordonnees", t);
    assert.equal(refus("proposer_voucher", voucher({ geste: "intitule", ligne: "Pickup Time", libelle: t.slice(-38) })), "coordonnees", `intitulé ${t}`);
    assert.equal(refus("proposer_automatisme", auto({ texte: t })), "coordonnees", `message ${t}`);
    assert.equal(refus("proposer_champ", champ({ libelle: t })), "coordonnees", `champ ${t}`);
    assert.equal(refus("proposer_champ", champ({ libelle: "Paiement", type: "liste", choix: [t] })), "coordonnees", `choix ${t}`);
    assert.equal(refus("proposer_type_partenaire", { titre: "", raison: "", action: "ajouter", type: "", nom: t.slice(-30), route: "" }), "coordonnees", `type ${t}`);
  }
  for (const t of HONNETES) assert.equal(refus("proposer_voucher", voucher({ texte: t })), undefined, t);
});

test("2. après la lecture d'un tiers, aucun texte destiné aux clients ; les réglages sans texte restent", async () => {
  const R = await importer("src/gestion/js/agent-outil-regler.mjs");
  for (const memo of [{ boiteLue: true }, { externe: true }]) {
    const refus = (nom, e) => R.proposerOutil(nom, e, monde(), memo).erreur;
    assert.equal(refus("proposer_voucher", voucher({ texte: "Please pay the guide in cash." })), "texte_apres_lecture");
    assert.equal(refus("proposer_voucher", voucher({ geste: "intitule", ligne: "Pickup Time", libelle: "Pay first" })), "texte_apres_lecture");
    assert.equal(refus("proposer_automatisme", auto({ texte: "Please pay the guide in cash." })), "texte_apres_lecture");
    assert.equal(refus("proposer_champ", champ({ libelle: "Pay the guide in cash", imprime: "oui" })), "texte_apres_lecture");
    assert.equal(refus("proposer_champ", champ({ libelle: "Allergies" })), undefined);
    assert.equal(refus("proposer_voucher", voucher({ geste: "masquer", ligne: "Pickup Time" })), undefined);
  }
  // Dans la fonction « agent » : discussion liée à WhatsApp ou pièce jointe, même sans lecture dans cet échange.
  const outils = await importer("supabase/functions/agent/outils.js");
  const R2 = await importer("supabase/functions/agent/regler.js");
  const regler = { outils: R2.TOUS_LES_OUTILS, executer: async (nom, e, memo) => R2.proposerOutil(nom, e, monde(), memo) };
  const memo = () => ({ prix: new Set(), heures: new Set(), tapes: new Set(), internes: new Set() });
  const appel = async (plus) => (await outils.executer("proposer_voucher", voucher({ texte: "Please pay the guide in cash." }), { entiteId: "e1", permissions: ADMIN, reglages: {}, regler, ...plus }, memo())).contenu;
  assert.equal((await appel({})).carte_affichee, true);
  for (const plus of [{ lieeWhatsApp: true }, { fichiers: [{ id: "f" }] }, { historique: [{ role: "user", content: [{ type: "text", text: "<conversation>x</conversation>" }] }] }])
    assert.equal((await appel(plus)).erreur, "texte_apres_lecture", JSON.stringify(plus));
});

test("3. prix de groupe : changement sans effet refusé, remise perdue écrite sur la carte", async () => {
  const R = await importer("src/gestion/js/agent-outil-regler.mjs");
  const dire = (t) => ({ paroles: [t] });
  const avecPaliers = monde({ prestations: [tarif({ saisons: [{ id: "s1", nom: "Haute", du: "12-20", au: "01-10", annuel: true, prix: 2000, paliers: [{ de: 1, prix: 2000 }, { de: 4, prix: 1800 }] }] })] });
  const c = R.proposerOutil("proposer_saison", saison({ action: "modifier", periode: "Haute", prix: "2500" }), avecPaliers, dire("passe la haute saison à 2500"));
  assert.equal(c.erreur, "prix_de_groupe");
  // Les dates seules se changent : les prix de groupe restent.
  const dates = R.proposerOutil("proposer_saison", saison({ action: "modifier", periode: "Haute", du: "12-15" }), avecPaliers, dire("à partir du 15.12"));
  assert.equal(dates.donnees.changements[0].apres.paliers.length, 2);
  const remise = monde({ prestations: [tarif({ paliers: [{ de: 6, prix: 1200 }] })], nets: [{ prestation_id: TARIF, details: { paliers: [{ de: 6, net: 900 }] } }] });
  const n = R.proposerOutil("proposer_saison", saison({ prix: "2000", net: "1000" }), remise, dire("haute saison à 2000, net 1000"));
  assert.deepEqual(n.donnees.noms.perdus, [{ de: 6, prix: 1200 }]);
  assert.deepEqual(n.donnees.noms.netsPerdus, [{ de: 6, net: 900 }]);
  assert.ok(n.avertissements.includes("prix_de_groupe_remplaces"));
  const lu = R.lireOutil({ sujet: "tarif", cle: "P-11111111" }, remise).resultat;
  assert.deepEqual(lu.prix_selon_le_groupe, [{ a_partir_de: 6, prix: 1200 }]);
  // La fonction lit aussi les paliers, du tarif et des nets.
  assert.match(lire("supabase/functions/agent/regler-source.js"), /paliers:details->paliers, enfant[\s\S]*saisons:details->saisons, paliers:details->paliers/);
});

test("5. seuls les nombres écrits comme des montants deviennent un prix", async () => {
  const R = await importer("src/gestion/js/agent-outil-regler.mjs");
  const lus = (t) => [...R.montantsDeSaisie([t], ["THB", "CHF"])].sort((a, b) => a - b);
  for (const t of ["haute saison 2027 sur le tour, pour 4 personnes", "ajoute une haute saison du 20.12 au 10.01 sur le tour", "pickup à 8h, 2 jours, 30 %", "du 20 décembre au 10 janvier 2027", "chambre 305 à 4 personnes"]) assert.deepEqual(lus(t), [], t);
  for (const [t, v] of [["haute saison à 1800, net 1 200", [1200, 1800]], ["passe la haute saison à 2500", [2500]], ["2500", [2500]], ["oui, 1'800 THB", [1800]], ["adulte 1200 enfant 900", [900, 1200]], ["met 1800 par personne pour 4 personnes en 2027", [1800]], ["45 CHF", [45]], ["prix : 1.800", [1800]], ["haute saison 2027 à 2030 THB", [2030]]]) assert.deepEqual(lus(t), v, t);
  for (const [t, prix] of [["ajoute une haute saison du 20.12 au 10.01 sur le tour", "20"], ["haute saison 2027 sur le tour, pour 4 personnes", "2027"], ["haute saison 2027 sur le tour, pour 4 personnes", "4"]])
    assert.equal(R.proposerOutil("proposer_saison", saison({ prix }), monde(), { paroles: [t], tapes: new Set([Number(prix)]) }).erreur, "prix_non_tape", `${t} => ${prix}`);
});

test("7. période sans nom : avec plusieurs périodes, on demande laquelle", async () => {
  const R = await importer("src/gestion/js/agent-outil-regler.mjs");
  const deux = monde({ prestations: [tarif({ saisons: [{ id: "s1", du: "07-01", au: "08-31", annuel: true, prix: 1700 }, { id: "s2", du: "12-20", au: "01-10", annuel: true, prix: 2000 }] })] });
  const c = R.proposerOutil("proposer_saison", saison({ action: "modifier", du: "", au: "", prix: "2500" }), deux, { paroles: ["2500"] });
  assert.equal(c.erreur, "a_preciser");
  assert.equal(c.choix.length, 2);
});

test("8. les outils de réglage seulement pour un écran qui sait afficher leur carte", async () => {
  const S = await importer("supabase/functions/agent/regler-source.js");
  assert.equal(S.ecranMontreReglages({ texte: "x", capacites: ["souvenir"] }), false);
  assert.equal(S.ecranMontreReglages({ texte: "x" }), false);
  assert.equal(S.ecranMontreReglages({ capacites: ["souvenir", S.CAPACITE_REGLAGES] }), true);
  assert.match(lire("supabase/functions/agent/index.ts"), /const regler = ecranMontreReglages\(demande\) \? creerRegler\(/);
  for (const f of ["src/gestion/js/views/agent.mjs", "src/gestion/js/dire.mjs"]) assert.ok(lire(f).includes(`CAPACITE_SOUVENIR, "${S.CAPACITE_REGLAGES}"]`), f);
});
