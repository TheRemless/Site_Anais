// Valeurs du journal d'activité en mots (contrôle du 17.11.2026, D13) : un identifiant de prestation, de partenaire, de trajet, de client ou de
// personne devient son nom, les personnes « 2 adultes, 1 enfant », un vrai/faux « oui » ou « non ». Logique pure, testée avec node --test.
import { personnesTexte, STATUTS_RESERVATION } from "./operations-calc.mjs";
import { tr, N_ } from "./i18n.mjs";
import { instantLocal, debutJourLocal } from "./defauts-organisation.mjs";
import { statutRenomme } from "./ecrans-calc.mjs";

// Les bornes « du, au » du journal, en instants : minuit de l'organisation au début du « du » (compris), minuit du lendemain du « au » (exclu).
// Un jour absent ou mal écrit ne borne pas. `ctx` : le contexte de l'organisation (fuseau).
export function bornesJournal(du, au, ctx) {
  const minuit = (jour, plus) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(jour || "");
    if (!m || Number(m[1]) < 2000) return null;
    // Midi puis le début de ce jour-là : un passage à l'heure d'été ne fait pas glisser d'un jour.
    return debutJourLocal(ctx, instantLocal(ctx, +m[1], +m[2], +m[3] + plus, 12));
  };
  return { depuis: minuit(du, 0), jusque: minuit(au, 1) };
}

// Ce qu'une ligne du journal permet d'ouvrir : le dossier, le client ou le partenaire concerné, s'il existe encore et si la personne peut
// l'ouvrir. `ctx` : les tables de l'entreprise ouverte et { clientsLisibles, partenairesLisibles }. Rend { type, id } ou null.
export function cibleJournal(l, { dossiers = [], clients = [], partenaires = [], reservations = [], nets = [], taches = [], clientsLisibles = false, partenairesLisibles = false } = {}) {
  const par = (liste, id) => (id ? (liste || []).find((x) => x.id === id) : null);
  const dossier = (id) => (par(dossiers, id) ? { type: "dossier", id } : null);
  const partenaire = (id) => (partenairesLisibles && par(partenaires, id) ? { type: "partenaire", id } : null);
  const t = l.table_name;
  if (t === "dossiers") return dossier(l.cible);
  if (t === "clients") {
    const c = clientsLisibles && par(clients, l.cible);
    return c && !c.nom_seul ? { type: "client", id: c.id } : null;
  }
  if (t === "partenaires") return partenaire(l.cible);
  if (t === "reservations" || t === "reservations_nets") {
    // La base garde l'identifiant de la réservation ; la ligne de nets (anciennes lignes) mène à la même.
    const r = par(reservations, l.cible) || par(reservations, (par(nets, l.cible) || {}).reservation_id);
    return r ? dossier(r.dossier_id) : null;
  }
  if (t === "documents" || t === "paiements") {
    // Le libellé finit par la référence du dossier (« facture EX-2026-0034 ») : le document ou le paiement supprimé mène encore à son dossier.
    const d = dossiers.find((x) => x.ref && String(l.libelle || "").endsWith(` ${x.ref}`));
    return d ? { type: "dossier", id: d.id } : null;
  }
  if (t === "taches") {
    const x = par(taches, l.cible);
    return x ? dossier(x.dossier_id) || partenaire(x.partenaire_id) : null;
  }
  return null;
}

// Les motifs d'une correction de commission (migration 119), comme MOTIFS_CORRECTION d'encaisser-calc.mjs.
const MOTIFS_CORRECTION_JOURNAL = { remboursement_partiel: N_("Remboursement partiel"), geste_commercial: N_("Geste commercial"), erreur_saisie: N_("Erreur de saisie"), autre: N_("Autre") };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// `ctx` : { prestations, trajets, partenaires, clients, personnes (Map user_id → nom) }. Un identifiant qui ne se retrouve plus (fiche supprimée)
// est dit « (supprimé) » plutôt qu'affiché brut.
export function valeurJournal(cle, v, ctx = {}) {
  if (v === null || v === undefined || v === "") return tr("vide");
  const chercher = (liste, nom) => {
    const x = (liste || []).find((y) => y.id === v);
    return x ? nom(x) : tr("(supprimé)");
  };
  if (cle === "prestation_id") return chercher(ctx.prestations, (x) => x.libelle || "");
  if (cle === "trajet_id") return chercher(ctx.trajets, (x) => `${x.de} → ${x.vers}${x.depart ? `, ${x.depart}` : ""}`);
  // apporteur_id (migration 68) : la fiche apporteur est un partenaire, son nom s'affiche comme celui d'un partenaire.
  if (cle === "partenaire_id" || cle === "apporteur_id") return chercher(ctx.partenaires, (x) => x.nom || "");
  if (cle === "client_id") return chercher(ctx.clients, (x) => [x.prenom, x.nom].filter(Boolean).join(" "));
  if (["responsable_id", "assignee_id", "fait_par"].includes(cle)) return (ctx.personnes && ctx.personnes.get(v)) || tr("une personne");
  if (cle === "personnes" && typeof v === "object") return personnesTexte(v) || "0";
  if (cle === "statut" && STATUTS_RESERVATION[v]) return statutRenomme("reservation", v) || tr(STATUTS_RESERVATION[v]);
  if (cle === "commission_corrigee_motif" && MOTIFS_CORRECTION_JOURNAL[v]) return tr(MOTIFS_CORRECTION_JOURNAL[v]);
  if (typeof v === "boolean") return v ? tr("oui") : tr("non");
  if (typeof v === "object" && !Array.isArray(v)) return detailsEnMots(v);
  if (Array.isArray(v)) return v.every((x) => typeof x === "string" && UUID.test(x)) ? tr("{n} fiche(s) liée(s)", { n: v.length }) : JSON.stringify(v);
  // Un identifiant brut dans un champ inconnu ne dit rien à personne.
  if (typeof v === "string" && UUID.test(v)) return tr("(fiche liée)");
  return String(v);
}

// Les détails d'une réservation (champs du voucher, lignes de facture, envois) : chaque champ en mots, les identifiants comptés, jamais recopiés.
const NOMS_DETAILS = { lignes_ids: N_("lignes de facture"), voucher_fige: N_("voucher figé"), envois: N_("envois"), modele_voucher: N_("modèle de voucher"), personnes_du_dossier: N_("personnes du dossier"), jours: N_("jours"), remarques: N_("remarques"), drop_off: N_("drop-off"), vol: N_("vol"), pickup_zone: N_("zone de pickup") };
function detailsEnMots(o) {
  const entrees = Object.entries(o).filter(([, x]) => x !== null && x !== undefined && x !== "");
  if (!entrees.length) return tr("vide");
  const mot = (x) => (Array.isArray(x) ? (x.every((y) => typeof y === "string" && UUID.test(y)) ? String(x.length) : x.join(", ")) : typeof x === "object" ? "…" : typeof x === "boolean" ? (x ? tr("oui") : tr("non")) : UUID.test(String(x)) ? tr("(fiche liée)") : String(x));
  return entrees.map(([k, x]) => `${NOMS_DETAILS[k] ? tr(NOMS_DETAILS[k]) : k} : ${mot(x)}`).join(" ; ");
}
