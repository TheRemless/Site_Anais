// Toutes les écritures d'une commission reçue (relecture R446-B09). La fiduciaire date une commission par la plus tardive de
// commission_recue_le et commission_partielle_le : une date partielle oubliée daterait une facture trop tard. Chaque endroit qui écrit
// dans les nets est listé ici avec ce qu'il fait de cette date ; un nouvel endroit fait échouer le premier essai.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ecrituresEncaissement, oublierPartiel, VALEURS_ANNULATION } from "../src/gestion/js/encaisser-calc.mjs";
import { planCorrection } from "../src/gestion/js/banque-correction.mjs";
import { valeursCommission } from "../src/gestion/js/taxi-calc.mjs";
import { cibleAgence } from "../src/gestion/js/fiduciaire-calc.mjs";

// Fichier -> comment il traite la date partielle.
const ECRITURES = {
  "views/encaisser-commissions.mjs": "ecrituresEncaissement (ignore et vide l'ancienne date quand rien n'est reçu), VALEURS_ANNULATION (efface les deux dates), corriger_commission (base : rien à facturer sans reçu)",
  "views/reservations.mjs": "fiche du service : oublierPartiel ; duplication et création : service neuf, sans reçu ni date partielle",
  "views/taxi-hier.mjs": "oublierPartiel",
  "views/banque.mjs": "planCorrection (banque-correction.mjs) et corriger_commission",
  "etat.mjs": "paiements au prestataire par les fonctions de la base (nets_payer, nets_annuler_paiement de la 236, nets_trancher_sorties de la 255) : net payé, versements et liens de la Banque seulement",
  "views/recalcul-commission.mjs": "commission prévue seulement",
  "views/comptabilite-gestes.mjs": "le moyen de paiement seulement, jamais un montant ni une date",
  "views/saisie-net.mjs": "net prévu ou commission prévue seulement",
  "banque-local.mjs": "démo : écrit ce que planCorrection a rendu",
  "views/annuler-suppression.mjs": "« Annuler » d'une suppression : la ligne de nets revient entière, telle qu'elle était (reçu et date partielle ensemble)",
};
const ECRIT = /(enregistrerLie|inserer|modifier|modifierNetSi|ecrireNet)\(\s*("reservations_nets"|n\.id)|etat\.store\.(corrigerCommission|netsPayer|netsAnnulerPaiement|netsTrancherSorties)\(/;

test("chaque endroit qui écrit dans les nets est connu et dit ce qu'il fait de la date partielle", () => {
  const racine = new URL("../src/gestion/js/", import.meta.url);
  const fichiers = [...fs.readdirSync(racine), ...fs.readdirSync(new URL("views/", racine)).map((f) => `views/${f}`)].filter((f) => f.endsWith(".mjs") && !/^store-|^i18n/.test(f));
  const trouves = fichiers.filter((f) => ECRIT.test(fs.readFileSync(new URL(f, racine), "utf8"))).sort();
  assert.deepEqual(trouves, Object.keys(ECRITURES).sort(), "un nouvel endroit écrit dans les nets : dites ici ce qu'il fait de commission_partielle_le (oublierPartiel quand le reçu est vidé ou repart de zéro)");
  for (const f of ["views/reservations.mjs", "views/taxi-hier.mjs"]) assert.match(fs.readFileSync(new URL(f, racine), "utf8"), /oublierPartiel\(/, f);
  // La base écrit aussi dans les nets quand une sortie est validée, répondue ou rouverte (migration 255) : jamais une commission.
  const m255 = fs.readFileSync(new URL("../docs/gestion/migration-255-nets-suivi-banque.sql", import.meta.url), "utf8");
  assert.doesNotMatch(m255, /commission_(recue|partielle|prevue)/, "la 255 ne touche à aucune commission");
  // Les fonctions du serveur ne font que lire les nets : aucune n'y écrit.
  const edge = new URL("../supabase/functions/", import.meta.url);
  const sources = fs.readdirSync(edge, { recursive: true }).filter((f) => /\.(ts|js|mjs)$/.test(f));
  for (const f of sources) assert.ok(!/from\("reservations_nets"\)\s*\.(insert|update|upsert|delete)/.test(fs.readFileSync(new URL(f, edge), "utf8")), `${f} écrit dans les nets`);
});

const service = { id: "r1", statut: "confirme", paye_sur_place: true, montant_vente: 3000 };
const dossier = (netDe) => { const recu = Number(netDe(service).commission_recue) || 0; return { prevue: 400, dejaRecu: recu, reste: 400 - recu, sansCommission: 0, reservations: [service] }; };
// Applique les écritures l'une après l'autre, comme l'outil, puis dit la date que prendrait la facture.
const appliquer = (n, valeurs) => ({ ...n, ...valeurs });
const dateFacture = (n) => cibleAgence(service, n).date;
const encaisser = (n, choix) => {
  const netDe = () => n;
  const d = dossier(netDe);
  const r = ecrituresEncaissement(d, netDe, choix);
  assert.equal(r.erreur, null, r.erreur);
  return appliquer(n, r.ecritures[0].valeurs);
};
// L'erreur de départ : un partiel de 200 saisi au 01.12 au lieu du 10.11.
const erreur = { commission_prevue: 400, commission_recue: 200, commission_partielle_le: "2026-12-01" };
const videFiche = (n) => appliquer(n, oublierPartiel(n, { commission_recue: null, commission_recue_le: null }));

test("partiel saisi par erreur, vidé dans la fiche, ressaisi : la facture prend la vraie date", () => {
  const vide = videFiche(erreur);
  assert.equal(vide.commission_partielle_le, null);
  assert.equal(dateFacture(encaisser(vide, { montant: 200, date: "2026-11-10", suite: "plus_tard" })), "2026-11-10");
});

test("même erreur vidée dans la fiche puis commission soldée : la vraie date", () => {
  assert.equal(dateFacture(encaisser(videFiche(erreur), { montant: 400, date: "2026-11-10" })), "2026-11-10");
});

test("même erreur annulée dans « À encaisser » puis ressaisie : la vraie date", () => {
  assert.equal(dateFacture(encaisser(appliquer(erreur, VALEURS_ANNULATION), { montant: 200, date: "2026-11-10", suite: "plus_tard" })), "2026-11-10");
});

test("une date partielle restée sans rien de reçu est ignorée, puis vidée au solde", () => {
  const orpheline = { commission_prevue: 400, commission_recue: null, commission_partielle_le: "2026-12-01" };
  assert.equal(dateFacture(encaisser(orpheline, { montant: 200, date: "2026-11-10", suite: "plus_tard" })), "2026-11-10");
  const solde = encaisser(orpheline, { montant: 400, date: "2026-11-10" });
  assert.equal(solde.commission_partielle_le, null);
  assert.equal(dateFacture(solde), "2026-11-10");
  // La saisie dans la fiche ou la course Taxi repart aussi de zéro.
  assert.equal(oublierPartiel(orpheline, { commission_recue: 200 }).commission_partielle_le, null);
  assert.equal(oublierPartiel(orpheline, valeursCommission("400", { recue: true, date: "2026-11-10" })).commission_partielle_le, null);
});

test("un partiel qui a bien été reçu garde sa date quand on corrige un montant", () => {
  const recu = { commission_prevue: 400, commission_recue: 200, commission_partielle_le: "2026-11-20" };
  assert.ok(!("commission_partielle_le" in oublierPartiel(recu, { commission_recue: 250 })));
  assert.ok(!("commission_partielle_le" in oublierPartiel(recu, { commission_prevue: 500 })));
  // Zéro vaut vidé.
  assert.equal(oublierPartiel(recu, { commission_recue: 0 }).commission_partielle_le, null);
  // Sans date partielle, rien ne s'ajoute à l'écriture.
  assert.deepEqual(oublierPartiel({ commission_recue: 200 }, { commission_recue: null }), { commission_recue: null });
});

test("correction depuis Banque : la date partielle ne recule pas, et une date restée sans reçu ne revient pas", () => {
  // Service soldé au 20.11, la commission juste monte : il redevient à encaisser, daté au plus tard de ce qui est connu.
  const solde = { commission_prevue: 200, commission_recue: 200, commission_recue_le: "2026-11-20" };
  const p = planCorrection(service, solde, { juste: 400, motif: "erreur_saisie", date: "2026-11-10", partMouvement: 0 });
  assert.equal(p.erreur, null, p.erreur);
  assert.equal(p.solde.commission_partielle_le, "2026-11-20");
  assert.equal(p.retour.commission_partielle_le, null);
  // Rien de reçu, une ancienne date oubliée, la banque montre tout : la date orpheline s'efface.
  const o = planCorrection(service, { commission_prevue: 400, commission_recue: 0, commission_partielle_le: "2026-12-01" }, { juste: 300, motif: "erreur_saisie", date: "2026-11-10", partMouvement: 300 });
  assert.equal(o.erreur, null, o.erreur);
  assert.deepEqual([o.recu.commission_recue, o.recu.commission_recue_le, o.recu.commission_partielle_le], [300, "2026-11-10", null]);
});

test("corriger seulement la date d'un partiel dans la fiche : la facture prend la date corrigée (R446-B15)", () => {
  const partiel = { commission_prevue: 400, commission_recue: 200, commission_recue_le: null, commission_partielle_le: "2026-12-01" };
  for (const ecrit of [{ commission_recue_le: "2026-11-10" }, { commission_recue: 200, commission_recue_le: "2026-11-10" }]) {
    assert.equal(dateFacture(appliquer(partiel, oublierPartiel(partiel, ecrit))), "2026-11-10");
  }
  // Un vrai second versement garde la plus tardive des deux dates.
  const solde = { commission_recue: 400, commission_recue_le: "2026-11-10" };
  assert.equal(dateFacture(appliquer(partiel, oublierPartiel(partiel, solde))), "2026-12-01");
});
