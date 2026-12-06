// Démonstration : agent_annulation (migration 270) sur les données du navigateur, mêmes contrôles, mêmes refus. Tout ou rien : à la moindre erreur, les
// tables reviennent comme elles étaient. La version d'une ligne (`updated_at`) est posée à chaque écriture de la démonstration, comme le fait la base.
// Sans autre import que cette constante : la démonstration se charge à la demande, elle n'entraîne aucun calcul des écrans avec elle (budget de vitesse).
import { FENETRE_DEFAIRE_MIN as DELAI_DEFAIRE_MIN } from "./agent-defaire-calc.mjs";

const TABLES = ["agent_cartes", "reservations", "documents", "dossiers", "paiements"];
const change = () => new Error("annulation_change");
const invalide = () => new Error("Réponse invalide");
const droitManquant = (code) => new Error(`Droit « ${code} » manquant`);
const version = () => new Date().toISOString();
const dateOu = (v) => (v ? String(v).slice(0, 10) : null);

// Annuler les services d'un dossier d'un coup (annuler_services). Rend { defaire, apres }.
function annuler(data, droit, dossierId, g) {
  if (!g || typeof g !== "object" || Array.isArray(g) || !Object.keys(g).length) throw invalide();
  for (const k of Object.keys(g)) if (!["reservations", "documents", "dossier", "dates"].includes(k)) throw invalide();
  if (!Array.isArray(g.reservations) || !g.reservations.length || g.reservations.length > 40 || (g.documents || []).length > 8) throw invalide();
  const d = data.dossiers.find((x) => x.id === dossierId);
  if (!d || d.annule) throw change();
  if (!droit(d.entite_id, "dossiers.ecrire")) throw droitManquant("dossiers.ecrire");
  const vus = new Set();
  const defaire = { dossier_id: d.id, reservations: [], documents: [], dossier: {} };
  const apres = { reservations: [], documents: [] };
  for (const x of [...g.reservations].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    if (vus.has(x.id)) throw invalide();
    vus.add(x.id);
    const r = data.reservations.find((y) => y.id === x.id && y.dossier_id === d.id);
    if (!r || r.statut === "annule" || (r.updated_at ?? null) !== ((x.vu || {}).updated_at ?? null)) throw change();
    defaire.reservations.push({ id: r.id, statut: r.statut });
    r.statut = "annule";
    r.updated_at = version();
    apres.reservations.push({ id: r.id, updated_at: r.updated_at });
  }
  for (const x of [...(g.documents || [])].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    if (!x.contenu || typeof x.contenu !== "object") throw invalide();
    const doc = data.documents.find((y) => y.id === x.id && y.dossier_id === d.id);
    if (!doc) {
      if (!droit(d.entite_id, "documents.ecrire")) throw droitManquant("documents.ecrire");
      throw change();
    }
    if (!droit(doc.entite_id, "documents.ecrire")) throw droitManquant("documents.ecrire");
    if ((doc.updated_at ?? null) !== ((x.vu || {}).updated_at ?? null)) throw change();
    defaire.documents.push({ id: doc.id, contenu: structuredClone(doc.contenu) });
    doc.contenu = structuredClone(x.contenu);
    doc.updated_at = version();
    apres.documents.push({ id: doc.id, updated_at: doc.updated_at });
  }
  if (g.dates) {
    if (dateOu(d.date_depart) !== dateOu(g.dates.vu && g.dates.vu.date_depart) || dateOu(d.date_retour) !== dateOu(g.dates.vu && g.dates.vu.date_retour)) throw change();
    defaire.dossier.date_depart = d.date_depart ?? null;
    defaire.dossier.date_retour = d.date_retour ?? null;
    d.date_depart = g.dates.date_depart || null;
    d.date_retour = g.dates.date_retour || null;
  }
  if (g.dossier && g.dossier.annuler) {
    if ((g.dossier.vu || {}).annule !== false || data.reservations.some((r) => r.dossier_id === d.id && r.statut !== "annule")) throw change();
    defaire.dossier.annule = false;
    d.annule = true;
  }
  d.updated_at = version();
  return { defaire, apres: { ...apres, dossier_updated_at: d.updated_at } };
}
function defaireServices(data, droit, defaire, apres) {
  const d = data.dossiers.find((x) => x.id === defaire.dossier_id);
  if (!d || !droit(d.entite_id, "dossiers.ecrire")) throw d ? droitManquant("dossiers.ecrire") : change();
  if ((d.updated_at ?? null) !== (apres.dossier_updated_at ?? null)) throw change();
  for (const x of defaire.reservations) {
    const r = data.reservations.find((y) => y.id === x.id && y.dossier_id === d.id);
    const a = (apres.reservations || []).find((y) => y.id === x.id);
    if (!r || !a || r.statut !== "annule" || (r.updated_at ?? null) !== (a.updated_at ?? null)) throw change();
    r.statut = x.statut;
    r.updated_at = version();
  }
  for (const x of defaire.documents) {
    const doc = data.documents.find((y) => y.id === x.id && y.dossier_id === d.id);
    const a = (apres.documents || []).find((y) => y.id === x.id);
    if (!doc || !a) throw change();
    if (!droit(doc.entite_id, "documents.ecrire")) throw droitManquant("documents.ecrire");
    if ((doc.updated_at ?? null) !== (a.updated_at ?? null)) throw change();
    doc.contenu = structuredClone(x.contenu);
    doc.updated_at = version();
  }
  if ("date_depart" in defaire.dossier) Object.assign(d, { date_depart: defaire.dossier.date_depart, date_retour: defaire.dossier.date_retour });
  if ("annule" in defaire.dossier) d.annule = !!defaire.dossier.annule;
  d.updated_at = version();
}

