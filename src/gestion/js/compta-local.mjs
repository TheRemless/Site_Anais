// Démonstration : compta_repondre et banque_parts_disparues (migration 261), mêmes règles que la base. Tout ou rien, sur ce que la personne a vu.
// Les mouvements passent par banque_redecouper (banque-local.mjs).
import { MEMES_COLONNES } from "./controles-compta-colonnes.mjs";
import { tr } from "./i18n.mjs";

const TABLES = ["banque_mouvements", "banque_rapprochements", "banque_contreparties", "banque_depenses", "reservations_nets", "paiements", "comptabilite_reponses"];
const c2 = (x) => Math.round((Number(x) || 0) * 100);
const change = () => new Error("compta_change");
const egal = (a, b) => (a ?? "") === (b ?? "") || (a !== null && a !== "" && b !== null && b !== "" && a !== undefined && b !== undefined && !Number.isNaN(Number(a)) && Number(a) === Number(b));

// Les parts validées dont la fiche n'existe plus.
export const partDisparue = (data, p) => {
  if (!p.cible_id) return false;
  if (["paiement", "rembourse_client"].includes(p.cible)) return !data.paiements.some((x) => x.id === p.cible_id);
  return ["net", "commission", "rembourse_recu"].includes(p.cible) && !data.reservations_nets.some((x) => x.id === p.cible_id);
};

export function comptaRepondreLocal(data, { droit, voitFiche, redecouper, signer, sauve }, p) {
  const avant = TABLES.map((t) => [t, structuredClone(data[t] || [])]);
  const rattache = (cible, id) => data.banque_rapprochements.filter((r) => r.cible === cible && r.cible_id === id && r.statut === "valide").reduce((s, r) => s + c2(r.montant), 0);
  try {
    const cles = new Set((p.fiches || []).map((f) => f.cle));
    for (const m of p.mouvements || []) {
      if (m.parts.some((x) => !cles.has(`${x.cible}:${x.cible_id}`))) throw new Error(tr("Réponse inconnue"));
      redecouper({ p_mouvement: m.id, p_vu: m.vu, p_parts: m.parts });
    }
    for (const f of p.fiches || []) {
      const [cible, id] = f.cle.split(":");
      const table = cible === "paiement" ? "paiements" : "reservations_nets";
      const x = data[table].find((y) => y.id === id);
      const ajoute = (p.mouvements || []).flatMap((m) => m.parts).filter((y) => `${y.cible}:${y.cible_id}` === f.cle).reduce((s, y) => s + c2(y.montant), 0);
      if (!x || MEMES_COLONNES[cible].some((k) => !egal(x[k], f.vu[k])) || rattache(cible, id) - ajoute !== c2(f.rattache)) throw change();
      if (!droit(x.entite_id, cible === "paiement" ? "paiements.ecrire" : "partenaires.nets") || (cible !== "paiement" && !droit(x.entite_id, "dossiers.ecrire"))) throw new Error(tr("Votre rôle ne permet pas de répondre ici."));
      if (f.supprimer) {
        const autre = p.fiches.find((y) => y.cle.startsWith("paiement:") && y.cle !== f.cle && !y.supprimer && egal(y.vu.montant, x.montant) && y.vu.dossier_id === x.dossier_id);
        if (cible !== "paiement" || !autre || rattache(cible, id)) throw change();
        data.paiements = data.paiements.filter((y) => y.id !== id);
        data.comptabilite_reponses = data.comptabilite_reponses.filter((y) => y.cle !== f.cle);
        continue;
      }
      const v = f.valeurs || {};
      if (("commission_recue" in v && v.commission_recue === null) || "paye_moyen" in v) if (rattache(cible, id)) throw change();
      if ("paye_moyen" in v && Array.isArray(x.paye_versements) && x.paye_versements.length === 1) x.paye_versements = [{ ...x.paye_versements[0], moyen: v.paye_moyen }];
      Object.assign(x, v);
    }
    for (const r of p.reponses || []) {
      if (!droit(r.entite_id, "dossiers.ecrire") || !voitFiche(r)) throw new Error(tr("Votre rôle ne permet pas de répondre ici."));
      data.comptabilite_reponses = [...data.comptabilite_reponses.filter((y) => !(y.entite_id === r.entite_id && y.cle === r.cle)), signer({ motif: "", jusqua: null, ...r })];
    }
    sauve();
    return { nets: structuredClone(data.reservations_nets.filter((n) => cles.has(`net:${n.id}`) || cles.has(`commission:${n.id}`))) };
  } catch (err) {
    for (const [t, lignes] of avant) data[t] = lignes;
    throw err;
  }
}
