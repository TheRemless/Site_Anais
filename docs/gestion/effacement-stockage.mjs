// La file des fichiers à effacer (migration 248) contre la vraie API du stockage de Supabase, sur une base jetable de Gestion-Test.
// Démarre un second conteneur de stockage, branché sur la base « recette_… », puis l'arrête. Il reste arrêté sur la machine (docker ps -a) : le retirer à la main
// si on le souhaite. La base partagée n'est jamais touchée. Personnes inventées, identifiants neufs à chaque passage.
//   docs/gestion/sauvegarde/base-recette.sh recette_effacement && node docs/gestion/effacement-stockage.mjs recette_effacement
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";

const BASE = process.argv[2] || "";
if (!/^recette_[a-z0-9_]{1,50}$/.test(BASE)) { console.error("nom attendu : recette_…"); process.exit(1); }
const NOM = `stockage_${BASE}_${Date.now()}`, PORT = process.env.PORT_STOCKAGE || "54999", SOURCE = process.env.CONTENEUR_STOCKAGE || "supabase_storage_gestion-test";
const PSQL = `${process.env.PG_BIN || "/opt/homebrew/opt/postgresql@17/bin"}/psql`;
const docker = (...a) => { const r = spawnSync("docker", a, { encoding: "utf8" }); if (r.status) throw new Error(`docker ${a[0]} : ${r.stderr.slice(0, 300)}`); return r.stdout.trim(); };
const sql = (texte, base = BASE, user = "postgres") => {
  const r = spawnSync(PSQL, ["-X", "-q", "-A", "-t", "-h", "127.0.0.1", "-p", process.env.PG_PORT || "54322", "-U", user, "-d", base, "-v", "ON_ERROR_STOP=1", "-f", "-"], { input: texte, encoding: "utf8", env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD || "postgres" } });
  if (r.status) throw new Error(r.stderr.slice(0, 400));
  return r.stdout.trim();
};
let echecs = 0;
const ok = (c, m) => { if (!c) echecs++; console.log(c ? "  ok:" : "  ECHEC:", m); };

const env = Object.fromEntries(JSON.parse(docker("inspect", SOURCE, "--format", "{{json .Config.Env}}")).map((x) => [x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)]));
const reseau = Object.keys(JSON.parse(docker("inspect", SOURCE, "--format", "{{json .NetworkSettings.Networks}}")))[0];
const b64 = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
const cle = (charge) => { const t = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ iss: "supabase-demo", exp: Math.floor(Date.now() / 1000) + 3600, ...charge })}`; return `${t}.${crypto.createHmac("sha256", env.AUTH_JWT_SECRET).update(t).digest("base64url")}`; };
const [O, E, U, EMP, C, C2, D, D2, ROLE] = Array.from({ length: 9 }, () => crypto.randomUUID());
const marque = O.slice(0, 8);
const admin = cle({ role: "authenticated", sub: U }), employe = cle({ role: "authenticated", sub: EMP }), service = cle({ role: "service_role" });
const api = (chemin, jeton, o = {}) => fetch(`http://127.0.0.1:${PORT}${chemin}`, { ...o, headers: { authorization: `Bearer ${jeton}`, ...(o.body && !o.headers ? { "content-type": "application/json" } : {}), ...o.headers } });
// Comme PostgREST : le rôle, puis l'identité dans request.jwt.claims.
const QUI = (u) => `set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${u}","role":"authenticated"}', true) \\g /dev/null\n`;

