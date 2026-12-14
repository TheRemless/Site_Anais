// Fusion de deux fiches partenaire en double (14.12.2026) : mêmes règles que fusion_fiches et fusionner_partenaires (migration 342), pour
// l'aperçu à l'écran et pour la démo. Rien ne se perd : vide complété, listes ajoutées, ce qui diffère recopié dans les notes.
// Aucune dépendance au navigateur.

// Comme btrim de Postgres : les espaces seulement.
const rogne = (t) => String(t ?? "").replace(/^ +| +$/g, "");
const vide = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length);
// L'ordre des clés d'un jsonb : la plus courte d'abord, puis l'ordre des caractères.
const ordreBase = (o) => Object.keys(o || {}).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));

export function fusionListes(a, b, champ = "") {
  const vus = new Set();
  return [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])].filter((v) => {
    const cle = champ === "numero" ? String((v || {}).numero ?? "").replace(/\D/g, "") : rogne(champ ? (v || {})[champ] : v).toLowerCase();
    return !vus.has(cle) && vus.add(cle);
  });
}

const CLE_LISTE = { telephones: "numero", points_embarquement: "lieu", pickups: "titre" };

export function fusionFiches(a, b) {
  const r = { nom_thai: rogne(a.nom_thai) === "" ? b.nom_thai || "" : a.nom_thai, role: rogne(a.role) === "" ? b.role || "" : a.role };
  let perdus = "";
  for (const bloc of ["contact", "regles", "contrat"]) {
    const x = { ...(a[bloc] || {}) };
    for (const k of ordreBase(b[bloc])) {
      const v = b[bloc][k];
      if (vide(v)) continue;
      if (vide(x[k])) x[k] = v;
      else if (Array.isArray(x[k])) x[k] = fusionListes(x[k], v, CLE_LISTE[k] || "");
      else if (typeof v === "string" && rogne(x[k]).toLowerCase() !== rogne(v).toLowerCase()) perdus += `\n${k} : ${rogne(v)}`;
    }
    r[bloc] = x;
  }
  let notes = rogne(a.notes);
  const autres = rogne(b.notes);
  if (autres && autres !== notes) notes = notes ? `${notes}\n${autres}` : autres;
  if (perdus) notes = `${notes}\n(${b.nom || ""})${perdus}`.replace(/^\n+|\n+$/g, "");
  return { ...r, notes };
}

export function fusionPrive(a, b, nomB) {
  if (!b) return a || null;
  if (!a) return { ...b };
  const banque = { ...(a.banque || {}) };
  const autres = [];
  for (const k of ordreBase(b.banque)) {
    const v = b.banque[k];
    if (vide(v)) continue;
    if (vide(banque[k])) banque[k] = v;
    else if (rogne(banque[k]).toLowerCase() !== rogne(v).toLowerCase()) autres.push(rogne(v));
  }
  if (autres.length) banque.autre = `${banque.autre || ""}\n(${nomB}) ${autres.join(", ")}`.replace(/^\n+|\n+$/g, "");
  const paiement = !rogne(a.paiement) ? b.paiement || "" : !rogne(b.paiement) || rogne(b.paiement) === rogne(a.paiement) ? a.paiement : `${a.paiement}\n${b.paiement}`;
  return { ...a, banque, paiement, commissions: fusionListes(a.commissions, b.commissions), commission_regle: a.commission_regle ?? b.commission_regle ?? null };
}

// Les fiches qui ressemblent à celle-ci : même nom (sans accents ni ponctuation) ou même numéro de téléphone.
const nomSimple = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const numeros = (p) => (((p || {}).contact || {}).telephones || []).map((t) => String(t.numero || "").replace(/\D/g, "").replace(/^0+/, "").slice(-9)).filter((n) => n.length >= 7);

export function doublonsPartenaire(p, partenaires) {
  const nom = nomSimple(p.nom);
  const tels = new Set(numeros(p));
  return partenaires
    .filter((x) => x.id !== p.id && x.entite_id === p.entite_id)
    .map((x) => ({ partenaire: x, raison: nom && nomSimple(x.nom) === nom ? "nom" : numeros(x).some((n) => tels.has(n)) ? "telephone" : null }))
    .filter((x) => x.raison);
}

// ---- Services recréés depuis les lignes d'un document ----------------------------------------------------------
// Avant de recréer un service depuis des lignes : une fiche qui n'existe plus est remplacée par celle du tarif ou du trajet, sinon retirée.
export function lignesRattachees(lignes, { partenaires = [], prestations = [], trajets = [] }) {
  const fiches = new Set(partenaires.map((p) => p.id));
  if (!fiches.size) return lignes || [];
  return (lignes || []).map((l) => {
    if (!l.partenaire_id || fiches.has(l.partenaire_id)) return l;
    const tarif = prestations.find((p) => p.id === l.prestation_id) || trajets.find((t) => t.id === l.trajet_id);
    return { ...l, partenaire_id: (tarif && tarif.partenaire_id) || null };
  });
}
