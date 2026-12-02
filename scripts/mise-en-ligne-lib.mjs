// Mise en ligne de Gestion : les règles et le déroulé, sans réseau ni terminal (tout est passé en paramètre, testé par
// tests/gestion-mise-en-ligne.test.js). La commande est scripts/mettre-en-ligne.mjs, la marche à suivre docs/gestion/mise-en-ligne.md.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export const FICHIER_SQL = /^(migration|retour)-(\d+)-[\w-]+\.sql$/;
export const empreinte = (contenu) => createHash("sha256").update(contenu).digest("hex");
const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const COMMIT = /^[0-9a-f]{40}$/;

// ---- Journaux (~/.gestion) ------------------------------------------------------------------------------------------------------------
// Deux fichiers par cible, une ligne par geste réussi. Le 02.12.2026 une ligne hors format a failli y entrer : ici toute ligne est vérifiée
// avant d'être écrite, et un journal déjà abîmé arrête la mise en ligne au lieu d'être lu de travers.
export const JOURNAUX = {
  deploiements: {
    // Format de scripts/deployer-gestion.sh, qui lit le même fichier.
    entete: ["date", "fonction", "commit", "qui"],
    erreur(c) {
      const note = /^\((essai-gestion-test|sans-essai)\)$/.test(c[1] || "");
      if (c.length !== 4 && !(note && c.length === 5)) return `${c.length} colonnes au lieu de 4`;
      if (!DATE.test(c[0])) return `date « ${c[0]} »`;
      if (!note && !/^[a-z][a-z0-9-]*$/.test(c[1])) return `fonction « ${c[1]} »`;
      if (!COMMIT.test(c[2])) return `commit « ${c[2]} » (40 caractères attendus)`;
      if (!c[3]) return "personne vide";
      return null;
    },
  },
  migrations: {
    entete: ["date", "migration", "etat", "commit", "empreinte"],
    erreur(c) {
      if (c.length !== 5) return `${c.length} colonnes au lieu de 5`;
      if (!DATE.test(c[0])) return `date « ${c[0]} »`;
      if (!/^migration-\d+-[\w-]+\.sql$/.test(c[1])) return `migration « ${c[1]} »`;
      if (!["debut", "ok", "constatee", "annulee"].includes(c[2])) return `état « ${c[2]} »`;
      if (!COMMIT.test(c[3])) return `commit « ${c[3]} » (40 caractères attendus)`;
      if (!/^[0-9a-f]{64}$/.test(c[4])) return "empreinte";
      return null;
    },
  },
};

export function lireJournal(genre, chemin) {
  if (!fs.existsSync(chemin)) return [];
  const texte = fs.readFileSync(chemin, "utf8");
  if (!texte) return [];
  if (!texte.endsWith("\n")) throw new Error(`${chemin} : la dernière ligne n'est pas terminée (écriture interrompue ?). À corriger à la main avant de continuer`);
  const [tete, ...lignes] = texte.slice(0, -1).split("\n");
  if (tete !== JOURNAUX[genre].entete.join("\t")) throw new Error(`${chemin} : en-tête inattendu`);
  return lignes.map((l, i) => {
    const c = l.split("\t");
    const e = JOURNAUX[genre].erreur(c);
    if (e) throw new Error(`${chemin}, ligne ${i + 2} : ${e}. À corriger à la main avant de continuer`);
    return c;
  });
}

export function noter(genre, chemin, colonnes) {
  const c = colonnes.map(String);
  if (c.some((x) => /[\t\r\n]/.test(x))) throw new Error(`${chemin} : tabulation ou retour à la ligne dans une colonne`);
  const e = JOURNAUX[genre].erreur(c);
  if (e) throw new Error(`${chemin} : ligne refusée, ${e}`);
  lireJournal(genre, chemin);
  if (!fs.existsSync(chemin) || !fs.statSync(chemin).size) {
    fs.mkdirSync(path.dirname(chemin), { recursive: true });
    fs.writeFileSync(chemin, JOURNAUX[genre].entete.join("\t") + "\n");
  }
  fs.appendFileSync(chemin, c.join("\t") + "\n");
}

