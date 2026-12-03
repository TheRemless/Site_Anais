// Démonstration : l'Assistant lit les relevés de la Banque, en lecture seule (02.12.2026). Rien ne part chez Anthropic. Les vrais outils
// (agent-banque-lecture.mjs, le même fichier que la fonction « agent ») tournent sur les données de la démo, avec les droits de la démo
// (store-local.mjs, banque-local.mjs) ; un agent simulé lit la demande en quelques mots (montant, jour, sens), appelle l'outil, puis
// décrit ce qu'il a lu et renvoie vers l'écran Banque pour le geste. Il ne valide, ne refuse, n'ignore et ne modifie rien.
import { DROIT_BANQUE, executerBanque, peutLireBanque } from "./agent-banque-lecture.mjs";
import { paiementsCandidats } from "./banque-fiches.mjs";

// « à quoi correspond ce virement de 200 du 20.11 ? », « pourquoi ce net est noté non payé alors que le virement est sur le relevé ? ».
export const questionBanque = (texte) => /\bentr[ée]e de \d|\bM-[0-9a-f]{8}\b|\b(?:virement|mouvement|relev[ée]|banque|bancaire|rapproch\w*)\b|net[s]? (?:sorti|pay[ée]|non pay)|commission (?:re[çc]ue|pleine)/i.test(String(texte || ""));

// La source de la démo : les mêmes fonctions que ctx.banque de la fonction, sur les données du navigateur. `mois(compteId, periode)` rend ce
// que l'écran lit (banqueMois : lignes de salaire masquées sans « salaires.voir »).
export function sourceBanqueDemo({ data, organisation, permissions, optionPrise, mois }) {
  if (!organisation || !optionPrise) return null;
  const entites = data.entites.filter((e) => e.organisation_id === organisation);
  const droits = () => Object.fromEntries(entites.map((e) => [e.id, permissions(e.id).filter((d) => d !== DROIT_BANQUE || optionPrise)]));
  if (!Object.values(droits()).some((l) => l.includes(DROIT_BANQUE))) return null;
  const parImport = async (importId) => {
    const imp = data.banque_imports.find((i) => i.id === importId);
    return imp ? mois(imp.compte_id, imp.periode) : null;
  };
  const c2 = (x) => Math.round(Number(x) * 100);
  const lot = (c) => {
    const nets = (data.reservations_nets || []).filter((n) => entites.some((e) => e.id === n.entite_id));
    const [a, b] = c.cible === "net" ? ["net_prevu", "net_paye"] : ["commission_prevue", "commission_recue"];
    const choisis = c.ids ? nets.filter((n) => c.ids.includes(n.id)) : nets.filter((n) => (c.entites || []).includes(n.entite_id) && [n[a], n[b]].some((v) => v !== null && v !== undefined && v >= c.min && v <= c.max));
    const resas = (data.reservations || []).filter((r) => choisis.some((n) => n.reservation_id === r.id));
    const dossiers = (data.dossiers || []).filter((d) => resas.some((r) => r.dossier_id === d.id));
    return {
      nets: choisis.map((n) => ({ ...n })),
      reservations: resas.map(({ id, dossier_id, partenaire_id, libelle, date_service, statut }) => ({ id, dossier_id, partenaire_id, libelle, date_service, statut })),
      dossiers: dossiers.map(({ id, ref, client_id, annule }) => ({ id, ref, client_id, annule })),
      clients: (data.clients || []).filter((x) => dossiers.some((d) => d.client_id === x.id)).map(({ id, prenom, nom }) => ({ id, prenom, nom })),
      partenaires: (data.partenaires || []).filter((p) => resas.some((r) => r.partenaire_id === p.id)).map(({ id, nom }) => ({ id, nom })),
      valides: data.banque_rapprochements.filter((r) => r.statut === "valide" && choisis.some((n) => n.id === r.cible_id) && ["net", "commission"].includes(r.cible)).map(({ id, cible, cible_id, montant }) => ({ id, cible, cible_id, montant })),
      devises: Object.fromEntries(entites.map((e) => [e.id, ((data.reglages || {})[e.id] || {}).devise || ""])),
    };
  };
  return {
    permis: true,
    organisation,
    droits: async () => droits(),
    comptes: async () => structuredClone(data.banque_comptes.filter((c) => c.organisation_id === organisation)),
    imports: async (ids) => structuredClone(data.banque_imports.filter((i) => ids.includes(i.compte_id))),
    mouvements: async (importId) => structuredClone(((await parImport(importId)) || { mouvements: [] }).mouvements),
    rapprochements: async (importId) => structuredClone(((await parImport(importId)) || { rapprochements: [] }).rapprochements.filter((r) => ["propose", "valide"].includes(r.statut))),
    questions: async (mouvementId) => structuredClone(data.banque_questions.filter((q) => q.mouvements.includes(mouvementId))),
    trouver: async (p) => {
      const m = data.banque_mouvements.find((x) => String(x.id).replace(/-/g, "").toLowerCase().startsWith(p));
      const imp = m && data.banque_imports.find((i) => i.id === m.import_id);
      return imp ? { import_id: imp.id, periode: imp.periode } : null;
    },
    fiches: async (c) => lot(c),
    // Les paiements des clients, classés comme à l'écran « Expliquer ».
    paiements: async ({ entites: ids, date, montant, recherche, devise }) => {
      const paiements = (data.paiements || []).filter((p) => ids.includes(p.entite_id));
      const dossiers = (data.dossiers || []).filter((d) => paiements.some((p) => p.dossier_id === d.id));
      const deja = new Map();
      for (const r of data.banque_rapprochements) if (r.statut === "valide" && r.cible === "paiement" && r.cible_id) deja.set(`paiement:${r.cible_id}`, (deja.get(`paiement:${r.cible_id}`) || 0) + c2(r.montant));
      const jour = date ? Date.parse(`${date}T00:00:00Z`) / 86400000 : null;
      const proches = paiements.filter((p) => jour === null || Math.abs(Date.parse(`${p.date}T00:00:00Z`) / 86400000 - jour) <= 45);
      return paiementsCandidats({ dossiers, clients: data.clients || [] }, proches, { montant, date, recherche, deja, devise, deviseDe: (e) => ((data.reglages || {})[e] || {}).devise || "", autresDevises: true });
    },
    netsSortis: async (entiteId) => {
      const par = new Map();
      for (const r of data.banque_rapprochements) {
        if (r.cible !== "net" || r.statut !== "valide" || !r.cible_id) continue;
        const n = (data.reservations_nets || []).find((x) => x.id === r.cible_id);
        if (!n || n.entite_id !== entiteId) continue;
        const m = data.banque_mouvements.find((x) => x.id === r.mouvement_id);
        const v = par.get(r.cible_id) || { net_id: r.cible_id, montant: 0, dernier: "" };
        par.set(r.cible_id, { ...v, montant: (c2(v.montant) + c2(r.montant)) / 100, dernier: m && m.date > v.dernier ? m.date : v.dernier });
      }
      return [...par.values()];
    },
  };
}

