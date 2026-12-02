// Banque, refonte du 02.12.2026 : les natures d'un mouvement et son justificatif. Règle de Jérémy : pour la comptabilité, chaque mouvement
// du compte est justifié par un document. Un document que Gestion produit déjà (facture du dossier, facture de commission, fiche de salaire,
// pièce d'une dépense) se relie seul à partir de ce qui explique le mouvement ; sinon une pièce déposée (photo, PDF). Les frais bancaires
// et les transferts entre comptes de l'entreprise sont justifiés par le relevé lui-même.
// Fonctions pures, testées par tests/gestion-banque-justif.test.js.
import { N_ } from "./i18n.mjs";

// Les natures proposées à la personne, dans l'ordre de l'écran, par sens. `cible` : la sorte enregistrée en base ; `fiche` : ce qu'elle
// vise (liste à choisir) ; `categorie` : une dépense préréglée. Les sortes au-delà des huit premières viennent de
// la migration 216.
export const NATURES = {
  paiement: { libelle: N_("Paiement d'un dossier"), sens: "entree", cible: "paiement", fiche: "paiement" },
  commission: { libelle: N_("Commission d'un partenaire"), sens: "entree", cible: "commission", fiche: "commission" },
  rembourse_recu: { libelle: N_("Remboursement d'un partenaire, à reverser au client"), sens: "entree", cible: "rembourse_recu", fiche: "service" },
  apport: { libelle: N_("Apport de l'associée"), sens: "entree", cible: "apport" },
  net: { libelle: N_("Net payé à un partenaire"), sens: "sortie", cible: "net", fiche: "net" },
  depense: { libelle: N_("Dépense"), sens: "sortie", cible: "depense" },
  fiduciaire: { libelle: N_("Facture de la fiduciaire"), sens: "sortie", cible: "depense", categorie: "honoraires_fiduciaire" },
  salaire: { libelle: N_("Salaire"), sens: "sortie", cible: "salaire" },
  rembourse_client: { libelle: N_("Remboursement fait à un client"), sens: "sortie", cible: "rembourse_client", fiche: "remboursement" },
  retrait: { libelle: N_("Retrait de l'associée"), sens: "sortie", cible: "retrait" },
  pret_recu: { libelle: N_("Prêt de l'associée"), sens: "entree", cible: "pret_recu" },
  pret_rembourse: { libelle: N_("Remboursement du prêt de l'associée"), sens: "sortie", cible: "pret_rembourse" },
  transfert: { libelle: N_("Transfert entre comptes de l'entreprise"), sens: "les_deux", cible: "transfert" },
  erreur: { libelle: N_("Virement reçu par erreur ou renvoyé"), sens: "les_deux", cible: "erreur" },
  autre: { libelle: N_("Autre"), sens: "les_deux", cible: "autre" },
};
export const naturesDuSens = (montant) => Object.entries(NATURES).filter(([, n]) => n.sens === "les_deux" || n.sens === (montant > 0 ? "entree" : "sortie")).map(([cle]) => cle);

// Le nom court d'une part déjà enregistrée (liste du mois, vue du mois).
export const NOM_CIBLE = {
  paiement: N_("Paiement client"),
  commission: N_("Commission"),
  net: N_("Net partenaire"),
  depense: N_("Dépense"),
  salaire: N_("Salaire"),
  transfert: N_("Transfert"),
  apport: N_("Apport"),
  retrait: N_("Retrait"),
  rembourse_recu: N_("À reverser au client"),
  rembourse_client: N_("Remboursement client"),
  pret_recu: N_("Prêt de l'associée"),
  pret_rembourse: N_("Remboursement de prêt"),
  erreur: N_("Reçu par erreur ou renvoyé"),
  autre: N_("Autre"),
};

export const ETATS_JUSTIF = {
  justifie: N_("Justifié"),
  releve: N_("Le relevé suffit"),
  manque: N_("Justificatif manquant"),
  attente: N_("À expliquer d'abord"),
};