// ---- Migrations -----------------------------------------------------------------------------------------------------------------------
// « 218-229,232 » → Set
export function lireNumeros(texte) {
  const s = new Set();
  for (const x of String(texte || "").split(",").map((y) => y.trim()).filter(Boolean)) {
    const m = x.match(/^(\d+)(?:-(\d+))?$/);
    if (!m || Number(m[2] || m[1]) < Number(m[1]) || Number(m[2] || m[1]) - Number(m[1]) > 200) throw new Error(`numéros « ${x} » illisibles (exemple : 218-229,232)`);
    for (let n = Number(m[1]); n <= Number(m[2] || m[1]); n++) s.add(n);
  }
  return s;
}

// [218, 219, 220, 232] → « 218-220,232 »
export function ecrireNumeros(liste) {
  const blocs = [];
  for (const n of [...liste].sort((a, b) => a - b)) blocs.length && blocs.at(-1)[1] === n - 1 ? (blocs.at(-1)[1] = n) : blocs.push([n, n]);
  return blocs.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(",");
}

// Ce qui est joué et ce qui attend. `fichiers` : { nom: contenu } de docs/gestion au commit ; `gel` : migrations-appliquees.json au commit ;
// `journal` : lignes de migrations.tsv de la cible ; `production` : le gel ne dit que ce que la production a joué.
// Rend { erreurs, attente: [{ numero, nom, contenu }], dejaJouees: [...] }. Une seule erreur interdit tout.
export function planMigrations({ fichiers, gel, journal = [], production = true, trous = new Set(), enRetard = new Set(), dejaJouees = new Set() }) {
  const erreurs = [];
  const migrations = new Map();
  for (const nom of Object.keys(fichiers).sort()) {
    const m = FICHIER_SQL.exec(nom);
    if (!m) {
      if (/^(migration|retour)-/.test(nom)) erreurs.push(`${nom} : nom illisible, la migration ne serait jamais jouée`);
    } else if (m[1] === "migration") {
      const n = Number(m[2]);
      if (migrations.has(n)) erreurs.push(`migration ${n} : deux fichiers (${migrations.get(n).nom} et ${nom})`);
      else migrations.set(n, { numero: n, nom, contenu: fichiers[nom] });
    }
  }
  // Gelée ou notée au journal : le fichier ne bouge plus.
  for (const [nom, e] of Object.entries(gel.empreintes)) {
    if (!(nom in fichiers)) erreurs.push(`${nom} : gelée, mais absente de ce commit`);
    else if (empreinte(fichiers[nom]) !== e) erreurs.push(`${nom} : gelée puis modifiée. Une correction est une nouvelle migration`);
  }
  const jouees = new Set(production ? gel.numeros : []);
  const etats = new Map();
  for (const [, nom, etat, , e] of journal) etats.set(nom, { etat, e });
  for (const [nom, { etat, e }] of etats) {
    const n = Number(FICHIER_SQL.exec(nom)[2]);
    if (etat === "debut") erreurs.push(`${nom} : commencée sans résultat noté. Vérifiez la base, puis --constater ${n}=jouee ou --constater ${n}=absente`);
    else if (etat !== "annulee") {
      jouees.add(n);
      if (!(nom in fichiers)) erreurs.push(`${nom} : notée jouée, mais absente de ce commit`);
      else if (empreinte(fichiers[nom]) !== e) erreurs.push(`${nom} : jouée puis modifiée. Une correction est une nouvelle migration`);
    }
  }
  const derniere = Math.max(0, ...jouees);
  // Avant la 17, tout est dans schema.sql.
  const restantes = [...migrations.values()].filter((m) => !jouees.has(m.numero) && m.numero >= 17).sort((a, b) => a.numero - b.numero);
  const declarees = restantes.filter((m) => dejaJouees.has(m.numero));
  for (const n of dejaJouees) if (!declarees.some((m) => m.numero === n)) erreurs.push(`--deja-jouee ${n} : pas une migration en attente`);
  const attente = restantes.filter((m) => !dejaJouees.has(m.numero));
  const connues = new Set([...jouees, ...dejaJouees, ...enRetard]);
  const plancher = Math.max(derniere, ...declarees.map((m) => m.numero));
  for (const m of attente) {
    if (m.numero < plancher && !enRetard.has(m.numero)) erreurs.push(`migration ${m.numero} : en attente alors que la ${plancher} est déjà jouée. Vérifiez qu'elle ne défait rien, puis --en-retard ${m.numero}`);
    if (!fichiers[m.nom.replace(/^migration/, "retour")]) erreurs.push(`${m.nom} : pas de fichier de retour`);
    const nu = String(m.contenu).replace(/--[^\n]*/g, "").trim();
    const debuts = (nu.match(/^begin\s*;/gim) || []).length;
    const fins = (nu.match(/^commit\s*;/gim) || []).length;
    if (debuts !== 1 || fins !== 1 || !/^begin\s*;/i.test(nu) || nu.slice(nu.search(/^commit\s*;/im)).replace(/^commit\s*;/i, "").trim()) erreurs.push(`${m.nom} : pas une seule transaction « begin; … commit; ». Un échec la laisserait à moitié jouée`);
  }
  // Un numéro manquant est le plus souvent réservé par une autre session : le sauter doit être un choix dit.
  const derniereEnAttente = Math.max(plancher, ...attente.map((m) => m.numero));
  if (derniere) {
    const manquants = [];
    for (let n = derniere + 1; n < derniereEnAttente; n++) if (!migrations.has(n) && !connues.has(n) && !trous.has(n)) manquants.push(n);
    if (manquants.length) erreurs.push(`numéros absents de ce commit : ${ecrireNumeros(manquants)}. S'ils sont réservés à une PR qui viendra plus tard : --trous ${ecrireNumeros(manquants)}`);
  }
  // Jouées d'après le journal mais pas encore gelées : constat après un arrêt, ou gel perdu avec le worktree d'une mise en ligne précédente.
  const aGeler = production ? [...migrations.values()].filter((m) => jouees.has(m.numero) && !gel.numeros.includes(m.numero)) : [];
  return { erreurs, attente, dejaJouees: declarees, jouees, aGeler };
}

