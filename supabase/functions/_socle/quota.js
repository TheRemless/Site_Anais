// Quota IA par organisation dans les fonctions edge (lot L9, migration 231). Le contrôle avant chaque appel au modèle, la lecture des
// limites du jour et la forme du refus, pour agent, assistant, whatsapp (réponse, tri, suivi) et ameliorations.
//
//   const q = await lireQuota(admin, organisation);                       // limites et état du mois, une lecture
//   const r = await reserverQuota(admin, { org, famille: "agent", userId }); // juste avant le premier appel au modèle
//   if (!r.ok) { const refus = refusQuota(r); return json(refus.corps, refus.statut); }
//
// La base fait le contrôle (quota_ia_reserver) : option « assistant », dépense du mois plus appels en cours sous le plafond, sous verrou
// de la ligne du quota. La réservation disparaît quand la ligne du journal de l'appel arrive ; libererQuota() la rend plus tôt si l'appel
// n'a pas lieu. Un refus ne journalise rien et ne coûte rien.
//
// Repli tant que la migration 231 manque (retour arrière) : les secrets d'avant, retirés (secrets-classes.json, classe « retire ») et lus
// ici seulement. Le plafond se compare alors, comme avant, à la dépense rendue par assistant_cout_depuis(debut). La boîte WhatsApp, elle,
// reste fermée sans la 231 (son sous-plafond ne se lit plus sans elle) : une lecture impossible ferme, jamais l'inverse. La migration 232
// retire ce repli. Aucune table n'est lue ici (garde-fou G7) : des fonctions SQL seulement.
import { PLAFOND_DEFAUT_USD, PLAFOND_MAX_USD, debutMois, reprise } from "../assistant/budget.js";
import { PLAFOND_WHATSAPP_MOIS_USD } from "../whatsapp/proposer.js";
import { lireOrganisationEditrice } from "../agent/editrice.js";

export const FAMILLES = Object.freeze(["agent", "assistant", "whatsapp", "banque"]);
const ABSENTE = ["PGRST202", "42883"];
const absente = (e) => !!e && (ABSENTE.includes(e.code) || /Could not find the function/i.test(String(e.message || "")));

const env = (nom) => (globalThis.Deno ? globalThis.Deno.env.get(nom) : globalThis.process?.env?.[nom]) || "";

// Les secrets d'avant (repli). Un nombre positif, sinon null.
export function secretsRepli(lire = env) {
  const n = (x) => (Number(x) > 0 ? Number(x) : null);
  return {
    plafond: n(lire("AGENT_PLAFOND_MOIS_USD")),
    wa_plafond_mois: n(lire("WHATSAPP_PLAFOND_MOIS_USD")),
    agent_limite_jour: n(lire("AGENT_LIMITE_JOUR")),
    assistant_limite_jour: n(lire("ASSISTANT_LIMITE_JOUR")),
    ameliorations_limite_jour: n(lire("AMELIORATIONS_LIMITE_JOUR")),
  };
}

// Une limite retenue : la colonne du quota, sinon le secret, sinon le défaut de la fonction (comme avant le lot).
export function limiteRetenue(q, cle, defaut, secrets = secretsRepli()) {
  const v = q && Number(q[cle]);
  if (v > 0 || (q && q[cle] === 0)) return v;
  return secrets[cle] || defaut;
}

// Les réglages et l'état du mois d'une organisation. { ok, sans163, q } ; q null sans la migration.
export async function lireQuota(db, organisationId) {
  if (!organisationId) return { ok: true, sans163: false, q: null };
  const r = await db.rpc("quota_ia_lire", { p_org: organisationId });
  if (!r.error) return { ok: true, sans163: false, q: r.data || null };
  if (absente(r.error)) return { ok: true, sans163: true, q: null };
  return { ok: false };
}

// La boîte WhatsApp sans la migration 231 : le contrôle d'avant (plafond commun, puis sous-plafond de la boîte), posé par
// whatsapp/reponse.ts, qui lit les deux tables comme avant (R399-03).
let repliWhatsapp = null;
export function definirRepliWhatsapp(f) {
  repliWhatsapp = typeof f === "function" ? f : null;
}

// Le contrôle d'avant (repli, R399-03) : la dépense rendue par assistant_cout_depuis(debut) face au plafond du secret, sinon 50 $ ; la
// boîte WhatsApp par son contrôle d'avant. Avant la 231, seule l'organisation éditrice avait l'IA : les dollars ne vont qu'à elle, une
// autre organisation reçoit « quota_atteint » sans montant, et sa boîte WhatsApp reste fermée.
async function reserverSans163(db, { org, famille, maintenant }) {
  const ed = await lireOrganisationEditrice(db);
  if (!ed.ok) return { ok: false, raison: "base" };
  const editrice = !!org && ed.organisation === org;
  if (famille === "whatsapp") {
    if (!editrice || !repliWhatsapp) return { ok: false, raison: "base" };
    return (await repliWhatsapp(db, maintenant)) ? { ok: true, reservation: null, sans163: true } : { ok: false, raison: "plafond_whatsapp", sans163: true };
  }
  const m = await db.rpc("assistant_cout_depuis", { debut: debutMois(maintenant) });
  if (m.error || m.data === null || m.data === undefined) return { ok: false, raison: "base" };
  const plafond = Math.min(secretsRepli().plafond || PLAFOND_DEFAUT_USD, PLAFOND_MAX_USD);
  const cout = Number(m.data) || 0;
  const etat = { cout, plafond, reprise: reprise(maintenant), dollars: editrice, sans163: true };
  return cout >= plafond ? { ok: false, raison: "quota_atteint", ...etat } : { ok: true, reservation: null, ...etat };
}

