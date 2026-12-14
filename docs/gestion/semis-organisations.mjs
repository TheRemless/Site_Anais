// Trois agences inventées et une personne présente dans chaque table de la carte (donnees-personnelles.json), pour verif-effacement.mjs et verif-depart.mjs.
// Toutes les personnes sont inventées, les téléphones sont ceux que l'Ofcom réserve à la fiction (+44 7700 900xxx).
// N'est pas un contrôle : un contrôle l'importe depuis le dépôt (GESTION_SQL) et lui passe PGlite.
import fs from "node:fs";
import { pathToFileURL } from "node:url";

export async function preparer(PGlite, W) {
const { migrations, HARNAIS_SUPABASE, empreinte } = await import(pathToFileURL(W + "verif-migrations.mjs"));
const CONF = JSON.parse(fs.readFileSync(W + "etancheite-fonctions.json", "utf8")).semis;
const CARTE = JSON.parse(fs.readFileSync(W + "donnees-personnelles.json", "utf8"));
const q = async (db, sql, p = []) => (await db.query(sql, p)).rows;
const i = (n) => `"${n}"`;
const lit = (v) => (v === null || v === undefined ? "null" : `'${(typeof v === "object" ? JSON.stringify(v) : String(v)).replaceAll("'", "''")}'`);

async function base() {
  const db = new PGlite();
  // La ligne du stockage porte aussi ses métadonnées, et refuse un effacement en SQL comme le vrai (storage.protect_delete).
  await db.exec(HARNAIS_SUPABASE + `
    alter table storage.objects add column metadata jsonb;
    create function storage.protect_delete() returns trigger language plpgsql as $$ begin
      if coalesce(current_setting('storage.allow_delete_query', true), 'false') <> 'true' then raise exception 'Direct deletion from storage tables is not allowed. Use the Storage API instead.' using errcode = '42501'; end if; return null; end $$;
    create trigger protect_objects_delete before delete on storage.objects for each statement execute function storage.protect_delete();`);
  await db.exec(fs.readFileSync(W + "schema.sql", "utf8").replace("create extension if not exists pgcrypto;", ""));
  const liste = migrations(W);
  let avant248 = null;
  for (const f of liste) {
    if (f.startsWith("migration-248-")) avant248 = await empreinte(db);
    await db.exec(fs.readFileSync(W + f, "utf8"));
  }
  // Les entrées « à venir » de la carte, pour les colonnes que les migrations du dossier ont apportées.
  for (const tables of Object.values(CARTE.a_venir || {})) for (const [t, d] of Object.entries(tables)) {
    const reelles = new Set((await q(db, "select column_name c from information_schema.columns where table_schema = 'public' and table_name = $1", [t])).map((x) => x.c));
    if (!reelles.size) continue;
    const ici = (CARTE.tables[t] ||= { personnes: d.personnes || [], rattachement: d.rattachement, colonnes: {}, neutres: [] });
    for (const [c, x] of Object.entries(d.colonnes)) if (reelles.has(c)) ici.colonnes[c] ||= x;
    for (const c of d.neutres) if (reelles.has(c) && !ici.neutres.includes(c)) ici.neutres.push(c);
  }
  return { db, avant248, liste };
}
const copier = async (db) => new PGlite({ loadDataDir: await db.dumpDataDir() });

// ---------- Les personnes ----------
const P = { prenom: "Zélie", nom: "Quartefeuille", tel: "+447700900123", telAncien: "+44 7700 900456", mail: "zelie.quartefeuille@exemple.test", mailAncien: "zq@ancien.test", bsuid: "GB.zeliequartefeuille1" };
const A = { prenom: "Odette", nom: "Marchandisse", tel: "+447700900789", mail: "odette@exemple.test", bsuid: "GB.odettemarchandisse1" };
const plat = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Ce qu'on cherche : le nom dans les deux sens, les téléphones quelle que soit leur écriture, les adresses, l'identifiant WhatsApp.
const traces = (texte) => {
  const t = plat(String(texte)), chiffres = t.replace(/(?<=\d)[\s().\/-]{1,3}(?=\d)/g, "");
  return [["nom", /zelie[\s'.-]+quartefeuille|quartefeuille[\s'.-]+zelie/.test(t)], ["nom seul", /quartefeuille/.test(t)], ["téléphone", /7700900123|7700900456/.test(chiffres)], ["e-mail", t.includes(P.mail) || t.includes(P.mailAncien)], ["WhatsApp", t.includes(P.bsuid.toLowerCase())]].filter((x) => x[1]).map((x) => x[0]);
};
const tablesDe = async (db) => q(db, "select table_schema s, table_name t from information_schema.tables where table_type = 'BASE TABLE' and table_schema in ('public', 'auth', 'storage') order by 1, 2");
async function photo(db) {
  const p = {};
  for (const { s, t } of await tablesDe(db)) p[s === "public" ? t : `${s}.${t}`] = (await q(db, `select to_jsonb(x)::text j from ${i(s)}.${i(t)} x`)).map((r) => r.j).sort();
  return p;
}
// Le balayage réutilisable : { table: [{ ligne, quoi }] } pour toute ligne de toute table qui porte une trace.
function balayer(p, sauf = []) {
  const trouve = {};
  for (const [t, lignes] of Object.entries(p)) if (!sauf.includes(t)) for (const l of lignes) { const quoi = traces(l); if (quoi.length) (trouve[t] ||= []).push({ quoi, ligne: l.slice(0, 160) }); }
  return trouve;
}
const dire = (t) => Object.entries(t).map(([k, v]) => `${k} (${v.length} : ${[...new Set(v.flatMap((x) => x.quoi))].join(", ")})`).join(" ; ");

// ---------- Semis : trois organisations, et la personne dans chaque table de la carte ----------
const PREFIXE = { A: "aaaaaaaa", B: "bbbbbbbb", C: "cccccccc" };
const uid = (org, n) => `${PREFIXE[org]}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const O = Object.fromEntries(Object.keys(PREFIXE).map((o) => [o, { org: uid(o, 1), e1: uid(o, 2), e2: uid(o, 3), admin: uid(o, 4), employe: uid(o, 5), chauffeur: uid(o, 6), admin2: uid(o, 7) }]));
const sub = (who) => `select set_config('request.jwt.claim.sub', '${who || ""}', true)`;

async function semer(db) {
  const cols = {};
  for (const c of await q(db, `select c.relname t, a.attname n, format_type(a.atttypid, null) ty, a.attnotnull req, d.adbin is not null def, (coalesce(pg_get_expr(d.adbin, d.adrelid), '') like '''[]''%' or exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'c' and a.attnum = any (k.conkey) and pg_get_constraintdef(k.oid) ~ ('jsonb_typeof\\(' || a.attname || '\\) = ''array'''))) liste, a.attidentity::text ident, a.attgenerated::text gen
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by 1, a.attnum`)) (cols[c.t] ||= []).push(c);
  const refs = {};
  for (const r of await q(db, `select e.relname t, a.attname col, f.relname cible from pg_constraint c join pg_class e on e.oid = c.conrelid join pg_class f on f.oid = c.confrelid
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1] where c.contype = 'f' and e.relnamespace = 'public'::regnamespace`)) (refs[r.t] ||= {})[r.col] = r.cible;
  const tables = Object.keys(cols);
  // Identifiant de la ligne d'une table pour une personne (0 : Zélie, 1 : Odette).
  const idDe = (t, o, n) => (["banque_comptes", "banque_imports", "whatsapp_comptes"].includes(t) ? uid(o, 1000 + tables.indexOf(t) * 10) : t === "organisations" ? O[o].org : t === "entites" ? O[o].e1 : t === "profils" || t === "users" ? O[o].admin : t === "roles" ? uid(o, 10) : t === "partenaires_acces" ? O[o].chauffeur : uid(o, 1000 + tables.indexOf(t) * 10 + n));
  const inserer = async (t, v) => {
    const c = Object.keys(v);
    const ty = Object.fromEntries(cols[t].map((x) => [x.n, x.ty]));
    try { await db.exec(`insert into ${i(t)} (${c.map(i).join(",")}) overriding system value values (${c.map((k) => (Array.isArray(v[k]) && ty[k].endsWith("[]") ? `array[${v[k].map(lit).join(",")}]::${ty[k]}` : `${lit(v[k])}::${ty[k]}`)).join(",")})`); }
    catch (e) { throw new Error(`semis ${t} : ${e.message}`); }
  };
  await db.exec("set session_replication_role = replica");
  for (const o of Object.keys(O)) {
    const x = O[o];
    await inserer("organisations", { id: x.org, nom: `Agence ${o}`, langue: o === "B" ? "en" : "fr", fuseau: "Europe/Zurich", options: ["whatsapp", "assistant", "banque"] });
    for (const [c, sa] of [["admin", true], ["admin2", true], ["employe", false], ["chauffeur", false]]) {
      await db.exec(`insert into auth.users (id, email) values ('${x[c]}', '${c}-${o.toLowerCase()}@agence.test')`);
      await inserer("profils", { user_id: x[c], email: `${c}-${o.toLowerCase()}@agence.test`, nom: `${c} ${o}`, actif: true, super_admin: sa, organisation_id: x.org });
    }
    for (const [n, e] of [x.e1, x.e2].entries()) {
      await inserer("entites", { id: e, slug: `${n ? "taxi" : "secret"}`, nom: `Entreprise ${n + 1} ${o}`, organisation_id: x.org });
      await inserer("roles", { id: uid(o, 10 + n), entite_id: e, nom: "Employé", portee: "toute", permissions: ["clients.lire", "clients.ecrire", "clients.supprimer", "dossiers.lire", "dossiers.ecrire", "dossiers.supprimer", "reglages.ecrire", "whatsapp.lire", "journal.voir"] });
      await inserer("membres", { user_id: x.employe, entite_id: e, role_id: uid(o, 10 + n) });
      await inserer("reglages", { entite_id: e, valeur: { devise: "EUR" } });
    }
  }
  const PRETES = new Set(["organisations", "profils", "entites", "roles", "membres", "reglages", "effacements", "fichiers_a_effacer"]);
  const citation = (p) => `Voir ${p.prenom} ${p.nom}, ${p.nom.toUpperCase()} ${p.prenom}, tél. ${p.tel.slice(0, 3)} ${p.tel.slice(3, 7)} ${p.tel.slice(7)} ou 0${p.tel.slice(3)}, ${p.mail}`;
  // Les valeurs d'essai du garde-fou G3 (etancheite-fonctions.json), avec les identifiants d'ici.
  const remplir = (v, o, n) => (Array.isArray(v) ? v.map((x) => remplir(x, o, n)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remplir(x, o, n)]))
    : typeof v !== "string" ? v : v.replace(/\{(?:[AB]\.)?([a-zA-Z_0-9]+)(\.2)?\}/g, (_, k, deux) => ({ marque: `${o}${n}`, n: String(n), org: O[o].org, entite: O[o].e1, admin: O[o].admin, employe: O[o].employe, partenaireCompte: O[o].chauffeur })[k] ?? (k === "entites" && deux ? O[o].e2 : idDe(k, o, n))));
  const LIENS = ["dossier_id", "client_id", "reservation_id", "conversation_id", "whatsapp_conversation_id", "document_id", "carte_id"];
  const SAUTEES = new Set();
  const SEULE = new Set(); // une seule ligne par organisation : la seconde personne n'y est pas
  for (const t of tables) {
    if (PRETES.has(t) || CONF[t]?._globale) continue;
    const c = CARTE.tables[t] || { colonnes: {} };
    for (const o of Object.keys(O)) for (const [n, p] of [P, A].entries()) {
      // Chaque organisation a sa Zélie et son Odette : celles de B et de C ne doivent pas bouger.
      const v = {};
      for (const k of cols[t]) {
        if (k.gen) continue;
        const cible = (refs[t] || {})[k.n];
        if (k.n === "entite_id") v[k.n] = O[o].e1;
        else if (k.n === "organisation_id") v[k.n] = O[o].org;
        else if (cible) { if (k.req || LIENS.includes(k.n)) v[k.n] = idDe(cible, o, n); }
        else if (k.n === "id" && k.ty === "uuid") v[k.n] = idDe(t, o, n);
        else if (k.n === "user_id") v[k.n] = O[o].admin;
        else if (k.req && !k.def && !k.ident) v[k.n] = k.ty === "uuid" ? O[o].admin : k.ty === "jsonb" ? {} : k.ty.endsWith("[]") ? [] : k.ty === "boolean" ? false : k.ty === "date" ? "2026-03-01" : k.ty.startsWith("timestamp") ? "2026-03-20 10:00:00+00" : k.ty.startsWith("time") ? "10:00" : /^(smallint|integer|bigint|numeric|double|real)/.test(k.ty) ? n + 1 : `${k.n}-${o}-${n}`;
      }
      Object.assign(v, remplir(CONF[t] || {}, o, n));
      // La personne dans chaque colonne de la carte qui doit être nettoyée.
      for (const k of cols[t]) if (/^(mots|ligne|efface)/.test(c.colonnes[k.n] || "")) v[k.n] = k.ty === "jsonb" ? (k.liste ? [citation(p)] : { note: citation(p), liste: [{ nom: `${p.nom} ${p.prenom}`, tel: p.tel }], lignes: `Passagers :\n${p.prenom} ${p.nom}\n0${p.tel.slice(3)}\n${p.mail}` }) : k.ty === "text[]" ? [citation(p)] : citation(p);
      const propre = METIER[t] ? METIER[t]({ o, n, p, id: (x) => idDe(x, o, n), citation }) : {};
      if (propre === null) continue;
      Object.assign(v, propre);
      for (const k of Object.keys(v)) if (v[k] === undefined) delete v[k];
      // Une colonne courte ne prend pas toute la citation : le nom seul, puis le téléphone.
      let erreur = null;
      for (const texte of [citation(p), `${p.prenom} ${p.nom}`, p.tel]) {
        erreur = null;
        for (const k of Object.keys(v)) if (v[k] === citation(p)) v[k] = texte;
        try { await inserer(t, v); break; } catch (e) { erreur = e; if (!/check constraint/.test(e.message)) break; if (texte !== p.tel) for (const k of Object.keys(v)) if (v[k] === texte) v[k] = citation(p); }
      }
      if (erreur && n === 1 && /duplicate key/.test(erreur.message)) SEULE.add(t);
      // Une table d'une autre branche, inconnue de la carte ou sans donnée de personne : l'effacement ne dépend pas d'elle. La carte, elle, échoue si elle n'est pas classée.
      else if (erreur && !Object.values(c.colonnes).some((x) => /^(mots|ligne|efface)/.test(x))) SAUTEES.add(`${t} (${erreur.message.slice(0, 120)})`);
      else if (erreur) throw erreur;
    }
  }
  if (SAUTEES.size) console.log(`  semis : ${SAUTEES.size} table(s) laissée(s) vide(s) : ${[...SAUTEES].join(" ; ")}`);
  // Les fichiers.
  for (const o of Object.keys(O)) for (const [n, p] of [P, A].entries()) {
    const conv = idDe("whatsapp_conversations", o, n), dos = idDe("dossiers", o, n);
    await db.exec(`insert into storage.objects (bucket_id, name, metadata) values ('pieces', '${O[o].e1}/${dos}/passeport-${plat(p.nom)}.pdf', '{"size":12}'), ('pieces', '${O[o].e1}/${dos}/oublie-${plat(p.prenom)}.jpg', '{"size":12}'),
      ('whatsapp', '${O[o].org}/${conv}/${idDe("whatsapp_messages", o, n)}-1.jpg', '{"size":9}'), ('whatsapp-sortant', '${O[o].org}/1700000000-${conv}.png', '{"size":9}'), ('images-entreprises', '${O[o].e1}/logo-${n}.png', '{}'), ('banque-pieces', '${O[o].e1}/recu-${n}.pdf', '{}')`);
  }
  await db.exec("set session_replication_role = origin");
  // Le journal d'avant : ancien et nouveau téléphone, ancien e-mail (constat des audits du 02.12.2026).
  for (const o of Object.keys(O)) {
    const c = idDe("clients", o, 0);
    await db.exec(`insert into journal (entite_id, user_id, table_name, action, cible, libelle, details, created_at) values
      ('${O[o].e1}', '${O[o].employe}', 'clients', 'update', '${c}', 'Zélie Quartefeuille', '${JSON.stringify({ telephone: { avant: P.telAncien, apres: P.tel }, email: { avant: P.mailAncien, apres: P.mail }, notes: "modifié" })}', '2026-02-01'),
      ('${O[o].e1}', '${O[o].employe}', 'reservations', 'update', '${idDe("reservations", o, 0)}', 'Transfert', '${JSON.stringify({ lieu_pickup: { avant: "Villa Zélie", apres: "Hôtel" }, montant_vente: { avant: 100, apres: 120 }, date_service: { avant: "2026-03-01", apres: "2026-03-02" } })}', '2026-02-02')`);
  }
  await db.exec("select setval(pg_get_serial_sequence('journal', 'id'), 100000)");
  return { idDe, tables, cols, refs, citation };
}

// Ce que les contraintes exigent et les cas propres au métier ; « null » : semé par un essai à part.
const METIER = {
  // Aucune organisation n'a allumé la purge ni demandé sa fermeture : c'est l'état d'une agence existante.
  conservation_durees: () => null,
  conservation_etat: () => null,
  encaissements_gardes: () => null, // rempli au départ d'une agence seulement
  fermetures_organisation: () => null,
  second_facteur_revocations: ({ o, n }) => ({ user_id: n ? O[o].employe : O[o].admin }),
  clients: ({ n, p }) => ({ civilite: "Mme", prenom: p.prenom, nom: p.nom, adresse: `1 rue ${p.nom}`, telephone: p.tel, email: p.mail, champs: { passeport: `AB${n}123456`, surnom: `${p.prenom} ${p.nom}` } }),
  dossiers: ({ o, n }) => ({ ref: `D-${o}-${n}`, date_depart: "2026-03-01", date_retour: "2026-03-10", annule: false, cree_par: O[o].employe, dossier_lie_id: undefined, responsable_id: undefined }),
  documents: ({ p, citation }) => ({ type: "devis", contenu: { devise: "EUR", lignes: [{ libelle: citation(p), unite: 1000, qte: 1 }], voyageurs: [`${p.prenom} ${p.nom}`, `Basile ${p.nom}`] } }),
  dossiers_resume: () => ({ total: 1000, recu: 0, sur_place: 0, devise: "EUR" }),
  paiements: () => null,
  fiduciaire_factures: () => null,
  // Le net existe, rien n'est payé.
  reservations_nets: () => ({ net_paye: null, commission_recue: null }),
  reservations: ({ p }) => ({ libelle: `Transfert ${p.prenom} ${p.nom}`, date_service: "2026-03-05", statut: "confirme", personnes: { adultes: 2 }, partenaire_id: undefined, prestation_id: undefined, trajet_id: undefined }),
  pieces_jointes: ({ o, p, id }) => ({ nom: `passeport-${p.nom}.pdf`, chemin: `${O[o].e1}/${id("dossiers")}/passeport-${plat(p.nom)}.pdf` }),
  corbeille: ({ o, n, p, id }) => ({ ligne: { id: uid(o, 900 + n), client_id: id("clients"), ref: `VIEUX-${n}`, notes: `${p.prenom} ${p.nom}` }, liees: { reservations: [{ id: uid(o, 910 + n), libelle: `${p.prenom} ${p.nom}` }], paiements: [], taches: [] }, supprime_le: "2026-11-20" }),
  documents_historique: ({ p, id }) => ({ ligne: { id: id("documents"), contenu: { voyageurs: [`${p.prenom} ${p.nom}`] } } }),
  journal: ({ p, id }) => ({ table_name: "clients", action: "insert", cible: id("clients"), libelle: `${p.prenom} ${p.nom}`, details: {} }),
  imports_lignes: ({ n, id }) => ({ cle: "0123456789abcdef0123456789abcde" + n, cible_id: id("clients") }),
  documents_nets_corbeille: ({ id }) => ({ document_id: id("documents") }),
  demandes_site: ({ n, p, o }) => ({ telephone: p.tel, telephone_saisi: undefined, nom: `${p.prenom} ${p.nom}`, dossier_id: undefined, statut: "classee", ref: `REF-${o}${n}` }),
  whatsapp_conversations: ({ p }) => ({ telephone: p.tel, nom: `${p.prenom} ${p.nom}`, bsuid: p.bsuid, partenaire_id: undefined, meme_client_que: undefined, assigne_a: undefined, type_avis: undefined }),
  whatsapp_messages: ({ o, n, p, id }) => ({ type: "image", evenement_id: `ev-${o}-${n}`, telnyx_id: `tx-${o}-${n}`, meta_id: `wamid.${o}${n}`, repond_a: undefined, medias: [{ statut: "copie", chemin: `${O[o].org}/${id("whatsapp_conversations")}/${id("whatsapp_messages")}-1.jpg` }, { statut: "envoye", chemin: `${O[o].org}/1700000000-${id("whatsapp_conversations")}.png` }] }),
  whatsapp_evenements: ({ o, n, p }) => ({ id: `ev-${o}-${n}`, type: "message.received", traite_le: "2026-11-01", brut: { data: { payload: { from: { phone_number: p.tel }, to: [{ phone_number: "+447700900000" }], text: `Je suis ${p.prenom} ${p.nom}` } } } }),
  whatsapp_evenements_ignores: ({ o, n, p }) => ({ id: `ig-${o}-${n}`, numero_fin: "0001", brut: { data: { payload: { from: { phone_number: p.tel } } } } }),
  whatsapp_comptes: ({ o, n }) => (n ? null : { numero_e164: `+4477009000${{ A: 10, B: 20, C: 30 }[o]}`, statut: "actif" }),
  whatsapp_compte_entites: ({ n }) => (n ? null : {}),
  whatsapp_brouillons: () => ({ proposition_id: undefined }),
  whatsapp_propositions: () => ({ message_id: undefined, langue: undefined, avertissements: [] }),
  agent_apprentissages: () => ({ source: "whatsapp", genre: "reponse", user_id: undefined, proposition_id: undefined }),
  agent_conversations: ({ p, id }) => ({ titre: `${p.prenom} ${p.nom}`, apercu: `${p.prenom} ${p.nom}` }),
  ameliorations: ({ p }) => ({ titre: `${p.prenom} ${p.nom}`, carte_id: undefined, statut: "envoyee" }),
  agent_messages: ({ p, citation }) => ({ contenu: [{ type: "text", text: citation(p) }] }),
  agent_fichiers: () => ({ data: "QUFB" }),
  notifications: ({ o, n, p, id }) => ({ lien: `#/client/${id("clients")}`, cle_unique: `${p.prenom} ${p.nom} ${o}`, cle_groupe: `wa:${id("whatsapp_conversations")}` }),
  banque_contreparties: ({ n, p }) => ({ compte: `712345${n}`, nom: `${p.prenom} ${p.nom}`, nom_cle: `${plat(p.prenom)} ${plat(p.nom)}` }),
  // Un paiement retiré garde l'identifiant du paiement d'origine (unique) : une personne et une autre ne partagent pas le même.
  paiements_retires: ({ o, n }) => ({ paiement_id: uid(o, 7000 + n) }),
  comptabilite_reponses: ({ id }) => ({ cle: `net:${id("reservations_nets")}`, empreinte: "x", reponse: "normal", jusqua: undefined }),
  automatismes_faits: ({ id }) => ({ cle: `a_semis:${id("dossiers")}:2026-03-05`, statut: "fait" }),
  banque_comptes: ({ n }) => (n ? null : {}),
  banque_comptes_secrets: ({ n }) => (n ? null : {}),
  banque_rapprochements: ({ p }) => ({ apprendre: { nom: `${p.prenom} ${p.nom}` } }),
  partenaires_notifs_courses: ({ id }) => ({ reservation_id: id("reservations") }),
  partenaires: ({ o, n }) => ({ nom: `Partenaire ${o}${n}`, contact: { telephones: ["+447700900555"] } }),
  prestations: ({ id }) => ({ partenaire_id: id("partenaires") }),
  bandeaux_site: ({ p }) => ({ lien: "aucun", cible: "tout", lien_page: undefined, texte: `${p.prenom} ${p.nom}` }),
  hotels_lieux: ({ p }) => ({ nom: `Villa de ${p.prenom} ${p.nom}` }),
  lieux_geo: ({ p }) => ({ nom: `Villa de ${p.prenom} ${p.nom}` }),
  imports: ({ p }) => ({ fichier: `${p.prenom} ${p.nom}.csv` }),
  partages_clients: ({ n }) => (n ? null : {}),
  quotas_organisation: ({ n }) => (n ? null : {}),
  preferences_notifications: ({ n }) => (n ? null : {}),
};