// Les objets qu'une migration crée pour la première fois (tables, colonnes, fonctions) : leur présence dit si elle est passée.
export function objetsCrees(sql) {
  const nu = String(sql).replace(/--[^\n]*/g, "");
  const o = new Set();
  for (const m of nu.matchAll(/^\s*create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?(\w+)/gim)) o.add(`table:${m[1]}`);
  for (const m of nu.matchAll(/^\s*create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?(\w+)\s*\(/gim)) o.add(`fonction:${m[1]}`);
  for (const a of nu.matchAll(/^\s*alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:public\.)?(\w+)([^;]*);/gim)) for (const c of a[2].matchAll(/\badd\s+column\s+(?:if\s+not\s+exists\s+)?(\w+)/gi)) o.add(`colonne:${a[1]}.${c[1]}`);
  return o;
}
export function objetsPropres(migration, fichiers) {
  const avant = new Set(objetsCrees(fichiers["schema.sql"] || ""));
  for (const [nom, contenu] of Object.entries(fichiers)) {
    const m = FICHIER_SQL.exec(nom);
    if (m && m[1] === "migration" && Number(m[2]) < migration.numero) for (const x of objetsCrees(contenu)) avant.add(x);
  }
  return [...objetsCrees(migration.contenu)].filter((x) => !avant.has(x)).sort();
}
// Lecture seule. Les noms viennent de \w+ : aucun guillemet possible.
export const requeteObjets = (objets) =>
  `select objet, case split_part(objet, ':', 1)
    when 'table' then to_regclass('public.' || split_part(objet, ':', 2)) is not null
    when 'fonction' then exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = split_part(objet, ':', 2))
    else exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name || '.' || c.column_name = split_part(objet, ':', 2))
  end as present from unnest(array[${objets.map((x) => `'${x}'`).join(", ")}]::text[]) as objet;`;