const lignes = (data, c) => data.reservations.filter((r) => r.dossier_id === c.donnees.dossier_id && (c.donnees.reservation_ids || []).includes(r.id)).map((r) => ({ id: r.id, statut: r.statut, updated_at: r.updated_at }));
export async function agentAnnulationLocal(data, { carte: c, utilisateur, droit, sauve }, p_geste) {
  if (!c || c.genre !== "annulation") return { ok: false, raison: "introuvable" };
  const avant = TABLES.map((t) => [t, structuredClone(data[t] || [])]);
  try {
    if (!p_geste) {
      if (c.statut !== "validee" || !c.resultat) return { ok: false, raison: "decidee", statut: c.statut, par: c.decide_par || null };
      if (c.resultat.defait_le) return { ok: true, deja: true, defait: true, resultat: structuredClone(c.resultat) };
      if (!c.resultat.defaire) return { ok: false, raison: "ecran" };
      if (c.resultat.message_ouvert_le) return { ok: false, raison: "message", resultat: structuredClone(c.resultat) };
      if (Date.parse(c.resultat.fait_le) < Date.now() - DELAI_DEFAIRE_MIN * 60000) {
        const { defaire: _d, apres: _a, ...reste } = c.resultat;
        c.resultat = reste;
        sauve();
        return { ok: false, raison: "delai", resultat: structuredClone(c.resultat) };
      }
      if ((data.paiements || []).some((p) => p.dossier_id === c.resultat.defaire.dossier_id && Date.parse(p.created_at) > Date.parse(c.resultat.fait_le))) return { ok: false, raison: "paiement", resultat: structuredClone(c.resultat) };
      defaireServices(data, droit, c.resultat.defaire, c.resultat.apres);
      c.resultat = { ...c.resultat, defait_le: new Date().toISOString(), defait_par: utilisateur.user_id };
      sauve();
      return { ok: true, defait: true, resultat: structuredClone(c.resultat), reservations: lignes(data, c) };
    }
    if (c.statut === "validee" && c.resultat) return { ok: true, deja: true, resultat: structuredClone(c.resultat) };
    if (c.statut !== "proposee") return { ok: false, raison: "decidee", statut: c.statut, par: c.decide_par || null };
    if (!c.prise_le || c.prise_par !== utilisateur.user_id) return { ok: false, raison: c.prise_le ? "reprise" : "libre", par: c.prise_par || null };
    const d = c.donnees || {};
    if (!d.dossier_id || !Array.isArray(d.reservation_ids)) throw invalide();
    if ((p_geste.reservations || []).some((x) => !d.reservation_ids.includes(x.id))) throw invalide();
    const r = annuler(data, droit, d.dossier_id, p_geste);
    const maintenant = new Date().toISOString();
    Object.assign(c, { statut: "validee", decide_le: maintenant, decide_par: utilisateur.user_id, resultat: { fait_le: maintenant, fait_par: utilisateur.user_id, services: r.defaire.reservations.map((x) => x.id), defaire: r.defaire, apres: r.apres } });
    sauve();
    return { ok: true, resultat: structuredClone(c.resultat), reservations: lignes(data, c) };
  } catch (err) {
    for (const [t, lignes] of avant) data[t] = lignes;
    sauve();
    throw err;
  }
}
export async function agentAnnulationMessageLocal(data, { carte: c, sauve }) {
  if (!c || c.genre !== "annulation" || c.statut !== "validee" || !c.resultat) return { ok: false, raison: "introuvable" };
  if (c.resultat.message_ouvert_le) return { ok: true, deja: true, resultat: structuredClone(c.resultat) };
  c.resultat = { ...c.resultat, message_ouvert_le: new Date().toISOString() };
  sauve();
  return { ok: true, resultat: structuredClone(c.resultat) };
}

