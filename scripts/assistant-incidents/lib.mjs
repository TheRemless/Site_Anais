// Ce que partagent les scripts des problèmes de l'Assistant (docs/gestion/assistant-incidents.md) : lire la production en lecture seule avec
// la CLI Supabase, écrire le dossier d'enquête, et tirer d'un incident un cas FICTIF pour le banc de rejeu. Les fonctions de texte sont
// testées (tests/gestion-incidents-scripts.test.js).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const PROJET = process.env.GESTION_PROJET || "lkxqcmzeidlyssoqmqkh";
export const WORKDIR = process.env.GESTION_WORKDIR || path.join(os.homedir(), "Desktop/Site_Anais");
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const arreter = (m) => {
  console.error(m);
  process.exit(1);
};
export const lireArgs = (argv) => {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) o._.push(a);
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--")) o[a.slice(2)] = argv[++i];
    else o[a.slice(2)] = true;
  }
  return o;
};

// La sortie de la CLI : un objet { rows: [...] } entouré d'avertissements.
export function lignesDe(sortie) {
  const a = sortie.indexOf("{"), b = sortie.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("réponse illisible de la CLI Supabase");
  const o = JSON.parse(sortie.slice(a, b + 1));
  if (!Array.isArray(o.rows)) throw new Error("réponse sans lignes de la CLI Supabase");
  return o.rows;
}
// `lecture` (défaut) : --read-only, aucune écriture possible.
export function requete(sql, { lecture = true } = {}) {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "incidents-")), "q.sql");
  fs.writeFileSync(tmp, sql);
  try {
    return lignesDe(execFileSync("supabase", ["db", "query", `--remote=${PROJET}`, ...(lecture ? ["--read-only"] : []), "-f", tmp, "-o", "json", "--workdir", WORKDIR], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }));
  } finally {
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  }
}

// Un incident avec sa discussion entière, ses cartes et les réservations écrites par chaque carte validée (créées par la même personne
// entre la prise de la carte et sa validation), plus celles du dossier relié à la discussion.
export function sqlIncidents({ id = null, tous = false } = {}) {
  if (id && !UUID.test(id)) throw new Error("identifiant d'incident invalide");
  const ou = id ? `i.id = '${id}'` : tous ? "true" : "i.etat in ('nouveau', 'analyse')";
  const resa = `jsonb_build_object('id', r.id, 'ref_dossier', d.ref, 'libelle', r.libelle, 'date_service', r.date_service, 'heure_pickup', r.heure_pickup, 'lieu_pickup', r.lieu_pickup, 'personnes', r.personnes, 'statut', r.statut, 'montant_vente', r.montant_vente, 'paye_sur_place', r.paye_sur_place, 'details', r.details, 'partenaire', p.nom, 'prestation', pr.libelle, 'cree_le', r.created_at)`;
  const jointures = "left join dossiers d on d.id = r.dossier_id left join partenaires p on p.id = r.partenaire_id left join prestations pr on pr.id = r.prestation_id";
  return `select jsonb_build_object(
  'incident', to_jsonb(i),
  'conversation', jsonb_build_object('titre', c.titre, 'cree_le', c.cree_le, 'dossier_ref', (select ref from dossiers where id = c.dossier_id)),
  'messages', (select coalesce(jsonb_agg(jsonb_build_object('role', m.role, 'le', m.cree_le, 'contenu', m.contenu) order by m.id), '[]') from agent_messages m where m.conversation_id = c.id),
  'cartes', (select coalesce(jsonb_agg((to_jsonb(k) - 'conversation_id') || jsonb_build_object('reservations', case when k.statut = 'validee' and k.genre in ('dossier', 'reservation', 'course') then
      (select coalesce(jsonb_agg(${resa}), '[]') from reservations r ${jointures}
        where r.cree_par = k.decide_par and r.created_at between coalesce(k.prise_le, k.decide_le - interval '3 minutes') - interval '10 seconds' and k.decide_le + interval '30 seconds')
      else '[]'::jsonb end) order by k.cree_le), '[]') from agent_cartes k where k.conversation_id = c.id),
  'dossier', (select coalesce(jsonb_agg(${resa}), '[]') from reservations r ${jointures} where r.dossier_id = c.dossier_id)
) j
from assistant_incidents i join agent_conversations c on c.id = i.conversation_id
-- Seulement les discussions de l'organisation de l'éditeur : celles des autres agences ne sortent jamais de la base.
where (${ou}) and c.entite_id in (select id from entites where organisation_id = organisation_editrice())
order by i.cree_le`;
}