// ---- Fonctions ------------------------------------------------------------------------------------------------------------------------
// Celles dont un fichier embarqué a changé depuis LEUR dernier déploiement noté, pas depuis la dernière mise en ligne : une fonction oubliée
// hier revient dans la liste aujourd'hui. `comparer(depuis)` : aRedeployer entre ce commit et celui qui part, null si le commit est inconnu.
export function planFonctions({ fonctions, journal, comparer }) {
  const derniers = new Map();
  for (const [, f, commit] of journal) if (!f.startsWith("(")) derniers.set(f, commit);
  const vus = new Map();
  const sortie = [];
  for (const f of fonctions) {
    const depuis = derniers.get(f);
    if (!depuis) { sortie.push({ fonction: f, depuis: null, raison: "aucun déploiement noté" }); continue; }
    if (!vus.has(depuis)) vus.set(depuis, comparer(depuis));
    const liste = vus.get(depuis);
    if (!liste) sortie.push({ fonction: f, depuis, raison: "commit du dernier déploiement inconnu" });
    else {
      const x = liste.find((y) => y.fonction === f);
      if (x) sortie.push({ fonction: f, depuis, raison: x.fichiers.map((y) => y.fichier.replace(/^supabase\/functions\//, "")).join(", ") || "nouvelle fonction" });
    }
  }
  return { aDeployer: sortie, retirees: [...derniers.keys()].filter((f) => !fonctions.includes(f)) };
}

// ---- Gel ------------------------------------------------------------------------------------------------------------------------------
export function geler(gel, { jouees, fichiers, commit, date }) {
  if (!jouees.length) return gel;
  const numeros = [...new Set([...gel.numeros, ...jouees.map((m) => m.numero)])].sort((a, b) => a - b);
  const empreintes = { ...gel.empreintes };
  for (const m of jouees) for (const nom of [m.nom, m.nom.replace(/^migration/, "retour")]) if (nom in fichiers) empreintes[nom] = empreinte(fichiers[nom]);
  const [a, mois, j] = date.slice(0, 10).split("-");
  return { ...gel, lire: `${gel.lire} Puis ${j}.${mois}.${a} (${date.slice(11, 16)} UTC), commit ${commit.slice(0, 8)} : ${jouees.map((m) => m.numero).join(", ")}.`, numeros, empreintes };
}

// ---- Déroulé --------------------------------------------------------------------------------------------------------------------------
// `plan` : { cible, commit, migrations (planMigrations), fonctions (planFonctions), fichiers, chemins: { migrations, deploiements, gel } }.
// `outils` : { confirmer(question, attendu), sauvegarder(), jouerSql(nom), lireSql(sql), deployer(fonction), fonctionsEnLigne(), maintenant(), qui, dire }.
// Chaque étape irréversible demande sa confirmation ; la première erreur arrête tout et dit où reprendre (relancer la même commande suffit).
export async function derouler(plan, outils) {
  const { cible, commit, migrations, fonctions, fichiers, chemins } = plan;
  const { dire } = outils;
  if (migrations.erreurs.length) throw new Error(migrations.erreurs.join("\n"));
  const production = cible === "production";
  const exiger = async (question, attendu) => {
    if ((await outils.confirmer(question, attendu)) !== true) throw new Error("arrêté à votre demande : rien de plus n'est parti. La même commande reprend ici");
  };
  const presents = async (objets) => {
    if (!objets.length) return new Map();
    const lignes = await outils.lireSql(requeteObjets(objets));
    const m = new Map(lignes.map((l) => [l.objet, l.present === true]));
    for (const o of objets) if (!m.has(o)) throw new Error(`lecture du catalogue incomplète : ${o}`);
    return m;
  };
  const ligne = (m, etat) => noter("migrations", chemins.migrations, [outils.maintenant(), m.nom, etat, commit, empreinte(m.contenu)]);

  // Avant d'écrire : la base confirme ce que le plan suppose. Une migration déjà passée à la main ne se rejoue pas, une déclarée jouée l'est.
  dire("Lecture du catalogue (lecture seule)");
  for (const m of migrations.dejaJouees) {
    const p = await presents(objetsPropres(m, fichiers));
    const absents = [...p].filter(([, v]) => !v).map(([k]) => k);
    if (absents.length) throw new Error(`migration ${m.numero} déclarée jouée, mais absente de la base : ${absents.join(", ")}`);
    if (!p.size) await exiger(`La ${m.numero} ne crée aucun objet neuf : la base ne peut pas dire si elle est passée. L'avez-vous vérifié ?`, `jouee ${m.numero}`);
  }
  for (const m of migrations.attente) {
    const p = await presents(objetsPropres(m, fichiers));
    if (p.size && [...p.values()].every(Boolean)) throw new Error(`migration ${m.numero} : tous ses objets sont déjà dans la base. Si elle a été jouée à la main : --deja-jouee ${m.numero}`);
  }

  await exiger(`Mise en ligne de ${commit.slice(0, 8)} vers la ${cible}.`, `${cible} ${commit.slice(0, 8)}`);
  if (production && (migrations.attente.length || fonctions.aDeployer.length)) {
    dire("Sauvegarde");
    await outils.sauvegarder();
  }
  for (const m of migrations.dejaJouees) ligne(m, "constatee");

  const jouees = [...migrations.aGeler, ...migrations.dejaJouees];
  // Le gel suit chaque migration : un arrêt au milieu ne laisse pas une migration jouée et modifiable.
  const figer = () => {
    if (!production || !jouees.length) return;
    const gel = JSON.parse(fs.readFileSync(chemins.gel, "utf8"));
    const neuves = jouees.filter((m) => !gel.numeros.includes(m.numero));
    if (neuves.length) fs.writeFileSync(chemins.gel, JSON.stringify(geler(gel, { jouees: neuves, fichiers, commit, date: outils.maintenant() }), null, 1) + "\n");
  };
  figer();
  for (const m of migrations.attente) {
    await exiger(`Jouer ${m.nom} sur la ${cible} ? Retour prévu : ${m.nom.replace(/^migration/, "retour")}.`, `migration ${m.numero}`);
    ligne(m, "debut");
    try {
      await outils.jouerSql(m.nom);
    } catch (err) {
      throw new Error(`migration ${m.numero} : ${err.message}\nLa transaction a pu passer ou non. Vérifiez la base, puis --constater ${m.numero}=jouee ou --constater ${m.numero}=absente`);
    }
    const p = await presents(objetsPropres(m, fichiers));
    const absents = [...p].filter(([, v]) => !v).map(([k]) => k);
    if (absents.length) throw new Error(`migration ${m.numero} : jouée sans erreur, mais absents de la base : ${absents.join(", ")}`);
    ligne(m, "ok");
    jouees.push(m);
    figer();
    dire(`migration ${m.numero} : jouée${p.size ? `, ${p.size} objet(s) présent(s)` : ", aucun objet neuf à vérifier"}`);
  }

  if (fonctions.aDeployer.length) {
    const noms = fonctions.aDeployer.map((x) => x.fonction);
    await exiger(`Déployer ${noms.length} fonction(s) sur la ${cible} : ${noms.join(", ")}.`, `fonctions ${noms.length}`);
    for (const f of noms) {
      try {
        await outils.deployer(f);
      } catch (err) {
        throw new Error(`fonction ${f} : ${err.message}\nPas parties : ${noms.slice(noms.indexOf(f)).join(", ")}. La même commande reprend ici`);
      }
      noter("deploiements", chemins.deploiements, [outils.maintenant(), f, commit, outils.qui]);
      dire(`fonction ${f} : déployée`);
    }
  }

  dire("Vérification");
  const enLigne = await outils.fonctionsEnLigne();
  const manquantes = plan.toutesLesFonctions.filter((f) => !enLigne.includes(f));
  if (manquantes.length) throw new Error(`fonctions absentes ou inactives sur la ${cible} : ${manquantes.join(", ")}`);
  const reste = planFonctions({ fonctions: plan.toutesLesFonctions, journal: lireJournal("deploiements", chemins.deploiements), comparer: plan.comparer });
  if (reste.aDeployer.length) throw new Error(`fonctions encore en retard : ${reste.aDeployer.map((x) => x.fonction).join(", ")}`);
  return { migrations: jouees.filter((m) => !migrations.aGeler.includes(m)).map((m) => m.numero), gelees: production ? jouees.map((m) => m.numero) : [], fonctions: fonctions.aDeployer.map((x) => x.fonction) };
}