// ---------- Outils d'essai ----------
// Une requête sous un compte, comme PostgREST : le rôle, puis l'identité. `garder` valide la transaction.
async function sous(db, compte, sql, p = [], { garder = true, operation = "" } = {}) {
  await db.exec(`begin; set local role ${compte ? "authenticated" : "anon"}; ${sub(compte)}; select set_config('storage.operation', '${operation}', true);`);
  try {
    const r = await db.query(sql, p);
    await db.exec(garder ? "commit" : "rollback");
    return { ok: true, rows: r.rows, n: r.affectedRows || 0 };
  } catch (e) { await db.exec("rollback"); return { ok: false, code: e.code, err: e.message }; }
}
const tab = (l) => `{${l.join(",")}}`;
async function effacer(db, { clients = [], conversations = [], distincts = [], essai = true, jeton = null, noms = [], saisi = null, choix = {}, qui = O.A.admin }) {
  const r = await sous(db, qui, "select effacer_personne($1::uuid[], $2::uuid[], $3::uuid[], $4, $5, array(select jsonb_array_elements_text($6::jsonb)), $7::jsonb, $8::jsonb) b", [tab(clients), tab(conversations), tab(distincts), essai, jeton, JSON.stringify(noms), saisi ? JSON.stringify(saisi) : null, JSON.stringify(choix)]);
  return r.ok ? r.rows[0].b : { erreur: r.err, code: r.code };
}
async function effacerVraiment(db, choix) {
  const essai = await effacer(db, choix);
  if (!essai.jeton) return essai;
  return effacer(db, { ...choix, essai: false, jeton: essai.jeton });
}
// Ce que fait l'écran : lire la file, effacer par l'API du stockage (qui relit la ligne puis la supprime), annoncer.
async function viderFichiers(db, qui = O.A.admin, org = null) {
  const liste = (await sous(db, qui, "select fichiers_a_vider($1) l", [org])).rows[0].l;
  await db.exec("begin; set local storage.allow_delete_query = 'true'; commit");
  let n = 0;
  for (const f of liste) {
    await db.exec(`begin; set local storage.allow_delete_query = 'true'; set local role authenticated; ${sub(qui)}; select set_config('storage.operation', 'storage.object.delete_many', true);`);
    const r = await db.query("delete from storage.objects where bucket_id = $1 and name = $2 returning id", [f.seau, f.chemin]);
    n += r.rows.length;
    await db.exec("commit");
  }
  return { n, bilan: (await sous(db, qui, "select fichiers_vides($1::jsonb, $2) b", [JSON.stringify(liste), org])).rows[0].b };
}


return { q, i, lit, base, copier, P, A, plat, traces, photo, balayer, dire, PREFIXE, uid, O, sub, semer, sous, tab, effacer, effacerVraiment, viderFichiers, CARTE, migrations, empreinte, HARNAIS_SUPABASE };
}
