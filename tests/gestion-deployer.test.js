// scripts/deployer-gestion.sh (audit dev B1 et I26 du 20.11.2026) : ce que chaque fonction embarque, et les garde-fous du script.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { importsRelatifs, dependances, fonctions } from "../scripts/deployer-gestion-dependances.mjs";

const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("imports relatifs : from, import dynamique, import de bord, jamais jsr: ni npm:", () => {
  const src = `import { a } from "./a.js";\nimport {\n  b,\n} from "../agent/b.js";\nexport { c } from './c.js';\nimport "./bord.js";\nconst d = await import("./d.js");\nimport { createClient } from "jsr:@supabase/supabase-js@2";\nimport Anthropic from "npm:@anthropic-ai/sdk@1.3.0";`;
  assert.deepEqual(importsRelatifs(src), ["./a.js", "../agent/b.js", "./c.js", "./bord.js", "./d.js"]);
});

test("dépendances réelles : whatsapp-envoi et whatsapp-preparer embarquent l'agent (le cas B1)", () => {
  const liste = fonctions(RACINE);
  for (const f of ["agent", "whatsapp", "whatsapp-envoi", "whatsapp-preparer", "rappels"]) assert.ok(liste.includes(f), f);
  const envoi = dependances(RACINE, "whatsapp-envoi");
  assert.ok(envoi.includes("supabase/functions/whatsapp-envoi/index.ts"));
  assert.ok(envoi.includes("supabase/functions/agent/outils.js"), "l'agent entre dans whatsapp-envoi");
  assert.ok(envoi.includes("supabase/functions/whatsapp/proposer.js"));
  const preparer = dependances(RACINE, "whatsapp-preparer");
  assert.ok(preparer.includes("supabase/functions/whatsapp/reponse.ts") && preparer.some((f) => f.startsWith("supabase/functions/agent/")));
  assert.ok(dependances(RACINE, "whatsapp").includes("supabase/functions/whatsapp/fiabilite.js"));
  assert.ok(!dependances(RACINE, "invitation").some((f) => f.includes("/agent/")), "une fonction sans l'agent ne le compte pas");
});

test("script : refuse hors d'origin/master à jour, journal du commit, aucun secret", () => {
  const sh = fs.readFileSync(path.join(RACINE, "scripts/deployer-gestion.sh"), "utf8");
  assert.match(sh, /^set -euo pipefail$/m);
  assert.match(sh, /git fetch --quiet origin master/);
  assert.match(sh, /\[ "\$TETE" = "\$MASTER" \] \|\| arreter/);
  assert.match(sh, /git status --porcelain --untracked-files=no/);
  assert.match(sh, /git diff --name-only "\$dernier" "\$TETE" -- \$fichiers supabase\/config\.toml/);
  assert.match(sh, /functions deploy "\$f" --remote="\$PROJET" --use-api --yes/);
  assert.match(sh, /printf '%s\\t%s\\t%s\\t%s\\n' "\$\(date -u \+%Y-%m-%dT%H:%M:%SZ\)" "\$f" "\$TETE"/, "chaque réussite notée avec son commit");
  assert.doesNotMatch(sh, /secrets set|SERVICE_ROLE|TELNYX_|ANTHROPIC_API_KEY/, "aucun secret posé ni lu");
  assert.ok(fs.existsSync(path.join(RACINE, "docs/gestion/deployer-gestion.md")), "documenté");
});

