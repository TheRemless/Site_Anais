// Lecture et écriture de la mémoire de l'assistant depuis les fonctions (migration 186) : l'Assistant (agent/index.ts, avec la session de
// la personne, sous ses droits) et la préparation WhatsApp (whatsapp/reponse.ts, clé de service, lecture seule).
// Garde-fou des montants, comme les corrections apprises : un souvenir dont un montant est égal à un net de l'entreprise n'est ni relu ni
// écrit (apprentissages.js, sansNets) ; nets illisibles : tout souvenir qui contient un montant est écarté. Les nets restent ici.
import { sansNets } from "./apprentissages.js";
import { CLIENTS_PAR_LECTURE, HABITUDES_MAX, SOUVENIRS_CLIENT_MAX } from "./memoire.js";

// Une table ou une fonction absente (migration 186 pas encore passée) : l'Assistant marche comme avant, sans mémoire.
export const memoireAbsente = (error) => !!error && ["42P01", "42883", "PGRST202", "PGRST205"].includes(error.code);

// Les lignes sans montant égal à un net. `nets` : { nets, erreur } de netsPourControle.
export function sansNetsMemoire(lignes = [], nets = null) {
  const garde = new Set(sansNets((lignes || []).map((l) => ({ id: l.id, contexte: "", avant: l.texte, apres: "" })), nets || { erreur: true }).map((l) => l.id));
  return (lignes || []).filter((l) => garde.has(l.id));
}

// Ce que l'Assistant a noté seul n'atteint jamais une réponse préparée pour un client : seul l'écran « Mémoire » y met un fait (08.12.2026).
// Les habitudes et souvenirs relus. `db` : la session de la personne (Assistant, memoire_pour_assistant vérifie ses droits) ou, avec
// `service`, la clé de service (WhatsApp : la table lue directement, bornée de la même façon). Rend { habitudes, parClient, erreur }.
export async function lireMemoire(db, { entites = [], clients = [], nets = null, service = false, habitudes = true } = {}) {
  const ids = [...new Set((entites || []).filter(Boolean))];
  const cl = [...new Set((clients || []).filter(Boolean))].slice(0, CLIENTS_PAR_LECTURE);
  const vide = { habitudes: [], parClient: new Map(), erreur: false };
  if (!db || !ids.length) return vide;
  let lignes = [];
  if (service) {
    const [h, c] = await Promise.all([
      habitudes ? db.from("agent_memoire").select("id, entite_id, client_id, texte, cree_le").in("entite_id", ids).eq("source", "ecran").is("client_id", null).order("cree_le", { ascending: false }).limit(HABITUDES_MAX) : Promise.resolve({ data: [] }),
      cl.length ? db.from("agent_memoire").select("id, entite_id, client_id, texte, cree_le").in("entite_id", ids).eq("source", "ecran").in("client_id", cl).order("cree_le", { ascending: false }).limit(SOUVENIRS_CLIENT_MAX * cl.length) : Promise.resolve({ data: [] }),
    ]);
    const err = h.error || c.error;
    if (err) {
      if (!memoireAbsente(err)) console.error("mémoire de l'assistant", err.message);
      return { ...vide, erreur: true };
    }
    lignes = [...(h.data || []), ...(c.data || [])];
  } else {
    const r = await db.rpc("memoire_pour_assistant", { p_entites: ids, p_clients: cl, p_habitudes: habitudes });
    if (r.error) {
      if (!memoireAbsente(r.error)) console.error("mémoire de l'assistant", r.error.message);
      return { ...vide, erreur: true };
    }
    lignes = r.data || [];
  }
  const propres = sansNetsMemoire(lignes, nets);
  const parClient = new Map();
  for (const l of propres.filter((x) => x.client_id)) parClient.set(l.client_id, [...(parClient.get(l.client_id) || []), l]);
  return { habitudes: propres.filter((l) => !l.client_id), parClient, erreur: false };
}

