// Migration 255, la propriété plutôt que les cas (relecture R465-01, 03, 04, 06 : quatre défauts de la même forme, demandé par l'orchestration
// le 03.12.2026). Des centaines de services, chacun avec sa suite d'actions au hasard, sur les vraies fonctions :
//   AVANT la 255 : payer et annuler par nets_payer et nets_annuler_paiement de la 236, sorties validées, et le geste de l'écran d'alors (« Noter la
//   sortie en banque », « Oui, noter ce qui manque », « Non, en plus ») qui écrit un versement « @banque » sans lien ;
//   APRÈS : les mêmes, plus valider, répondre Oui ou Non, rouvrir, reporter sur un autre service, changer le net prévu, et deux retours de la
//   255 suivis de son rejeu, avec des gestes faits entre les deux.
// Ce qui doit tenir après CHAQUE action :
//   1. les versements d'une sortie ne dépassent jamais son montant ; une sortie qui n'est plus validée n'en a aucun ;
//   2. rouvrir retire exactement ce que la sortie avait noté : rien de ce qui est noté à la main ne bouge, et le net payé redevient celui que
//      donnent les réponses restantes ;
//   3. le net payé est celui que donnent les réponses, plafond compris : entre min(total, prévu) et total ;
//   4. jouer la 255 (ou la rejouer) ne change aucun net payé, sauf une sortie que rien n'avait notée et une sortie rouverte pendant le retour ;
//      redonner ensuite la même réponse n'ajoute rien ;
//   5. l'écran (calculerNets, ligneAPayer) calcule la même chose que la base, et ce qu'il propose de payer, la base l'accepte.
// Données inventées. GRAINE=<n> rejoue une suite, SERVICES=<n> en joue plus.
//   GESTION_SQL=<repo>/docs/gestion/ GESTION_SRC=file://<repo>/src/gestion/js/ node verif-nets-suite-banque.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, HARNAIS_SUPABASE, AVEC_LISTES, SANS_LISTES } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
const SRC = process.env.GESTION_SRC || new URL("../../src/gestion/js/", import.meta.url).href;
const { calculerNets } = await import(`${SRC}sortie-banque-calc.mjs`);
const { ligneAPayer, netAvecBanque, sortisParNet, attentesParNet, payable, noterSortie, reponsesSortie } = await import(`${SRC}paiements-partenaire-calc.mjs`);
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const GRAINE = Number(process.env.GRAINE || 465);
const NB = Number(process.env.SERVICES || 90);
// Hasard rejouable (mulberry32).
let g = GRAINE;
const hasard = () => { g = (g + 0x6d2b79f5) | 0; let t = Math.imul(g ^ (g >>> 15), 1 | g); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const tire = (l) => l[Math.floor(hasard() * l.length)];
const c2 = (x) => Math.round(x * 100) / 100;

const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const NOTRE = "migration-255-nets-suivi-banque.sql";
const RETOUR = "retour-255-nets-suivi-banque.sql";
const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
// La 261 (réponses de la comptabilité) demande la 255 : elle se joue après elle.
// La 263 (cartes d'argent de l'Assistant) demande la 255 et la 261.
// La 270 et la 271 (carte d'annulation de l'Assistant, défaire) demandent la 263.
const APRES = ["migration-261-comptabilite-reponses.sql", "migration-263-cartes-argent.sql"];
APRES.push("migration-270-annulation-groupee.sql", "migration-271-defaire-cartes.sql");
// Les 300 à 302 (cartes de correction de l'Assistant) demandent la 263 : elles la suivent aussi.
APRES.push("migration-300-cartes-corrections.sql", "migration-301-correction.sql", "migration-302-fusion-carte.sql");
// Les 320 et 321 demandent toutes les précédentes : elles passent en dernier.
APRES.push(...AVEC_LISTES);
for (const f of migrationsDuDepot().filter((x) => x !== NOTRE && !APRES.includes(x))) await db.exec(lire(f));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const un = async (sql, p) => (await q(sql, p))[0];
const Z = (await un("select organisation_editrice() id")).id;
const ENT = (await un("select id from entites where organisation_id = $1 and slug = 'secret'", [Z])).id;
const U = (await un("insert into auth.users (email) values ('suite@essai.local') returning id")).id;
await q("update profils set organisation_id = $2, super_admin = false, actif = true where user_id = $1", [U, Z]);
const ROLE = (await un("insert into roles (entite_id, nom, portee, permissions) values ($1, 'Suite', 'toute', $2) returning id", [ENT, ["dossiers.lire", "dossiers.ecrire", "partenaires.lire", "partenaires.nets"]])).id;
await q("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3)", [U, ENT, ROLE]);
const PART = (await un("insert into partenaires (entite_id, nom) values ($1, 'Bateau Suite') returning id", [ENT])).id;
const CLI = (await un("insert into clients (entite_id, nom) values ($1, 'Client Suite') returning id", [ENT])).id;
const DOS = (await un("insert into dossiers (entite_id, ref, client_id) values ($1, 'SUITE-255', $2) returning id", [ENT, CLI])).id;
const CPT = (await un("insert into banque_comptes (organisation_id, entite_id, numero, devise) values ($1, $2, '1234567890', 'THB') returning id", [Z, ENT])).id;
let rang = 1000;
let IMP = null;
const importer = async () => { IMP = (await un("insert into banque_imports (organisation_id, entite_id, compte_id, periode, source, empreinte, solde_debut, solde_fin) values ($1, $2, $3, '2026-11', 'pdf', md5($4) || md5($4), 0, 0) returning id", [Z, ENT, CPT, String(Math.random())])).id; rang = 0; };
// En session : la personne, avec ses droits. Rend null quand la base refuse (le refus est noté).
let dernierRefus = null;
async function personne(sql, p) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${U}', false);`);
  try { dernierRefus = null; return await q(sql, p); } catch (e) { dernierRefus = e.message; return null; } finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}