// Garde « essai sur Gestion-Test » (lot L14) : le vrai script, dans un dépôt jetable, avec une fausse CLI supabase.
function bacASable() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "deployer-"));
  const depot = path.join(d, "depot");
  const origine = path.join(d, "origine.git");
  const bin = path.join(d, "bin");
  fs.mkdirSync(path.join(depot, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(depot, "supabase/functions/essai"), { recursive: true });
  fs.mkdirSync(bin);
  for (const f of ["deployer-gestion.sh", "deployer-gestion-dependances.mjs"]) fs.copyFileSync(path.join(RACINE, "scripts", f), path.join(depot, "scripts", f));
  fs.writeFileSync(path.join(depot, "supabase/functions/essai/index.ts"), "export {};\n");
  fs.writeFileSync(path.join(depot, "supabase/config.toml"), 'project_id = "essai"\n');
  const appels = path.join(d, "appels.log");
  fs.writeFileSync(path.join(bin, "supabase"), `#!/bin/sh\necho "$@" >> "${appels}"\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GESTION_DEPLOIEMENTS: path.join(d, "journal.tsv"), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@test.local", ...a], { cwd: depot, env, stdio: "pipe" });
  execFileSync("git", ["init", "--quiet", "--bare", origine], { env });
  git("init", "--quiet");
  git("checkout", "--quiet", "-b", "master");
  git("add", ".");
  git("commit", "--quiet", "-m", "essai");
  git("remote", "add", "origin", origine);
  git("push", "--quiet", "origin", "master");
  const lancer = (...args) => spawnSync("bash", ["scripts/deployer-gestion.sh", ...args], { cwd: depot, env, encoding: "utf8", input: "" });
  const lire = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "");
  const tete = () => git("rev-parse", "--short", "HEAD").toString().trim();
  const nouveauCommit = () => {
    fs.appendFileSync(path.join(depot, "supabase/functions/essai/index.ts"), "// jamais essayé\n");
    git("commit", "--quiet", "-am", "neuf");
    git("push", "--quiet", "origin", "master");
  };
  return { d, tete, nouveauCommit, lancer, partis: () => lire(appels), journal: () => lire(env.GESTION_DEPLOIEMENTS) };
}

test("script : sans essai sur Gestion-Test confirmé, rien ne part, même avec --oui", () => {
  const b = bacASable();
  for (const args of [[], ["--oui"], ["--oui", "--tout"], ["--sans-essai"], ["--oui", "--sans-essai", "  "], ["--sans-essai", "--oui"], ["--oui", "--teste-sur-gestion-test", b.tete(), "--sans-essai", "x"], ["--oui", "--teste-sur-gestion-test"], ["--teste-sur-gestion-test", "--oui"], ["--oui", "--teste-sur-gestion-test", "abc"], ["--oui", "--teste-sur-gestion-test", "0000000"]]) {
    const r = b.lancer(...args);
    assert.notEqual(r.status, 0, args.join(" "));
    assert.equal(b.partis(), "", args.join(" "));
    assert.equal(b.journal(), "", args.join(" "));
  }
  assert.match(b.lancer("--oui").stderr, /Gestion-Test/);
  // La simulation reste libre.
  assert.equal(b.lancer("--essai").status, 0);
  assert.equal(b.partis(), "");
  fs.rmSync(b.d, { recursive: true, force: true });
});

test("script : confirmation ou passage outre notés au journal, cible par défaut inchangée", () => {
  const b = bacASable();
  const essaye = b.tete();
  const r = b.lancer("--oui", "--teste-sur-gestion-test", essaye);
  assert.equal(r.status, 0, r.stderr);
  assert.match(b.partis(), /functions deploy essai --remote=[a-z]{20} --use-api --yes/);
  assert.match(b.journal(), /\t\(essai-gestion-test\)\t[0-9a-f]{40}\t[^\t]+\t\n/);
  assert.match(b.journal(), /\tessai\t[0-9a-f]{40}\t/);
  assert.equal(b.lancer("--oui").stdout.includes("Rien à déployer"), true, "les lignes de confirmation ne comptent pas comme un déploiement");
  // La même commande rappelée de l'historique après un nouveau commit : rien ne part.
  b.nouveauCommit();
  const avant = b.partis();
  const rappel = b.lancer("--oui", "--teste-sur-gestion-test", essaye);
  assert.notEqual(rappel.status, 0);
  assert.match(rappel.stderr, /n'est pas celui qui partirait/);
  assert.equal(b.partis(), avant);
  const s = b.lancer("--oui", "--tout", "--sans-essai", "panne\ten production");
  assert.equal(s.status, 0, s.stderr);
  assert.match(b.journal(), /\t\(sans-essai\)\t[0-9a-f]{40}\t[^\t]+\tpanne en production\n/);
  fs.rmSync(b.d, { recursive: true, force: true });
});
