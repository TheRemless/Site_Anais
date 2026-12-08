// tests/gestion-commission-zero.test.js : une commission notée à 0 n'est ni à recevoir ni à demander (08.12.2026).
// Jérémy voyait encore « à recevoir » une commission qu'il croyait à 0. Une case vide reste « montant à saisir » : elle, se réclame toujours.
import test from "node:test";
import assert from "node:assert/strict";
import { commissionNulle } from "../src/gestion/js/calc.mjs";
import { aRecevoirParPartenaire } from "../src/gestion/js/encaisser-calc.mjs";
import { commissionsARecevoir } from "../src/gestion/js/operations-calc.mjs";
import { commissionDossier, etatCommissionCourses } from "../src/gestion/js/dossier-resume-calc.mjs";
import { planArgent } from "../src/gestion/js/agent-argent-calc.mjs";
import { cibleAgence } from "../src/gestion/js/fiduciaire-calc.mjs";
import { calculerLigne } from "../src/gestion/js/releves-calc.mjs";
import { OUTILS_COMPTA, executerCompta } from "../supabase/functions/agent/compta-lecture.js";
import { etapeCommissions } from "../src/gestion/js/comptabilite-calc.mjs";
import { lignesCommissions } from "../src/gestion/js/commissions-historique-calc.mjs";
import { finDeJournee } from "../src/gestion/js/point-soir-calc.mjs";

const AJD = "2026-12-08";
const resa = (id, date = "2026-12-01", extra = {}) => ({ id, dossier_id: "d1", partenaire_id: "p1", date_service: date, statut: "confirme", montant_vente: 1000, paye_sur_place: true, libelle: id, ...extra });
const netsDe = (table) => (r) => table[r.id] || null;

test("commission nulle : seulement un 0 noté, sans rien de reçu", () => {
  for (const n of [{ commission_prevue: 0 }, { commission_prevue: "0.00" }, { commission_prevue: 0, commission_recue: 0 }]) assert.equal(commissionNulle(n), true, JSON.stringify(n));
  for (const n of [null, undefined, {}, { commission_prevue: null }, { commission_prevue: "" }, { commission_prevue: 400 }, { commission_prevue: 0, commission_recue: 100 }]) assert.equal(commissionNulle(n), false, JSON.stringify(n));
});

for (const [quand, date] of [["passé", "2026-12-01"], ["à venir", "2026-12-20"], ["sans date", null]]) {
  test(`service ${quand} à 0 : rien à recevoir dans aucun calcul`, () => {
    const rs = [resa("a", date)];
    const netDe = netsDe({ a: { commission_prevue: 0 } });
    assert.deepEqual(aRecevoirParPartenaire(rs, netDe, { ajd: AJD }), []);
    const [g] = commissionsARecevoir(rs, netDe);
    assert.equal(g.nbARecevoir, 0);
    assert.equal(g.reste, 0);
    assert.equal(g.sansCommission, 0);
    assert.equal(commissionDossier(rs, netDe).aRecevoir, 0);
    assert.equal(lignesCommissions(rs, netDe, { ajd: AJD })[0].etat, "aucune");
    const etape = etapeCommissions({ reservations: rs, netDe, mois: "2026-12", devise: "THB", ajd: AJD });
    assert.equal(etape.n, 0);
    assert.equal(etape.aVenir, 0);
  });
}

test("case vide : la commission se réclame toujours", () => {
  const rs = [resa("a")];
  for (const netDe of [netsDe({ a: { commission_prevue: null } }), netsDe({})]) {
    assert.equal(aRecevoirParPartenaire(rs, netDe, { ajd: AJD })[0].dossiers[0].sansCommission, 1);
    assert.equal(commissionsARecevoir(rs, netDe)[0].nbARecevoir, 1);
    assert.equal(lignesCommissions(rs, netDe, { ajd: AJD })[0].etat, "a_demander");
  }
});

test("0 prévu mais un versement noté sans date : la ligne reste, pour la dater", () => {
  const netDe = netsDe({ a: { commission_prevue: 0, commission_recue: 100 } });
  assert.equal(aRecevoirParPartenaire([resa("a")], netDe, { ajd: AJD })[0].dossiers[0].dejaRecu, 100);
  assert.equal(commissionsARecevoir([resa("a")], netDe)[0].nbARecevoir, 1);
});

test("dossier à deux services, l'un à 0 : seul l'autre est à recevoir et à encaisser", () => {
  const rs = [resa("a"), resa("b")];
  const netDe = netsDe({ a: { commission_prevue: 0 }, b: { commission_prevue: 400 } });
  const [p] = aRecevoirParPartenaire(rs, netDe, { ajd: AJD });
  assert.deepEqual(p.dossiers[0].reservations.map((r) => r.id), ["b"]);
  assert.equal(p.reste, 400);
  assert.equal(p.dossiers[0].coche, true);
  assert.equal(commissionsARecevoir(rs, netDe)[0].nbARecevoir, 1);
});

test("fin de journée : un service à 0 n'est pas listé dans les commissions à recevoir", () => {
  const rs = [resa("a", AJD), resa("b", AJD), resa("c", AJD)];
  const nets = { a: 0, b: 400, c: null };
  const f = finDeJournee({ reservations: rs, ajd: AJD, commissionDe: (r) => nets[r.id], deviseDe: () => "THB" });
  assert.deepEqual(f.commissions.map((c) => c.reservation.id).sort(), ["b", "c"]);
  assert.deepEqual(f.commissionsTotal, [{ devise: "THB", montant: 400 }]);
});