// ---- Le modèle : ce que les gestes ont dit, indépendamment de la base ------------------------------------------------------------------------
// services : { resa, net, sorties: Map(id → { montant, jour, valide, mouvement }), journal: [] }
const services = [];
const fautes = [];
const faute = (s, quoi) => { if (fautes.length < 400) fautes.push(`service ${s.n} : ${quoi} | ${s.journal.slice(-9).join(" ; ")}`); };
const ligne = (s) => un("select id, reservation_id, net_prevu::float8 net_prevu, net_paye::float8 net_paye, paye_le::text, paye_moyen, paye_note, paye_lot, paye_versements, (to_jsonb(n) -> 'paye_liens') paye_liens from reservations_nets n where id = $1", [s.net]);
const vers = (n) => (Array.isArray(n.paye_versements) ? n.paye_versements : n.net_paye ? [{ date: n.paye_le, montant: n.net_paye, moyen: n.paye_moyen, lot: n.paye_lot }] : []);
const liensDe = (n) => n.paye_liens || [];
const total = (t) => c2(t.reduce((a, x) => a + Number(x.montant), 0));
// Ce que donnent les réponses, sans plafond : noté à la main, plus les sorties « en plus », plus ce qui dépasse le noté pour « le même argent ».
function donnent(n) {
  const r = calculerNets(vers(n), liensDe(n), 1e9);
  return r.total;
}
const aLaMain = (n) => { const ids = new Set(liensDe(n).map((l) => l.rapprochement)); return vers(n).filter((v) => !(v.moyen === "@banque" && ids.has(v.lot))); };

