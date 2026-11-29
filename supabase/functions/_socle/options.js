// Verrou des options payantes dans les fonctions edge (lot L8, migration 162). Une fonction qui sert WhatsApp, l'Assistant ou les demandes
// d'amélioration le pose en première ligne utile, avant toute lecture de contenu, tout appel au fournisseur d'IA et tout appel à Telnyx.
// Refus stable : 403, { erreur: "option_inactive", option }. Rien du contenu de la demande n'est journalisé.
// La base pose le même verrou (politiques restrictives, option_active dans les gardes) : ce fichier ferme aussi les chemins de la clé de
// service, qui passent outre les politiques. Logique pure et lecture injectée, testées par tests/gestion-options.test.js.

export const OPTIONS = Object.freeze(["whatsapp", "assistant", "ameliorations"]);
export const STATUT_OPTION_INACTIVE = 403;
export const corpsOptionInactive = (option) => ({ erreur: "option_inactive", option });

const ABSENTE = ["PGRST202", "42883"];

// Lit l'option d'une organisation. `client` : la session de la personne (option_active ne répond alors que pour son organisation, false
// ailleurs) ou la clé de service (toutes les organisations). Sans la migration 162 (fonction absente) : la colonne options, même règle.
// Rend { ok: true, active } ou { ok: false } (lecture en échec : l'appelant répond « base », jamais « ouvert »).
export async function lireOption(client, organisationId, option) {
  if (!OPTIONS.includes(option)) return { ok: true, active: false };
  if (!organisationId) return { ok: true, active: false };
  const r = await client.rpc("option_active", { p_org: organisationId, p_option: option });
  if (!r.error) return { ok: true, active: r.data === true };
  if (!ABSENTE.includes(r.error.code)) return { ok: false };
  const o = await client.from("organisations").select("options").eq("id", organisationId).maybeSingle();
  if (o.error) return { ok: false };
  return { ok: true, active: !!o.data && Array.isArray(o.data.options) && o.data.options.includes(option) };
}

// L'organisation d'une entreprise, lue avec le même client (avec la session : une entreprise hors de ses accès ne se lit pas, l'option
// est alors fermée, sans dire si l'entreprise existe).
export async function organisationDeLEntite(client, entiteId) {
  if (!entiteId) return { ok: true, organisation: null };
  const r = await client.from("entites").select("organisation_id").eq("id", entiteId).maybeSingle();
  if (r.error) return { ok: false };
  return { ok: true, organisation: (r.data && r.data.organisation_id) || null };
}

// L'organisation du compte connecté (fonctions qui ne reçoivent qu'une conversation : whatsapp-envoi, whatsapp-preparer), lue avec sa
// session. Un compte inactif ou sans organisation : null, l'option est fermée.
export async function organisationDuCompte(client, userId) {
  if (!userId) return { ok: true, organisation: null };
  const r = await client.from("profils").select("organisation_id, actif").eq("user_id", userId).maybeSingle();
  if (r.error) return { ok: false };
  return { ok: true, organisation: (r.data && r.data.actif !== false && r.data.organisation_id) || null };
}

// Le verrou complet pour une entreprise ou une organisation. Rend { ok: true, organisation } ou { ok: false, statut, corps } prêt à renvoyer.
// `options` : une liste (toutes requises, l'amélioration demande aussi l'Assistant).
export async function verifierOptions(client, { entiteId = null, organisationId = null } = {}, options = []) {
  let org = organisationId;
  if (!org && entiteId) {
    const lue = await organisationDeLEntite(client, entiteId);
    if (!lue.ok) return { ok: false, statut: 500, corps: { erreur: "base" } };
    org = lue.organisation;
  }
  for (const option of [].concat(options)) {
    const r = await lireOption(client, org, option);
    if (!r.ok) return { ok: false, statut: 500, corps: { erreur: "base" } };
    if (!r.active) return { ok: false, statut: STATUT_OPTION_INACTIVE, corps: corpsOptionInactive(option) };
  }
  return { ok: true, organisation: org };
}

// Cache par instance (webhook, reprise) : l'option relue au plus toutes les `duree` ms. Une lecture en échec n'est pas gardée.
// `garder` : quelles réponses garder. Le webhook ne garde que « active » : une option réactivée vaut dès le message suivant, aucun
// message n'est ignoré pendant la durée du cache (relecture R-L8-02).
export function cacheOption(lire, { duree = 30_000, maintenant = Date.now, garder = () => true } = {}) {
  const lu = new Map();
  return async (organisationId, option) => {
    const cle = `${organisationId}|${option}`;
    const deja = lu.get(cle);
    if (deja && maintenant() - deja.quand < duree) return deja.r;
    const r = await lire(organisationId, option);
    if (r.ok && garder(r)) lu.set(cle, { r, quand: maintenant() });
    return r;
  };
}
