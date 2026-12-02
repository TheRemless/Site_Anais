// Export et restauration d'UNE SEULE organisation (lot L14, 29.11.2026). La sauvegarde globale (sauvegarde-lib.mjs) ne change pas : elle reste
// la sauvegarde de sinistre. Ici on rend ses données à un client, ou on remet un seul client sans toucher aux autres.
//
// Comme sauvegarde-lib.mjs, aucune dépendance : les fonctions qui lisent la base reçoivent `requete(sql) -> lignes` (psql en local,
// `supabase db query --read-only` à distance, PGlite dans les contrôles). Aucune écriture : la restauration est un script SQL à exécuter à la main.
//
// Quelles lignes appartiennent à une organisation :
//   1. la colonne `organisation_id`, ou la colonne `entite_id` (entreprises de l'organisation) : reconnue toute seule, une table nouvelle qui
//      porte l'une des deux est exportée sans toucher à ce fichier ;
//   2. sinon la table suit sa table mère (PARENTS) ;
//   3. sinon elle est à la plateforme (PLATEFORME), jamais exportée.
// Une table qui n'entre dans aucun cas arrête l'export : mieux vaut un refus qu'un client à qui il manque des données.
import crypto from "node:crypto";

const sha256 = (texte) => crypto.createHash("sha256").update(texte).digest("hex");
const ident = (s) => `"${String(s).replaceAll('"', '""')}"`;
const qualifie = (nom) => nom.split(".").map(ident).join(".");
const lit = (s) => `'${String(s).replaceAll("'", "''")}'`;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Surtout pas le 1 de la sauvegarde globale : restaurer.mjs accepterait ce fichier et son script VIDE les tables de tous les clients.
export const VERSION = "organisation-1";

// Tables sans organisation_id ni entite_id obligatoire : [colonne, table mère, colonne de la mère].
// Une règle vers une table que la base n'a pas encore (migration pas passée) reste sans effet.
export const PARENTS = {
  "public.abonnements_push": ["user_id", "public.profils", "user_id"],
  "public.agent_arrets": ["conversation_id", "public.agent_conversations", "id"], // migration 144
  "public.agent_cartes": ["conversation_id", "public.agent_conversations", "id"],
  "public.agent_fichiers": ["conversation_id", "public.agent_conversations", "id"],
  "public.agent_messages": ["conversation_id", "public.agent_conversations", "id"],
  "public.notifications_envois": ["notification_id", "public.notifications", "id"], // migration 177
  "public.notifications_presence": ["user_id", "public.profils", "user_id"], // migration 177
  "public.partenaires_acces": ["user_id", "public.profils", "user_id"],
  "public.partenaires_notifs_courses": ["user_id", "public.partenaires_acces", "user_id"],
  "public.partenaires_notifs_envois": ["user_id", "public.partenaires_acces", "user_id"],
  "public.partenaires_notifs_etat": ["user_id", "public.partenaires_acces", "user_id"],
  "public.prix_site_publies": ["prestation_id", "public.prestations", "id"], // migration 117
  "public.rappels_depart_envois": ["dossier_id", "public.dossiers", "id"],
  "public.rappels_h1_envois": ["reservation_id", "public.reservations", "id"],
  "public.whatsapp_messages": ["conversation_id", "public.whatsapp_conversations", "id"],
  // Entreprises servies par le numéro (migration 233) : suivent leur compte WhatsApp.
  "public.whatsapp_compte_entites": ["compte_id", "public.whatsapp_comptes", "id"],
  // entite_id vide tant que la conversation est à trier : la conversation fait foi.
  "public.whatsapp_propositions": ["conversation_id", "public.whatsapp_conversations", "id"],
};
// Tables où `entite_id` peut rester vide sans `organisation_id` : la ligne sans entreprise doit se rattacher autrement, sinon elle
// disparaîtrait de l'export sans un mot. Une table nouvelle de cette forme arrête l'export tant qu'elle n'est pas déclarée ici (ou dans PARENTS).
export const SANS_ENTREPRISE = {
  // Usage de l'IA sans entreprise : rattaché à la personne.
  "public.assistant_journal": (comptes) => `(entite_id is null and user_id in ${comptes})`,
};
// Une seule ligne ou des clés communes à toute la base : à la plateforme, jamais rendues à un client. Le jour où l'une d'elles reçoit une
// colonne organisation_id ou entite_id, elle est exportée comme les autres (la règle 1 passe avant).
export const PLATEFORME = {
  // Schéma « mise_en_ligne » (migration 257), hors de public : ni l'export d'un client ni les sauvegardes ne l'emportent, il se refait depuis
  // le gel du dépôt (mise-en-ligne.md, « Après une restauration »).
  "mise_en_ligne.registre": "migrations jouées sur cette base",
  "mise_en_ligne.verrou": "mise en ligne en cours",
  "mise_en_ligne.passages": "lancements des mises en ligne",
  "public.sauvegarde_suivi": "état de la sauvegarde de toute la base",
  "public.assistant_budget": "plafond de l'IA commun à la plateforme",
  "public.assistant_alertes": "alertes de budget déjà envoyées par la plateforme",
  "public.notifications_types": "catalogue des notifications, posé par les migrations",
  "public.prix_site_attente": "une seule ligne : prix du site à republier",
  "public.demandes_essai": "demandes d'essai de prospects (migration 194), à l'éditeur seul, jamais à un client",
  "public.essai_reglages": "une seule ligne : réglages du formulaire « Demander un essai » (migration 194)",
  "public.plateforme_reglages": "réglages de l'éditeur (contact pour une option), migration 162",
  "public.whatsapp_fonctions_vues": "témoin de version des fonctions edge WhatsApp, migration 233",
};