// ---- Défaire une carte hors argent (migration 271) ---------------------------------------------------------------------------------------------
const CLES_DEFAIRE = ["type", "reservation_id", "champ", "avant", "valeur", "version", "dossiers"];
const UUID = /^[0-9a-f-]{36}$/;
export async function agentNoterDefaireLocal({ carte: c, utilisateur, sauve }, defaire) {
  if (!c || !["modification", "dossier"].includes(c.genre)) return { ok: false, raison: "introuvable" };
  if (c.statut !== "validee") return { ok: false, raison: "decidee", statut: c.statut };
  if (c.resultat) return { ok: true, deja: true, resultat: structuredClone(c.resultat) };
  if (c.decide_par && c.decide_par !== utilisateur.user_id) return { ok: false, raison: "autre" };
  if (!defaire || typeof defaire !== "object" || Array.isArray(defaire) || JSON.stringify(defaire).length > 20000 || Object.keys(defaire).some((k) => !CLES_DEFAIRE.includes(k)) || defaire.type !== c.genre) throw invalide();
  if (c.genre === "modification") {
    if (!UUID.test(String(defaire.reservation_id || "")) || !defaire.champ || !("avant" in defaire) || !("valeur" in defaire) || defaire.reservation_id !== (c.donnees || {}).reservation_id) throw invalide();
  } else if (!Array.isArray(defaire.dossiers) || defaire.dossiers.length < 1 || defaire.dossiers.length > 4 || defaire.dossiers.some((x) => !x || !UUID.test(String(x.id || "")))) throw invalide();
  c.resultat = { fait_le: c.decide_le || new Date().toISOString(), fait_par: utilisateur.user_id, defaire: structuredClone(defaire) };
  sauve();
  return { ok: true, resultat: structuredClone(c.resultat) };
}
export async function agentMarquerDefaitLocal({ carte: c, sauve }) {
  if (!c || !["modification", "dossier"].includes(c.genre) || !c.resultat) return { ok: false, raison: "introuvable" };
  if (c.resultat.defait_le) return { ok: true, deja: true, resultat: structuredClone(c.resultat) };
  if (!c.resultat.defaire) return { ok: false, raison: "ecran" };
  if (Date.parse(c.resultat.fait_le) < Date.now() - DELAI_DEFAIRE_MIN * 60000) return { ok: false, raison: "delai" };
  c.resultat = { ...c.resultat, defait_le: new Date().toISOString() };
  sauve();
  return { ok: true, resultat: structuredClone(c.resultat) };
}