async function regarder(s, quoi) {
  const n = await ligne(s);
  const v = vers(n);
  if (c2(n.net_paye || 0) !== total(v)) faute(s, `${quoi} : net payé ${n.net_paye}, versements ${total(v)}`);
  const ids = new Set(liensDe(n).map((l) => l.rapprochement));
  if (ids.size !== liensDe(n).length) faute(s, `${quoi} : une sortie reliée deux fois`);
  for (const [id, x] of s.sorties) {
    const ecrit = total(v.filter((y) => y.lot === id));
    if (ecrit > x.montant) faute(s, `${quoi} : ${ecrit} notés pour une sortie de ${x.montant}`);
    if (!x.valide && (ecrit || ids.has(id))) faute(s, `${quoi} : une sortie rouverte garde ${ecrit}`);
  }
  for (const l of liensDe(n)) if (!s.sorties.get(l.rapprochement)?.valide) faute(s, `${quoi} : lien vers une sortie qui n'est pas validée`);
  // L'écran calcule la même chose.
  const c = calculerNets(v, liensDe(n), n.net_prevu);
  if (c.total !== c2(n.net_paye || 0)) faute(s, `${quoi} : écran ${c.total}, base ${n.net_paye}`);
  const plein = donnent(n);
  if (c2(n.net_paye || 0) > plein) faute(s, `${quoi} : ${n.net_paye} payés, les réponses donnent ${plein}`);
  if (n.net_prevu !== null && c2(n.net_paye || 0) < Math.min(plein, n.net_prevu)) faute(s, `${quoi} : ${n.net_paye} payés, les réponses donnent ${plein} pour un prévu de ${n.net_prevu}`);
  return n;
}
// Ce que l'écran affiche pour ce service, avec ce que la base rend.
async function ecran(s, avec255) {
  const n = await ligne(s);
  const sortis = sortisParNet(await q("select cible_id net_id, sum(x.montant)::float8 montant, max(m.date)::text dernier from banque_rapprochements x join banque_mouvements m on m.id = x.mouvement_id where cible = 'net' and x.statut = 'valide' and cible_id = $1 group by 1", [s.net]));
  const att = avec255 ? attentesParNet((await q("select $1::uuid net_id, rapprochement, montant::float8, date_sortie::text from nets_sorties_libres($1)", [s.net])).map((x) => ({ ...x, montant: Number(x.montant) }))) : null;
  return ligneAPayer({ id: s.resa, partenaire_id: PART, statut: "confirme" }, netAvecBanque(n, sortis, att));
}