// Tables de la plateforme dont certaines lignes sont à un client : leur clé commence par son identifiant (« <uuid>:… », migration 156).
export const PREFIXEES = { "public.assistant_alertes": "cle" };

// ---- Lecture de la structure --------------------------------------------------------------------------------------------------------------------------------
const json = (valeur) => (typeof valeur === "string" ? JSON.parse(valeur) : valeur);
async function agreger(requete, sql) {
  const lignes = await requete(`select coalesce(json_agg(t), '[]'::json) as donnees from (${sql}) t`);
  return json(lignes[0].donnees) || [];
}

const SQL_COLONNES = `select c.table_schema || '.' || c.table_name as table_nom, c.column_name as colonne, c.is_nullable = 'YES' as vide_permis, c.is_identity = 'YES' as identite,
    coalesce(c.is_generated, 'NEVER') <> 'NEVER' as calculee, coalesce(c.column_default, '') like 'nextval(%' as serie
  from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
  where t.table_type = 'BASE TABLE' and (c.table_schema = 'public' or (c.table_schema = 'auth' and c.table_name in ('users', 'identities')) or (c.table_schema = 'storage' and c.table_name = 'objects'))
  order by 1, c.ordinal_position`;
const SQL_CLES = `select cn.nspname || '.' || cc.relname as enfant, pn.nspname || '.' || pc.relname as parent,
    (select json_agg(a.attname order by k.i) from unnest(f.conkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = f.conrelid and a.attnum = k.n) as colonnes,
    (select json_agg(a.attname order by k.i) from unnest(f.confkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = f.confrelid and a.attnum = k.n) as cibles
  from pg_constraint f join pg_class cc on cc.oid = f.conrelid join pg_namespace cn on cn.oid = cc.relnamespace join pg_class pc on pc.oid = f.confrelid join pg_namespace pn on pn.oid = pc.relnamespace
  where f.contype = 'f' order by 1, 2, f.conname`;

// Empreinte du schéma public : colonnes et fonctions. La base ne note pas ses migrations ; deux schémas issus des mêmes migrations ont la même
// empreinte, une migration de plus ou de moins la change (table, colonne ou fonction). Les objets d'une extension ne comptent pas.
export const SQL_EMPREINTE = `md5(
  coalesce((select string_agg(c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' order by (c.relname || '.' || a.attname) collate "C")
    from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid
    where n.nspname = 'public' and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped), '')
  || '|' ||
  coalesce((select string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' || md5(replace(p.prosrc, chr(13), '')), ','
      order by (p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')') collate "C")
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')), ''))`;

export async function lireStructure(requete) {
  const colonnes = {};
  for (const c of await agreger(requete, SQL_COLONNES)) (colonnes[c.table_nom] ||= []).push(c);
  return { colonnes, cles: await agreger(requete, SQL_CLES) };
}