// Les bornes d'uuid d'une référence courte (refDe : « C-1a2b3c4d », les 8 premiers caractères hexadécimaux de l'id).
export function bornesRef(ref) {
  const m = /^([CD])-([0-9a-f]{8})$/i.exec(String(ref || "").trim());
  if (!m) return null;
  const h = m[2].toLowerCase();
  return { genre: m[1].toUpperCase(), de: `${h}-0000-0000-0000-000000000000`, a: `${h}-ffff-ffff-ffff-ffffffffffff` };
}
// Le client d'une référence C-… ou D-…, lu avec la session (seulement ce que la personne voit), dans les entreprises de la conversation.
// Rend { id, entite_id, nom } ou null (introuvable ou ambigu).
export async function resoudreClient(db, ref, entites = []) {
  const b = bornesRef(ref);
  if (!b || !entites.length) return null;
  if (b.genre === "D") {
    const d = await db.from("dossiers").select("client_id, entite_id").in("entite_id", entites).gte("id", b.de).lte("id", b.a).limit(2);
    if (d.error || (d.data || []).length !== 1 || !d.data[0].client_id) return null;
    const c = await db.from("clients").select("id, entite_id, prenom, nom").eq("id", d.data[0].client_id).maybeSingle();
    return c.data ? { id: c.data.id, entite_id: c.data.entite_id, nom: [c.data.prenom, c.data.nom].filter(Boolean).join(" ") } : null;
  }
  const c = await db.from("clients").select("id, entite_id, prenom, nom").in("entite_id", entites).gte("id", b.de).lte("id", b.a).limit(2);
  if (c.error || (c.data || []).length !== 1) return null;
  return { id: c.data[0].id, entite_id: c.data[0].entite_id, nom: [c.data[0].prenom, c.data[0].nom].filter(Boolean).join(" ") };
}

// L'erreur de la base, en mots de l'outil.
export function erreurMemoire(error) {
  if (memoireAbsente(error)) return { erreur: "memoire_absente" };
  const m = /memoire_refusee:([a-z_]+)/.exec(String((error && error.message) || ""));
  if (m) return { erreur: "souvenir_refuse", raison: m[1] };
  if (/memoire_client_autre_entreprise/.test(String(error && error.message))) return { erreur: "client_introuvable" };
  return { erreur: "memoire_non_permise" };
}

// ctx.retenir de l'Assistant : un souvenir de client va dans l'entreprise du client (espace unifié), une habitude dans l'entreprise active.
// Un montant égal à un net est refusé ici, avant la base (qui ne voit pas les nets), avec la même réponse que tout autre montant
// (« montant », R385-03) et sans appel à la base : le refus ne dit pas qu'un nombre est un net.
export function retenirAvec(db, { entiteId, entites = [entiteId], conversationId = null, nets = null }) {
  return async ({ texte, client = "" }) => {
    if (!sansNetsMemoire([{ id: "x", texte }], nets).length) return { erreur: "souvenir_refuse", raison: "montant" };
    let cible = entiteId;
    let clientId = null;
    let nom = "";
    if (client) {
      const c = await resoudreClient(db, client, entites);
      if (!c) return { erreur: "client_introuvable" };
      cible = c.entite_id;
      clientId = c.id;
      nom = c.nom;
    }
    const r = await db.rpc("memoire_retenir", { p_entite: cible, p_texte: texte, p_client: clientId, p_conversation: conversationId });
    if (r.error) return erreurMemoire(r.error);
    const d = r.data || {};
    return { id: d.id, texte: d.texte, deja: !!d.deja, client_nom: nom };
  };
}

// ctx.souvenirsClients : les souvenirs des clients trouvés, déjà filtrés (une lecture par appel d'outil, 8 clients au plus).
export function souvenirsAvec(db, { entites = [], nets = null, choisir }) {
  return async (ids = []) => {
    if (!ids.length) return new Map();
    const r = await lireMemoire(db, { entites, clients: ids, nets, habitudes: false });
    const out = new Map();
    for (const [id, lignes] of r.parClient) {
      const t = choisir(lignes);
      if (t.length) out.set(id, t);
    }
    return out;
  };
}