// ---- Lire la demande ------------------------------------------------------------------------------------------------------------------
const aucun = { compte: "", mois: "", du: "", au: "", montant: "", sens: "", texte: "" };
// « 20.11 », « 20/11/2026 », « 2026-11-20 » → AAAA-MM-JJ (l'année de la démo si elle manque).
export function jourDemande(texte, aujourdhui) {
  const t = String(texte || "");
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(t);
  if (iso) return iso[1];
  const m = /\b(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?(?![\d])/.exec(t);
  if (!m) return "";
  const an = m[3] || String(aujourdhui).slice(0, 4);
  const jour = `${an}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return Number.isNaN(Date.parse(`${jour}T00:00:00Z`)) ? "" : jour;
}
// Le montant : le nombre avant une devise (« 200 THB »), sinon le premier nombre qui n'est pas une date ni une référence.
export function montantDemande(texte) {
  const sans = String(texte || "").replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ").replace(/\b\d{1,2}[./]\d{1,2}(?:[./]\d{4})?(?![\d])/g, " ");
  const m = /(\d[\d ,.]*\d|\d)\s*(?:[a-z]{3}\b|฿|€|\$)/i.exec(sans) || /(?:de|of|montant|pour)\s+(\d[\d ,.]*\d|\d)(?![\d])/i.exec(sans) || /(?<![\w-])(\d[\d ,.]*\d|\d)(?![\d\w-])/.exec(sans);
  return m ? m[1].replace(/\s+$/, "") : "";
}

// L'entrée de l'outil que la demande appelle, ou null.
export function entreeBanqueDemo(texte, aujourdhui) {
  const t = String(texte || "");
  const jour = jourDemande(t, aujourdhui);
  const montant = montantDemande(t);
  const sens = /(?:re[çc]u|entr[ée]e|encaiss|vers nous)/i.test(t) && !/(?:pay[ée]|sortie|vers le partenaire)/i.test(t) ? "entree" : /(?:pay[ée] [àa]|sortie|d[ée]bit|sorti)/i.test(t) ? "sortie" : "";
  if (/net/i.test(t) && /(?:non pay|pas pay|pas not[ée]|sorti|alors que|sur le relev)/i.test(t) && !montant) return { nom: "banque_nets_sortis", entree: { tout: false, recherche: "" } };
  if (/(?:quelles?|autres?|quel) (?:commissions?|fiches?)|fiches? (?:possibles?|qu)/i.test(t) && (montant || jour)) return { nom: "banque_fiches_possibles", entree: { mouvement: "", sorte: /net/i.test(t) ? "net" : "commission", montant, date: jour, recherche: "" } };
  const ref = (/\bM-[0-9a-f]{8}\b/i.exec(t) || [])[0];
  if (ref && /(?:commissions?|fiches?) (?:possibles?|qu)|quelles? (?:commissions?|fiches?)/i.test(t)) return { nom: "banque_fiches_possibles", entree: { mouvement: ref, sorte: "", montant: "", date: "", recherche: "" } };
  if (ref) return { nom: "banque_mouvement", entree: { mouvement: ref, ...aucun } };
  if (montant || jour) return { nom: "banque_mouvement", entree: { mouvement: "", ...aucun, du: jour, au: jour, montant, sens } };
  if (/(?:à|a) (?:expliquer|valider)|en attente|non rapproch/i.test(t)) return { nom: "banque_mouvements", entree: { ...aucun, statut: "non_rapproche" } };
  return { nom: "banque_mouvements", entree: { ...aucun, statut: "" } };
}

// ---- La réponse ------------------------------------------------------------------------------------------------------------------------
const f = (n, devise = "") => `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(Math.abs(n))}${devise ? ` ${devise}` : ""}`.replace(/ /g, " ");
const jjmm = (iso) => `${String(iso).slice(8, 10)}.${String(iso).slice(5, 7)}`;
const ORIGINES = { ia: "par l'IA de la Banque", regle: "par une règle", contrepartie: "d'après un compte déjà connu", personne: "par une personne" };
const STATUT = { a_expliquer: "à expliquer", propose: "proposé", rapproche: "rapproché", ignore: "ignoré" };

function ligneCourte(l) {
  if (l.detail) return `${jjmm(l.date)}, ${l.sens === "entree" ? "+" : "−"}${f(l.montant, l.devise)}, ${l.detail.toLowerCase()}.`;
  return `${jjmm(l.date)}, ${l.sens === "entree" ? "+" : "−"}${f(l.montant, l.devise)}${l.qui ? `, ${l.qui}` : l.description ? `, ${l.description}` : ""} (${STATUT[l.statut] || l.statut}, ${l.ref}).`;
}

export function phraseBanque(nom, r) {
  if (r.erreur) return r.conseil || "Je ne peux pas lire la Banque avec cet accès.";
  if (nom === "banque_mouvements") {
    if (!r.lignes.length) return r.etat === "pas_verifiable" ? `Je ne peux pas le vérifier : ${r.releves_non_importes ? `relevé non importé (${r.releves_non_importes.slice(0, 3).map((x) => `${x.compte} ${x.mois}`).join(", ")})` : "tous les relevés n'ont pas été lus"}. Précisez le mois.` : "Je ne trouve aucune ligne dans les relevés lus. Précisez le mois, le montant ou le sens.";
    return [`${r.nombre_de_lignes} ligne${r.nombre_de_lignes > 1 ? "s" : ""}${r.tronque ? ` (j'en montre ${r.lignes.length})` : ""} :`, ...r.lignes.slice(0, 8).map((l) => `- ${ligneCourte(l)}`), r.lignes[0].lien || "", "Les gestes (valider, refuser, expliquer, ignorer) se font dans l'écran Banque : je ne modifie rien d'ici."].join("\n");
  }
  if (nom === "banque_nets_sortis") {
    if (!r.nets.length) return "Aucun net rapproché en banque ne diffère de ce que les dossiers notent payé.";
    return [`${r.total} net${r.total > 1 ? "s" : ""} sur le relevé, à comparer avec ce que le dossier note :`, ...r.nets.slice(0, 6).map((n) => `- Dossier ${n.dossier}${n.partenaire ? `, ${n.partenaire}` : ""}, ${n.service} : ${f(n.net_sorti_banque, n.devise)} sorti en banque (dernier virement le ${jjmm(n.dernier_virement || "")}), net noté payé ${n.net_paye ? f(n.net_paye, n.devise) : "néant"}. ${n.etat}.`), "Pour noter le net payé, ouvrez le dossier : je ne modifie rien d'ici."].join("\n");
  }
  if (nom === "banque_fiches_possibles") {
    if (!r.fiches.length) return r.conseil || "Aucune fiche ne correspond.";
    return [`${r.fiches.length} fiche${r.fiches.length > 1 ? "s" : ""} possible${r.fiches.length > 1 ? "s" : ""}, les plus proches d'abord :`, ...r.fiches.slice(0, 5).map((x) => `- ${x.sorte === "net" ? "Net" : "Commission"} du dossier ${x.dossier}${x.partenaire ? `, ${x.partenaire}` : ""}, ${x.service} : reste ${f(x.net_reste ?? x.commission_reste ?? 0, x.devise)}${x.pleine ? " (fiche pleine)" : ""}${x.montant_exact ? ", montant exact" : ""}.`), "Pour choisir une fiche, utilisez « Expliquer » sur la ligne dans l'écran Banque."].join("\n");
  }
  // banque_mouvement
  if (r.plusieurs) return [`${r.total} lignes correspondent, laquelle ?`, ...r.lignes.map((l) => `- ${ligneCourte(l)}`), r.lignes[0].lien || ""].join("\n");
  if (r.masque) return `${ligneCourte(r)} Cette ligne est de salaire : je n'en vois que le montant.`;
  const m = r.mouvement;
  const tete = `${m.sens === "entree" ? "Virement reçu" : "Paiement"} de ${f(m.montant, m.devise)} le ${jjmm(m.date)}${m.qui ? `, ${m.qui}` : ""}. Statut : ${STATUT[m.statut] || m.statut}${m.reste_a_expliquer ? `, ${f(m.reste_a_expliquer, m.devise)} restent à expliquer` : ""}.`;
  const parts = r.parts.map((p0) => {
    const p = { ...p0, montant: p0.montant ?? p0.net_montant ?? p0.commission_montant };
    if (p.etat === "validee") return `Déjà validé : ${p.sorte} de ${f(p.montant, m.devise)}${p.libelle ? ` (${p.libelle})` : ""}.`;
    const fiche = p.fiche ? ` Fiche visée : dossier ${p.fiche.dossier}${p.fiche.client ? `, ${p.fiche.client}` : ""}${p.fiche.partenaire ? `, ${p.fiche.partenaire}` : ""}${p.fiche.pleine ? ", déjà rapprochée pour tout son montant" : p.fiche.commission_reste !== undefined || p.fiche.net_reste !== undefined ? `, reste ${f(p.fiche.commission_reste ?? p.fiche.net_reste, m.devise)}` : ""}.` : "";
    return `Proposé : ${p.sorte} de ${f(p.montant, m.devise)}${p.origine ? `, ${ORIGINES[p.origine] || p.origine}` : ""}${p.confiance !== undefined ? `, confiance ${p.confiance} %` : ""}.${p.raison ? ` Raison : ${p.raison}` : ""}${fiche}${p.blocage_probable ? ` La base refuserait probablement ce clic : « ${p.blocage_probable} » (un calcul, pas un refus enregistré).` : ""}`;
  });
  const questions = (r.questions_de_la_banque || []).map((q) => `Question de la Banque : ${q.question}`);
  return [tete, ...parts, ...questions, `Pour agir : ${r.ecran}. Je lis seulement, je ne modifie rien dans la Banque.`, m.lien || ""].join("\n\n");
}

// Un tour simulé : l'appel d'outil (à garder dans le fil comme la fonction), son résultat et la phrase de l'agent. `banque` : sourceBanqueDemo.
export async function repondreBanqueDemo(texte, banque, aujourdhui, permissions = []) {
  const ctx = { banque, permissions };
  if (!peutLireBanque(ctx)) return null;
  const { nom, entree } = entreeBanqueDemo(texte, aujourdhui);
  const { resultat } = await executerBanque(nom, entree, ctx);
  return { appel: { type: "tool_use", id: `toolu_demo_${Math.random().toString(36).slice(2, 10)}`, name: nom, input: entree }, resultat, phrase: phraseBanque(nom, resultat) };
}