// Le filtre SQL de chaque table à exporter, pour une organisation. `ecartees` : les tables de la plateforme.
export function filtres(colonnes, organisation) {
  if (!UUID.test(String(organisation))) throw new Error("identifiant d'organisation attendu (uuid)");
  const org = lit(organisation);
  const entites = `(select id from public.entites where organisation_id = ${org})`;
  const comptes = `(select user_id from public.profils where organisation_id = ${org})`;
  const retenus = {};
  const ecartees = [];
  const inconnues = [];
  const filtre = (nom, vues = new Set()) => {
    const a = new Set((colonnes[nom] || []).map((c) => c.colonne));
    if (nom === "public.organisations") return `id = ${org}`;
    if (nom === "auth.users") return `id in ${comptes}`;
    if (nom === "auth.identities") return `user_id in ${comptes}`;
    // Chemins du stockage : « entreprise/dossier/fichier » (pièces jointes) ou « organisation/… » (WhatsApp).
    if (nom === "storage.objects") return `split_part(name, '/', 1) = ${org} or split_part(name, '/', 1) in (select id::text from public.entites where organisation_id = ${org})`;
    if (PARENTS[nom]) {
      const [col, mere, cible] = PARENTS[nom];
      if (vues.has(nom) || !colonnes[mere]) throw new Error(`table mère introuvable pour ${nom} : ${mere}`);
      const f = filtre(mere, new Set([...vues, nom]));
      return `${ident(col)} in (select ${ident(cible)} from ${qualifie(mere)} where ${f})`;
    }
    const parts = [];
    if (a.has("organisation_id")) parts.push(`organisation_id = ${org}`);
    if (a.has("entite_id")) parts.push(`entite_id in ${entites}`);
    // Lot L9 (migration 231) : assistant_journal a reçu organisation_id ; ses lignes sans entreprise restent aussi rattachées à la personne
    // (une ligne posée avant la migration ou sans le déclencheur n'a pas d'organisation).
    const entiteVide = (!a.has("organisation_id") || !!SANS_ENTREPRISE[nom]) && (colonnes[nom] || []).some((c) => c.colonne === "entite_id" && c.vide_permis);
    if (entiteVide) {
      if (!SANS_ENTREPRISE[nom]) return "";
      parts.push(SANS_ENTREPRISE[nom](comptes));
    }
    if (!parts.length && PREFIXEES[nom] && a.has(PREFIXEES[nom])) return `${ident(PREFIXEES[nom])} like ${lit(`${organisation}:%`)}`;
    return parts.join(" or ");
  };
  for (const nom of Object.keys(colonnes).sort()) {
    const f = filtre(nom);
    if (f) retenus[nom] = f;
    else if (PLATEFORME[nom]) ecartees.push(nom);
    else inconnues.push(nom);
  }
  if (inconnues.length) throw new Error(`table(s) sans organisation connue : ${inconnues.join(", ")}. À classer dans organisation-lib.mjs (PARENTS, PLATEFORME ou SANS_ENTREPRISE) avant tout export.`);
  return { retenus, ecartees };
}

// ---- Export ---------------------------------------------------------------------------------------------------------------------------------------------
export async function listerOrganisations(requete) {
  return agreger(requete, "select id, nom, statut from public.organisations order by nom");
}

// Références qui sortent de l'export. Une référence facultative d'une seule colonne est vidée et notée (compte de l'éditeur, anomalie) ;
// une référence obligatoire arrête l'export : la base mélange deux organisations, à corriger avant.
function fermer(tables, colonnes, cles) {
  const coupees = [];
  for (const { enfant, parent, colonnes: cols, cibles } of cles) {
    if (!tables[enfant] || !tables[parent]) continue;
    const presentes = new Set(tables[parent].map((l) => JSON.stringify(cibles.map((c) => l[c]))));
    for (const ligne of tables[enfant]) {
      const valeurs = cols.map((c) => ligne[c]);
      if (valeurs.some((v) => v === null || v === undefined) || presentes.has(JSON.stringify(valeurs))) continue;
      const facultative = cols.length === 1 && colonnes[enfant].find((c) => c.colonne === cols[0])?.vide_permis;
      if (!facultative) throw new Error(`${enfant} (${cols.join(", ")}) désigne une ligne de ${parent} qui n'est pas dans cette organisation : export refusé`);
      ligne[cols[0]] = null;
      let c = coupees.find((x) => x.table === enfant && x.colonne === cols[0]);
      if (!c) coupees.push((c = { table: enfant, colonne: cols[0], vers: parent, lignes: 0 }));
      c.lignes++;
    }
  }
  return coupees;
}