test("fiche Taxi : un service à 0 ne retient pas le dossier à « Reçue en partie »", () => {
  const nul = { commission_prevue: 0 };
  assert.equal(etatCommissionCourses([nul, { commission_prevue: 400, commission_recue: 400, commission_recue_le: AJD }], { prevue: 400, passe: true }), "recue");
  assert.equal(etatCommissionCourses([nul, { commission_prevue: 400 }], { prevue: 400, passe: true }), "a_recevoir");
});

test("Assistant : corriger une réception qui contenait un service à 0 reste possible", () => {
  const rs = [resa("a"), resa("b")];
  const date = "2026-12-02";
  const nets = { a: { id: "na", commission_prevue: 0, commission_recue: 0, commission_recue_le: date }, b: { id: "nb", commission_prevue: 400, commission_recue: 400, commission_recue_le: date } };
  const lu = { reservations: rs, netDe: netsDe(nets), ecartees: new Set(), ajd: AJD };
  const plan = planArgent({ sorte: "commission", action: "corriger", reservations: ["a", "b"], montant: 350, date, moyen: "especes", motif: "rabais", suite: "solder" }, lu);
  assert.equal(plan.erreur, undefined, JSON.stringify(plan));
  assert.equal(plan.montant, 350);
});

test("fiduciaire : à 0, aucune commission attendue ; déjà facturée, quelqu'un regarde", () => {
  const sur = { paye_sur_place: true };
  assert.deepEqual(cibleAgence(sur, { commission_prevue: 0 }, null, 0).manque, []);
  assert.equal(cibleAgence(sur, { commission_prevue: 0 }, null, 0).cible, 0);
  assert.deepEqual(cibleAgence(sur, { commission_prevue: null }, null, 0).manque, ["commission_non_recue"]);
  const facturee = cibleAgence(sur, { commission_prevue: 0 }, null, 200);
  assert.deepEqual(facturee.manque, ["commission_non_recue"]);
  assert.equal(facturee.a_revoir, true);
});

test("relevés : une ligne à 0 n'est ni « sans facture » ni en attente", () => {
  const ligne = { origine: "service", sur_place: true, annule: false, vente: 1000, commission_prevue: 0, commission_recue: null, factures: [] };
  const l = calculerLigne(ligne);
  assert.equal(l.signal, null);
  assert.equal(l.part, 0);
  assert.deepEqual(l.manque, []);
  assert.equal(l.reste_commission, 0);
  const vide = calculerLigne({ ...ligne, commission_prevue: null });
  assert.equal(vide.signal, "sans_facture");
  assert.deepEqual(vide.manque, ["commission_non_recue"]);
});

// Le calcul de la base (migration 222) dit encore « commission_non_recue » pour un 0 : l'Assistant ne le répète pas.
test("Assistant : le détail d'un service à 0 n'annonce aucune commission à attendre", async () => {
  const E = "e1";
  const service = { id: "r1", entite_id: E, dossier_id: "d1", partenaire_id: "p1", libelle: "Sortie bateau", date_service: "2026-12-01", statut: "confirme", paye_sur_place: true, montant_vente: 3000 };
  const rien = async () => [];
  const calculDe = async (prevue) => {
    const source = {
      permis: true, organisation: "O", outils: OUTILS_COMPTA, executer: executerCompta,
      entreprises: async () => [{ id: E, slug: "secret", nom: "Excursions", reglages: { fonctionnement: "excursions", devise: "THB", fiduciaire: { actif: true, disponible: true, releves: true } }, permissions: ["dossiers.lire", "partenaires.lire", "partenaires.nets", "finances.voir", "fiduciaire.preparer", "fiduciaire.gerer", "clients.lire", "journal.voir"], voit_tout: true, banque: false }],
      reservations: async () => [service],
      nets: async () => [{ id: "n1", entite_id: E, reservation_id: "r1", commission_prevue: prevue, commission_recue: null, commission_recue_le: null }],
      calcul: async () => ({ cas: "sur_place", cible: 0, deja_facture: 0, pret: false, manque: ["commission_non_recue"], ecart: null, a_revoir: false }),
      dossiers: async () => [{ id: "d1", entite_id: E, ref: "2026-0001", client_id: "c1", devise: "THB" }],
      clients: async () => [{ id: "c1", prenom: "A", nom: "Test" }],
      partenaires: async () => [{ id: "p1", entite_id: E, nom: "Bateaux" }],
      options: rien, paie: async () => null, comptes: rien, banqueMois: async () => ({}), paiements: rien, imports: rien, partsFiches: rien, contreparties: rien, disparues: rien, reponses: async () => null, sortisBanque: rien, sortiesEnAttente: rien, factures: rien, journal: rien, aPreparer: rien, releveLignes: rien, releveVersions: rien, paiementsDossiers: rien, documents: rien, devisesCachees: rien,
      faits: async () => ({ nets: true, devise_defaut: "THB", dossiers: [], paiements: [], reservations: [] }),
    };
    const definition = OUTILS_COMPTA.find((o) => o.name === "compta_detail");
    const entree = { ...Object.fromEntries(definition.input_schema.required.map((k) => [k, ""])), recherche: "2026-0001" };
    const res = await executerCompta("compta_detail", entree, { compta: source, aujourdhui: AJD, permissions: [] });
    return res.resultat.services[0].calcul_de_la_facture;
  };
  assert.equal((await calculDe(0)).ce_qui_manque, undefined);
  assert.ok((await calculDe(null)).ce_qui_manque.length);
});
