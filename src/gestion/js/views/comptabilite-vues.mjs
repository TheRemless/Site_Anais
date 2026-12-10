// Les vues d'Argent et son en-tête : posés par l'écran Argent (comptabilite.mjs), Statistiques (analyses.mjs) et Toutes les entreprises (groupe.mjs).
// Module court, sans les lectures de la comptabilité : Statistiques ne charge pas l'écran Argent pour son en-tête.
import { etat, peut, entitesAnalysables } from "../etat.mjs";
import { tr, N_ } from "../i18n.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { moisVoisin } from "../releves-calc.mjs";
import { accesDeLaPersonne } from "../comptabilite-personne.mjs";
import { adresseCompta, finDe } from "../comptabilite-calc.mjs";
import { enteteSection } from "./pilotage-tete.mjs";

const NOMS = { banque: N_("Banque"), fiduciaire: N_("Fiduciaire"), releves: N_("Relevés"), encaisser: N_("À encaisser"), commissions: N_("Commissions"), du: N_("Dû aux partenaires") };
// Les vues d'Argent, dans l'ordre de la maquette D : les quatre premières en onglets au bureau, les autres sous « Plus ». Chacune n'existe que si la
// personne l'ouvre dans l'entreprise du menu (droits, module, réglage : comptabilite-acces.mjs) ; Statistiques et Toutes les entreprises suivent les
// droits de leur propre écran.
const ORDRE = ["encaisser", "commissions", "du", "banque", "releves", "fiduciaire"];
const RARES = ["releves", "fiduciaire"];
// Taxi : « À encaisser » garde ses gestes (demander, noter) ; « Commissions » est l'historique de toutes les courses (onglet à part, 07.12.2026).
export const nomOnglet = (o) => tr(NOMS[o]);

// Les vues que la personne ouvre dans l'entreprise du menu : [{ cle, href, libelle, rare }]. `mois` : le mois montré, gardé d'une vue à l'autre.
export function vuesArgent({ mois = null } = {}) {
  const acces = accesDeLaPersonne();
  const ici = acces.find((x) => x.id === etat.entiteId);
  const onglets = ici ? ORDRE.filter((o) => ici.onglets.includes(o)) : [];
  const m = mois || moisVoisin(jourLocal().slice(0, 7), -1);
  const vues = [];
  if (onglets.length > 1) vues.push({ cle: "mois", href: adresseCompta({ mois: m }), libelle: tr("Le mois") });
  for (const o of onglets) vues.push({ cle: o, href: adresseCompta({ mois: m, onglet: o }), libelle: nomOnglet(o), rare: RARES.includes(o) });
  // Statistiques reprend le mois montré dans Argent (08.12.2026) : le mois en cours garde « Ce mois-ci ».
  if (peut("analytics.voir") && peut("finances.voir")) vues.push({ cle: "statistiques", href: mois && mois < jourLocal().slice(0, 7) ? `#/analyses?p=perso&du=${mois}-01&au=${finDe(mois)}` : "#/analyses", libelle: tr("Statistiques"), rare: true });
  if (entitesAnalysables().length > 1) vues.push({ cle: "societes", href: "#/groupe", libelle: tr("Toutes les entreprises"), rare: true });
  return vues;
}
// L'en-tête d'Argent, posé aussi par Statistiques et Toutes les entreprises : le titre, et le choix de la vue.
export const enteteArgent = (cle, { mois = null, droite = null } = {}) =>
  enteteSection({ titre: tr("Argent"), onglets: vuesArgent({ mois }).map((v) => ({ ...v, actif: v.cle === cle })), selecteur: true, libelleChoix: tr("Écran d'Argent"), droite });

// Changer d'entreprise depuis Argent remplace l'adresse : le retour arrière quitte Argent au lieu de rouvrir une entreprise que le menu ne montre plus.
export function remplacer(e) {
  if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  location.replace(e.currentTarget.getAttribute("href"));
}