export async function exporterOrganisation(requete, organisation, { projet = "", maintenant = new Date() } = {}) {
  const { colonnes, cles } = await lireStructure(requete);
  if (!colonnes["public.organisations"]) throw new Error("table organisations absente : ce n'est pas la base de Gestion (migration 42)");
  const { retenus, ecartees } = filtres(colonnes, organisation);
  // Une seule instruction pour toutes les tables : elles sont lues au même instant, même si quelqu'un écrit pendant l'export.
  const morceaux = Object.entries(retenus).map(([nom, f]) => `select ${lit(nom)} as nom, (select coalesce(json_agg(x), '[]'::json) from (select * from ${qualifie(nom)} where ${f}) x) as lignes`);
  const lues = await agreger(requete, morceaux.join(" union all "));
  const tables = {};
  for (const { nom, lignes } of lues.sort((a, b) => a.nom.localeCompare(b.nom))) tables[nom] = json(lignes) || [];
  const org = (tables["public.organisations"] || [])[0];
  if (!org) throw new Error(`aucune organisation ${organisation} dans cette base`);

  // Aucune ligne d'un autre client, même arrivée par un autre chemin.
  const entites = new Set(tables["public.entites"].map((e) => e.id));
  for (const [nom, lignes] of Object.entries(tables)) {
    for (const l of lignes) {
      if (nom !== "public.organisations" && l.organisation_id && l.organisation_id !== organisation) throw new Error(`${nom} : une ligne porte une autre organisation (export refusé)`);
      if (l.entite_id && !entites.has(l.entite_id)) throw new Error(`${nom} : une ligne porte l'entreprise d'une autre organisation (export refusé)`);
    }
  }
  const coupees = fermer(tables, colonnes, cles);

  // Les fichiers eux-mêmes ne sont pas dans la base : leur liste, et les pièces jointes dont le fichier manque au stockage.
  const stockes = (tables["storage.objects"] || []).map((o) => ({ dossier: o.bucket_id, chemin: o.name, taille: o.metadata?.size ?? null, type: o.metadata?.mimetype ?? null }));
  const connus = new Set(stockes.filter((f) => f.dossier === "pieces").map((f) => f.chemin));
  const manquants = (tables["public.pieces_jointes"] || []).filter((p) => !connus.has(p.chemin)).map((p) => ({ dossier: "pieces", chemin: p.chemin, taille: p.taille ?? null }));

  // Événements rattachés à personne : ils peuvent être ceux de ce client. Listés (sans leur contenu), à trancher à la main (organisation.md).
  const sansOrganisation = colonnes["public.whatsapp_evenements"]
    ? await agreger(requete, "select id, type, recu_le, traite_le is null as en_attente from public.whatsapp_evenements where organisation_id is null order by recu_le")
    : [];

  const [{ empreinte }] = await agreger(requete, `select ${SQL_EMPREINTE} as empreinte`);

  const manifest = {
    version: VERSION, type: "organisation", organisation: { id: org.id, nom: org.nom }, projet, date: maintenant.toISOString(), empreinte_schema: empreinte,
    tables: {}, total_lignes: 0, fichiers: stockes, fichiers_absents_du_stockage: manquants,
    tables_plateforme: ecartees, references_coupees: coupees, evenements_sans_organisation: sansOrganisation,
  };
  for (const [nom, lignes] of Object.entries(tables)) {
    manifest.tables[nom] = { lignes: lignes.length, sha256: sha256(JSON.stringify(lignes)) };
    manifest.total_lignes += lignes.length;
  }
  const structure = Object.fromEntries(Object.keys(tables).map((n) => [n, colonnes[n].map(({ colonne, identite, calculee, serie }) => ({ colonne, identite, calculee, serie }))]));
  // Colonnes numérotées par la base et désignées par une autre table : leur numéro ne peut pas changer à la restauration.
  const designees = cles.flatMap((k) => k.cibles.map((c) => `${k.parent}.${c}`));
  return { manifest, tables, structure, designees: [...new Set(designees)] };
}