// Réserve la place d'un appel. Rend { ok: true, reservation, … } ou { ok: false, raison, … } ; raison « base » si la lecture échoue.
// `usage` : l'usage précis (brochure, situer…), pour estimer la place (R399-02).
export async function reserverQuota(db, { org, famille, userId = null, waRepli = null, usage = null, maintenant = Date.now() }) {
  if (!FAMILLES.includes(famille)) throw new Error(`quota : genre d'appel inconnu « ${famille} »`);
  if (!org) return { ok: false, raison: "option_inactive" };
  const r = await db.rpc("quota_ia_reserver", { p_org: org, p_famille: famille, p_user: userId, p_wa_repli: waRepli, p_usage: usage });
  if (!r.error) return r.data && typeof r.data === "object" ? r.data : { ok: false, raison: "base" };
  if (absente(r.error)) return reserverSans163(db, { org, famille, maintenant });
  return { ok: false, raison: "base" };
}

// La limite du jour d'une personne compte aussi ses appels en cours (R399-02) : `appelsDuJour` lus dans le journal, plus ses autres
// réservations de ce genre (en_vol_personne compte celle qui vient d'être prise). Vrai si cet appel dépasse la limite : la fonction rend
// alors la place (libererQuota) et répond « limite du jour ».
export function depasseLimiteDuJour(place, appelsDuJour, limite) {
  const autres = Math.max(0, (Number(place && place.en_vol_personne) || 1) - 1);
  return (Number(appelsDuJour) || 0) + autres >= Number(limite);
}

// R399-11 : la passe des alertes (fonction rappels) relit toutes les organisations ; un refus répété ne la relance pas à chaque clic.
// Vrai au plus une fois par minute et par organisation dans cette instance de fonction (les clés d'assistant_alertes gardent déjà
// l'alerte d'un doublon ; ceci épargne la passe elle-même).
const dernieresAlertes = new Map();
export function alerteAPropos(org, { maintenant = Date.now(), delai = 60_000 } = {}) {
  const cle = org || "";
  const derniere = dernieresAlertes.get(cle);
  if (derniere !== undefined && maintenant - derniere < delai) return false;
  dernieresAlertes.set(cle, maintenant);
  return true;
}

// Rend une réservation sans appel (refus d'une autre limite, panne avant le modèle). Sans effet si elle est déjà partie.
export async function libererQuota(db, reservation) {
  if (!reservation || typeof reservation !== "string") return;
  const r = await db.rpc("quota_ia_liberer", { p_reservation: reservation });
  if (r.error && !absente(r.error)) console.error("quota : réservation non rendue", String(r.error.message || "").slice(0, 120));
}

// La réponse à l'écran pour un refus. L'organisation qui voit ses dollars (Zwald) garde le message d'aujourd'hui (plafond, dépense,
// reprise) ; une autre reçoit « quota_atteint » avec la date de retour et le contact, jamais un montant.
export function refusQuota(r) {
  const raison = r && r.raison;
  if (raison === "option_inactive") return { statut: 403, corps: { erreur: "option_inactive", option: r.option === "banque" ? "banque" : "assistant" } };
  if (raison === "quota_atteint" && r.dollars === true && Number(r.plafond) > 0)
    return { statut: 429, corps: { erreur: "plafond_du_mois", plafond: Number(r.plafond), depense: Math.round((Number(r.cout) || 0) * 100) / 100, reprise: r.reprise || null } };
  if (raison === "quota_atteint" || raison === "quota_non_regle")
    return { statut: 429, corps: { erreur: "quota_atteint", reprise: raison === "quota_atteint" ? r.reprise || null : null, contact: contactSur(r.contact) } };
  if (raison === "plafond_whatsapp") return { statut: 429, corps: { erreur: "limite" } };
  return { statut: 500, corps: { erreur: "base" } };
}

// Le contact de l'éditeur (plateforme_reglages.contact_options) : un libellé et un lien https:, mailto: ou tel:, sinon rien.
export function contactSur(c) {
  if (!c || typeof c !== "object") return null;
  const lien = String(c.lien || "").trim();
  const libelle = String(c.libelle || "").trim().slice(0, 80);
  if (!/^(https:\/\/|mailto:|tel:)/i.test(lien) || lien.length > 300) return libelle ? { libelle, lien: null } : null;
  return { libelle, lien };
}

// La boîte WhatsApp (réponse préparée, tri, suivi) : faux si aucun appel ne peut partir ; sinon l'identifiant de la place réservée (vrai
// sans la migration 231), que libererQuota() rend si l'appel n'a pas lieu. La ligne du journal de l'appel la rend sinon. `waDefaut` : le sous-plafond par défaut de la boîte (proposer.js), utilisé tant que la colonne du quota est vide.
export async function quotaWhatsapp(db, conv, { waDefaut = PLAFOND_WHATSAPP_MOIS_USD } = {}) {
  const r = await reserverQuota(db, { org: conv && conv.organisation_id, famille: "whatsapp", waRepli: secretsRepli().wa_plafond_mois || waDefaut });
  return r.ok === true ? r.reservation || true : false;
}