// ---- Le dossier d'enquête (Markdown, hors du dépôt) ----------------------------------------------------------------------------------------
const court = (t, n) => (String(t).length > n ? `${String(t).slice(0, n)} […]` : String(t));
const heure = (t) => String(t || "").replace("T", " ").slice(0, 16);
const bloc = (x, n = 4000) => `\`\`\`json\n${court(JSON.stringify(x, null, 1), n)}\n\`\`\``;

export function texteDuMessage(m) {
  const c = m.contenu;
  if (typeof c === "string") return [{ genre: "texte", texte: c }];
  return (Array.isArray(c) ? c : []).map((b) =>
    b.type === "text" ? { genre: "texte", texte: b.text }
    : b.type === "tool_use" ? { genre: "appel", nom: b.name, entree: b.input }
    : b.type === "tool_result" ? { genre: "resultat", texte: typeof b.content === "string" ? b.content : JSON.stringify(b.content), erreur: !!b.is_error }
    : b.type === "thinking" || b.type === "redacted_thinking" ? null
    : { genre: "piece", texte: b.type }).filter(Boolean);
}

export function rendreMarkdown(liste, { date, masquer = (t) => t } = {}) {
  const l = [`# Problèmes de l'Assistant, ${date}`, "", "Données réelles de clients : ce fichier reste sur cette machine, jamais dans le dépôt (public). Méthode : `docs/gestion/assistant-incidents.md`.", ""];
  if (!liste.length) l.push("Aucun problème à traiter.");
  for (const { incident: i, conversation: c, messages, cartes, dossier } of liste) {
    l.push(`## ${i.id}`, "", `- État : ${i.etat}. Source : ${i.source}. Entreprise : ${i.entreprise}. Personne : ${i.auteur}. Noté le ${heure(i.cree_le)} (UTC).`);
    l.push(`- Dit : ${i.message ? `« ${masquer(i.message)} »` : "rien (carte écartée)"}`);
    if (i.constat) l.push(`- Compris par l'Assistant : ${masquer(i.constat)}`);
    if (i.cause) l.push(`- Cause présumée : ${i.cause}`);
    if (i.pr) l.push(`- PR : ${i.pr}`);
    l.push("", `### Discussion « ${c.titre} »${c.dossier_ref ? ` (dossier ${c.dossier_ref})` : ""}`, "");
    for (const m of messages) {
      for (const b of texteDuMessage(m)) {
        const qui = m.role === "assistant" ? "Assistant" : b.genre === "resultat" ? "Outil" : "Personne";
        if (b.genre === "texte") l.push(`**${qui}**, ${heure(m.le)}`, "", masquer(court(b.texte, 6000)), "");
        else if (b.genre === "appel") l.push(`**Appel** \`${b.nom}\`, ${heure(m.le)}`, "", masquer(bloc(b.entree)), "");
        else if (b.genre === "resultat") l.push(`**Résultat**${b.erreur ? " (erreur)" : ""}`, "", "```", masquer(court(b.texte, 1500)), "```", "");
        else l.push(`*(pièce jointe : ${b.texte})*`, "");
      }
    }
    l.push("### Cartes", "");
    for (const k of cartes) {
      l.push(`#### ${k.genre} « ${k.titre} » : ${k.statut}, proposée ${heure(k.cree_le)}${k.decide_le ? `, décidée ${heure(k.decide_le)}` : ""}`, "");
      if ((k.avertissements || []).length) l.push(`Avertissements : ${k.avertissements.join(", ")}`, "");
      l.push(bloc(k.donnees), "");
      if ((k.reservations || []).length) l.push("Réservations écrites par la validation :", "", bloc(k.reservations), "");
      else if (k.statut === "validee") l.push("Validée : aucune réservation retrouvée dans la fenêtre de la validation.", "");
    }
    if (dossier.length) l.push("### Le dossier relié aujourd'hui", "", bloc(dossier, 6000), "");
    l.push("---", "");
  }
  return l.join("\n");
}

