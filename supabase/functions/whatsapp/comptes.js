// Comptes WhatsApp par organisation (lot L10, migration 165) : à quelle organisation appartient un événement Telnyx, de quel numéro et de
// quel profil de messagerie part un envoi. Logique pure (tests/gestion-whatsapp-comptes.test.js), lectures injectées.
//
// Routage d'un événement, dans cet ordre :
//   1. le numéro de l'entreprise cité par l'événement (destinataire d'un message reçu, expéditeur d'un écho ou d'un statut, numéro du
//      webhook du compte WhatsApp) : le compte qui porte ce numéro ;
//   2. le profil de messagerie cité : le compte qui porte ce profil ;
//   3. pour un statut d'envoi : l'organisation du message sortant qui porte cet id (lu par l'appelant, voir organisationDuMessage) ;
//   4. le repli : l'organisation de WHATSAPP_ORGANISATION, SEULEMENT tant que son compte n'a pas de numéro posé, et seulement si le numéro
//      cité est celui qu'elle a déjà appris (whatsapp_reglages.numero) ou s'il n'y en a pas. C'est le fonctionnement d'avant le lot.
// Rien ne correspond : l'événement est ignoré, jamais rangé chez une autre organisation. Numéro et profil qui désignent deux comptes
// différents : ignoré aussi (« conflit »), on ne devine pas.
import { e164 } from "./calc.js";
import { valeursMeta } from "./manquants.js";

// Les deux réglages d'environnement d'avant le lot, lus ici seulement (une lecture chacun, garde-fou G5), dans les fonctions Deno.
// `defaut` : l'organisation quand WHATSAPP_ORGANISATION n'est pas posé, écrite par chaque fonction comme avant le lot (retirée par la 168).
// Les tests passent leurs valeurs : `valeurs` = { organisation, profil }.
export function repliEnvironnement(defaut, valeurs) {
  const lu = valeurs || { organisation: Deno.env.get("WHATSAPP_ORGANISATION"), profil: Deno.env.get("TELNYX_MESSAGING_PROFILE_ID") };
  return { organisation: lu.organisation || defaut || null, profil: lu.profil || null };
}

const TYPES_STATUT = new Set(["message.sent", "message.finalized", "message.read"]);
const TYPES_WABA = new Set(["whatsapp.messages", "whatsapp.message"]);
const texteId = (v, max = 100) => (typeof v === "string" && /^[A-Za-z0-9._:-]{1,100}$/.test(v) ? v.slice(0, max) : null);
const sansDoublon = (l) => [...new Set(l.filter(Boolean))];

// Ce que l'événement dit de « notre » côté : { numeros, profil, telnyxId }. `ev` : { type, payload } (lireEnveloppe).
export function citeParEvenement(ev) {
  const p = (ev && ev.payload) || {};
  const type = String((ev && ev.type) || "");
  const premier = (x) => (Array.isArray(x) ? x[0] : x);
  let numeros = [];
  if (TYPES_WABA.has(type)) {
    for (const v of valeursMeta(p)) numeros.push(e164(v && v.metadata && v.metadata.display_phone_number));
  } else if (type === "message.received") {
    numeros = (Array.isArray(p.to) ? p.to : [p.to]).map((x) => e164(x));
  } else if (type === "message.echo" || TYPES_STATUT.has(type)) {
    numeros = [e164(p.from)];
  } else {
    // whatsapp.account.update et les autres : forme peu documentée, on prend ce qui ressemble à notre numéro.
    numeros = [e164(p.phone_number), e164(p.display_phone_number), e164(premier(p.to))];
  }
  const profil = texteId(p.messaging_profile_id) || texteId(p.profile_id);
  const telnyxId = TYPES_STATUT.has(type) ? texteId(p.id) : null;
  return { numeros: sansDoublon(numeros), profil, telnyxId };
}