// Le justificatif d'un mouvement. `parts` : ses parts validées ; `ctx` : { pieces (déposées sur ce mouvement), depenses, factures
// (fiduciaire_factures), documents, paiements, nets (reservations_nets), fiches (paie_fiches), mouvements }.
// Rend { etat, items: [{ sorte: "document" | "piece" | "releve", titre, ref, id }] }.
export function justificatif(m, parts, ctx = {}) {
  const items = [];
  for (const p of ctx.pieces || []) items.push({ sorte: "piece", titre: p.nom, ref: p.nom, id: p.id, chemin: p.chemin });
  const vus = new Set();
  const ajouter = (it) => {
    const cle = `${it.sorte}:${it.ref}`;
    if (!vus.has(cle)) (vus.add(cle), items.push(it));
  };
  for (const r of parts || []) {
    if (r.cible === "commission" || r.cible === "rembourse_recu") {
      const n = (ctx.nets || []).find((x) => x.id === r.cible_id);
      for (const f of (ctx.factures || []).filter((x) => n && x.reservation_id === n.reservation_id)) ajouter({ sorte: "document", titre: f.type === "avoir" ? N_("Avoir {numero}") : N_("Facture de commission {numero}"), ref: f.numero, id: f.id });
    } else if (r.cible === "paiement" || r.cible === "rembourse_client") {
      const pai = (ctx.paiements || []).find((x) => x.id === r.cible_id);
      for (const d of (ctx.documents || []).filter((x) => pai && x.dossier_id === pai.dossier_id && (x.type === "facture" || x.type === "facture_locale"))) ajouter({ sorte: "document", titre: N_("Facture {numero}"), ref: d.numero || d.id.slice(0, 8), id: d.id });
    } else if (r.cible === "depense") {
      const dep = (ctx.depenses || []).find((x) => x.id === r.cible_id);
      if (dep && dep.piece) ajouter({ sorte: "piece", titre: dep.piece.nom || N_("Pièce de la dépense"), ref: dep.piece.chemin, id: dep.id, chemin: dep.piece.chemin });
    } else if (r.cible === "salaire") {
      for (const f of (ctx.fiches || []).filter((x) => x.mouvement_bancaire_id === m.id && x.statut !== "annulee")) ajouter({ sorte: "document", titre: N_("Fiche de salaire {numero}"), ref: f.numero || f.id.slice(0, 8), id: f.id });
    }
  }
  if (items.length) return { etat: "justifie", items };
  if (releveSuffit(m, parts, ctx)) return { etat: "releve", items: [{ sorte: "releve", titre: N_("Ligne du relevé bancaire"), ref: "" }] };
  return { etat: (parts || []).length ? "manque" : "attente", items };
}

// Les frais bancaires (ligne de frais d'un virement, ou dépense « frais bancaires ») et les transferts entre comptes de l'entreprise se
// justifient par le relevé lui-même.
export function releveSuffit(m, parts, ctx = {}) {
  if (m.frais_de) return true;
  const l = parts || [];
  if (!l.length) return false;
  return l.every((r) => r.cible === "transfert" || (r.cible === "depense" && (r.categorie === "frais_bancaires" || ((ctx.depenses || []).find((x) => x.id === r.cible_id) || {}).categorie === "frais_bancaires")));
}

// Le compte du mois : combien de mouvements sont justifiés, combien manquent (expliqués sans document), combien attendent une explication.
export function comptesJustif(mouvements, etatDe) {
  const n = { justifie: 0, releve: 0, manque: 0, attente: 0 };
  for (const m of mouvements || []) if (m.statut !== "ignore") n[etatDe(m).etat]++;
  return { ...n, sans: n.manque + n.attente, pret: n.manque + n.attente === 0 };
}

// Le jour d'un mouvement (liste groupée par jour).
export const parJour = (mouvements) => {
  const g = new Map();
  for (const m of mouvements || []) g.set(m.date, [...(g.get(m.date) || []), m]);
  return [...g.entries()];
};