export function verifierOrganisation(export_) {
  const m = export_ && export_.manifest;
  if (!m || m.version !== VERSION || m.type !== "organisation" || !export_.tables || !export_.structure) return ["ce n'est pas l'export d'une organisation"];
  const problemes = [];
  for (const [nom, attendu] of Object.entries(m.tables)) {
    const lignes = export_.tables[nom];
    if (!Array.isArray(lignes)) problemes.push(`${nom} : table absente`);
    else if (lignes.length !== attendu.lignes) problemes.push(`${nom} : ${lignes.length} ligne(s) au lieu de ${attendu.lignes}`);
    else if (sha256(JSON.stringify(lignes)) !== attendu.sha256) problemes.push(`${nom} : empreinte différente`);
  }
  for (const nom of Object.keys(export_.tables)) if (!m.tables[nom]) problemes.push(`${nom} : table en plus du manifeste`);
  const orgs = export_.tables["public.organisations"] || [];
  if (orgs.length !== 1 || orgs[0].id !== m.organisation?.id) problemes.push("l'export doit contenir exactement l'organisation du manifeste");
  return problemes;
}

// Deux exports de la même organisation (l'origine, puis la base restaurée) : les tables dont les lignes diffèrent. Les fiches du stockage
// ne comptent pas, la restauration ne les écrit pas.
export function comparerExports(origine, restauree) {
  const empreinte = (l) => sha256(JSON.stringify((l || []).map((x) => JSON.stringify(x, Object.keys(x).sort())).sort()));
  return [...new Set([...Object.keys(origine.tables), ...Object.keys(restauree.tables)])].sort()
    .filter((t) => t !== "storage.objects" && empreinte(origine.tables[t]) !== empreinte(restauree.tables[t]))
    .map((t) => ({ table: t, origine: (origine.tables[t] || []).length, restauree: (restauree.tables[t] || []).length }));
}

// Copie lisible à remettre au client : sans les comptes de connexion (mots de passe hachés), les clés de notification de ses appareils,
// le coût et le modèle de l'IA, ni les événements bruts du fournisseur WhatsApp (ses messages sont dans whatsapp_messages).
// Lot L9 (migration 231) : les réservations du quota IA, éphémères (dix minutes au plus), ne sont jamais remises non plus.
export const TABLES_JAMAIS_REMISES = ["auth.users", "auth.identities", "public.abonnements_push", "public.assistant_journal", "public.whatsapp_evenements", "public.quotas_reservations"];
export function copiePourLeClient(export_) {
  const garder = ([nom]) => !TABLES_JAMAIS_REMISES.includes(nom);
  const { date, organisation, fichiers, fichiers_absents_du_stockage } = export_.manifest;
  return { organisation, date, fichiers, fichiers_absents_du_stockage, tables: Object.fromEntries(Object.entries(export_.tables).filter(garder)) };
}