// ---- Le cas fictif --------------------------------------------------------------------------------------------------------------------------
const echapper = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Les montants (3 chiffres et plus) : chaque valeur distincte reçoit toujours la même valeur inventée, les égalités entre prix et net restent.
export function fabriqueMontants() {
  const vus = new Map();
  const fictif = (n) => {
    if (!vus.has(n)) vus.set(n, (vus.size + 1) * 1000 + 900);
    return vus.get(n);
  };
  return {
    fictif,
    // Ni les dates (2026-12-27), ni les heures, ni les durées : seulement un nombre isolé de 100 ou plus, avec ou sans séparateur de milliers.
    // « 6000net », « 6900THB » : un montant collé à une devise ou à un mot reste un montant.
    texte: (t) => String(t).replace(/(?<![\p{L}\d_:.\/+])(\d{1,3}(?:[ ’',]\d{3})+|\d{3,7})(?!\d|[:\/]\d|h(?!\p{L})|\.\d)/gu, (m) => {
      const n = Number(m.replace(/[ ’',]/g, ""));
      return n >= 100 && !(n >= 2020 && n <= 2040) ? String(fictif(n)) : m;
    }),
  };
}
// Les mots d'un nom qui sont des mots courants du métier : jamais remplacés seuls (« boat » d'une compagnie de bateaux, « taxi »).
const COURANTS = new Set(("resort hotel beach bungalow bungalows villa house lodge cottage garden view sunset sea sun sand cliff club bay pier village island islands lanta koh phi phuket krabi nang " +
  "tour tours trip travel taxi taxis transfer transfers boat boats speedboat longtail ferry van minivan bus car private day half full express center centre company service services group agency guide " +
  "diving dive snorkeling kayak elephant quad rental motorbike scooter tourism thai thailand excursion excursions famille family mister madame monsieur mme mrs mlle adventure paradise green blue white golden the and von van der den les des sur aux").split(" "));

// `noms` : { client: [...], hotel: [...], partenaire: [...] }. Les plus longs d'abord ; les mots d'un nom complet aussi (prénom seul).
export function fabriqueNoms(noms) {
  const FICTIF = { client: "Cliente Exemple", hotel: "Resort Exemple", partenaire: "Partenaire Exemple" };
  const table = [];
  for (const [genre, liste] of Object.entries(noms)) {
    let n = 0;
    for (const nom of [...new Set(liste.map((x) => String(x || "").trim()).filter((x) => x.length > 2))]) {
      const faux = `${FICTIF[genre]} ${String.fromCharCode(65 + (n % 26))}${n >= 26 ? Math.floor(n / 26) : ""}`;
      n++;
      table.push([nom, faux]);
      for (const mot of nom.split(/\s+/).map((x) => x.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "")).filter((x) => x.length > 2 && !COURANTS.has(x.toLowerCase()))) table.push([mot, faux]);
    }
  }
  table.sort((a, b) => b[0].length - a[0].length);
  return {
    texte: (t) => table.reduce((s, [vrai, faux]) => s.replace(new RegExp(`(?<![\\p{L}\\p{N}])${echapper(vrai)}(?![\\p{L}\\p{N}])`, "giu"), faux), String(t)),
    restes: (t) => table.filter(([vrai]) => new RegExp(`(?<![\\p{L}\\p{N}])${echapper(vrai)}(?![\\p{L}\\p{N}])`, "iu").test(t)).map(([vrai]) => vrai),
  };
}
const PRIVE = (t) => t
  .replace(/https?:\/\/\S+/g, "https://maps.app.goo.gl/exemple")
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "client@exemple.test")
  .replace(/\+\d[\d ()-]{6,}\d/g, "+41790000000")
  // Un numéro local, collé ou espacé (« 081 234 5678 »).
  .replace(/(?<![\d.:\/-])0\d{1,2}(?:[ .-]?\d){6,9}(?!\d)/g, "0810000000")
  .replace(/\bINV-\d{4}-\d+(-\d+)?\b/g, "INV-2000-001")
  .replace(/\b([A-Z]{2}|[A-Z]\d|\d[A-Z]) ?\d{3,4}\b/g, "XX100");
const jours = (iso, base) => Math.round((Date.parse(`${iso}T12:00:00Z`) - Date.parse(`${base}T12:00:00Z`)) / 86400000);

// Le cas, en brouillon : à relire et à corriger (les réservations « attendues » partent de ce qui a été ÉCRIT, qui est peut-être le bug).
export function casDepuis({ incident, messages, cartes }, { catalogue = [], noms = { client: [], hotel: [], partenaire: [] }, entreprise = "excursions" } = {}) {
  const N = fabriqueNoms(noms), M = fabriqueMontants();
  const base = String(incident.cree_le).slice(0, 10);
  const texte = (t) => M.texte(N.texte(PRIVE(String(t))));
  const nettoyer = (v, cle = "") => {
    if (typeof v === "string") {
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return jours(v, base) >= 0 ? `J+${jours(v, base)}` : "J+1";
      if (/^[PDRC]-[0-9a-f]{8}$/.test(v)) return v;
      return texte(v);
    }
    if (typeof v === "number") return v >= 100 && /(prix|montant|net|total|prix_saisi)/i.test(cle) ? M.fictif(v) : v;
    if (Array.isArray(v)) return v.map((x) => nettoyer(x, cle));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k]) => !/(^|_)(net|nets|commission|marge|gain)($|_)/i.test(k)).map(([k, x]) => [k, nettoyer(x, k)]));
    return v;
  };
  const dits = messages.filter((m) => m.role === "user").flatMap((m) => texteDuMessage(m).filter((b) => b.genre === "texte").map((b) => b.texte)).slice(-6).map(texte);
  const appels = messages.filter((m) => m.role === "assistant").flatMap((m) => texteDuMessage(m).filter((b) => b.genre === "appel" && ["proposer_dossier", "proposer_reservation"].includes(b.nom)));
  // Les lignes du catalogue citées, rendues fictives, avec un alias que les entrées reprennent.
  const prefixes = [...new Set(JSON.stringify(appels).match(/P-[0-9a-f]{8}/g) || [])];
  const prestations = [], partenaires = [], alias = new Map();
  for (const [n, ref] of prefixes.entries()) {
    const p = catalogue.find((x) => String(x.id).startsWith(ref.slice(2)));
    if (!p) continue;
    alias.set(ref, `@ligne${n + 1}`);
    let partenaire = null;
    if (p.partenaire) {
      partenaire = `partenaire${partenaires.length + 1}`;
      const deja = partenaires.find((x) => x.nom === texte(p.partenaire));
      if (deja) partenaire = deja.alias;
      else partenaires.push({ alias: partenaire, nom: texte(p.partenaire), categorie: p.categorie || "", regles: p.mode_reglement ? { mode_reglement: p.mode_reglement } : {} });
    }
    prestations.push({ alias: `ligne${n + 1}`, famille: p.famille, groupe: texte(p.groupe || ""), libelle: texte(p.libelle || ""), prix_vente: p.prix_vente ? M.fictif(Number(p.prix_vente)) : 0, unite: p.unite || "grp", ...(partenaire ? { partenaire: `@${partenaire}` } : {}), ...(p.net ? { net: M.fictif(Number(p.net)) } : {}) });
  }
  // Les cartes dans l'ordre des appels : la i-ème proposition a fait la i-ème carte.
  const proposees = cartes.filter((k) => ["dossier", "reservation"].includes(k.genre));
  const etapes = appels.map((a, i) => {
    const entree = nettoyer(a.entree);
    const avecAlias = JSON.parse(JSON.stringify(entree).replace(/"(P-[0-9a-f]{8})"/g, (tout, ref) => (alias.has(ref) ? JSON.stringify(alias.get(ref)) : tout)));
    const ecrites = (proposees[i] && proposees[i].reservations) || [];
    return { outil: a.nom, entree: avecAlias, reservations: ecrites.map((r) => nettoyer({ montant_vente: r.montant_vente, paye_sur_place: !!r.paye_sur_place, lieu_pickup: r.lieu_pickup || "", heure_pickup: r.heure_pickup || "", adultes: (r.personnes || {}).adultes ?? 0 })) };
  });
  const cas = {
    id: `incident-${incident.id.slice(0, 8)}`,
    titre: texte(incident.constat || incident.message || "à décrire").slice(0, 120),
    origine: "incident",
    incident: incident.id,
    brouillon: true,
    a_relire: "Corrigez « reservations » (ce qu'il AURAIT fallu écrire), vérifiez qu'aucun nom réel ne reste, puis retirez « brouillon » et « a_relire ».",
    entreprise,
    catalogue: { partenaires, prestations },
    messages: dits.length ? dits : ["à écrire"],
    etapes,
    modele: { outil: etapes.length ? etapes[0].outil : "proposer_dossier" },
  };
  // Seulement les valeurs (pas les noms des champs), sans les noms inventés.
  const valeurs = (v) => (Array.isArray(v) ? v.flatMap(valeurs) : v && typeof v === "object" ? Object.values(v).flatMap(valeurs) : typeof v === "string" ? [v] : []);
  const tout = valeurs(cas).join("\n");
  const restes = [...N.restes(tout.replace(/(Cliente|Resort|Partenaire) Exemple [A-Z]\d*/g, "")), ...(tout.match(/https?:\/\/(?!maps\.app\.goo\.gl\/exemple)[^\s"]+/g) || []), ...(tout.match(/[\w.+-]+@(?!exemple\.test)[\w-]+\.\w+/g) || [])];
  // Une longue suite de chiffres qui n'est pas l'un des numéros inventés : on n'écrit rien.
  const sansConnus = tout.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d{4}-\d{2}-\d{2}|\+41790000\d{3}|0810000000/gi, " | ");
  restes.push(...(sansConnus.match(/\d(?:[ .-]?\d){8,}/g) || []));
  return { cas, restes: [...new Set(restes)] };
}
