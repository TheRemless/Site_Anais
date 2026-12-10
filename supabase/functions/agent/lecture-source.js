// La lecture en base de « lire_donnees » (lecture.js) : toujours le client de la SESSION de la personne (`sb`, règles RLS), jamais la clé de
// service, jamais d'écriture. Seules les tables et les colonnes de SELECTS sont lisibles. Sans dépendance (essayé avec un faux client).
import { SELECTS } from "./lecture.js";

const PAGE = 1000;
// Une adresse trop longue serait refusée : les listes d'identifiants partent par lots.
const LOT = 100;

const poser = (q, c) => {
  if (c.op === "eq") return q.eq(c.col, c.val);
  if (c.op === "ilike") return q.ilike(c.col, c.val);
  if (c.op === "gte") return q.gte(c.col, c.val);
  if (c.op === "lte") return q.lte(c.col, c.val);
  if (c.op === "in") return q.in(c.col, c.val);
  if (c.op === "prefixe") return q.gte(c.col, `${c.val}-0000-0000-0000-000000000000`).lte(c.col, `${c.val}-ffff-ffff-ffff-ffffffffffff`);
  throw new Error("condition_inconnue");
};

export function creerLireTable(sb) {
  // Une requête paginée, `filtrer` posant les conditions. Table absente (migration pas passée) : rien.
  async function paginer(table, colonnes, filtrer, ordre, max) {
    const lignes = [];
    for (let de = 0; de <= max; de += PAGE) {
      let q = filtrer(sb.from(table).select(colonnes));
      for (const o of ordre) q = q.order(o.col, { ascending: o.asc, nullsFirst: false });
      // L'identifiant en dernier : sans lui, deux pages pourraient rendre deux fois la même ligne.
      q = q.order(CLE_DE[table] || "id", { ascending: true });
      const { data, error } = await q.range(de, de + PAGE - 1);
      if (error) {
        if (error.code === "42P01") return [];
        throw new Error(`${table} : ${error.message}`);
      }
      lignes.push(...(data || []));
      if (!data || data.length < PAGE) break;
    }
    return lignes;
  }
  return async function lireTable({ table, entites = null, conditions = [], ordre = [], max = 5000 }) {
    const colonnes = SELECTS[table];
    if (!colonnes) throw new Error("table_inconnue");
    const parLots = conditions.find((c) => c.op === "in" && c.val.length > LOT);
    const lots = parLots ? Array.from({ length: Math.ceil(parLots.val.length / LOT) }, (_, i) => parLots.val.slice(i * LOT, (i + 1) * LOT)) : [null];
    const lignes = [];
    for (const lot of lots) {
      const poses = lot ? conditions.map((c) => (c === parLots ? { ...c, val: lot } : c)) : conditions;
      const filtrer = (q) => poses.reduce(poser, entites ? q.in("entite_id", entites) : q);
      lignes.push(...(await paginer(table, colonnes, filtrer, ordre, max)));
    }
    // Les clients partagés avec une autre entreprise qui ont un dossier ici (jointure sur la clé du partage, migration 46). Sans cette clé :
    // rien de plus, comme la recherche des clients.
    if (table === "clients" && entites && !conditions.some((c) => c.op === "in")) {
      const vus = new Set(lignes.map((l) => l.id));
      const filtrer = (q) => conditions.reduce(poser, q.not("entite_id", "in", `(${entites.join(",")})`).in("dossiers.entite_id", entites));
      const partages = await paginer(table, `${colonnes}, dossiers!dossiers_client_fkey!inner(entite_id)`, filtrer, ordre, max).catch(() => []);
      for (const { dossiers, ...c } of partages) {
        const d = Array.isArray(dossiers) ? dossiers[0] : dossiers;
        if (d && !vus.has(c.id)) lignes.push({ ...c, partage_entite: d.entite_id });
      }
    }
    return { lignes: lignes.slice(0, max), tronque: lignes.length > max };
  };
}
const CLE_DE = { dossiers_resume: "dossier_id", reservations_nets: "reservation_id", partenaires_prives: "partenaire_id", prestations_nets: "prestation_id", trajets_nets: "trajet_id" };

// Les procédures de l'Assistant (migration 310) des entreprises de la conversation, avec la session de la personne. null : migration pas
// encore passée (ni outil ni bloc, rien ne change). Une autre panne laisse la liste vide et se note au journal.
export async function lireProcedures(sb, entites) {
  const { data, error } = await sb.from("agent_procedures").select("id, entite_id, titre, quand, corps, actif, modifie_le").in("entite_id", entites).order("titre", { ascending: true }).limit(300);
  if (!error) return data || [];
  if (error.code === "42P01" || error.code === "PGRST205" || /agent_procedures/.test(error.message || "") && /does not exist|schema cache/i.test(error.message || "")) return null;
  console.error("agent : procédures", String(error.message || "").slice(0, 200));
  return [];
}