// ---- Restauration -------------------------------------------------------------------------------------------------------------------------------------------
// Script SQL qui AJOUTE l'organisation à une base dont le schéma existe déjà. Il ne vide, ne modifie et n'efface rien. Il s'arrête, sans rien
// écrire (une seule transaction), si l'organisation est déjà là, s'il manque une table ou une colonne, si le schéma n'est pas celui de l'export
// (les reprises de données des migrations passées depuis ne seraient pas rejouées), ou si une ligne en heurte une autre.
// `schemaDifferent` lève ce dernier refus : à n'employer qu'après avoir vérifié ce que les migrations ajoutées font aux données.
// Déclencheurs et clés étrangères coupés pendant le chargement : la cohérence des références a été contrôlée à l'export.
export function sqlDeRestaurationOrganisation(export_, { schemaDifferent = false } = {}) {
  const problemes = verifierOrganisation(export_);
  if (problemes.length) throw new Error(`export incohérent : ${problemes.slice(0, 3).join(" ; ")}`);
  const { manifest: m, tables, structure } = export_;
  if (!/^[0-9a-f]{32}$/.test(m.empreinte_schema || "")) throw new Error("export sans empreinte de schéma : refaites l'export");
  const tout = JSON.stringify([tables, structure, m.organisation]);
  let tag;
  do tag = `gso${crypto.randomBytes(6).toString("hex")}`; while (tout.includes(tag));
  const dq = (texte) => `$${tag}$${texte}$${tag}$`;
  // Les fiches du stockage ne sont jamais écrites : sans leur contenu, le fichier serait listé, illisible et refusé au renvoi. L'envoi
  // des fichiers (fichiers.mjs) les recrée.
  const remplies = Object.entries(tables).filter(([nom, l]) => l.length && nom !== "storage.objects");
  const attendues = remplies.map(([nom]) => ({ t: nom, c: structure[nom].filter((c) => !c.calculee).map((c) => c.colonne) }));
  const sortie = [
    `-- Restauration d'une organisation de Gestion, export du ${m.date}. Identifiant : ${m.organisation.id}.`,
    "-- Ajoute cette organisation à une base dont le schéma est déjà recréé. Ne vide, ne modifie et n'efface rien.",
    "-- Contient des données personnelles : à supprimer après usage.",
    "\\set ON_ERROR_STOP on",
    "begin;",
    "set local session_replication_role = replica;",
    `do ${dq(`
declare manque text;
begin
  if exists (select 1 from public.organisations where id = ${lit(m.organisation.id)}) then
    raise exception 'cette organisation existe déjà dans la base : rien n''est écrit';
  end if;
  select string_agg(e.t || '.' || c.nom, ', ') into manque
  from jsonb_to_recordset(${lit(JSON.stringify(attendues))}::jsonb) as e(t text, c jsonb)
  cross join lateral jsonb_array_elements_text(e.c) as c(nom)
  where not exists (select 1 from information_schema.columns i where i.table_schema || '.' || i.table_name = e.t and i.column_name = c.nom);
  if manque is not null then raise exception 'schéma de la base trop ancien, colonne(s) absente(s) : %. Passez les migrations puis recommencez.', manque; end if;
  if (select ${SQL_EMPREINTE}) <> ${lit(m.empreinte_schema)} then
    ${schemaDifferent
      ? "raise warning 'schéma différent de celui de l''export, accepté à la demande : les reprises de données des migrations ne sont pas rejouées';"
      : "raise exception 'le schéma de la base n''est pas celui de l''export (migrations en plus ou en moins) : rien n''est écrit. Recréez le schéma à la date de l''export, restaurez, puis passez les migrations suivantes.';"}
  end if;
end
`)};`,
  ];
  for (const [nom, lignes] of remplies) {
    const cols = structure[nom].filter((c) => !c.calculee);
    const liste = cols.map((c) => ident(c.colonne)).join(", ");
    const numerotees = cols.filter((c) => (c.identite || c.serie) && !export_.designees.includes(`${nom}.${c.colonne}`));
    // Dans une base où d'autres clients ont déjà écrit, un numéro de journal peut être pris : la ligne en reçoit un neuf.
    for (const c of cols.filter((x) => x.identite || x.serie)) {
      const seq = `pg_get_serial_sequence(${lit(qualifie(nom))}, ${lit(c.colonne)})`;
      const max = Math.max(0, ...lignes.map((l) => Number(l[c.colonne]) || 0));
      sortie.push(`select setval(${seq}, greatest((select coalesce(max(${ident(c.colonne)}), 0) from ${qualifie(nom)}), ${max}, nextval(${seq})));`);
    }
    let source = "l";
    for (const c of numerotees) {
      const seq = `pg_get_serial_sequence(${lit(qualifie(nom))}, ${lit(c.colonne)})`;
      source = `(case when exists (select 1 from ${qualifie(nom)} x where x.${ident(c.colonne)} = (l->>${lit(c.colonne)})::bigint) then ${source} || jsonb_build_object(${lit(c.colonne)}, nextval(${seq})) else ${source} end)`;
    }
    const forcer = cols.some((c) => c.identite) ? " overriding system value" : "";
    sortie.push(`insert into ${qualifie(nom)} (${liste})${forcer} select ${cols.map((c) => `r.${ident(c.colonne)}`).join(", ")} from jsonb_array_elements(${dq(JSON.stringify(lignes))}::jsonb) as l, lateral jsonb_populate_record(null::${qualifie(nom)}, ${source}) as r;`);
  }
  sortie.push("commit;", "");
  return sortie.join("\n");
}