// ---- Les gestes --------------------------------------------------------------------------------------------------------------------------------------
// Un service sur trois est en montants à centimes (les mêmes, divisés par 1,2) : 250 devient 208.33, 1 000 devient 833.33 (R465-C02).
const sous = (s, x) => (s.n % 3 || x === null ? x : c2(x / 1.2));
const MONTANTS = [20, 50, 100, 200, 250, 300, 350, 400, 420, 500, 700];
async function payer(s, avec255) {
  const n = await ligne(s);
  const m = sous(s, tire(MONTANTS));
  const r = await personne("select * from nets_payer($1::jsonb, gen_random_uuid(), current_date - $2::int, $3, null)", [JSON.stringify([{ reservation_id: s.resa, vu: n.net_paye || 0, montant: m }]), Math.floor(hasard() * 12) + 1, tire(["especes", "virement", "banque"])]);
  s.journal.push(`payer ${m}${r ? "" : " refusé"}`);
  return r;
}
async function annuler(s) {
  const n = await ligne(s);
  const libres = aLaMain(n);
  if (!libres.length) return;
  const v = tire(libres);
  const r = await personne("select * from nets_annuler_paiement($1::jsonb)", [JSON.stringify([{ reservation_id: s.resa, vu: n.net_paye || 0, lots: [v.lot || null] }])]);
  s.journal.push(`annuler ${v.montant}${r ? "" : " refusé"}`);
}
async function sortie(s, montant = sous(s, tire(MONTANTS)), mouvement = null) {
  if (rang >= 1800 || !IMP) await importer();
  const jours = Math.floor(hasard() * 12) + 1;
  const m = mouvement || (await un("insert into banque_mouvements (import_id, compte_id, organisation_id, entite_id, rang, date, montant, solde, empreinte) values ($1, $2, $3, $4, $5, current_date - $6::int, $7, 0, $8) returning id", [IMP, CPT, Z, ENT, ++rang, jours, -montant, `suite-${Math.random()}`])).id;
  const x = (await un("insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut) values ($1, $2, $3, gen_random_uuid(), 'net', $4, $5, 'personne', 'propose') returning id", [Z, ENT, m, s.net, montant])).id;
  await q("update banque_rapprochements set statut = 'valide', decide_le = now() where id = $1", [x]);
  s.sorties.set(x, { montant, valide: true, mouvement: m });
  s.journal.push(`sortie ${montant}`);
  return x;
}
async function rouvrir(s, id) {
  const avant = await ligne(s);
  await q("update banque_rapprochements set statut = 'refuse' where id = $1", [id]);
  const x = s.sorties.get(id);
  x.valide = false;
  s.journal.push(`rouvrir ${x.montant}`);
  const apres = await ligne(s);
  if (JSON.stringify(aLaMain(avant)) !== JSON.stringify(vers(apres).filter((v) => !(v.moyen === "@banque" && new Set(liensDe(apres).map((l) => l.rapprochement)).has(v.lot))))) faute(s, "rouvrir a touché ce qui est noté à la main");
}
async function repondre(s, meme, id = null) {
  const n = await ligne(s);
  const r = await personne("select * from nets_trancher_sorties($1, $2, $3, $4)", [s.resa, n.net_paye || 0, meme, id]);
  s.journal.push(`${meme ? "oui" : "non"}${id ? " (une)" : ""}${r ? "" : " refusé"}`);
  return r;
}
async function prevoir(s) {
  const p = sous(s, tire([null, 300, 500, 600, 700, 1000, 1400]));
  await personne("update reservations_nets set net_prevu = $2 where id = $1", [s.net, p]);
  s.journal.push(`prévu ${p}`);
}
// L'écran d'avant la 255 : noter une sortie par nets_payer, moyen « @banque », sans lien.
async function gesteLotA(s) {
  const l = await ecran(s, false);
  const r = reponsesSortie(l);
  let montant = 0;
  let quoi = "";
  if (r) { const x = tire(["oui", "non"]); if (r[x].geste !== "noter") return; montant = r[x].montant; quoi = x; } else { montant = l.aNoter; quoi = "noter"; }
  if (!(montant > 0)) return;
  const e = noterSortie(l, "00000000-0000-4000-8000-000000000000", new Date().toISOString().slice(0, 10), montant);
  const ok = await personne("select * from nets_payer($1::jsonb, gen_random_uuid(), $2, $3, null)", [JSON.stringify(e.lignes), e.date, e.moyen]);
  s.journal.push(`lot A ${quoi} ${montant}${ok ? "" : " refusé"}`);
  if (ok) for (const x of s.sorties.values()) if (x.valide) x.geste = quoi;
}

// ---- Avant la 255 ---------------------------------------------------------------------------------------------------------------------------------------
await importer();
for (let i = 0; i < NB; i++) {
  const resa = (await un("insert into reservations (entite_id, dossier_id, partenaire_id, libelle, date_service, statut, montant_vente) values ($1, $2, $3, $4, current_date - 5, 'confirme', 5000) returning id", [ENT, DOS, PART, `Suite ${i}`])).id;
  await q("insert into reservations_nets (entite_id, reservation_id, net_prevu) values ($1, $2, $3) on conflict (reservation_id) do update set net_prevu = excluded.net_prevu", [ENT, resa, sous({ n: i }, tire([null, 600, 700, 1000, 1000, 1400]))]);
  const net = (await un("select id from reservations_nets where reservation_id = $1", [resa])).id;
  services.push({ n: i, resa, net, sorties: new Map(), journal: [] });
  const s = services[i];
  // Un ancien net payé : un cumul et une date, sans versement.
  if (hasard() < 0.15) { await q("update reservations_nets set net_paye = $2, paye_le = current_date - 20 where id = $1", [net, sous({ n: i }, tire([250, 400, 600]))]); s.journal.push("ancien net payé"); }
  // Le parcours d'alors : payé en partie (ou pas), sortie vue en banque, notée d'un geste. Puis n'importe quoi.
  if (hasard() < 0.6) { if (hasard() < 0.6) await payer(s); await sortie(s); if (hasard() < 0.2) await sortie(s); await gesteLotA(s); }
  for (let k = 0; k < Math.floor(hasard() * 5); k++) await tire([() => payer(s), () => sortie(s), () => sortie(s), () => gesteLotA(s), () => gesteLotA(s), () => annuler(s), () => prevoir(s)])();
}
const orphelins = (await un("select count(*)::int n from reservations_nets n, jsonb_array_elements(n.paye_versements) v where jsonb_typeof(n.paye_versements) = 'array' and v ->> 'moyen' = '@banque'")).n;
ok(orphelins > NB / 8, `avant la 255 : ${NB} services, ${orphelins} versements notés d'un geste par l'écran d'alors, sans lien`);

