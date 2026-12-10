// L'Assistant lit les relevés de la Banque, en lecture seule (décision de Jérémy du 02.12.2026). Quatre outils (banque_mouvements, banque_mouvement,
// banque_fiches_possibles, banque_nets_sortis) : droits relus à chaque appel, lignes de salaire sans détail, numéros masqués, cloisonnement des
// organisations, bornes, aucun outil d'écriture, aucun lien. Données inventées : aucun vrai client, aucun vrai compte. Le cas réel (incident du
// 02.12.2026) : un virement de 200 THB proposé sur une commission déjà pleine, que l'Assistant doit décrire avec sa raison.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as B from "../supabase/functions/agent/banque-lecture.js";
import { collecterInternes, executer, memoDepuis, normaliserEntree, outilsDuContexte, outilsPour } from "../supabase/functions/agent/outils.js";
import { consignes } from "../supabase/functions/agent/prompt.js";
import { tourner } from "../supabase/functions/agent/boucle.js";
import { masquerNumeros as masquerEcran } from "../src/gestion/js/banque-fiches.mjs";
import { masquerNumeros as masquerFonction } from "../supabase/functions/banque/rapprocher.js";

const lire = (chemin) => readFileSync(new URL(`../${chemin}`, import.meta.url), "utf8");
let n = 0;
const id = () => `${String(++n).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;

// ---- Un petit monde : deux organisations, un compte, un mois de relevé --------------------------------------------------------------
const ORG = id();
const AUTRE_ORG = id();
const SECRET = id();
const ZTP = id();
const ETRANGERE = id();
const COMPTE = { id: id(), organisation_id: ORG, entite_id: SECRET, banque: "Krungthai", libelle: "Krungthai Secret", numero: "123-4-56789-0", devise: "THB" };
const COMPTE_ETRANGER = { id: id(), organisation_id: AUTRE_ORG, entite_id: ETRANGERE, banque: "Krungthai", libelle: "Compte étranger", numero: "999-8-77665-5", devise: "THB" };
const IMPORT = { id: id(), compte_id: COMPTE.id, periode: "2026-11", statut: "garde" };
const IMPORT_ETRANGER = { id: id(), compte_id: COMPTE_ETRANGER.id, periode: "2026-11", statut: "garde" };

const CLIENT = { id: id(), prenom: "Léonie", nom: "Exemple" };
const D1 = { id: id(), ref: "2026-0142", client_id: CLIENT.id, annule: false };
const D2 = { id: id(), ref: "2026-0150", client_id: CLIENT.id, annule: false };
const D3 = { id: id(), ref: "2026-0155", client_id: CLIENT.id, annule: false };
const P1 = { id: id(), nom: "Lanta Sunrise Tours" };
const P2 = { id: id(), nom: "Somchai Transport" };
const R1 = { id: id(), dossier_id: D1.id, partenaire_id: P1.id, libelle: "Island tour", date_service: "2026-11-12", statut: "confirme" };
const R2 = { id: id(), dossier_id: D2.id, partenaire_id: P2.id, libelle: "Minivan Krabi", date_service: "2026-11-19", statut: "confirme" };
const R3 = { id: id(), dossier_id: D3.id, partenaire_id: P1.id, libelle: "Kayak", date_service: "2026-11-19", statut: "confirme" };
// N1 : commission de 200, déjà reçue et rapprochée le 18.11 (fiche pleine). N3 : une autre commission de 200 encore libre.
const N1 = { id: id(), entite_id: SECRET, reservation_id: R1.id, commission_prevue: 200, commission_recue: 200, commission_recue_le: "2026-11-18", net_prevu: null, net_paye: null };
const N2 = { id: id(), entite_id: SECRET, reservation_id: R2.id, net_prevu: 1400, net_paye: null, commission_prevue: null, commission_recue: null, commission_recue_le: null };
const N3 = { id: id(), entite_id: SECRET, reservation_id: R3.id, net_prevu: null, net_paye: null, commission_prevue: 200, commission_recue: null, commission_recue_le: null };

const mvt = (o) => ({ id: id(), import_id: IMPORT.id, compte_id: COMPTE.id, organisation_id: ORG, entite_id: SECRET, rang: ++n, heure: "09:00", code: "", cheque: "", taxe: 0, solde: 1000, canal: "", frais_de: null, note: "", masque: false, ...o });
const M0 = mvt({ date: "2026-11-18", montant: 200, description: "TR fr 0141234567890 LANTA SUNRISE TOURS", contrepartie: { banque: "014", compte: "1234567890", nom: "Lanta Sunrise Tours Co., Ltd.", reference: "" }, statut: "rapproche" });
const M1 = mvt({ date: "2026-11-20", montant: 200, description: "TR fr 0141234567890 LANTA SUNRISE TOURS", contrepartie: { banque: "014", compte: "1234567890", nom: "Lanta Sunrise Tours Co., Ltd.", reference: "" }, statut: "propose" });
const M2 = mvt({ date: "2026-11-21", montant: -1400, description: "TR to 9876543210 SOMCHAI TRANSPORT 202611210001", contrepartie: { banque: "", compte: "9876543210", nom: "Somchai Transport", reference: "202611210001" }, statut: "rapproche" });
const M3 = mvt({ date: "2026-11-25", montant: -30000, description: "TR to 5551112223 NOK EXEMPLE SALAIRE NOVEMBRE", contrepartie: { banque: "", compte: "5551112223", nom: "Nok Exemple", reference: "" }, statut: "rapproche", note: "salaire de Nok" });
const M4 = mvt({ date: "2026-11-22", montant: -150, description: "Frais de virement", statut: "a_expliquer" });
const M_ETRANGER = { ...mvt({ date: "2026-11-20", montant: 200, description: "VIREMENT ETRANGER", statut: "a_expliquer" }), import_id: IMPORT_ETRANGER.id, compte_id: COMPTE_ETRANGER.id, organisation_id: AUTRE_ORG, entite_id: ETRANGERE };

const part = (o) => ({ id: id(), lot: id(), cible_id: null, cible_entite_id: SECRET, categorie: "", libelle: "", apprendre: {}, origine: "personne", confiance: null, raison: "", propose_le: "2026-11-20T10:00:00Z", decide_le: null, libelle_masque: false, ...o });
const RAP0 = part({ mouvement_id: M0.id, cible: "commission", cible_id: N1.id, montant: 200, statut: "valide", libelle: "Commission Lanta Sunrise Tours · Island tour · 12.11" });
const RAP1 = part({ mouvement_id: M1.id, cible: "commission", cible_id: N1.id, montant: 200, statut: "propose", origine: "ia", confiance: 85, libelle: "Commission Lanta Sunrise Tours · Island tour · 12.11", raison: "Même partenaire et même montant que la commission du 18.11." });
const RAP2 = part({ mouvement_id: M2.id, cible: "net", cible_id: N2.id, montant: 1400, statut: "valide", libelle: "Somchai Transport · Minivan Krabi · 19.11" });
const RAP3 = part({ mouvement_id: M3.id, cible: "salaire", montant: 30000, statut: "valide", libelle: "Nok Exemple", raison: "" });
const VALIDES = [RAP0, RAP2].map((r) => ({ id: r.id, cible: r.cible, cible_id: r.cible_id, montant: r.montant }));

const LECTEUR = ["banque.voir", "banque.rapprocher", "partenaires.lire", "partenaires.nets", "dossiers.lire", "finances.voir"];
const AVEC_SALAIRES = [...LECTEUR, "salaires.voir"];

// La fonction de l'écran (migration 213) en mémoire : une ligne de salaire sans « salaires.voir » rend son montant sans le détail.
function mouvementsImport(droits, lignes) {
  const salaire = new Set(RAPPROCHEMENTS().filter((r) => r.cible === "salaire").map((r) => r.mouvement_id));
  return lignes.map((m) => {
    if (!salaire.has(m.id) || (droits[m.entite_id] || []).includes("salaires.voir")) return m;
    return { ...m, masque: true, description: "", cheque: "", contrepartie: {}, empreinte: "", note: "" };
  });
}
const RAPPROCHEMENTS = () => [RAP0, RAP1, RAP2, RAP3];

function banqueDe({ droits = { [SECRET]: AVEC_SALAIRES, [ZTP]: [] }, lignes = [M0, M1, M2, M3, M4], comptes = [COMPTE], imports = [IMPORT], rapprochements = RAPPROCHEMENTS(), questions = [], nets = [N1, N2, N3], filtrerSalaires = true, compteurs = {} } = {}) {
  const etat = { droits };
  const lot = (c) => {
    const cible = c.cible;
    const choisis = c.ids ? nets.filter((x) => c.ids.includes(x.id)) : nets.filter((x) => (c.entites || []).includes(x.entite_id) && (cible === "net" ? [x.net_prevu, x.net_paye] : [x.commission_prevue, x.commission_recue]).some((v) => v !== null && v >= c.min && v <= c.max));
    const resas = [R1, R2, R3].filter((r) => choisis.some((x) => x.reservation_id === r.id));
    return { nets: choisis, reservations: resas, dossiers: [D1, D2, D3].filter((d) => resas.some((r) => r.dossier_id === d.id)), clients: [CLIENT], partenaires: [P1, P2], valides: VALIDES.filter((v) => choisis.some((x) => x.id === v.cible_id)), devises: { [SECRET]: "THB" } };
  };
  return {
    permis: true,
    organisation: ORG,
    etat,
    droits: async () => {
      compteurs.droits = (compteurs.droits || 0) + 1;
      return etat.droits;
    },
    droitsStricts: async () => Object.entries(etat.droits).map(([id, permissions]) => ({ id, permissions, voit_tout: true })),
    comptes: async () => comptes,
    imports: async (ids) => imports.filter((i) => ids.includes(i.compte_id)),
    mouvements: async (importId) => {
      compteurs.mouvements = (compteurs.mouvements || 0) + 1;
      const lus = lignes.filter((m) => m.import_id === importId);
      return filtrerSalaires ? mouvementsImport(etat.droits, lus) : lus;
    },
    rapprochements: async (importId) => rapprochements.filter((r) => lignes.some((m) => m.id === r.mouvement_id && m.import_id === importId)),
    questions: async (mouvementId) => questions.filter((q) => q.mouvements.includes(mouvementId)),
    trouver: async (p) => {
      const m = lignes.find((x) => x.id.replace(/-/g, "").startsWith(p));
      return m ? { import_id: m.import_id, periode: "2026-11" } : null;
    },
    fiches: async (c) => lot(c),
    netsSortis: async () => [{ net_id: N2.id, montant: 1400, dernier: "2026-11-21" }],
  };
}
// `reserver` : la discussion se réserve avant tout résultat d'argent (sans lui, l'outil est refusé).
const ctxDe = (banque, permissions = AVEC_SALAIRES) => ({ permissions, charger: async () => [], reglages: {}, reserver: async () => true, droitsStricts: banque ? banque.droitsStricts : async () => [], ...(banque ? { banque } : {}) });
const memoNeuf = () => memoDepuis([], { prestataires: ["Lanta Sunrise Tours", "Somchai Transport"], entreprise: "Secret Travel & Tour" });
const appeler = async (nom, entree, ctx) => executer(nom, entree, ctx, memoNeuf());
const vide = { compte: "", mois: "", du: "", au: "", montant: "", sens: "", texte: "" };
const detail = (o = {}) => ({ mouvement: "", ...vide, ...o });
const liste = (o = {}) => ({ ...vide, statut: "", ...o });

// ---- Deux exemplaires, aucune dépendance ---------------------------------------------------------------------------------------------
test("le module de la Banque existe en deux exemplaires identiques (fonction et démonstration), sans import", () => {
  const f = lire("supabase/functions/agent/banque-lecture.js");
  assert.equal(f, lire("src/gestion/js/agent-banque-lecture.mjs"));
  assert.doesNotMatch(f, /^import /m);
});

// ---- Le cas réel : 200 THB proposés sur une commission déjà pleine -------------------------------------------------------------------
test("cas réel : un virement de 200 THB du 20.11 proposé sur une commission déjà pleine est décrit avec sa raison et son blocage probable", async () => {
  const r = await appeler("banque_mouvement", detail({ montant: "200", du: "2026-11-20", au: "2026-11-20", sens: "entree" }), ctxDe(banqueDe()));
  assert.ok(!r.erreur, JSON.stringify(r.contenu));
  const { mouvement, parts } = r.contenu;
  assert.equal(mouvement.date, "2026-11-20");
  assert.equal(mouvement.montant, 200);
  assert.equal(mouvement.devise, "THB");
  assert.equal(mouvement.sens, "entree");
  assert.equal(mouvement.statut, "propose");
  assert.equal(mouvement.qui, "Lanta Sunrise Tours Co., Ltd.");
  assert.equal(mouvement.reste_a_expliquer, 200);
  assert.equal(parts.length, 1);
  const [p] = parts;
  assert.equal(p.etat, "en_attente");
  assert.equal(p.sorte, "commission reçue d'un partenaire");
  assert.equal(p.origine, "ia");
  assert.equal(p.confiance, 85);
  assert.match(p.raison, /même montant que la commission du 18\.11/);
  assert.equal(p.fiche.dossier, "2026-0142");
  assert.equal(p.fiche.client, "Léonie Exemple");
  assert.equal(p.fiche.partenaire, "Lanta Sunrise Tours");
  assert.equal(p.fiche.commission_prevue, 200);
  assert.equal(p.fiche.commission_deja_en_banque, 200, "le virement du 18.11 est déjà validé sur cette fiche");
  assert.equal(p.fiche.commission_reste, 0);
  assert.equal(p.fiche.pleine, true);
  assert.equal(p.blocage_probable, "Cette fiche est déjà rapprochée pour tout son montant");
  assert.match(p.blocage_note, /pas un refus enregistré/);
  // Le geste se dit en mots : compte, mois, date, montant. Jamais le compte en entier.
  assert.match(r.contenu.ecran, /Écran Banque, compte Krungthai Secret …\d+, mois 2026-11, ligne du 20\.11\.2026 de 200 THB/);
});

test("un virement bloqué par un autre sens, une autre devise ou un montant plus grand que la fiche : le blocage probable le dit", async () => {
  const sens = { ...RAP1, id: id(), cible: "net" };
  const r = await appeler("banque_mouvement", detail({ montant: "200", du: "2026-11-20", au: "2026-11-20" }), ctxDe(banqueDe({ rapprochements: [RAP0, sens] })));
  assert.equal(r.contenu.parts[0].blocage_probable, "Cette sorte de rapprochement ne va pas dans le sens du mouvement");
  const grand = { ...RAP1, id: id(), montant: 200 };
  const petit = { ...N3, id: id(), commission_prevue: 150 };
  const n3 = { ...grand, cible_id: petit.id };
  const r2 = await appeler("banque_mouvement", detail({ montant: "200", du: "2026-11-20", au: "2026-11-20" }), ctxDe(banqueDe({ rapprochements: [n3], nets: [petit] })));
  assert.equal(r2.contenu.parts[0].blocage_probable, "Ce montant dépasse celui de la fiche");
  const compteEuro = { ...COMPTE, devise: "CHF" };
  const r3 = await appeler("banque_mouvement", detail({ montant: "200", du: "2026-11-20", au: "2026-11-20" }), ctxDe(banqueDe({ comptes: [compteEuro] })));
  assert.equal(r3.contenu.parts[0].blocage_probable, "Cette fiche est dans une autre devise que le compte");
});

test("une ligne retrouvée par sa référence « M-… » donne le même détail ; plusieurs lignes possibles : les candidates, sans deviner", async () => {
  const ctx = ctxDe(banqueDe());
  const liste1 = await appeler("banque_mouvements", liste({ montant: "200" }), ctx);
  assert.equal(liste1.contenu.nombre_de_lignes, 2);
  const m1 = liste1.contenu.lignes.find((l) => l.date === "2026-11-20");
  assert.match(m1.ref, /^M-[0-9a-f]{8}$/);
  const d = await appeler("banque_mouvement", detail({ mouvement: m1.ref }), ctx);
  assert.equal(d.contenu.mouvement.ref, m1.ref);
  assert.equal(d.contenu.parts[0].confiance, 85);
  const flou = await appeler("banque_mouvement", detail({ montant: "200" }), ctx);
  assert.equal(flou.contenu.plusieurs, true);
  assert.equal(flou.contenu.lignes.length, 2);
  assert.ok(!flou.contenu.parts, "deux lignes de 200 : l'outil ne choisit pas");
  const sans = await appeler("banque_mouvement", detail(), ctx);
  assert.equal(sans.contenu.erreur, "precise");
  const faux = await appeler("banque_mouvement", detail({ mouvement: "M-ffffffff" }), ctx);
  assert.equal(faux.contenu.erreur, "mouvement_introuvable");
  const mal = await appeler("banque_mouvement", detail({ mouvement: "pas une référence" }), ctx);
  assert.equal(mal.contenu.erreur, "reference_invalide");
});

test("une question de l'IA de la Banque sur la ligne est rendue avec ses choix et sa réponse, numéros masqués", async () => {
  const q = { question: "Ce virement de 0141234567890 est-il une commission ?", choix: ["Oui", "Non"], statut: "ouverte", reponse: "", mouvements: [M1.id] };
  const r = await appeler("banque_mouvement", detail({ montant: "200", du: "2026-11-20", au: "2026-11-20" }), ctxDe(banqueDe({ questions: [q] })));
  assert.equal(r.contenu.questions_de_la_banque.length, 1);
  assert.deepEqual(r.contenu.questions_de_la_banque[0].choix, ["Oui", "Non"]);
  assert.ok(!JSON.stringify(r.contenu).includes("0141234567890"));
});

// ---- Droits : banque.voir à chaque appel ---------------------------------------------------------------------------------------------
test("sans banque.voir : les outils ne sont pas proposés, et refusés si le modèle les appelle", async () => {
  const sans = ctxDe(null, LECTEUR.filter((p) => p !== "banque.voir"));
  assert.ok(!outilsDuContexte(sans).some((o) => B.NOMS_OUTILS_BANQUE.includes(o.name)));
  const r = await appeler("banque_mouvements", liste(), sans);
  assert.equal(r.contenu.erreur, "outil_non_permis");
  assert.equal(r.erreur, true);
});

test("le droit est relu à chaque appel : retiré entre deux lectures, la seconde est refusée avec un message clair", async () => {
  const banque = banqueDe();
  const ctx = ctxDe(banque);
  const avant = await appeler("banque_mouvements", liste(), ctx);
  assert.ok(avant.contenu.lignes.length > 0);
  banque.etat.droits = { [SECRET]: LECTEUR.filter((p) => p !== "banque.voir"), [ZTP]: [] };
  const apres = await appeler("banque_mouvements", liste(), ctx);
  assert.equal(apres.contenu.erreur, "droit_banque_manquant");
  assert.match(apres.contenu.conseil, /banque\.voir/);
  assert.ok(!JSON.stringify(apres.contenu).includes("Lanta"));
  const detailRefuse = await appeler("banque_mouvement", detail({ montant: "200", du: "2026-11-20", au: "2026-11-20" }), ctx);
  assert.equal(detailRefuse.contenu.erreur, "droit_banque_manquant");
});

test("le droit se tient par entreprise du compte : un compte dont l'entreprise ne donne pas banque.voir n'est ni listé ni lu", async () => {
  const compteZtp = { ...COMPTE, id: id(), entite_id: ZTP, libelle: "Compte ZTP", numero: "444-4-44444-4" };
  const importZtp = { id: id(), compte_id: compteZtp.id, periode: "2026-11", statut: "garde" };
  const mz = { ...mvt({ date: "2026-11-23", montant: 777, description: "ENTREE ZTP", statut: "a_expliquer" }), import_id: importZtp.id, compte_id: compteZtp.id, entite_id: ZTP };
  const banque = banqueDe({ comptes: [COMPTE, compteZtp], imports: [IMPORT, importZtp], lignes: [M1, mz] });
  const r = await appeler("banque_mouvements", liste({ mois: "2026-11" }), ctxDe(banque));
  assert.ok(!JSON.stringify(r.contenu).includes("ENTREE ZTP"), "ZTP ne donne pas banque.voir à cette personne");
  banque.etat.droits = { [SECRET]: AVEC_SALAIRES, [ZTP]: ["banque.voir"] };
  const r2 = await appeler("banque_mouvements", liste({ mois: "2026-11" }), ctxDe(banque));
  assert.ok(JSON.stringify(r2.contenu).includes("ENTREE ZTP"));
});

// ---- Salaires -------------------------------------------------------------------------------------------------------------------------
test("sans salaires.voir : une ligne de salaire n'a que sa date, son montant, son sens et son statut", async () => {
  const droits = { [SECRET]: LECTEUR, [ZTP]: [] };
  const ctx = ctxDe(banqueDe({ droits }), LECTEUR);
  const l = await appeler("banque_mouvements", liste({ mois: "2026-11" }), ctx);
  const salaire = l.contenu.lignes.find((x) => x.date === "2026-11-25");
  assert.deepEqual(Object.keys(salaire).sort(), ["compte", "date", "detail", "devise", "lien", "montant", "ref", "sens", "statut"]);
  assert.equal(salaire.montant, -30000);
  assert.equal(salaire.detail, "Détail réservé à qui voit les salaires");
  const d = await appeler("banque_mouvement", detail({ mouvement: salaire.ref }), ctx);
  assert.equal(d.contenu.masque, true);
  assert.equal(d.contenu.detail, "Détail réservé à qui voit les salaires");
  assert.ok(!d.contenu.parts && !d.contenu.mouvement, "ni parts, ni contrepartie, ni description");
  for (const t of [JSON.stringify(l.contenu), JSON.stringify(d.contenu)]) for (const x of ["Nok", "SALAIRE NOVEMBRE", "5551112223", "…2223", "salaire de Nok"]) assert.ok(!t.includes(x), `fuite de « ${x} »`);
  // Chercher le nom d'une personne payée en salaire ne retrouve rien (la ligne masquée n'a pas de texte).
  const cherche = await appeler("banque_mouvements", liste({ texte: "Nok", mois: "2026-11" }), ctx);
  assert.equal(cherche.contenu.nombre_de_lignes, 0);
  // Le montant, lui, se retrouve : l'équation du mois reste juste.
  const parMontant = await appeler("banque_mouvements", liste({ montant: "30000" }), ctx);
  assert.equal(parMontant.contenu.nombre_de_lignes, 1);
});

test("avec salaires.voir : la ligne de salaire se lit en entier (numéro masqué comme partout)", async () => {
  const ctx = ctxDe(banqueDe());
  const l = await appeler("banque_mouvements", liste({ texte: "Nok" }), ctx);
  assert.equal(l.contenu.nombre_de_lignes, 1);
  assert.equal(l.contenu.lignes[0].qui, "Nok Exemple");
  assert.ok(!JSON.stringify(l.contenu).includes("5551112223"));
});

test("seconde barrière : une ligne de salaire rendue sans marque ni masque par la base reste masquée si la personne n'a pas salaires.voir", async () => {
  const droits = { [SECRET]: LECTEUR, [ZTP]: [] };
  const ctx = ctxDe(banqueDe({ droits, filtrerSalaires: false }), LECTEUR);
  const l = await appeler("banque_mouvements", liste({ mois: "2026-11" }), ctx);
  const t = JSON.stringify(l.contenu);
  assert.ok(!t.includes("Nok") && !t.includes("SALAIRE"));
  assert.ok(l.contenu.lignes.some((x) => x.detail === "Détail réservé à qui voit les salaires" && x.date === "2026-11-25"));
});

test("une part de salaire proposée sur une ligne lisible reste masquée : la ligne entière n'a plus que son montant", async () => {
  const droits = { [SECRET]: LECTEUR, [ZTP]: [] };
  const proposee = part({ mouvement_id: M4.id, cible: "salaire", montant: 150, statut: "propose", libelle: "Nok Exemple", raison: "Salaire de Nok", origine: "ia", confiance: 60 });
  const ctx = ctxDe(banqueDe({ droits, filtrerSalaires: false, rapprochements: [...RAPPROCHEMENTS(), proposee] }), LECTEUR);
  const d = await appeler("banque_mouvement", detail({ montant: "150" }), ctx);
  assert.equal(d.contenu.masque, true);
  assert.ok(!JSON.stringify(d.contenu).includes("Nok"));
});

// ---- Numéros masqués ------------------------------------------------------------------------------------------------------------------
test("numéros de compte, de carte, d'IBAN et de chèque : jamais en entier, dans aucun outil", async () => {
  const sale = mvt({ date: "2026-11-24", montant: -500, description: "CARTE 4111 1111 1111 1111 PAIEMENT TH22 1234 5678 9012 3456 0123 ref 0141234567890 chq 123456789", cheque: "00123456", contrepartie: { banque: "014", compte: "1234567890", nom: "Carte 4111 1111 1111 1111", reference: "9998887776665" }, statut: "a_expliquer", note: "voir compte 014-7972295018" });
  const ctx = ctxDe(banqueDe({ lignes: [sale], rapprochements: [] }));
  const rendus = [(await appeler("banque_mouvements", liste({ mois: "2026-11" }), ctx)).contenu, (await appeler("banque_mouvement", detail({ montant: "500" }), ctx)).contenu];
  for (const r of rendus) {
    // Les liens vers l'écran portent des identifiants de la base (compte, entreprise), jamais un numéro du relevé : mis de côté ici.
    const t = JSON.stringify(r, (k, v) => (k === "lien" ? undefined : v));
    assert.ok(!/\d{7,}/.test(t.replace(/\d{4}-\d{2}-\d{2}/g, "").replace(/M-[0-9a-f]{8}/g, "")), `un numéro long en clair : ${t}`);
    for (const x of ["4111 1111 1111 1111", "4111111111111111", "1234567890", "7972295018", "123456789", "00123456", "9998887776665", "TH22 1234"]) assert.ok(!t.includes(x), `fuite de « ${x} »`);
    assert.ok(t.includes("…1111") && t.includes("…5018"), "la fin reste lisible");
  }
  // L'étiquette du compte : sa fin seulement.
  assert.match(rendus[0].lignes[0].compte, /^Krungthai Secret …7890$/);
  assert.ok(!JSON.stringify(rendus).includes("56789"));
});

test("masquerNumeros : la même règle que l'écran et que le prompt de la fonction « banque » sur un même corpus", () => {
  const corpus = ["TR to 0147972295018 AT LANTA", "014-7972295018", "4111 1111 1111 1111", "TH22 1234 5678 9012 3456 0123", "montant 1,400.00 le 2026-11-20 et 20-11-2026", "ref 9998887776665 chq 123456", "tél 081-9789025", "202611210001", "rien à masquer 1400", "", null];
  for (const x of corpus) assert.equal(B.masquerNumeros(x), masquerEcran(x), `écran : ${x}`);
  // Le prompt de la fonction « banque » (rapprocher.js) a la même règle pour les suites de chiffres, les numéros à tirets et les cartes ; il
  // n'a pas la règle des IBAN ni celle d'une date JJ-MM-AAAA, que l'écran et l'Assistant ont en plus.
  for (const x of corpus.filter((c) => !/TH22|20-11-2026/.test(String(c)))) assert.equal(B.masquerNumeros(x), masquerFonction(x), `fonction : ${x}`);
  assert.equal(B.masquerNumeros("IBAN TH22 1234 5678 9012 3456 0123"), "IBAN …0123");
});

// ---- Deux organisations ----------------------------------------------------------------------------------------------------------------
test("une autre organisation n'est jamais lisible : comptes écartés, lignes écartées, référence introuvable", async () => {
  const banque = banqueDe({ comptes: [COMPTE, COMPTE_ETRANGER], imports: [IMPORT, IMPORT_ETRANGER], lignes: [M1, M_ETRANGER] });
  banque.etat.droits = { [SECRET]: AVEC_SALAIRES, [ETRANGERE]: AVEC_SALAIRES };
  const ctx = ctxDe(banque);
  const l = await appeler("banque_mouvements", liste({ mois: "2026-11" }), ctx);
  assert.ok(!JSON.stringify(l.contenu).includes("ETRANGER"));
  const parCompte = await appeler("banque_mouvements", liste({ compte: "étranger" }), ctx);
  assert.equal(parCompte.contenu.erreur, "compte_inconnu");
  assert.ok(!JSON.stringify(parCompte.contenu).includes("999") && !JSON.stringify(parCompte.contenu).includes("étranger"), "le compte de l'autre organisation n'est même pas nommé");
  const ref = await appeler("banque_mouvement", detail({ mouvement: B.refMouvement(M_ETRANGER.id) }), ctx);
  assert.equal(ref.contenu.erreur, "mouvement_introuvable");
  // Une ligne d'une autre organisation glissée dans le relevé d'un compte permis (erreur de la base) n'est pas rendue.
  const glissee = { ...M4, id: id(), organisation_id: AUTRE_ORG, description: "GLISSEE" };
  const ctx2 = ctxDe(banqueDe({ lignes: [M1, glissee] }));
  assert.ok(!JSON.stringify((await appeler("banque_mouvements", liste({ mois: "2026-11" }), ctx2)).contenu).includes("GLISSEE"));
});

// ---- Bornes ----------------------------------------------------------------------------------------------------------------------------
test("plafonds : 25 lignes par appel, 14 000 caractères, « tronque » et un conseil quand il y en a plus", async () => {
  const beaucoup = Array.from({ length: 80 }, (_, i) => mvt({ date: `2026-11-${String((i % 28) + 1).padStart(2, "0")}`, montant: -(100 + i), description: `PAIEMENT ${i} ${"x".repeat(150)}`, statut: "a_expliquer" }));
  const ctx = ctxDe(banqueDe({ lignes: beaucoup, rapprochements: [] }));
  const r = await appeler("banque_mouvements", liste({ mois: "2026-11" }), ctx);
  assert.equal(r.contenu.nombre_de_lignes, 80);
  assert.ok(r.contenu.lignes.length <= B.MOUVEMENTS_MAX);
  assert.equal(r.contenu.tronque, true);
  assert.match(r.contenu.conseil, /Précise/);
  assert.ok(JSON.stringify(r.contenu).length <= B.REPONSE_MAX);
  assert.ok(r.contenu.lignes.every((l) => l.description.length <= B.TEXTE_MAX));
});

test("plafond de taille : une ligne aux textes très longs ne fait jamais dépasser la réponse", async () => {
  const gros = Array.from({ length: 25 }, (_, i) => mvt({ date: "2026-11-10", montant: -(10 + i), description: "d".repeat(300), note: "n".repeat(500), contrepartie: { nom: "N".repeat(400), compte: "1234567890" }, statut: "a_expliquer" }));
  const r = await appeler("banque_mouvements", liste({ mois: "2026-11" }), ctxDe(banqueDe({ lignes: gros, rapprochements: [] })));
  assert.ok(JSON.stringify(r.contenu).length <= B.REPONSE_MAX);
});

// ---- Fiches possibles et nets sortis ----------------------------------------------------------------------------------------------------
test("fiches possibles : pour le virement de 200, la commission encore libre passe avant la fiche pleine", async () => {
  const ctx = ctxDe(banqueDe());
  const ref = B.refMouvement(M1.id);
  const r = await appeler("banque_fiches_possibles", { mouvement: ref, sorte: "", montant: "", date: "", recherche: "" }, ctx);
  assert.ok(!r.erreur, JSON.stringify(r.contenu));
  const [premiere, seconde] = r.contenu.fiches;
  assert.equal(premiere.dossier, "2026-0155");
  assert.equal(premiere.commission_reste, 200);
  assert.equal(premiere.montant_exact, true);
  assert.ok(!premiere.pleine);
  assert.equal(seconde.dossier, "2026-0142");
  assert.equal(seconde.pleine, true, "la fiche déjà pleine reste visible, marquée");
  assert.equal(r.contenu.fiches.every((f) => f.sorte === "commission"), true, "une entrée d'argent : des commissions");
});

test("fiches possibles : un montant et une date sans ligne, filtre par mots, sorte « net » ; sans partenaires.nets, aucune fiche", async () => {
  const ctx = ctxDe(banqueDe());
  const net = await appeler("banque_fiches_possibles", { mouvement: "", sorte: "net", montant: "1400", date: "2026-11-21", recherche: "somchai" }, ctx);
  assert.equal(net.contenu.fiches.length, 1);
  assert.equal(net.contenu.fiches[0].net_prevu, 1400);
  assert.equal(net.contenu.fiches[0].net_reste, 0, "déjà rapproché pour 1 400 : la fiche est pleine");
  assert.equal(net.contenu.fiches[0].pleine, true);
  const sansNets = ctxDe(banqueDe({ droits: { [SECRET]: ["banque.voir", "dossiers.lire"], [ZTP]: [] } }), ["banque.voir", "dossiers.lire"]);
  const r = await appeler("banque_fiches_possibles", { mouvement: "", sorte: "net", montant: "1400", date: "", recherche: "" }, sansNets);
  assert.equal(r.contenu.erreur, "droit_nets_manquant");
  const rien = await appeler("banque_fiches_possibles", { mouvement: "", sorte: "", montant: "", date: "", recherche: "" }, ctx);
  assert.equal(rien.contenu.erreur, "precise");
});

test("sans partenaires.lire, même avec partenaires.nets : aucune fiche (comme voitNets de l'agent), donc ni nom ni montant", async () => {
  const droits = { [SECRET]: ["banque.voir", "partenaires.nets", "dossiers.lire"], [ZTP]: [] };
  const r = await appeler("banque_fiches_possibles", { mouvement: "", sorte: "net", montant: "1400", date: "", recherche: "" }, ctxDe(banqueDe({ droits }), ["banque.voir", "partenaires.nets", "dossiers.lire"]));
  assert.equal(r.contenu.erreur, "droit_nets_manquant");
  assert.ok(!JSON.stringify(r.contenu).includes("Somchai"));
  const n = await appeler("banque_nets_sortis", { tout: true, recherche: "" }, ctxDe(banqueDe({ droits }), ["banque.voir", "partenaires.nets", "dossiers.lire"]));
  assert.equal(n.contenu.erreur, "droit_nets_manquant");
});

test("nets sortis : le virement de 1 400 rapproché mais le net pas noté payé apparaît avec son écart ; un net noté payé reste caché par défaut", async () => {
  const ctx = ctxDe(banqueDe());
  const r = await appeler("banque_nets_sortis", { tout: false, recherche: "" }, ctx);
  assert.equal(r.contenu.nets.length, 1);
  const [x] = r.contenu.nets;
  assert.equal(x.dossier, "2026-0150");
  assert.equal(x.net_sorti_banque, 1400);
  assert.equal(x.net_paye, null);
  assert.equal(x.net_ecart_avec_le_dossier, 1400);
  assert.equal(x.dernier_virement, "2026-11-21");
  assert.match(x.etat, /net pas noté payé/);
  const paye = { ...N2, net_paye: 1400 };
  const cache = await appeler("banque_nets_sortis", { tout: false, recherche: "" }, ctxDe(banqueDe({ nets: [paye] })));
  assert.equal(cache.contenu.nets.length, 0);
  const tout = await appeler("banque_nets_sortis", { tout: true, recherche: "" }, ctxDe(banqueDe({ nets: [paye] })));
  assert.equal(tout.contenu.nets.length, 1);
  const sans = await appeler("banque_nets_sortis", { tout: false, recherche: "" }, ctxDe(banqueDe({ droits: { [SECRET]: ["banque.voir"], [ZTP]: [] } }), ["banque.voir"]));
  assert.equal(sans.contenu.erreur, "droit_nets_manquant");
});

test("les nets et les commissions des fiches sont des montants internes : jamais admis dans une réponse au client", async () => {
  const ctx = ctxDe(banqueDe());
  const memo = memoNeuf();
  const r = await executer("banque_mouvement", detail({ montant: "200", du: "2026-11-20", au: "2026-11-20" }), ctx, memo);
  assert.ok(collecterInternes(r.contenu).has(200), "commission_prevue : 200");
  assert.ok(memo.internes.has(200));
  const s = await executer("banque_nets_sortis", { tout: false, recherche: "" }, ctx, memo);
  assert.ok(memo.internes.has(1400), JSON.stringify(s.contenu));
});

// ---- Rien ne s'écrit ----------------------------------------------------------------------------------------------------------------------
test("aucun outil d'écriture : ni dans la liste de l'Assistant, ni exécutable, ni dans le code", async () => {
  const noms = outilsDuContexte(ctxDe(banqueDe())).map((o) => o.name);
  for (const nom of B.NOMS_OUTILS_BANQUE) assert.ok(noms.includes(nom), nom);
  assert.deepEqual(B.OUTILS_BANQUE.map((o) => o.name), B.NOMS_OUTILS_BANQUE);
  const ECRITURE = /valider|refuser|classer|ignorer|rouvrir|expliquer|ecrire|modifier|corriger|noter|enregistrer|supprimer|annuler|proposer/i;
  assert.ok(!noms.filter((x) => /banque/.test(x)).some((x) => ECRITURE.test(x)), "aucun nom d'outil de la Banque n'écrit");
  for (const nom of ["banque_valider", "banque_refuser", "banque_classer", "banque_ignorer", "banque_rouvrir", "banque_expliquer", "banque_corriger_commission"]) {
    const r = await appeler(nom, { p_lots: [] }, ctxDe(banqueDe()));
    assert.equal(r.contenu.erreur, "outil_inconnu", nom);
    assert.ok(!noms.includes(nom));
  }
  const source = lire("supabase/functions/agent/banque-lecture.js").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(source, /\.(?:insert|update|upsert|delete)\(|\.rpc\(/, "le module ne touche pas à la base : tout passe par ctx.banque");
  assert.doesNotMatch(source, /banque_valider|banque_refuser|banque_classer|banque_ignorer|banque_rouvrir/);
});

test("fonction : la source de la Banque ne lit qu'avec la session, par des fonctions de lecture connues, sans écrire ; index.ts la branche", () => {
  const f = lire("supabase/functions/agent/index.ts");
  const src = lire("supabase/functions/agent/banque-source.js");
  const code = src.replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /\.(?:insert|update|upsert|delete)\(/);
  assert.doesNotMatch(code, /\badmin\b|SERVICE_ROLE|service_role/, "jamais la clé de service");
  assert.doesNotMatch(src, /^import /m, "les paiements sont classés par la fonction de l'écran, passée par index.ts");
  const rpcs = [...code.matchAll(/(?:sb\.rpc\(|pages\()\s*"([a-z_]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(rpcs)].sort(), ["banque_mouvements_import", "banque_nets_sortis", "banque_peut", "banque_rapprochements_import", "permissions_dans", "voit_tout"]);
  for (const geste of ["banque_valider", "banque_refuser", "banque_classer", "banque_ignorer", "banque_rouvrir", "banque_repondre", "banque_import_", "banque_depense_", "banque_compte_enregistrer", "banque_categorie_enregistrer", "banque_contrepartie_oublier"]) assert.ok(!code.includes(`"${geste}`), geste);
  const tables = [...code.matchAll(/sb\.from\("([a-z_]+)"\)/g)].map((m) => m[1]);
  assert.ok(tables.length >= 8 && !tables.includes("banque_comptes_secrets"), "jamais la table qui garde le mot de passe des fichiers");
  // Chaque lecture de table nomme l'organisation ou ses entreprises.
  for (const m of code.matchAll(/sb\.from\("([a-z_]+)"\)([^;]*?)(?:, "\1"\)|\);)/g)) assert.match(m[2], /organisation_id|entite_id|"organisation"/, `lecture de ${m[1]} sans filtre d'organisation`);
  // index.ts : bloc court, la source, le droit de départ, aucune écriture.
  const debut = f.indexOf("// ---- Banque et comptabilité (banque-lecture.js, compta-lecture.js)");
  const bloc = f.slice(debut, f.indexOf("// Calcul d'itinéraire seulement sur demande"));
  assert.ok(debut > 0 && bloc.length < 3500);
  assert.doesNotMatch(bloc, /\.(?:insert|update|upsert|delete)\(|\badmin\b/);
  assert.match(bloc, /creerSourceBanque\(\{ sb, organisation: orgArgent, candidats: paiementsCandidats \}\)/);
  // Le droit se lit sur toutes les entreprises de l'organisation (source.droits), pas seulement l'entreprise active.
  assert.match(bloc, /sourceB\.droits\(\)/);
  assert.match(bloc, /l\.includes\("banque\.voir"\)/);
  // Jamais dans une discussion liée à WhatsApp, ni sans la réservation des discussions.
  assert.match(bloc, /orgArgent && !lieeWhatsApp/);
  assert.match(bloc, /!reservable\.error/);
  // Les résultats de la Banque ne repartent pas au message suivant, et la consigne dit que l'Assistant lit sans écrire.
  assert.match(f, /const gardes = retirerLecturesBanque\(/);
  assert.match(f, /consignes\(\{ banque: !!banque, compta: !!compta, ecritArgent, entreprise:/);
  assert.match(f, /\.\.\.\(banque \? \{ banque \} : \{\}\)/);
});

// ---- Pas d'adresse, pas de lien ---------------------------------------------------------------------------------------------------------
test("aucune adresse externe ni identifiant de mouvement dans un résultat : seul le lien interne vers l'écran Banque", async () => {
  const ctx = ctxDe(banqueDe());
  const rendus = [
    (await appeler("banque_mouvements", liste({ mois: "2026-11" }), ctx)).contenu,
    (await appeler("banque_mouvement", detail({ mouvement: B.refMouvement(M1.id) }), ctx)).contenu,
    (await appeler("banque_fiches_possibles", { mouvement: B.refMouvement(M1.id), sorte: "", montant: "", date: "", recherche: "" }, ctx)).contenu,
    (await appeler("banque_nets_sortis", { tout: true, recherche: "" }, ctx)).contenu,
  ];
  for (const r of rendus) {
    const t = JSON.stringify(r);
    assert.doesNotMatch(t, /https?:|\?m=|\?c=/);
    // Chaque « #/ » est le lien de l'écran Banque d'un compte et d'un mois, dans l'entreprise du compte.
    for (const lien of t.match(/#\/[^"]*/g) || []) assert.equal(lien, `#/banque?compte=${COMPTE.id}&mois=2026-11&vue=mouvements&entite=${SECRET}`);
    for (const m of [M0, M1, M2, M3, M4, N1, N2, N3, IMPORT]) assert.ok(!t.includes(m.id), `identifiant complet en clair : ${m.id}`);
  }
});

// ---- Schémas ----------------------------------------------------------------------------------------------------------------------------
test("schémas : champs fermés, tous requis (comme les autres outils), vides acceptés, valeur inconnue refusée", () => {
  for (const o of B.OUTILS_BANQUE) {
    assert.equal(o.input_schema.additionalProperties, false);
    assert.deepEqual(o.input_schema.required, Object.keys(o.input_schema.properties), o.name);
  }
  assert.deepEqual(normaliserEntree("banque_mouvements", {}), { compte: "", mois: "", du: "", au: "", montant: "", sens: "", texte: "", statut: "" });
  assert.equal(normaliserEntree("banque_mouvements", { statut: "supprimer" }), null);
  assert.equal(normaliserEntree("banque_mouvements", { sens: "dehors" }), null);
  assert.deepEqual(normaliserEntree("banque_nets_sortis", {}), { tout: false, recherche: "" });
  assert.ok(normaliserEntree("banque_fiches_possibles", { sorte: "net" }));
  assert.equal(normaliserEntree("banque_fiches_possibles", { sorte: "salaire" }), null);
});

test("entrées illisibles : message clair, rien n'est lu", async () => {
  const compteurs = {};
  const ctx = ctxDe(banqueDe({ compteurs }));
  for (const [e, code] of [[liste({ montant: "beaucoup" }), "montant_invalide"], [liste({ du: "hier" }), "date_invalide"], [liste({ mois: "novembre" }), "mois_invalide"], [liste({ mois: "2026-11", du: "2026-11-01" }), "mois_ou_dates"]]) {
    const r = await appeler("banque_mouvements", e, ctx);
    assert.equal(r.contenu.erreur, code);
  }
  assert.equal(compteurs.mouvements || 0, 0);
});

test("montants tapés : « 200 », « 1,400 », « 1 400 », « 1.400,50 », « 200 THB »", () => {
  assert.equal(B.montantTape("200").valeur, 200);
  assert.equal(B.montantTape("1,400").valeur, 1400);
  assert.equal(B.montantTape("1 400").valeur, 1400);
  assert.equal(B.montantTape("1.400,50").valeur, 1400.5);
  assert.equal(B.montantTape("200 THB").valeur, 200);
  assert.equal(B.montantTape("1400.5").valeur, 1400.5);
  assert.equal(B.montantTape("").vide, true);
  assert.equal(B.montantTape("-200").valeur, null);
  assert.equal(B.dateTapee("20.11.2026"), "2026-11-20");
  assert.equal(B.dateTapee("2026-02-30"), null);
});

// ---- Historique, consigne, boucle -------------------------------------------------------------------------------------------------------------
test("les lectures de la Banque ne repartent pas au message suivant ; les autres résultats restent", () => {
  const messages = [
    { role: "assistant", content: [{ type: "tool_use", id: "a", name: "banque_mouvement", input: {} }, { type: "tool_use", id: "b", name: "chercher_clients", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: "{\"mouvement\":{\"montant\":200}}" }, { type: "tool_result", tool_use_id: "b", content: "{\"clients\":[]}" }] },
  ];
  const r = B.retirerLecturesBanque(messages);
  assert.equal(r[1].content[0].content, B.RESULTAT_RETIRE);
  assert.equal(r[1].content[1].content, "{\"clients\":[]}");
  assert.ok(messages[1].content[0].content.includes("200"), "l'entrée n'est pas modifiée");
});

test("consigne : la section Banque seulement avec les outils, lecture seule et renvoi vers l'écran", () => {
  const base = { entreprise: "Secret Travel & Tour", reglages: { fonctionnement: "excursions" }, prenomEquipe: "Nani" };
  assert.doesNotMatch(consignes(base), /banque_mouvement/);
  const c = consignes({ ...base, banque: true });
  assert.match(c, /Relevés de la Banque \(banque_mouvements, banque_mouvement, banque_fiches_possibles, banque_nets_sortis, banque_preparer_classement\)/);
  assert.match(c, /en lecture seule/);
  assert.match(c, /Tu ne valides, ne refuses, n'ignores, n'expliques et ne modifies rien dans la Banque/);
  assert.match(c, /dis quel mouvement/);
  assert.match(c, /« blocage_probable » est un calcul/);
  assert.match(c, /Détail réservé à qui voit les salaires/);
  assert.match(c, /jamais dans une réponse au client/);
  assert.match(c, /jamais le nom, le compte ni le libellé de la personne/);
});

test("outilsPour : les outils de la Banque s'ajoutent à la fin, avant la mémoire, et seulement sur demande", () => {
  const sans = outilsPour(["partenaires.lire"]).map((o) => o.name);
  assert.ok(!sans.some((x) => x.startsWith("banque_")));
  const avec = outilsPour(["partenaires.lire"], { banque: true, memoire: true }).map((o) => o.name);
  assert.deepEqual(avec.slice(-6), [...B.NOMS_OUTILS_BANQUE, "retenir"]);
});

test("boucle : l'Assistant appelle l'outil, répond, et chaque appel au modèle est compté pour le journal et le plafond de crédit", async () => {
  const reponses = [
    { content: [{ type: "tool_use", id: "t1", name: "banque_mouvement", input: detail({ montant: "200", du: "2026-11-20", au: "2026-11-20" }) }], stop_reason: "tool_use", usage: { input_tokens: 1000, output_tokens: 50 }, model: "m" },
    { content: [{ type: "text", text: "La commission de 200 est déjà pleine." }], stop_reason: "end_turn", usage: { input_tokens: 1600, output_tokens: 40 }, model: "m" },
  ];
  let appel = 0;
  const outilsVus = [];
  const anthropic = { beta: { messages: { stream: (p) => { outilsVus.push((p.tools || []).map((t) => t.name)); const r = reponses[appel++]; return { async *[Symbol.asyncIterator]() {}, finalMessage: async () => r }; } } } };
  const messages = [{ role: "user", content: "à quoi correspond ce virement de 200 du 20.11 ?" }];
  const evenements = [];
  const appels = [];
  const gardes = [];
  const ctx = ctxDe(banqueDe());
  const memo = memoDepuis([]);
  const fin = await tourner({ anthropic, modele: "m", systeme: "s", contexte: "c", messages, ctx, memo, garder: async (role, content) => { gardes.push({ role, content }); messages.push({ role, content }); }, garderCarte: async () => null, envoyer: async (e) => evenements.push(e), appels });
  assert.equal(fin.statut, "ok");
  assert.equal(appels.length, 2, "les deux appels au modèle sont comptés");
  assert.ok(outilsVus[0].includes("banque_mouvement"));
  assert.ok(evenements.some((e) => e.t === "etape" && e.outil === "banque_mouvement"));
  assert.ok(!evenements.some((e) => e.t === "carte"), "aucune carte à valider : rien n'est écrit");
  const resultat = gardes.find((g) => g.role === "user");
  assert.match(JSON.stringify(resultat.content), /déjà rapprochée pour tout son montant/);
  // Le journal ne garde jamais le contenu : seulement les jetons.
  const j = lire("supabase/functions/agent/prompt.js");
  assert.match(j, /usage: "agent"/);
});

test("outil en panne : une fonction de la base qui échoue rend une panne, jamais une lecture directe des tables", async () => {
  const banque = banqueDe();
  banque.mouvements = async () => {
    throw new Error("banque_mouvements_import : function does not exist");
  };
  const r = await appeler("banque_mouvements", liste(), ctxDe(banque));
  assert.equal(r.contenu.erreur, "outil_en_panne");
  assert.ok(!JSON.stringify(r.contenu).includes("Nok"));
});

test("écran de l'Assistant : une étape lisible pour chaque outil de la Banque", () => {
  const agent = lire("src/gestion/js/views/agent.mjs");
  for (const nom of B.NOMS_OUTILS_BANQUE) assert.match(agent, new RegExp(`${nom}: N_\\(`), nom);
});

// ---- Démonstration ----------------------------------------------------------------------------------------------------------------------
async function demoBanque(droits) {
  const { methodesBanque } = await import("../src/gestion/js/banque-local.mjs");
  const { banqueDemo } = await import("../src/gestion/js/banque-demo.mjs");
  const D = await import("../src/gestion/js/agent-banque-demo.mjs");
  let k = 0;
  const uid = () => `${(++k).toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
  const data = { entites: [{ id: "E", organisation_id: "O" }], paiements: [], paie_fiches: [], reservations: [], dossiers: [], clients: [], partenaires: [] };
  Object.assign(data, banqueDemo({ data, organisationId: "O", entiteId: "E", devise: "THB", periode: "2026-10", uid, maintenant: "2026-11-02T00:00:00.000Z" }));
  const actifs = new Set(droits);
  const api = methodesBanque({ data: () => data, sauve: () => {}, uid, droit: (e, c) => actifs.has(c), optionPrise: () => true, utilisateur: () => ({ user_id: "u" }) });
  const source = D.sourceBanqueDemo({ data, organisation: "O", permissions: () => [...actifs], optionPrise: true, mois: (c, p) => api.banqueMois(c, p) });
  return { D, data, source, droits: [...actifs] };
}
const BANQUE_DEMO = ["banque.voir", "banque.rapprocher", "banque.regler", "partenaires.lire", "partenaires.nets"];

test("démonstration : les vrais outils lisent la démo, décrivent la ligne et renvoient vers l'écran Banque, sans rien écrire", async () => {
  const { D, data, source, droits } = await demoBanque(BANQUE_DEMO);
  const avant = JSON.stringify(data);
  const plusieurs = await D.repondreBanqueDemo("à quoi correspond ce virement de 200 THB du 16.10 ?", source, "2026-11-02", droits);
  assert.equal(plusieurs.appel.name, "banque_mouvement");
  assert.deepEqual([plusieurs.appel.input.du, plusieurs.appel.input.montant], ["2026-10-16", "200"]);
  assert.match(plusieurs.phrase, /2 lignes correspondent/);
  const ref = plusieurs.phrase.match(/M-[0-9a-f]{8}/)[0];
  assert.equal(D.questionBanque(`explique ${ref}`), true);
  const ligne = await D.repondreBanqueDemo(`explique ${ref}`, source, "2026-11-02", droits);
  assert.match(ligne.phrase, /Virement reçu de 200 THB le 16\.10/);
  assert.match(ligne.phrase, /Pour agir : Écran Banque, compte .* …7890/);
  assert.match(ligne.phrase, /je ne modifie rien dans la Banque/);
  const fiches = await D.repondreBanqueDemo(`quelles commissions possibles pour ${ref}`, source, "2026-11-02", droits);
  assert.equal(fiches.appel.name, "banque_fiches_possibles");
  assert.equal(JSON.stringify(data), avant, "la démo n'a rien changé");
  assert.ok(!/https?:/.test(JSON.stringify([plusieurs, ligne, fiches])));
  for (const lien of JSON.stringify([plusieurs, ligne, fiches]).match(/#\/[a-z]+/g) || []) assert.ok(["#/banque", "#/dossier"].includes(lien), lien);
});

test("démonstration : sans banque.voir, pas de source ; sans salaires.voir, la ligne de salaire n'a que son montant", async () => {
  const sans = await demoBanque(["partenaires.lire"]);
  assert.equal(sans.source, null);
  const { D, data, source, droits } = await demoBanque(BANQUE_DEMO);
  const salaire = data.banque_rapprochements.find((r) => r.cible === "salaire");
  const r = await D.repondreBanqueDemo("montre le relevé", source, "2026-11-02", droits);
  assert.ok(!/Marie Exemple|7000099999/.test(JSON.stringify(r)));
  const ligne = await D.repondreBanqueDemo(`explique ${B.refMouvement(salaire.mouvement_id)}`, source, "2026-11-02", droits);
  assert.match(ligne.phrase, /ligne est de salaire : je n'en vois que le montant/);
  assert.ok(!/Marie Exemple|7000099999/.test(JSON.stringify(ligne)));
});

test("démonstration : l'écran de la démo branche l'outil, avec les droits de la personne et seulement hors conversation WhatsApp", () => {
  const store = lire("src/gestion/js/store-local.mjs");
  assert.match(store, /if \(!wc && !conv\.whatsapp_conversation_id\) \{\s*const lue = await argentDemo\(/, "jamais dans une discussion liée à WhatsApp");
  assert.match(store, /const banqueDans = \(id\) => optionBanque && permissions\(id\)\.includes\("banque\.voir"\)/);
  assert.match(store, /mois: \(c, p\) => store\.banqueMois\(c, p\)/);
  assert.doesNotMatch(lire("src/gestion/js/agent-banque-demo.mjs"), /banqueRpc|banqueFonction|modifier\(|\.push\(|sauve\(/, "la démo ne touche à aucune écriture");
});

// ---- Relecture du diff ------------------------------------------------------------------------------------------------------------------
test("une date impossible (mois 13, jour 45) donne un message clair, jamais une panne", async () => {
  const ctx = ctxDe(banqueDe());
  for (const d of ["2026-13-45", "2026-00-10", "2026-11-31"]) {
    const r = await appeler("banque_mouvements", liste({ du: d }), ctx);
    assert.equal(r.contenu.erreur, "date_invalide", d);
    const f = await appeler("banque_fiches_possibles", { mouvement: "", sorte: "net", montant: "1400", date: d, recherche: "" }, ctx);
    assert.equal(f.contenu.erreur, "date_invalide", d);
  }
});

test("nets sortis : le net d'une entreprise sans compte, payé depuis le compte d'une autre, est lu aussi", async () => {
  const TAXI = id();
  const netTaxi = { id: id(), entite_id: TAXI, reservation_id: R2.id, net_prevu: 900, net_paye: null, commission_prevue: null, commission_recue: null, commission_recue_le: null };
  const banque = banqueDe({ droits: { [SECRET]: AVEC_SALAIRES, [TAXI]: ["partenaires.nets", "partenaires.lire", "dossiers.lire"] }, nets: [netTaxi] });
  const appelees = [];
  banque.netsSortis = async (entiteId) => (appelees.push(entiteId), entiteId === TAXI ? [{ net_id: netTaxi.id, montant: 900, dernier: "2026-11-22" }] : []);
  const r = await appeler("banque_nets_sortis", { tout: false, recherche: "" }, ctxDe(banque));
  assert.ok(appelees.includes(TAXI), "l'entreprise sans compte est interrogée");
  assert.equal(r.contenu.nets.length, 1);
  assert.equal(r.contenu.nets[0].net_sorti_banque, 900);
});

test("la base ne garde jamais le résultat brut d'un outil de la Banque (le fil se relit par l'équipe, sans purge)", () => {
  const messages = [
    { role: "assistant", content: [{ type: "tool_use", id: "a", name: "banque_mouvement", input: {} }, { type: "tool_use", id: "b", name: "chercher_clients", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: "{\"mouvement\":{\"montant\":200}}" }, { type: "tool_result", tool_use_id: "b", content: "{\"clients\":[]}" }] },
  ];
  const gardé = B.contenuSansLecturesBanque(messages[1].content, messages);
  assert.equal(gardé[0].content, B.RESULTAT_RETIRE);
  assert.equal(gardé[1].content, "{\"clients\":[]}");
  assert.equal(messages[1].content[0].content.includes("200"), true, "ce que reçoit Claude n'est pas modifié");
  assert.equal(B.contenuSansLecturesBanque("texte", messages), "texte");
  const f = lire("supabase/functions/agent/index.ts");
  assert.match(f, /messages\.push\(\{ role, content: pourClaude \}\);\n\s+\/\/ Banque[^\n]*\n\s+if \(role === "user"\) contenu = contenuSansLecturesBanque\(contenu, messages\);/);
});

// ---- Relecture indépendante : constats corrigés ------------------------------------------------------------------------------------------
test("la fiche d'une part DÉJÀ validée compte sa propre part : une commission pleine l'est aussi vue depuis le virement du 18.11", async () => {
  const r = await appeler("banque_mouvement", detail({ montant: "200", du: "2026-11-18", au: "2026-11-18" }), ctxDe(banqueDe()));
  const [p] = r.contenu.parts;
  assert.equal(p.etat, "validee");
  assert.equal(p.fiche.commission_deja_en_banque, 200);
  assert.equal(p.fiche.commission_reste, 0);
  assert.equal(p.fiche.pleine, true);
});

test("masquerNumeros : numéros coupés par des espaces, points ou barres, chiffres d'autres alphabets, caractères invisibles, IBAN en minuscules", () => {
  for (const [x, fin] of [["123 456 7890", "…7890"], ["123 4 56789 0", "…7890"], ["1234 5678 90", "…7890"], ["4111.1111.1111.1111", "…1111"], ["1234/5678/9012", "…9012"], ["ch93 0076 2011 6238 5295 7", "…2957"], ["１２３４５６７８９０１", "…8901"], ["๑๒๓๔๕๖๗๘๙๐๑", "…8901"], ["12\u200b34567890123", "…0123"]]) assert.equal(B.masquerNumeros(x), fin, x);
  // Restent : une date, un montant à groupes, une référence de dossier.
  for (const x of ["le 20.11.2026", "2026-11-20", "1 250 000 THB", "1,400.50", "dossier 2026-0142", "T2026-0207", "081", "200"]) assert.equal(B.masquerNumeros(x), x, x);
  // Jamais plus de chiffres que l'écran sur le corpus de l'écran.
  for (const x of ["TR to 0147972295018", "014-7972295018", "4111 1111 1111 1111", "ref 9998887776665 chq 123456", "tél 081-9789025", "202611210001"]) assert.ok(B.masquerNumeros(x).replace(/\D/g, "").length <= masquerEcran(x).replace(/\D/g, "").length, x);
});

test("nets sortis : plus de 20 nets, 'tronque' et un conseil ; jamais une liste coupée en silence", async () => {
  const beaucoup = Array.from({ length: 80 }, (_, i) => ({ ...N2, id: id(), net_prevu: 100 + i, net_paye: null }));
  const banque = banqueDe({ nets: beaucoup });
  banque.netsSortis = async () => beaucoup.map((x) => ({ net_id: x.id, montant: x.net_prevu, dernier: "2026-11-21" }));
  const r = await appeler("banque_nets_sortis", { tout: false, recherche: "" }, ctxDe(banque));
  assert.equal(r.contenu.total, 80);
  assert.ok(r.contenu.nets.length <= B.NETS_MAX);
  assert.equal(r.contenu.tronque, true);
  assert.match(r.contenu.conseil, /Précise/);
});

test("montants de sortie des fiches : internes (net_… et commission_…), jamais admis dans une réponse au client", async () => {
  const ctx = ctxDe(banqueDe());
  const memo = memoNeuf();
  const r = await executer("banque_mouvement", detail({ montant: "200", du: "2026-11-20", au: "2026-11-20" }), ctx, memo);
  assert.ok(r.contenu.parts[0].commission_montant === 200 && r.contenu.parts[0].montant === undefined, "le montant d'une part de commission est interne");
  assert.ok(memo.internes.has(200));
  const s = await executer("banque_nets_sortis", { tout: false, recherche: "" }, ctx, memo);
  assert.ok(s.contenu.nets[0].net_sorti_banque === 1400 && s.contenu.nets[0].net_ecart_avec_le_dossier === 1400);
});

test("propositions dont le plafond n'est pas calculé ici : dit en toutes lettres ; fiche annulée : proposée en dernier, marquée", async () => {
  const pai = part({ mouvement_id: M1.id, cible: "paiement", cible_id: id(), montant: 200, statut: "propose", origine: "ia", confiance: 60, libelle: "Client · 2026-0142 · paiement du 18.11" });
  const r = await appeler("banque_mouvement", detail({ montant: "200", du: "2026-11-20", au: "2026-11-20" }), ctxDe(banqueDe({ rapprochements: [RAP0, pai] })));
  assert.match(r.contenu.parts[0].blocage_non_calcule, /la base tranche au clic/);
  assert.ok(!r.contenu.parts[0].blocage_probable);
  const annule = { ...R3, statut: "annule" };
  const banque = banqueDe();
  const brut = banque.fiches;
  banque.fiches = async (c) => { const l = await brut(c); return { ...l, reservations: l.reservations.map((x) => (x.id === R3.id ? annule : x)) }; };
  const f = await appeler("banque_fiches_possibles", { mouvement: B.refMouvement(M1.id), sorte: "", montant: "", date: "", recherche: "" }, ctxDe(banque));
  const annulee = f.contenu.fiches.find((x) => x.dossier === "2026-0155");
  assert.equal(annulee.annule, true);
});

test("une ligne ignorée n'affiche pas de « reste à expliquer »", async () => {
  const ign = mvt({ date: "2026-11-27", montant: -80, description: "A ignorer", statut: "ignore" });
  const r = await appeler("banque_mouvement", detail({ montant: "80" }), ctxDe(banqueDe({ lignes: [ign], rapprochements: [] })));
  assert.equal(r.contenu.mouvement.reste_a_expliquer, undefined);
});

test("RF-02 : un relevé importé avant la fin du mois, ou une ligne masquée croisée par une recherche de mots, n'est jamais « rien »", async () => {
  const partiel = banqueDe({ imports: [{ ...IMPORT, controles: [{ code: "mois_complet", etat: "alerte" }] }] });
  let r = await appeler("banque_mouvements", liste({ mois: "2026-11", texte: "introuvable-xyz" }), ctxDe(partiel));
  assert.deepEqual([r.contenu.nombre_de_lignes, r.contenu.etat], [0, "pas_verifiable"]);
  // Sans « salaires.voir », la ligne de salaire est masquée : la recherche par le nom ne la trouve pas et ne dit pas qu'elle n'existe pas.
  const sans = banqueDe({ droits: { [SECRET]: LECTEUR, [ZTP]: [] } });
  r = await appeler("banque_mouvements", liste({ mois: "2026-11", texte: "Nok" }), ctxDe(sans, LECTEUR));
  assert.deepEqual([r.contenu.nombre_de_lignes, r.contenu.etat], [0, "pas_verifiable"]);
  assert.doesNotMatch(JSON.stringify(r.contenu), /Nok|NOK|30000/);
  // Relevé complet, tout lu, rien de masqué : « rien » vérifié.
  r = await appeler("banque_mouvements", liste({ mois: "2026-11", texte: "introuvable-xyz" }), ctxDe(banqueDe()));
  assert.deepEqual([r.contenu.nombre_de_lignes, r.contenu.etat], [0, "zero_verifie"]);
});

test("banque_preparer_classement : les natures sont celles de l'écran, le lien passe la liste blanche, rien n'est écrit", async () => {
  const { NATURES, naturesDuSens } = await import("../src/gestion/js/banque-justif.mjs");
  assert.deepEqual([...B.NATURES_PAR_SENS.entree].sort(), naturesDuSens(1).sort());
  assert.deepEqual([...B.NATURES_PAR_SENS.sortie].sort(), naturesDuSens(-1).sort());
  assert.deepEqual([...new Set(Object.values(B.NATURES_PAR_SENS).flat())].sort(), Object.keys(NATURES).sort());
  const { lireLienEcran, adresseEcran } = await import("../src/gestion/js/agent-liens.mjs");
  const u = "00000000-0000-4000-8000-000000000001";
  const lien = `#/banque?compte=${u}&mois=2026-11&vue=mouvements&entite=${u}&ligne=0a1b2c3d&nature=commission&q=${encodeURIComponent("Lanta d'Été & Co")}`;
  assert.equal(lireLienEcran(lien).ecran, "banque");
  assert.match(adresseEcran(lien), /ligne=0a1b2c3d&nature=commission&q=/);
  assert.equal(lireLienEcran(`${lien}&montant=5`), null, "aucun autre paramètre");
});

test("la recherche préparée garde les noms thaïs et les accents entiers", () => {
  assert.equal(B.motsDeRecherche("เรือดี ทัวร์"), "เรือดี ทัวร์");
  assert.equal(B.motsDeRecherche("Cafe\u0301 & Co."), "Café Co");
  assert.equal([...B.motsDeRecherche("ก".repeat(60))].length, 40);
});
