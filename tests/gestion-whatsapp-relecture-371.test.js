// Relecture indépendante de la PR 371 (29.11.2026) : un test par constat corrigé, R371-02 à R371-15 (R371-01 : gestion-whatsapp-mise-en-ligne).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as S from "../supabase/functions/whatsapp-envoi/calc.js";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const ORG = "aaaaaaaa-0000-4000-8000-00000000a000";
const MAINTENANT = Date.parse("2026-11-29T12:00:00Z");
const uuid = (i) => `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`;

// ---- R371-02 : purge du bucket des envois, page après page --------------------------------------------------------------------------------
test("R371-02 : 250 fichiers dont 120 non reconnus en tête, les 130 reconnus sont tous purgés", async () => {
  const fichiers = [];
  for (let i = 0; i < 250; i++) {
    const t = MAINTENANT - 5 * 3600_000 + i * 1000;
    const name = i < 120 ? `${t}-inconnu-${i}.bin` : `${t}-${uuid(i)}.${i % 2 ? "pdf" : "jpg"}`;
    fichiers.push({ id: String(i), name, created_at: new Date(t).toISOString() });
  }
  const effaces = [];
  const appels = [];
  const lister = async (offset, limite) => {
    appels.push(offset);
    const restants = fichiers.filter((f) => !effaces.includes(`${ORG}/${f.name}`));
    return { data: restants.slice(offset, offset + limite), error: null };
  };
  const effacer = async (chemins) => {
    assert.ok(chemins.length <= 100, "par paquets de 100 au plus");
    effaces.push(...chemins);
    return { error: null };
  };
  const n = await S.purgerDossierSortant({ lister, effacer, dossier: ORG, maintenant: MAINTENANT });
  assert.equal(n, 130);
  assert.equal(effaces.length, 130);
  assert.ok(effaces.every((c) => S.cheminSortantValide(c, ORG)), "jamais un fichier non reconnu");
  assert.deepEqual(appels, [0, 100, 200], "trois pages, jusqu'à la page incomplète");
});

test("R371-02 : la lecture s'arrête au premier fichier de moins d'une heure (liste triée), erreur remontée", async () => {
  const vieux = Array.from({ length: 100 }, (_, i) => ({ id: String(i), name: `${MAINTENANT - 2 * 3600_000}-${uuid(i)}.png`, created_at: new Date(MAINTENANT - 2 * 3600_000).toISOString() }));
  vieux[99] = { id: "99", name: `${MAINTENANT - 60_000}-${uuid(99)}.png`, created_at: new Date(MAINTENANT - 60_000).toISOString() };
  const appels = [];
  const n = await S.purgerDossierSortant({ lister: async (o) => (appels.push(o), { data: vieux, error: null }), effacer: async () => ({ error: null }), dossier: ORG, maintenant: MAINTENANT });
  assert.equal(n, 99);
  assert.deepEqual(appels, [0]);
  await assert.rejects(S.purgerDossierSortant({ lister: async () => ({ data: null, error: { message: "refus" } }), effacer: async () => ({ error: null }), dossier: ORG }), /refus/);
});

test("R371-02 : la fonction whatsapp purge par pages, et whatsapp est à redéployer", () => {
  const wa = lire("supabase/functions/whatsapp/index.ts");
  assert.match(wa, /await purgerDossierSortant\(\{/);
  assert.match(wa, /stockage\.list\(ORGANISATION, \{ limit: limite, offset, sortBy/);
  assert.doesNotMatch(wa, /limit: 100, sortBy/);
  assert.match(lire("docs/gestion/whatsapp.md"), /\*\*Fonctions\*\*, une fois les huit migrations passées : `whatsapp-envoi`[^\n]*et `whatsapp` \(elle embarque `whatsapp-envoi\/calc\.js`/);
});
