// Les lectures de l'écran Comptabilité : tout part ensemble, une requête par compte ou par entreprise, jamais par ligne. Une lecture qui échoue
// ne fait pas tomber les autres : son étape se dit illisible, elle ne se dit jamais faite.
import { etat, organisationActiveId, estSuperAdmin } from "./etat.mjs";
import { contexteEntreprise } from "./contexte-entreprise.mjs";
import { relevesDuMois } from "./releves-calc.mjs";
import { etapesEntreprise, passagesDe, regleeSelon, lireQuestions } from "./comptabilite-lectures.mjs";
import * as C from "./comptabilite-calc.mjs";

// Les comptes bancaires de l'organisation que la personne voit, du plus ancien au plus récent. null : module pas encore installé.
export async function comptesDeLOrganisation() {
  const comptes = await etat.store.banqueComptes();
  const org = organisationActiveId();
  return comptes && comptes.filter((c) => c.actif && (!org || !c.organisation_id || c.organisation_id === org));
}

// Les devises où un compte de l'organisation échappe à la personne : introuvable « à ses yeux » ne veut pas dire introuvable. Un compte peut être rangé sous une
// entreprise dont elle n'est pas membre, et la base ne lui en dit même pas l'existence. L'administration de l'organisation voit tout ; pour les autres, seule
// la base peut répondre (banqueDevisesCachees, quand elle existe). null : on ne sait pas, donc rien n'est vérifiable.
async function devisesCachees(org) {
  if (estSuperAdmin()) return new Set();
  const lues = typeof etat.store.banqueDevisesCachees === "function" ? await etat.store.banqueDevisesCachees(org) : null;
  return lues && new Set(lues.map((x) => String(x).toUpperCase()));
}

const essayer = async (f) => {
  try {
    return { valeur: await f(), erreur: null };
  } catch (err) {
    return { valeur: null, erreur: err.message || String(err) };
  }
};

// `banque` : la personne voit la Banque dans une entreprise au moins. Le filtre de l'écran ne compte pas : un compte rangé sous l'Agence reçoit les commissions
// d'Excursions.
// `tous` : toutes les entreprises de la personne, quel que soit le filtre. Les questions les lisent toutes : un virement qui est à une autre ne se propose pas ici.
export async function chargerMois({ acces, mois, ajd, tous = acces, banque = tous.some((a) => a.onglets.includes("banque")) }) {
  const s = etat.store;
  const avec = (onglet) => acces.filter((a) => a.onglets.includes(onglet));
  const parEntreprise = (liste, f) => Promise.all(liste.map(async (a) => [a.id, await essayer(() => f(a.id))])).then((l) => new Map(l));
  const [comptes, parts, droits, preparer, factures, releves, salaires, sortis] = await Promise.all([
    banque ? essayer(async () => Promise.all(((await comptesDeLOrganisation()) || []).map(async (compte) => ({ compte, ...(await essayer(() => s.banqueMois(compte.id, mois, []))) })))) : { valeur: [] },
    // Ce que la banque prouve pour chaque fiche, tous relevés confondus : un virement passe d'un mois à l'autre.
    banque ? essayer(() => s.banquePartsFiches(organisationActiveId())) : { valeur: [] },
    banque ? essayer(() => devisesCachees(organisationActiveId())) : { valeur: tous.some((a) => contexteEntreprise(a.id).moduleActif("banque")) ? null : new Set() },
    avec("fiduciaire").length ? essayer(() => s.fiduciaireAPreparer()) : { valeur: [] },
    avec("fiduciaire").length ? essayer(() => s.fiduciaireListe()) : { valeur: [] },
    parEntreprise(avec("releves"), async (id) => {
      const [versions, lignes] = await Promise.all([s.relevesListe(id, mois), s.releveLignes(id, mois)]);
      return versions === null ? null : relevesDuMois(lignes, versions);
    }),
    parEntreprise(avec("salaires"), async (id) => {
      const [employes, fiches] = await Promise.all([s.paieEmployes(id), s.paieFiches(id)]);
      return employes && fiches ? { employes, fiches } : null;
    }),
    parEntreprise(avec("du"), (id) => (typeof s.banqueNetsSortis === "function" ? s.banqueNetsSortis(id) : [])),
  ]);
  return { mois, ajd, acces, tous, banque, comptes, parts: parts.erreur ? parts : { ...parts, erreur: droits.erreur || null }, cachees: droits.valeur, preparer, factures, releves, salaires, sortis };
}

// `[]` à banqueMois : les parts des autres relevés ne servent qu'à valider une proposition, le mois ne les lit pas.
// La clôture calculée : les comptes bancaires, puis chaque entreprise avec ses étapes.
// `questions` : une facture dont le dossier a été supprimé est une question (ou a déjà sa réponse « rien à faire ») : elle n'est plus aussi une étape.
export function cloture(d, questions = null) {
  const reglee = regleeSelon(questions);
  const { mois, ajd } = d;
  const bilan = { plusTard: 0, nonVerifiable: null };
  const entreprises = d.acces.map((a) => etapesEntreprise({ a, cx: contexteEntreprise(a.id), d, mois, ajd, questions, reglee, contexte: contexteEntreprise, bilan }));
  // Une lecture des comptes qui échoue se dit sur les entreprises qui ont la Banque.
  const illisible = (cle, erreur) => ({ cle, etat: "illisible", n: 0, montants: [], erreur });
  if (d.comptes.erreur) for (const e of entreprises) if (e.onglets.includes("banque")) e.etapes.unshift(illisible("import", d.comptes.erreur)), e.reste++;
  // `plusTard` : des montants de la fin du mois que seul le relevé suivant peut prouver ; `nonVerifiable` : la banque ne peut pas être comparée, et pourquoi.
  return { mois, ajd, fini: ajd > C.finDe(mois), plusTard: bilan.plusTard, nonVerifiable: bilan.nonVerifiable, entreprises, reste: entreprises.reduce((s, e) => s + e.reste, 0) };
}

// « Du service à la banque », devise par devise, pour les entreprises choisies où la personne voit les nets. Les parts de la banque sont celles de
// tous les comptes de la devise : un compte ouvert sous une entreprise reçoit les commissions d'une autre.
export const recoupements = (d, ids) => passagesDe(d, ids, contexteEntreprise).filter((g) => g.commission.prevu || g.commission.total || g.commission.banque || g.net.prevu || g.net.total || g.net.banque);
// Les questions du mois (controles-compta-calc.mjs) : de la fiche vers le mouvement (comptabilite-lectures.mjs, lireQuestions).
export const chargerQuestions = (d) => lireQuestions(d, etat.store, contexteEntreprise);