// Jouer ou rejouer la 255 : voir la propriété 4. `rouvertes` : les sorties rouvertes pendant le retour, avec ce qu'elles avaient noté.
async function jouer255(quand, rouvertes = new Map()) {
  const avant = new Map();
  for (const s of services) avant.set(s.n, await ligne(s));
  await db.exec(lire(NOTRE));
  for (const f of APRES) await db.exec(lire(f));
  for (const s of services) {
    const n = await regarder(s, quand);
    const a = avant.get(s.n);
    const moins = rouvertes.get(s.n) || 0;
    // Une sortie que rien n'avait notée, sur un net où rien n'est à prouver : elle seule peut s'ajouter.
    const lotsAvant = vers(a).filter((v) => v.moyen === "@banque").length;
    const neufs = total(vers(n).filter((v) => v.moyen === "@banque" && s.sorties.has(v.lot) && liensDe(n).some((l) => l.rapprochement === v.lot && l.mode === "ajoute")));
    const attendu = c2((a.net_paye || 0) - moins);
    const ecart = c2((n.net_paye || 0) - attendu);
    if (ecart < 0 || ecart > neufs) faute(s, `${quand} : net payé ${a.net_paye} devenu ${n.net_paye} (rouvert entre-temps : ${moins}, lotsAvant ${lotsAvant})`);
    // Ce qui attend encore et que la personne avait déjà noté : « Oui, c'est le même argent » ne doit rien ajouter au-delà de la sortie.
    if (ecart > 0 && a.net_paye && vers(a).some((v) => v.moyen !== "@banque") && !liensDe(n).some((l) => l.mode === "relie")) faute(s, `${quand} : ${ecart} ajoutés à un net noté à la main`);
    s.apres255 = { paye: n.net_paye || 0 };
  }
}
await jouer255("255 jouée");
const relies = (await un("select count(*) filter (where v ->> 'moyen' = '@banque')::int total, count(*) filter (where v ->> 'moyen' = '@banque' and exists (select 1 from jsonb_array_elements(n.paye_liens) l where l ->> 'rapprochement' = v ->> 'lot'))::int relies from reservations_nets n, jsonb_array_elements(n.paye_versements) v where jsonb_typeof(n.paye_versements) = 'array'")).relies;
ok(!fautes.length, `255 jouée sur ces données : aucun net payé ne bouge sans raison, ${relies} versements « @banque » rattachés à leur sortie`);

// Une sortie déjà notée et dont la question revient : la même réponse ne compte pas deux fois (le premier cas du rapport : 440 pour 420).
let reposees = 0;
for (const s of services) {
  if (![...s.sorties.values()].some((x) => x.valide && x.geste === "oui")) continue;
  const att = await q("select rapprochement from nets_sorties_libres($1)", [s.net]);
  if (!att.length) continue;
  const a = await ligne(s);
  const plafond = Math.max(a.net_paye || 0, c2([...s.sorties.values()].filter((x) => x.valide).reduce((t, x) => t + x.montant, 0)));
  if (!(await repondre(s, true))) continue;
  reposees++;
  const n = await regarder(s, "oui redonné");
  if ((n.net_paye || 0) > plafond) faute(s, `« oui » redonné : ${a.net_paye} devenu ${n.net_paye}, ${plafond} sortis ou notés`);
}
ok(!fautes.length, `la question revient sur ${reposees} services (appariement pas sûr) : « oui » n'y compte rien deux fois`);