// Décide l'organisation. `comptes` : lignes de whatsapp_comptes (toutes, retirées comprises) ; null si la table n'existe pas (migration 165
// pas passée). `repli` : { organisation, numeroAppris } (numeroAppris : whatsapp_reglages.numero de l'organisation de repli).
// `organisationDuMessage` : l'organisation trouvée par l'id du message (statut), ou null.
// Rend { organisations: [{ organisation, compte, par }] } (plusieurs seulement pour un lot du compte WhatsApp qui cite plusieurs numéros)
// ou { ignore: raison }.
export function router(cite, comptes, repli, { organisationDuMessage = null } = {}) {
  const liste = Array.isArray(comptes) ? comptes : [];
  const enService = liste.filter((c) => c && c.statut !== "retire");
  const parNumero = new Map(enService.filter((c) => c.numero_e164).map((c) => [c.numero_e164, c]));
  const parProfil = new Map(enService.filter((c) => c.profil_messagerie).map((c) => [c.profil_messagerie, c]));
  const trouves = new Map();
  let retire = false;
  for (const n of cite.numeros || []) {
    const c = parNumero.get(n);
    if (c) {
      const t = trouves.get(c.organisation_id) || { organisation: c.organisation_id, compte: c.id, par: "numero", numeros: [] };
      t.numeros.push(n);
      trouves.set(c.organisation_id, t);
    }
    else if (liste.some((x) => x && x.statut === "retire" && x.numero_e164 === n)) retire = true;
  }
  const parLeProfil = cite.profil ? parProfil.get(cite.profil) : null;
  if (trouves.size) {
    // Un profil qui désigne un autre compte que le numéro : on ne choisit pas.
    if (parLeProfil && !trouves.has(parLeProfil.organisation_id)) return { ignore: "conflit" };
    return { organisations: [...trouves.values()] };
  }
  if (parLeProfil) {
    // Un numéro cité qui n'est pas celui du compte du profil (et inconnu ailleurs) : on ne range pas.
    if (parLeProfil.numero_e164 && (cite.numeros || []).length && !(cite.numeros || []).includes(parLeProfil.numero_e164)) return { ignore: "conflit" };
    return { organisations: [{ organisation: parLeProfil.organisation_id, compte: parLeProfil.id, par: "profil" }] };
  }
  if (organisationDuMessage) {
    const c = enService.find((x) => x.organisation_id === organisationDuMessage) || null;
    return { organisations: [{ organisation: organisationDuMessage, compte: c ? c.id : null, par: "message" }] };
  }
  if (retire) return { ignore: "compte_retire" };
  // Repli : seulement tant que le numéro de l'organisation de repli n'est pas posé dans son compte.
  if (!repli || !repli.organisation) return { ignore: "numero_inconnu" };
  const compteRepli = enService.find((c) => c.organisation_id === repli.organisation) || null;
  if (compteRepli && compteRepli.numero_e164) return { ignore: (cite.numeros || []).length ? "numero_inconnu" : "sans_numero" };
  const appris = e164(repli.numeroAppris);
  if (appris && (cite.numeros || []).length && !(cite.numeros || []).includes(appris)) return { ignore: "numero_inconnu" };
  return { organisations: [{ organisation: repli.organisation, compte: compteRepli ? compteRepli.id : null, par: "repli" }] };
}

// Id gardé pour l'événement d'une organisation : l'id Telnyx tel quel quand une seule organisation est concernée (cas de tous les jours,
// la déduplication d'avant le lot reste valable) ; suffixé par l'organisation pour un lot du compte WhatsApp partagé entre plusieurs.
export function idPourOrganisation(id, organisation, plusieurs) {
  return plusieurs ? `${id}:${organisation}`.slice(0, 100) : id;
}

// Quatre derniers chiffres du premier numéro cité : de quoi reconnaître un numéro dans le journal des ignorés, jamais le numéro entier.
// Lot du compte WhatsApp partagé entre plusieurs organisations : chaque organisation ne garde que les « value » de ses numéros (le contenu
// adressé à une autre agence n'est jamais écrit sur sa ligne).
export function brutPourNumeros(brut, numeros) {
  const d = brut && brut.data;
  if (!d || !d.payload) return brut;
  const garder = new Set(numeros || []);
  const valeurs = valeursMeta(d.payload).filter((v) => garder.has(e164(v && v.metadata && v.metadata.display_phone_number)));
  return { ...brut, data: { ...d, payload: { object: "whatsapp_business_account", entry: [{ changes: valeurs.map((value) => ({ field: "messages", value })) }] } } };
}

// Lecture des comptes (clé de service). { ok, comptes } ; comptes null : table absente (migration 165 pas passée, ou retirée).
export async function lireComptes(db) {
  const r = await db.from("whatsapp_comptes").select("id, organisation_id, numero_e164, profil_messagerie, statut");
  if (!r.error) return { ok: true, comptes: r.data || [] };
  if (["42P01", "PGRST205"].includes(r.error.code)) return { ok: true, comptes: null };
  return { ok: false };
}

