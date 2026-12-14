// Plafond mensuel de l'assistant IA (20.11.2026) : la dépense du mois, toutes entreprises et tous usages confondus (fonction « assistant » et
// fonction « agent »), comparée au plafond que règle Jérémy (table assistant_budget, migration 54 ; 50 $ par défaut, pour un crédit API de 200 $).
// À 80 % du plafond, une alerte part chez les administrateurs (fonction « rappels », type « budget ») ; à 100 %, l'assistant refuse avec un
// message clair. Logique pure : utilisée par les fonctions agent, assistant et rappels, et par les tests node.
import { dateBangkok } from "./calc.js";

export const PLAFOND_DEFAUT_USD = 50;
export const SEUIL_DEFAUT_PCT = 80;
export const PLAFOND_MAX_USD = 1000;

const DECALAGE_BANGKOK = 7 * 3600 * 1000;
const jourBangkok = (ms) => dateBangkok(new Date(ms));
// Une table absente (migration pas encore appliquée) : Postgres 42P01, ou PGRST205 dans le cache de PostgREST.
export const tableAbsente = (error) => !!error && (error.code === "42P01" || error.code === "PGRST205");

// Début du mois à Bangkok, en heure UTC (ISO) : la dépense se compte depuis cet instant.
export const debutMois = (maintenant = Date.now()) => new Date(Date.parse(`${jourBangkok(maintenant).slice(0, 8)}01T00:00:00Z`) - DECALAGE_BANGKOK).toISOString();
// Le mois (AAAA-MM) et le jour où l'assistant reprend s'il est arrêté : le 1er du mois suivant, à Bangkok.
export const moisBangkok = (maintenant = Date.now()) => jourBangkok(maintenant).slice(0, 7);
export function reprise(maintenant = Date.now()) {
  const [a, m] = moisBangkok(maintenant).split("-").map(Number);
  return m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, "0")}-01`;
}

// Le plafond lu en base (ligne de assistant_budget, ou null tant que la migration manque), sinon le secret de la fonction, sinon 50 $.
export function plafondRetenu(ligne, secret) {
  const p = ligne && Number(ligne.plafond_mois_usd);
  const s = Number(secret);
  const plafond = p > 0 ? p : s > 0 ? s : PLAFOND_DEFAUT_USD;
  const seuil = Number(ligne && ligne.seuil_alerte_pct);
  return { plafond: Math.min(plafond, PLAFOND_MAX_USD), seuil: seuil >= 50 && seuil <= 99 ? seuil : SEUIL_DEFAUT_PCT };
}

// Où en est le mois : part dépensée (en %), alerte (seuil passé) et plafond atteint.
export function etatBudget({ cout, plafond, seuil = SEUIL_DEFAUT_PCT }) {
  const c = Math.max(0, Number(cout) || 0);
  // R399-12 : un plafond réglé à 0 (migration 231 : l'IA de l'organisation arrêtée) est atteint, jamais lu comme 50 $. Un plafond absent
  // garde le défaut d'avant.
  if (plafond !== null && plafond !== undefined && plafond !== "" && Number(plafond) === 0)
    return { cout: Math.round(c * 100) / 100, plafond: 0, seuil, pct: 100, alerte: true, atteint: true };
  const p = Number(plafond) > 0 ? Number(plafond) : PLAFOND_DEFAUT_USD;
  const pct = Math.floor((c / p) * 100);
  return { cout: Math.round(c * 100) / 100, plafond: p, seuil, pct, alerte: pct >= seuil, atteint: c >= p };
}

// Les alertes à envoyer au plus une fois : le seuil du mois, le plafond du mois, et le crédit d'Anthropic épuisé (une fois par jour).
// La clé sert de verrou en base (assistant_alertes) : deux appels en même temps n'envoient qu'une notification. Elle porte le plafond : un
// plafond relevé en cours de mois peut de nouveau prévenir à 80 % du nouveau montant.
// Migration 156 : la clé commence par l'organisation dont c'est le budget (« <uuid>:2026-11:80:50 ») ; sans organisation, la clé d'avant.
// Migration 231 : `mois` est celui de l'organisation (son fuseau, quota_ia_mois) ; sans lui, le mois à Bangkok comme avant.
export function alertesBudget({ cout, plafond, seuil = SEUIL_DEFAUT_PCT, creditEpuise = false, maintenant = Date.now(), organisation = null, mois = null }) {
  const e = etatBudget({ cout, plafond, seuil });
  mois = mois || moisBangkok(maintenant);
  const pre = organisation ? `${organisation}:` : "";
  const liste = [];
  if (creditEpuise) liste.push({ cle: `${pre}credit:${jourBangkok(maintenant)}`, niveau: "credit" });
  if (e.atteint) liste.push({ cle: `${pre}${mois}:100:${e.plafond}`, niveau: "plafond" });
  else if (e.alerte) liste.push({ cle: `${pre}${mois}:${seuil}:${e.plafond}`, niveau: "seuil" });
  return liste;
}

const usd = (x, langue) => `${Number(x).toLocaleString(langue === "en" ? "en-US" : "fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;

// Le texte de la notification, sans aucun nom de client : seulement des montants.
export function messageBudget(niveau, { cout, plafond, pct, langue = "fr", maintenant = Date.now() }) {
  const en = langue === "en";
  const jour = reprise(maintenant).split("-").reverse().slice(0, 2).join(".");
  if (niveau === "credit")
    return en
      ? { title: "Assistant: Anthropic credit used up", body: "Anthropic refuses the assistant's requests: the API credit is empty. Top it up in the Anthropic console." }
      : { title: "Assistant : crédit Anthropic épuisé", body: "Anthropic refuse les demandes de l'assistant : le crédit API est vide. À recharger dans la console Anthropic." };
  if (niveau === "plafond")
    return en
      ? { title: "Assistant: monthly cap reached", body: `${usd(cout, "en")} spent this month, cap ${usd(plafond, "en")}. The assistant is paused until ${jour}, unless the cap is raised.` }
      : { title: "Assistant : plafond du mois atteint", body: `${usd(cout)} dépensés ce mois-ci pour un plafond de ${usd(plafond)}. L'assistant s'arrête jusqu'au ${jour}, sauf si le plafond est relevé.` };
  return en
    ? { title: `Assistant: ${pct}% of the monthly cap`, body: `${usd(cout, "en")} spent this month out of ${usd(plafond, "en")}. At ${usd(plafond, "en")} the assistant stops until ${jour}.` }
    : { title: `Assistant : ${pct} % du plafond du mois`, body: `${usd(cout)} dépensés ce mois-ci sur ${usd(plafond)}. À ${usd(plafond)}, l'assistant s'arrête jusqu'au ${jour}.` };
}

// Anthropic refuse faute de crédit : erreur de facturation (HTTP 402, type « billing_error »), ou l'ancien 400 « credit balance is too low ».
export function estCreditEpuise(err) {
  if (!err || typeof err !== "object") return false;
  const corps = err.error && typeof err.error === "object" ? err.error : {};
  const type = err.type || (corps.error && corps.error.type) || corps.type || "";
  if (err.status === 402 || type === "billing_error") return true;
  return /credit balance is too low|purchase credits|billing/i.test(String(err.message || ""));
}

// Anthropic est en surcharge (HTTP 529, type « overloaded_error », y compris au milieu d'un flux, sans statut HTTP) : à réessayer dans une
// minute, comme une limite de débit (429). Ce n'est ni une panne de l'outil ni une demande mal formée.
export function estSurcharge(err) {
  if (!err || typeof err !== "object") return false;
  const corps = err.error && typeof err.error === "object" ? err.error : {};
  const type = err.type || (corps.error && corps.error.type) || corps.type || "";
  return err.status === 529 || type === "overloaded_error";
}

// L'organisation éditrice (migration 156, organisation_editrice() en SQL, même règle) : celle du premier compte éditeur actif rattaché à une
// organisation (profils.plateforme), sinon la plus ancienne organisation. Tant que le budget est commun (lot L9), c'est l'organisation du budget.
export function organisationEditrice({ profils = [], organisations = [] }) {
  const existe = new Set(organisations.map((o) => o.id));
  const parDate = (a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")) || String(a.user_id || a.id).localeCompare(String(b.user_id || b.id));
  const editeur = profils.filter((p) => p.plateforme && p.actif && p.organisation_id && existe.has(p.organisation_id)).sort(parDate)[0];
  if (editeur) return editeur.organisation_id;
  const premiere = [...organisations].sort(parDate)[0];
  return premiere ? premiere.id : null;
}

// Destinataires de l'alerte : les comptes éditeurs actifs et, dans l'organisation du budget seulement, les administrateurs généraux et les
// rôles qui administrent et lisent le journal d'une de ses entreprises. Sans organisation connue : les éditeurs seuls. Avant la migration 156,
// toutes les organisations recevaient l'alerte (IS-6, NO-10 de l'audit du 29.11.2026).
// Migration 231 : `avecEditeur` faux pour une autre organisation que l'éditrice : l'éditeur reçoit alors un résumé à part (planAlertes).
export function destinatairesBudget({ profils = [], membres = [], roles = [], entites = [], organisation = null, avecEditeur = true }) {
  const roleDe = new Map(roles.map((r) => [r.id, r]));
  const orgDe = new Map(entites.map((e) => [e.id, e.organisation_id]));
  const profilDe = new Map(profils.map((p) => [p.user_id, p]));
  const admin = (m) => {
    const r = roleDe.get(m.role_id);
    if (!r) return false;
    const p = r.permissions || [];
    return r.tous_droits === true || (p.includes("reglages.ecrire") && p.includes("journal.voir"));
  };
  const ids = new Set();
  if (avecEditeur) for (const p of profils) if (p.actif && p.plateforme) ids.add(p.user_id);
  if (!organisation) return [...ids];
  for (const p of profils) if (p.actif && p.super_admin && p.organisation_id === organisation) ids.add(p.user_id);
  for (const m of membres) {
    const p = profilDe.get(m.user_id);
    if (p && p.actif && p.organisation_id === organisation && orgDe.get(m.entite_id) === organisation && admin(m)) ids.add(m.user_id);
  }
  return [...ids];
}

// ---- Quota par organisation (lot L9, migration 231) -------------------------------------------------------------------------------------
// Une agence ne voit jamais un dollar ni le nom du fournisseur : sa notification dit un pourcentage et la date de retour. L'organisation qui
// voit ses dollars (l'éditrice, Zwald) garde les textes de messageBudget, mot pour mot.
const jourCourt = (iso, langue) => {
  const [a, m, j] = String(iso || "").slice(0, 10).split("-").map(Number);
  if (!a) return "";
  const d = new Date(Date.UTC(a, m - 1, j, 12));
  if (langue === "en") return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  return `${j === 1 ? "1er" : j} ${d.toLocaleDateString("fr-FR", { month: "long", timeZone: "UTC" })}`;
};
export function messageQuota(niveau, { pct, reprise: retour, langue = "fr" }) {
  const en = langue === "en";
  const jour = jourCourt(retour, langue);
  // R399-04 : le quota sert à toute l'IA de l'organisation (Assistant, réponses WhatsApp, Banque), le texte ne nomme pas un seul module.
  if (niveau === "plafond")
    return en
      ? { title: "Monthly AI quota used up", body: `AI features are paused until ${jour}. Everything else keeps working, including manual entry.` }
      : { title: "Quota IA du mois atteint", body: `L'IA s'arrête jusqu'au ${jour}. Le reste de l'outil continue, saisie manuelle comprise.` };
  return en
    ? { title: `${pct}% of the monthly AI quota used`, body: `At 100%, AI features pause until ${jour}.` }
    : { title: `${pct} % du quota IA du mois utilisés`, body: `À 100 %, l'IA s'arrête jusqu'au ${jour}.` };
}

// Le résumé de l'éditeur : les organisations qui viennent de passer leur seuil ou leur plafond, avec leurs montants.
export function messageResume(lignes, langue = "fr") {
  const en = langue === "en";
  const ligne = (l) => `${l.nom} : ${l.pct} % (${usd(l.cout, langue)} / ${usd(l.plafond, langue)})${l.niveau === "plafond" ? (en ? ", paused" : ", arrêtée") : ""}`;
  return en
    ? { title: `AI quotas: ${lignes.length} organisation${lignes.length > 1 ? "s" : ""} to watch`, body: lignes.map(ligne).join("\n") }
    : { title: `Quotas IA : ${lignes.length} organisation${lignes.length > 1 ? "s" : ""} à suivre`, body: lignes.map(ligne).join("\n") };
}

// Une empreinte courte et stable (FNV-1a) pour la clé unique d'un résumé.
const empreinte = (t) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
};

// Ce qui doit partir à ce passage. `bilan` : quota_ia_bilan() (une ligne par organisation avec l'option et un quota). Rend { cles, envois } :
// chaque envoi porte sa clé de verrou (assistant_alertes), qui ne part que si elle est neuve. Une organisation n'alerte que ses
// administrateurs ; l'éditrice garde aussi l'éditeur, comme avant. Les alertes neuves des autres organisations vont en plus à l'éditeur,
// en un seul résumé (envoiResume). Le crédit du fournisseur épuisé : une fois par jour, à l'éditeur et à l'organisation qui voit ses dollars.
export function planAlertes({ bilan = [], creditEpuise = false, editrice = null, profils = [], membres = [], roles = [], entites = [], maintenant = Date.now() }) {
  const envois = [];
  for (const o of bilan) {
    const e = etatBudget({ cout: o.cout, plafond: o.plafond, seuil: o.seuil });
    const estEditrice = o.organisation_id === editrice;
    for (const a of alertesBudget({ cout: e.cout, plafond: e.plafond, seuil: e.seuil, organisation: o.organisation_id, mois: o.mois, maintenant })) {
      const ids = destinatairesBudget({ profils, membres, roles, entites, organisation: o.organisation_id, avecEditeur: false }).filter((id) => {
        const p = profils.find((x) => x.user_id === id);
        return p && p.organisation_id === o.organisation_id;
      });
      const dollars = o.dollars === true;
      envois.push({
        cle: a.cle,
        organisation: o.organisation_id,
        type: dollars ? "plateforme.budget" : a.niveau === "plafond" ? "quota.atteint" : "quota.seuil",
        cible: { personnes: ids, ...(estEditrice ? { plateforme: true } : {}) },
        texte: (langue) => {
          const m = dollars ? messageBudget(a.niveau, { ...e, langue, maintenant }) : messageQuota(a.niveau, { pct: e.pct, reprise: o.reprise, langue });
          return { titre: m.title, corps: m.body };
        },
      });
      if (!estEditrice) envois[envois.length - 1].resume = { nom: o.nom, pct: e.pct, cout: e.cout, plafond: e.plafond, niveau: a.niveau };
    }
  }
  if (creditEpuise && editrice) {
    const editeurs = bilan.find((o) => o.organisation_id === editrice && o.dollars === true)
      ? destinatairesBudget({ profils, membres, roles, entites, organisation: editrice, avecEditeur: false }).filter((id) => (profils.find((x) => x.user_id === id) || {}).organisation_id === editrice)
      : [];
    const [a] = alertesBudget({ cout: 0, plafond: 1, creditEpuise: true, organisation: editrice, maintenant });
    envois.push({ cle: a.cle, organisation: editrice, type: "plateforme.credit", cible: { personnes: editeurs, plateforme: true }, texte: (langue) => { const m = messageBudget("credit", { langue, maintenant }); return { titre: m.title, corps: m.body }; } });
  }
  // Une cible sans personne ni éditeur ne part pas (notifier refuse une cible vide).
  const partent = envois.filter((x) => x.cible.plateforme || (x.cible.personnes || []).length);
  return { cles: partent.map((x) => x.cle), envois: partent };
}

// Le résumé de l'éditeur, fait des seules alertes neuves des autres organisations (déjà posées dans assistant_alertes à ce passage).
export function envoiResume(nouvelles, editrice) {
  const lignes = nouvelles.filter((x) => x.resume).map((x) => ({ ...x.resume, cle: x.cle }));
  if (!lignes.length || !editrice) return null;
  const cle = `${editrice}:resume:${empreinte(lignes.map((l) => l.cle).sort().join("|"))}`;
  return { cle, organisation: editrice, type: "plateforme.budget", cible: { plateforme: true }, texte: (langue) => { const m = messageResume(lignes, langue); return { titre: m.title, corps: m.body }; } };
}