// ---- Après la 255 -----------------------------------------------------------------------------------------------------------------------------------------
let gestes = 0;
let annulees = 0;
let coupees = 0;
async function unGeste(s) {
  gestes++;
  const valides = [...s.sorties].filter(([, x]) => x.valide);
  const choix = hasard();
  if (choix < 0.2) await payer(s);
  else if (choix < 0.27) await annuler(s);
  else if (choix < 0.45) await sortie(s);
  else if (choix < 0.7) {
    const att = await q("select rapprochement from nets_sorties_libres($1)", [s.net]);
    if (!att.length) return;
    await repondre(s, hasard() < 0.6, hasard() < 0.7 ? tire(att).rapprochement : null);
  } else if (choix < 0.83 && valides.length) await rouvrir(s, tire(valides)[0]);
  else if (choix < 0.9 && valides.length) {
    // Rouverte, puis portée sur un autre service : le mouvement ne compte que là.
    const [id, x] = tire(valides);
    await rouvrir(s, id);
    const autre = tire(services.filter((y) => y !== s));
    await sortie(autre, x.montant, x.mouvement);
    await regarder(autre, "sortie reportée ici");
  } else if (choix < 0.94) {
    // Valider, répondre, rouvrir aussitôt : l'état d'avant, au centime et au versement près.
    const a = await ligne(s);
    const id = await sortie(s);
    const att = (await q("select rapprochement from nets_sorties_libres($1) where rapprochement = $2", [s.net, id])).length;
    if (att) await repondre(s, hasard() < 0.6, id);
    await regarder(s, "validée puis répondue");
    await rouvrir(s, id);
    const b = await ligne(s);
    annulees++;
    const cle = (n) => JSON.stringify([n.net_paye || 0, vers(n).map((v) => [v.date, Number(v.montant), v.moyen || null]), liensDe(n).map((l) => l.rapprochement)]);
    if (cle(a) !== cle(b)) faute(s, `valider, répondre puis rouvrir ne rend pas l'état d'avant : ${cle(a)} devenu ${cle(b)}`);
  } else if (choix < 0.975) {
    // Une sortie que le net prévu coupe, « Oui », puis le net prévu remonte : la part tue reparaît (R465-04), le reste proposé la compte.
    const a = await ligne(s);
    if (!a.net_paye || a.net_paye > 1200) return;
    await personne("update reservations_nets set net_prevu = $2 where id = $1", [s.net, c2(a.net_paye + 50)]);
    const id = await sortie(s, 700);
    const att = (await q("select rapprochement from nets_sorties_libres($1) where rapprochement = $2", [s.net, id])).length;
    if (att) await repondre(s, true, id);
    await regarder(s, "sortie coupée par le net prévu");
    await personne("update reservations_nets set net_prevu = $2 where id = $1", [s.net, c2(a.net_paye + 1000)]);
    s.journal.push("prévu relevé");
    coupees += att;
  } else await prevoir(s);
  const n = await regarder(s, "après le geste");
  // Ce que l'écran propose, la base l'accepte ; ce qu'il ne propose pas, il a une raison.
  if (hasard() < 0.25) {
    const l = await ecran(s, true);
    if (l.perime || l.relire) faute(s, `l'écran croit la ligne périmée alors qu'elle est fraîche (payé ${n.net_paye}, prévu ${n.net_prevu})`);
    if (payable(l)) {
      const r = await personne("select * from nets_payer($1::jsonb, gen_random_uuid(), current_date - 1)", [JSON.stringify([{ reservation_id: s.resa, vu: l.paye, montant: l.reste }])]);
      s.journal.push(`payer le reste ${l.reste}`);
      if (!r) { if (!/50 versements/.test(dernierRefus)) faute(s, `l'écran propose ${l.reste}, la base refuse : ${dernierRefus}`); }
      else if (c2((await regarder(s, "reste payé")).net_paye) !== n.net_prevu) faute(s, `le reste payé ne solde pas : ${(await ligne(s)).net_paye} pour ${n.net_prevu}`);
    } else if (l.question) {
      const rep = reponsesSortie(l);
      const a = await ligne(s);
      const oui = hasard() < 0.5;
      const r = await repondre(s, oui, l.sortieRapprochement);
      const apres = c2(((await ligne(s)).net_paye || 0) - (a.net_paye || 0));
      if (oui && !r) faute(s, `l'écran offre « oui », la base refuse : ${dernierRefus}`);
      if (oui && r && apres !== (rep.oui.geste === "noter" ? rep.oui.montant : 0)) faute(s, `« oui » annonçait ${JSON.stringify(rep.oui)}, la base a écrit ${apres}`);
      if (!oui && !!r !== (rep.non.geste === "noter")) faute(s, `« non » : l'écran ${rep.non.geste}, la base ${r ? "accepte" : dernierRefus}`);
      if (!oui && r && apres !== rep.non.montant) faute(s, `« non » annonçait ${rep.non.montant}, la base a écrit ${apres}`);
      await regarder(s, "réponse donnée par l'écran");
    }
  }
}
async function tournee(tours) { for (let t = 0; t < tours; t++) for (const s of services) await unGeste(s); }
await tournee(6);
ok(!fautes.length, `${gestes} gestes au hasard après la 255 : versements d'une sortie jamais au-delà de son montant, rouvrir retire ce qu'elle avait noté, écran et base d'accord`);