let demarre = false;
try {
  // Le service de stockage tient la liste de ses propres migrations : la structure vient d'être copiée sans données, la liste doit suivre.
  const deja = sql("select coalesce(json_agg(m), '[]') from storage.migrations m", "postgres", "supabase_admin");
  sql(`insert into storage.migrations select * from json_populate_recordset(null::storage.migrations, $m$${deja}$m$::json) on conflict do nothing`, BASE, "supabase_admin");
  // Les deux adresses de base pointent vers la base jetable.
  const versRecette = (url) => url.replace(/\/[^/]+$/, `/${BASE}`);
  const reglages = { ...env, DATABASE_URL: versRecette(env.DATABASE_URL), VECTOR_DATABASE_URL: versRecette(env.VECTOR_DATABASE_URL || env.DATABASE_URL), VECTOR_ENABLED: "false", VECTOR_STORE_MIGRATIONS_ENABLED: "false", S3_PROTOCOL_ENABLED: "false" };
  const passes = Object.entries(reglages).filter(([k]) => k !== "PATH");
  docker("run", "-d", "--name", NOM, "--network", reseau, "-p", `127.0.0.1:${PORT}:5000`, ...passes.flatMap(([k, v]) => ["-e", `${k}=${v}`]), docker("inspect", SOURCE, "--format", "{{.Config.Image}}"));
  demarre = true;
  for (let i = 0; ; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch { /* pas encore prêt */ }
    if (i > 60) throw new Error(`stockage injoignable : ${docker("logs", "--tail", "5", NOM)}`);
    await new Promise((r) => setTimeout(r, 1000));
  }

  sql(`set session_replication_role = replica;
    insert into organisations (id, nom, langue, fuseau) values ('${O}', 'Agence Essai', 'fr', 'Europe/Zurich');
    insert into entites (id, slug, nom, organisation_id) values ('${E}', 'secret', 'Entreprise Essai', '${O}');
    insert into auth.users (id, email) values ('${U}', 'admin-${marque}@agence.test'), ('${EMP}', 'employe-${marque}@agence.test');
    insert into profils (user_id, email, super_admin, actif, organisation_id) values ('${U}', 'admin-${marque}@agence.test', true, true, '${O}'), ('${EMP}', 'employe-${marque}@agence.test', false, true, '${O}');
    insert into roles (id, entite_id, nom, portee, permissions) values ('${ROLE}', '${E}', 'Employé', 'toute', array['clients.lire','dossiers.lire','dossiers.ecrire']);
    insert into membres (user_id, entite_id, role_id) values ('${EMP}', '${E}', '${ROLE}');
    insert into clients (id, entite_id, prenom, nom) values ('${C}', '${E}', 'Zélie', 'Quartefeuille'), ('${C2}', '${E}', 'Odette', 'Marchandisse');
    insert into dossiers (id, entite_id, ref, client_id, date_retour) values ('${D}', '${E}', 'A1', '${C}', '2026-03-01'), ('${D2}', '${E}', 'A2', '${C2}', '2026-03-01');`);
  const fichier = `${E}/${D}/passeport.txt`, autre = `${E}/${D2}/passeport.txt`;
  for (const [f, d] of [[fichier, D], [autre, D2]]) {
    const r = await api(`/object/pieces/${f}`, admin, { method: "POST", headers: { "content-type": "text/plain" }, body: "secret" });
    ok(r.ok, `dépôt d'une pièce par l'administration (${r.status}${r.ok ? "" : " " + (await r.text()).slice(0, 200)})`);
    sql(`insert into pieces_jointes (entite_id, dossier_id, nom, chemin) values ('${E}', '${d}', 'passeport.txt', '${f}')`);
  }
  // Ce que le rejeu d'une sauvegarde trouve au stockage sans ligne dans la base : le dossier et la conversation d'un client arrivé après elle.
  const inconnus = [["pieces", `${E}/${crypto.randomUUID()}/passeport.txt`], ["whatsapp", `${O}/${crypto.randomUUID()}/photo.txt`]];
  for (const [seau, f] of inconnus) ok((await api(`/object/${seau}/${f}`, service, { method: "POST", headers: { "content-type": "text/plain" }, body: "a un autre" })).ok, `témoin : un fichier sans ligne dans la base est au stockage (${seau})`);
  const lire = async (f, j) => (await api(`/object/authenticated/pieces/${f}`, j)).status;
  const signer = async (f, j) => { const r = await api(`/object/sign/pieces/${f}`, j, { method: "POST", body: JSON.stringify({ expiresIn: 60 }) }); return r.ok ? (await r.json()).signedURL : null; };
  const lister = async (j) => { const r = await (await api("/object/list/pieces", j, { method: "POST", body: JSON.stringify({ prefix: `${E}/${D}`, limit: 10 }) })).json(); return Array.isArray(r) ? r.length : -1; };
  ok((await lire(fichier, admin)) === 200 && (await lire(fichier, employe)) === 200 && (await lister(admin)) === 1, "témoin : avant l'effacement, le fichier se lit et se liste");
  const ancien = await signer(fichier, admin);
  ok(!!ancien && (await fetch(`http://127.0.0.1:${PORT}${ancien}`)).status === 200, "témoin : un lien signé s'ouvre");

  const jeton = sql(`begin; ${QUI(U)} select effacer_personne(array['${C}']::uuid[]) ->> 'jeton'; rollback;`);
  ok((await lire(fichier, admin)) === 200, "l'aperçu ne ferme rien");
  ok(sql(`begin; ${QUI(U)} select effacer_personne(array['${C}']::uuid[], '{}', '{}', false, '${jeton}') ? 'recu'; commit;`) === "t", "la personne est effacée, son fichier est encore sur le disque");
  for (const [nom, j] of [["l'administration", admin], ["un employé", employe]]) ok((await lire(fichier, j)) >= 400 && !(await signer(fichier, j)) && (await lister(j)) === 0, `${nom} ne peut plus le lire, le signer ni le lister`);
  ok((await lire(fichier, service)) === 200, "témoin : il est toujours là (la clé de service, au-dessus des politiques, le lit)");
  console.log(`  à savoir : un lien signé créé avant l'effacement répond ${(await fetch(`http://127.0.0.1:${PORT}${ancien}`)).status} tant que le fichier existe et que le lien n'a pas expiré (300 secondes dans l'outil)`);

  const retirer = async (f, j) => { const r = await api("/object/pieces", j, { method: "DELETE", body: JSON.stringify({ prefixes: [f] }) }); return r.ok ? (await r.json()).length : -r.status; };
  ok((await retirer(fichier, employe)) <= 0 && (await lire(fichier, service)) === 200, "un employé n'efface pas un fichier de la file");
  const liste = sql(`begin; ${QUI(U)} select fichiers_a_vider()::text; commit;`);
  ok(JSON.parse(liste).length === 1 && JSON.parse(liste)[0].chemin === fichier, "la file donne ce fichier à l'administration");
  ok((await retirer(fichier, admin)) === 1, "l'administration l'efface par l'API du stockage, comme l'écran");
  ok(JSON.parse(sql(`begin; ${QUI(U)} select fichiers_vides($l$${liste}$l$::jsonb)::text; commit;`)).restent === 0, "la base constate qu'il n'y est plus, la file est vide");
  ok((await lire(fichier, service)) >= 400 && (await fetch(`http://127.0.0.1:${PORT}${ancien}`)).status >= 400, "plus personne ne le lit, l'ancien lien compris");
  ok((await lire(autre, employe)) === 200, "le fichier de l'autre cliente se lit comme avant");
  // Le rejeu : sa liste à blanc, fichier par fichier, est ce que l'API efface ensuite.
  const jamais = `${E}/${D}/revenu.txt`;
  ok((await api(`/object/pieces/${jamais}`, service, { method: "POST", headers: { "content-type": "text/plain" }, body: "secret" })).ok, "témoin : la sauvegarde restaurée fait revenir un fichier de la personne");
  sql(`set session_replication_role = replica; insert into clients (id, entite_id, prenom, nom, created_at) values ('${C}', '${E}', 'Zélie', 'Quartefeuille', now() - interval '1 day') on conflict do nothing; insert into dossiers (id, entite_id, ref, client_id, date_retour, created_at) values ('${D}', '${E}', 'A1', '${C}', '2026-03-01', now() - interval '1 day') on conflict do nothing;`);
  const blanc = JSON.parse(sql("select rejouer_effacements()::text")), annonces = blanc.liste.flatMap((x) => x.fichiers);
  sql(`select rejouer_effacements('[]', false, '${blanc.jeton}') is not null`);
  const aVider = JSON.parse(sql(`begin; ${QUI(U)} select fichiers_a_vider()::text; commit;`));
  ok(annonces.join() === `pieces/${jamais}` && aVider.map((x) => `${x.seau}/${x.chemin}`).join() === annonces.join(), `rejeu : la file est la liste à blanc, un seul fichier (${annonces.length} annoncé, ${aVider.length} en file)`);
  ok((await retirer(jamais, admin)) === 1, "rejeu : l'API l'efface");
  for (const [seau, f] of inconnus) ok((await api(`/object/authenticated/${seau}/${f}`, service)).status === 200, `rejeu : le fichier d'un client arrivé après la sauvegarde est toujours là (${seau})`);
} finally {
  if (demarre) { docker("stop", NOM); console.log(`conteneur ${NOM} arrêté, laissé sur la machine`); }
}
console.log(echecs ? `\n${echecs} ÉCHEC(S)` : "\nTOUT EST BON");
process.exit(echecs ? 1 : 0);