// Le compte en service d'une organisation (clé de service). { ok, compte } ; compte null : pas de compte, ou table absente.
export async function lireCompte(db, organisation) {
  const r = await db.from("whatsapp_comptes").select("id, organisation_id, numero_e164, profil_messagerie, statut").eq("organisation_id", organisation).neq("statut", "retire").maybeSingle();
  if (!r.error) return { ok: true, compte: r.data || null };
  if (["42P01", "PGRST205"].includes(r.error.code)) return { ok: true, compte: null };
  return { ok: false };
}

// Expéditeur d'un envoi pour une organisation, tout lu : son compte, le numéro appris, le repli. Rend expediteur(...) ou { ok: false, erreur: "base" }.
export async function expediteurDe(db, organisation, repli) {
  const c = await lireCompte(db, organisation);
  if (!c.ok) return { ok: false, erreur: "base" };
  const r = await db.from("whatsapp_reglages").select("numero").eq("organisation_id", organisation).maybeSingle();
  if (r.error) return { ok: false, erreur: "base" };
  return expediteur({ organisation, compte: c.compte, numeroAppris: (r.data && r.data.numero) || null, repli });
}

// Les entreprises servies par le numéro de l'organisation (whatsapp_compte_entites, migration 165), dans l'ordre des entreprises : même
// forme de réponse qu'une requête Supabase ({ data, error }), pour remplacer la liste des deux slugs d'avant le lot. Table absente (165 pas
// passée) : { data: null, error } ; l'appelant ferme comme pour toute lecture en échec.
export async function entitesDuNumero(db, organisation, colonnes = "id, slug") {
  const l = await db.from("whatsapp_compte_entites").select("entite_id, whatsapp_comptes!inner(organisation_id, statut)").eq("whatsapp_comptes.organisation_id", organisation).neq("whatsapp_comptes.statut", "retire");
  if (l.error) return { data: null, error: l.error };
  const ids = (l.data || []).map((x) => x.entite_id);
  if (!ids.length) return { data: [], error: null };
  const r = await db.from("entites").select(`${colonnes}, ordre`).eq("organisation_id", organisation).in("id", ids);
  if (r.error) return { data: null, error: r.error };
  return { data: [...(r.data || [])].sort((a, b) => (a.ordre ?? 0) - (b.ordre ?? 0) || String(a.id).localeCompare(String(b.id))), error: null };
}

export const finDeNumero = (cite) => {
  const n = ((cite && cite.numeros) || [])[0];
  return n ? n.replace(/\D/g, "").slice(-4) : null;
};

// Expéditeur d'un envoi : le compte de l'organisation de la conversation. Le profil du compte, sinon (compte sans profil) le profil
// d'environnement, SEULEMENT pour l'organisation de repli : une autre agence n'envoie jamais avec le profil de Zwald. Le numéro du compte,
// sinon le numéro appris par le webhook (whatsapp_reglages.numero) de la même organisation.
// Rend { ok: true, numero, profil } ou { ok: false, erreur }.
export function expediteur({ organisation, compte = null, numeroAppris = null, repli }) {
  if (!organisation) return { ok: false, erreur: "numero_inconnu" };
  if (compte && compte.organisation_id !== organisation) return { ok: false, erreur: "numero_inconnu" };
  if (compte && compte.statut === "retire") return { ok: false, erreur: "numero_inconnu" };
  const estRepli = !!repli && repli.organisation === organisation;
  const numero = e164(compte && compte.numero_e164) || e164(numeroAppris);
  if (!numero) return { ok: false, erreur: "numero_inconnu" };
  // Le numéro posé du compte et le numéro appris diffèrent : on part du compte (le webhook n'apprend plus un numéro déjà posé).
  const profil = (compte && compte.profil_messagerie) || (estRepli ? repli.profil : null) || null;
  // Sans profil, Telnyx refuse l'envoi en coexistence : une autre agence que celle du repli n'envoie pas sans le sien. L'organisation de
  // repli garde le comportement d'avant le lot (profil d'environnement, absent compris).
  if (!profil && !estRepli) return { ok: false, erreur: "non_configure" };
  return { ok: true, numero, profil };
}