for (const passage of [1, 2]) {
  const avant = new Map();
  for (const s of services) avant.set(s.n, await ligne(s));
  // Les 320 et 321 s'enlèvent d'abord (ordre inverse des numéros) ; jouer255 les repose après les autres.
  for (const f of SANS_LISTES) await db.exec(lire(f));
  await db.exec(lire(RETOUR));
  for (const s of services) if (c2((await ligne(s)).net_paye || 0) !== c2(avant.get(s.n).net_paye || 0)) faute(s, "le retour a changé un net payé");
  // Pendant le retour : l'outil d'avant, nets_payer de la 236, et la Banque qui ne suit plus rien.
  const rouvertes = new Map();
  for (const s of services) {
    const h = hasard();
    const valides = [...s.sorties].filter(([, x]) => x.valide);
    if (h < 0.2) await payer(s);
    else if (h < 0.3) await sortie(s);
    else if (h < 0.5 && valides.length) {
      const [id, x] = tire(valides);
      const note = total(vers(await ligne(s)).filter((v) => v.lot === id));
      await q("update banque_rapprochements set statut = 'refuse' where id = $1", [id]);
      x.valide = false;
      s.journal.push(`rouvrir ${x.montant} pendant le retour`);
      rouvertes.set(s.n, note);
    } else if (h < 0.6) await gesteLotA(s);
    else if (h < 0.65) await prevoir(s);
  }
  await jouer255(`rejeu ${passage}`, rouvertes);
  ok(!fautes.length, `retour puis rejeu ${passage}, avec des gestes entre les deux : aucun net payé ne bouge, sauf les sorties rouvertes pendant le retour`);
  await tournee(3);
  ok(!fautes.length, `et les gestes suivants tiennent la propriété (${gestes} en tout, ${annulees} « valider, répondre, rouvrir » revenus à l'état d'avant, ${coupees} sorties coupées par le net prévu puis relevé)`);
}
if (fautes.length) { console.log(`\n${fautes.length} faute(s), graine ${GRAINE}. Les premières :`); for (const f of fautes.slice(0, Number(process.env.MONTRE || 12))) console.log("   ", f.slice(0, 700)); }
console.log(echecs ? `\n${echecs} échec(s).` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
