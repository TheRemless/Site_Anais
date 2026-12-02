// Lot L4 : contexte de l'organisation (migration 157). Une seule logique des deux côtés, défauts neutres, repli historique, Zwald inchangée
// (instantané pris sur origin/master), « Agence Test » à Lisbonne.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as E from "../src/gestion/js/defauts-organisation.mjs";
import * as F from "../supabase/functions/_socle/contexte.js";
import * as A from "../supabase/functions/assistant/calc.js";
import * as P from "../src/gestion/js/partenaires-calc.mjs";
import { lienWhatsApp } from "../src/gestion/js/operations-calc.mjs";
import * as C from "../src/gestion/js/calc.mjs";
import { lignes } from "./instantanes/zwald-l4.mjs";

const lire = (chemin) => readFileSync(new URL(`../${chemin}`, import.meta.url), "utf8");
// Zwald après la migration 157 (reprise), et une base qui n'a pas encore les colonnes.
const ZWALD = { id: "org-z", nom: "Org Z", fuseau: "Asia/Bangkok", langue: "fr", options: ["whatsapp", "assistant"], pays: "TH", indicatif: "+66", locale: "fr-CH", devise: null };
const ZWALD_AVANT_157 = { id: "org-z", nom: "Org Z", fuseau: "Asia/Bangkok", langue: "fr", options: ["whatsapp", "assistant"] };
const LISBONNE = { id: "org-t", nom: "Agence Test", fuseau: "Europe/Lisbon", langue: "en", options: [], pays: "PT", indicatif: "+351", locale: "pt-PT", devise: "EUR" };

test("une seule logique : _socle/contexte.js est la copie exacte de defauts-organisation.mjs, sans import", () => {
  assert.equal(lire("supabase/functions/_socle/contexte.js"), lire("src/gestion/js/defauts-organisation.mjs"));
  assert.doesNotMatch(lire("supabase/functions/_socle/contexte.js"), /^import /m);
  assert.deepEqual(F.contexteDe(LISBONNE), E.contexteDe(LISBONNE));
});

test("les fichiers nettoyés par le lot ne contiennent plus +07, Bangkok en valeur ni +66", () => {
  for (const f of ["src/gestion/js/partenaires-calc.mjs", "src/gestion/js/views/point-soir.mjs", "src/gestion/js/point-soir-calc.mjs", "src/gestion/js/views/admin.mjs", "src/gestion/js/contexte-org.mjs"]) {
    const s = lire(f);
    assert.doesNotMatch(s, /\+07|\+66|Bangkok/, f);
  }
  // assistant/calc.js garde seulement les noms des deux enveloppes (appelants des PR 371 et 372), plus aucun décalage écrit à la main.
  const a = lire("supabase/functions/assistant/calc.js");
  assert.doesNotMatch(a, /\+07|\+66|DECALAGE|3600 \* 1000|Asia\//);
  assert.deepEqual([...a.matchAll(/Bangkok/g)].length, 2);
  // Le repli historique est la seule valeur de Zwald, marquée pour le garde-fou G1.
  assert.match(lire("src/gestion/js/defauts-organisation.mjs"), /REPLI_HISTORIQUE = .*\/\/ code-en-dur: /);
});

test("défauts neutres pour une organisation sans réglage, repli historique quand les colonnes ne sont pas lues", () => {
  const neutre = E.contexteDe({ id: "x", fuseau: "Europe/Lisbon", langue: "en", options: [], pays: null, indicatif: null, locale: null, devise: null });
  assert.deepEqual({ ...neutre, id: undefined }, { id: undefined, fuseau: "Europe/Lisbon", pays: "", indicatif: "", locale: "en-GB", devise: "", langue: "en", options: [] });
  assert.equal(E.contexteDe({ fuseau: "Pas/Un_Fuseau", pays: null, indicatif: null, locale: "xx-YY", devise: null }).fuseau, "UTC", "fuseau inconnu : UTC");
  assert.equal(E.contexteDe({ fuseau: "UTC", pays: "PT", indicatif: null, locale: null, devise: null }).indicatif, "+351", "indicatif vide, pays connu : celui du pays");
  const avant = E.contexteDe(ZWALD_AVANT_157);
  assert.equal(avant.indicatif, "+66");
  assert.equal(avant.locale, "fr-CH");
  // R375-10 : sans ligne d'organisation, le défaut neutre ; le repli historique seulement pour une ligne lue sans les colonnes.
  assert.deepEqual({ ...E.contexteDe(null), id: undefined }, { ...E.DEFAUTS_ORGANISATION, id: undefined, options: [] }, "aucune organisation : défaut neutre");
  assert.equal(E.contexteHistorique().fuseau, "Asia/Bangkok", "le contexte d'avant le lot, nommé, pour les enveloppes");
  assert.equal(E.contexteHistorique().indicatif, "+66");
  assert.ok(E.optionActive(E.contexteDe(ZWALD), "assistant") && !E.optionActive(E.contexteDe(LISBONNE), "assistant"));
});

// Les fonctions d'après le lot, appelées comme les écrans et fonctions les appellent maintenant.
const apresLot = (o) => {
  const ctx = E.contexteDe(o);
  return {
    jour: (d) => E.jourLocal(ctx, d),
    debutJour: (d) => E.debutJourLocal(ctx, d),
    heure: (d) => E.heureLocale(ctx, d),
    heureMinute: (d) => E.heureMinuteLocale(ctx, d),
    heureCourte: (iso) => E.formatHeure(iso, ctx),
    partenaire: (n) => P.chiffres(n, { thaiLocal: true, contexte: ctx }),
    client: (n) => JSON.stringify(P.normaliserTelephone(n, { contexte: ctx })),
    montant: (m, d) => {
      P.reglerIndicatifPartenaires(() => ctx);
      try {
        return P.noteSurPlace({ libelle: "X", prix_vente: m, unite: "ad" }, "", d);
      } finally {
        P.reglerIndicatifPartenaires(null);
      }
    },
  };
};

test("Zwald : jours, heures, numéros et montants identiques à origin/master, après la reprise comme avant la migration", () => {
  const attendu = lire("tests/instantanes/zwald-l4-dates-numeros.txt");
  assert.equal(lignes(apresLot(ZWALD)), attendu);
  assert.equal(lignes(apresLot(ZWALD_AVANT_157)), attendu);
  // Les enveloppes de assistant/calc.js (appelants sans organisation) donnent le même jour qu'avant.
  const enveloppes = { ...apresLot({}), jour: (d) => A.dateBangkok(d), debutJour: (d) => A.debutJourBangkok(d) };
  assert.equal(lignes(enveloppes), attendu);
  // Sans contexte donné, partenaires-calc garde le repli historique (tests, outils, écran avant chargement).
  assert.equal(P.chiffres("081-9789025", { thaiLocal: true }), lire("tests/instantanes/zwald-l4-dates-numeros.txt").match(/partenaire «081-9789025» (\S+)/)[1]);
});

test("Agence Test à Lisbonne : son jour, ses heures d'été et ses liens wa.me", () => {
  const ctx = E.contexteDe(LISBONNE);
  // Hiver : Lisbonne à UTC. Été : UTC+1. Minuit local.
  assert.equal(E.jourLocal(ctx, new Date("2026-11-12T23:30:00Z")), "2026-11-12");
  assert.equal(E.jourLocal(ctx, new Date("2027-07-12T23:30:00Z")), "2027-07-13");
  assert.equal(E.debutJourLocal(ctx, new Date("2026-11-12T10:00:00Z")), "2026-11-12T00:00:00.000Z");
  assert.equal(E.debutJourLocal(ctx, new Date("2027-07-12T10:00:00Z")), "2027-07-11T23:00:00.000Z");
  assert.equal(E.heureLocale(ctx, new Date("2027-07-12T16:30:00Z")), 17, "le point du soir s'ouvre à 17 h de Lisbonne");
  assert.equal(A.dateOrganisation(ctx, new Date("2026-11-12T20:00:00Z")), "2026-11-12", "l'IA lit « aujourd'hui » à Lisbonne, pas à l'heure de Zwald");
  assert.equal(A.debutJourOrganisation(ctx, new Date("2026-11-12T20:00:00Z")), "2026-11-12T00:00:00.000Z");
  // Numéros de partenaires portugais écrits sans indicatif ; un numéro international ne bouge pas ; un client n'est jamais complété.
  const lien = (n) => lienWhatsApp(n, "x", { thaiLocal: true, contexte: ctx });
  assert.equal(lien("912 345 678"), "https://wa.me/351912345678?text=x");
  assert.equal(lien("21 123 4567"), "https://wa.me/351211234567?text=x");
  assert.equal(lien("+66 81 978 9025"), "https://wa.me/66819789025?text=x");
  assert.equal(lien("351912345678"), "https://wa.me/351912345678?text=x");
  assert.equal(P.chiffres("081-9789025", { thaiLocal: true, contexte: ctx }), "", "un numéro thaï local n'est pas deviné à Lisbonne");
  assert.deepEqual(P.normaliserTelephone("912 345 678", { contexte: ctx }), { numero: "+912345678", raison: "" }, "client : la lecture d'avant, rien n'est ajouté");
  assert.equal(E.formatMontant(12345.5, "EUR", ctx), `${new Intl.NumberFormat("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(12345.5)} EUR`);
});

test("une organisation sans indicatif : aucun numéro de partenaire deviné", () => {
  const ctx = E.contexteDe({ fuseau: "UTC", pays: null, indicatif: null, locale: null, devise: null });
  assert.deepEqual(P.normaliserTelephone("081-9789025", { local: true, contexte: ctx }), { numero: "", raison: "sans_indicatif" });
  assert.equal(E.numeroLocal("0612345678", E.contexteDe({ fuseau: "UTC", pays: "IT", indicatif: "+39", locale: null, devise: null })), "+390612345678", "Italie : le 0 reste");
  assert.equal(E.numeroLocal("333 1234567", E.contexteDe({ fuseau: "UTC", pays: "IT", indicatif: "+39", locale: null, devise: null })), "+393331234567", "Italie : un portable prend l'indicatif");
});

test("montants : apostrophe suisse quelle que soit la version d'Intl, décimales lisibles", () => {
  const ctx = E.contexteDe(ZWALD);
  assert.equal(E.formatNombre(1500000, ctx), "1'500'000");
  // R375-07 : les décimales suivent les documents de Zwald (calc.mjs formatNombre, taxi-calc prixBooking) : « 1'234.50 », point décimal,
  // deux chiffres, rien pour un montant inconnu. Avant le lot, 1234,5 sortait « 1'234'5 » et null « NaN THB ».
  assert.equal(E.formatNombre(12.5, ctx), "12.50");
  assert.equal(E.formatNombre(1234.5, ctx), "1'234.50");
  assert.equal(E.formatNombre(0.5, ctx), "0.50");
  assert.equal(E.formatNombre(1234.567, ctx), "1'234.57");
  for (const v of [null, undefined, "", "abc", NaN]) assert.equal(E.formatMontant(v, "THB", ctx), "", String(v));
  for (const v of [0, 5, 999, 1000, 1234, 1234.5, 0.5, 12345.67, 1500000, 99.99]) assert.equal(E.formatNombre(v, ctx), C.formatNombre(v), `même écriture que les documents de Zwald pour ${v}`);
  assert.equal(E.formatMontant(1234.5, "EUR", E.contexteDe(LISBONNE)), `${new Intl.NumberFormat("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(1234.5)} EUR`);
  assert.equal(E.formatMontant(1234, "", E.contexteDe(LISBONNE)), `${new Intl.NumberFormat("pt-PT").format(1234)} EUR`);
});

test("lireContexte : une requête par organisation et par minute, relue sans les colonnes 157 si la base ne les a pas", async () => {
  const appels = [];
  const faux = (reponses) => ({
    from: (t) => ({
      select: (cols) => ({
        eq: (_c, id) => ({
          maybeSingle: async () => {
            appels.push([t, cols, id]);
            return reponses.shift();
          },
        }),
      }),
    }),
  });
  const cache = new Map();
  let t = 0;
  const admin = faux([{ data: LISBONNE, error: null }, { data: LISBONNE, error: null }]);
  assert.equal((await F.lireContexte(admin, "org-t", { cache, maintenant: () => t })).indicatif, "+351");
  t = 59000;
  await F.lireContexte(admin, "org-t", { cache, maintenant: () => t });
  assert.equal(appels.length, 1, "relu depuis le cache");
  t = 61000;
  await F.lireContexte(admin, "org-t", { cache, maintenant: () => t });
  assert.equal(appels.length, 2);
  appels.length = 0;
  const autre = faux([{ data: null, error: { code: "57014", message: "canceling statement due to statement timeout (locale)" } }]);
  await assert.rejects(F.lireContexte(autre, "org-x"), /timeout/, "une autre erreur n'est pas prise pour une colonne absente");
  appels.length = 0;
  const ancienne = faux([{ data: null, error: { code: "42703", message: "column organisations.pays does not exist" } }, { data: ZWALD_AVANT_157, error: null }]);
  const ctx = await F.lireContexte(ancienne, "org-z");
  assert.equal(appels.length, 2);
  assert.equal(ctx.indicatif, "+66");
  assert.equal(ctx.fuseau, "Asia/Bangkok");
  assert.equal((await F.lireContexte(ancienne, null)).fuseau, "UTC", "sans organisation : défaut neutre (R375-10)");
});

test("migration 157 : colonnes, droit de l'administrateur, reprise de Zwald, jour_organisation ouverte aux politiques, fuseau connu, retour", () => {
  const m = lire("docs/gestion/migration-157-contexte-organisation.sql");
  assert.match(m, /grant update \(pays, indicatif, locale, devise\) on organisations to authenticated;/);
  assert.match(m, /pays = 'TH', indicatif = '\+66', locale = 'fr-CH' -- code-en-dur: reprise Zwald/);
  assert.match(m, /and pays is null and indicatif is null and locale is null/);
  assert.match(m, /revoke all on function jour_organisation\(uuid\) from public, anon;/);
  assert.match(m, /grant execute on function jour_organisation\(uuid\) to authenticated;/, "R375-01 : une politique RLS l'appelle avec le rôle de la personne");
  assert.match(m, /grant execute on function jour_organisation\(uuid\) to service_role/);
  assert.match(m, /create trigger organisations_fuseau_valide before insert or update of fuseau on organisations/, "R375-02 : fuseau connu de la base");
  assert.doesNotMatch(m.replace(/^--.*$/gm, ""), /current_date/, "aucun current_date remplacé (lot L13)");
  const r = lire("docs/gestion/retour-157-contexte-organisation.sql");
  for (const c of ["pays", "indicatif", "locale", "devise"]) assert.match(r, new RegExp(`drop column if exists ${c};`));
  assert.match(r, /drop function if exists jour_organisation\(uuid\);/);
  assert.match(r, /drop trigger if exists organisations_fuseau_valide on organisations;/);
  // Fuite G3 (PR 379) : le jour ne se lit que pour l'organisation de l'appelant ; retour-157 refusé tant que la 160 est en place.
  assert.match(m, /where o\.id = p_org and organisation_visible\(o\.id\)\), 'UTC'\)\)::date/);
  assert.match(m, /revoke all on function organisation_visible\(uuid\) from public, anon, authenticated;/);
  assert.match(r, /drop function if exists organisation_visible\(uuid\);/);
  assert.match(r, /prosrc like '%organisation_visible%'/);
});

test("migration 160 : organisation_de ne répond qu'à qui voit l'organisation, mêmes droits, retour à la définition de la 42 (fuite G3, PR 379)", () => {
  const m = lire("docs/gestion/migration-160-organisation-de.sql");
  assert.match(m, /select x\.organisation_id from entites x where x\.id = e and organisation_visible\(x\.organisation_id\)/);
  assert.match(m, /to_regprocedure\('public\.organisation_visible\(uuid\)'\) is null/, "refusée sans la 157");
  assert.doesNotMatch(m.replace(/^--.*$/gm, ""), /\b(grant|revoke)\b/, "create or replace garde les droits de la migration 42");
  const r = lire("docs/gestion/retour-160-organisation-de.sql");
  assert.match(r, /select organisation_id from entites where id = e\n\$\$;/);
  const v = lire("docs/gestion/verif-organisation-etanche.mjs");
  for (const q of ["editeur", "adminA", "employeA", "partenaireA", "adminB", "anon", "service", "cron"]) assert.match(v, new RegExp(`"${q}"`));
  assert.match(v, /INSTANTS\.length === 24/);
});

test("écrans : le point du soir et l'administration passent par contexte-org.mjs", () => {
  const ps = lire("src/gestion/js/views/point-soir.mjs");
  assert.match(ps, /from "\.\.\/contexte-org\.mjs"/);
  assert.doesNotMatch(ps, /rappel-h1-calc|timeZone|toLocaleTimeString\("en-GB"/);
  const ad = lire("src/gestion/js/views/admin.mjs");
  assert.match(ad, /"pays" in o && "indicatif" in o/);
  assert.match(ad, /await modifier\("organisations", o\.id, patch\)/);
  assert.match(lire("src/gestion/js/contexte-org.mjs"), /reglerIndicatifPartenaires\(\(\) => contexteOrg\(\)\)/);
});

// store-supabase.mjs (fichier partagé avec la PR 371) : seule la lecture des organisations change. Le corps réel de lireOrganisations est
// exécuté contre une base simulée avec et sans les colonnes 157, puis sans libelle_admin.
test("lecture des organisations : colonnes 157 lues quand la base les a, repli sans elles, Zwald inchangée", async () => {
  const src = lire("src/gestion/js/store-supabase.mjs");
  const debut = src.indexOf("  async function lireOrganisations() {");
  const corps = src.slice(debut, src.indexOf("\n  }\n", debut) + 4);
  const { COLONNES_ORGANISATION, colonneAbsente } = await import("../src/gestion/js/store-supabase.mjs");
  const lecture = (colonnesBase, ligne) => {
    const demandes = [];
    const sb = {
      from: () => ({
        select: async (cols) => {
          demandes.push(cols);
          const manque = cols.split(",").map((c) => c.trim()).find((c) => !colonnesBase.includes(c));
          if (manque) return { data: null, error: { code: "42703", message: `column organisations.${manque} does not exist` } };
          return { data: [Object.fromEntries(cols.split(",").map((c) => c.trim()).map((c) => [c, ligne[c] ?? null]))], error: null };
        },
      }),
    };
    const lire = new Function("sb", "COLONNES_ORGANISATION", "colonneAbsente", `${corps}\nreturn lireOrganisations;`)(sb, COLONNES_ORGANISATION, colonneAbsente);
    return { lire, demandes };
  };
  const base = ["id", "nom", "fuseau", "langue", "statut", "options", "created_at"];
  const zwald = { id: "org-z", nom: "Org Z", fuseau: "Asia/Bangkok", langue: "fr", statut: "actif", options: ["whatsapp"], created_at: "2026-11-18", libelle_admin: null, pays: "TH", indicatif: "+66", locale: "fr-CH", devise: null };
  // Base avec la 157 : les colonnes arrivent à l'écran, une seule requête.
  const a = lecture([...base, "libelle_admin", "pays", "indicatif", "locale", "devise", "hors_cycle"], zwald);
  const [avec] = await a.lire();
  assert.equal(a.demandes.length, 1);
  assert.equal(E.contexteDe(avec).indicatif, "+66");
  // Base sans la migration 250 : relue une fois sans hors_cycle, puis plus jamais demandée.
  const d = lecture([...base, "libelle_admin", "pays", "indicatif", "locale", "devise"], zwald);
  assert.equal(E.contexteDe((await d.lire())[0]).indicatif, "+66");
  await d.lire();
  assert.equal(d.demandes.length, 3);
  // Base sans la 157 (production aujourd'hui) : relue sans les colonnes, rien ne casse, contexte identique pour Zwald.
  const b = lecture([...base, "libelle_admin"], zwald);
  const [sans] = await b.lire();
  assert.equal(b.demandes.length, 2);
  assert.ok(!("pays" in sans) && "libelle_admin" in sans);
  assert.deepEqual(E.contexteDe(sans), E.contexteDe(avec));
  // Base sans la 44 ni la 157 : l'erreur nomme libelle_admin, la lecture d'avant (sans aucune des colonnes) part tout de suite.
  const c = lecture(base, zwald);
  const [nue] = await c.lire();
  assert.equal(c.demandes.length, 2);
  assert.equal(nue.fuseau, "Asia/Bangkok");
  assert.equal(E.contexteDe(nue).indicatif, "+66");
  // Rien d'autre ne change dans le fichier : la constante est celle d'avant.
  assert.equal(COLONNES_ORGANISATION, "id, nom, fuseau, langue, statut, options, created_at");
});

test("fonctions : le jour et le compte du jour suivent le fuseau de l'organisation de l'entreprise (R375-03)", async () => {
  const lignes = { entites: { "ent-l": { organisation_id: "org-l" }, "ent-z": { organisation_id: "org-z" }, "ent-sans": { organisation_id: null } }, organisations: { "org-l": LISBONNE, "org-z": { id: "org-z", nom: "Z", fuseau: "Asia/Bangkok", langue: "fr", options: [], pays: "TH", indicatif: "+66", locale: "fr-CH", devise: null } } };
  const appels = [];
  const base = { from: (t) => ({ select: (cols) => ({ eq: (_c, id) => ({ maybeSingle: async () => (appels.push(t), { data: lignes[t][id] || null, error: null }) }) }) }) };
  const t = new Date("2026-11-12T20:00:00Z");
  const l = await F.lireContexteEntite(base, "ent-l");
  assert.equal(l.fuseau, "Europe/Lisbon");
  assert.equal(A.dateOrganisation(l, t), "2026-11-12", "Lisbonne : encore le 12 à 20 h UTC");
  assert.equal(A.debutJourOrganisation(l, t), "2026-11-12T00:00:00.000Z");
  const z = await F.lireContexteEntite(base, "ent-z");
  assert.equal(A.dateOrganisation(z, t), A.dateBangkok(t), "Zwald : le même jour qu'avant le lot");
  assert.equal(A.debutJourOrganisation(z, t), A.debutJourBangkok(t));
  assert.deepEqual(appels, ["entites", "organisations", "entites", "organisations"]);
  assert.equal((await F.lireContexteEntite(base, "ent-sans")).fuseau, "UTC", "entreprise sans organisation : défaut neutre (R375-10)");
  assert.equal((await F.lireContexteEntite(base, null)).fuseau, "UTC");
  const casse = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "délai dépassé" } }) }) }) }) };
  await assert.rejects(F.lireContexteEntite(casse, "ent-l"), /délai/);
  for (const [f, attendus] of [
    ["supabase/functions/assistant/index.ts", [/lireContexteEntite\(admin, entiteId\)/, /debutJourOrganisation\(contexteJour\)/, /dateOrganisation\(contexteJour\)/]],
    ["supabase/functions/agent/index.ts", [/lireContexteEntite\(admin, entiteId\)/, /debutJourOrganisation\(c\)/, /dateOrganisation\(\(await contexteJourLu\)\.c\)/]],
    ["supabase/functions/whatsapp/reponse.ts", [/lireContexte\(db, conv\.organisation_id\)/, /aujourdhui: jourOrganisation/]],
    ["supabase/functions/whatsapp/suivi.ts", [/const ajd = dateOrganisation\(await lireContexte\(db, conv\.organisation_id\)/]],
  ]) for (const a of attendus) assert.match(lire(f), a, f);
  for (const f of ["supabase/functions/assistant/index.ts", "supabase/functions/agent/index.ts", "supabase/functions/whatsapp/reponse.ts"]) assert.doesNotMatch(lire(f), /\bdateBangkok\(\)|debutJourBangkok\(\)/, f);
});

test("démo : les organisations ont les colonnes 157, la démo neutre aucun pays ni indicatif (R375-05)", () => {
  const s = lire("src/gestion/js/store-local.mjs");
  assert.match(s, /if \(!\("pays" in o\)\) Object\.assign\(o, o\.id === ORG_DEMO && !AGENCE \? \{ pays: "TH", indicatif: "\+66", locale: "fr-CH", devise: null \} : \{ pays: null, indicatif: null, locale: null, devise: null \}\)/);
  assert.match(s, /options: \[\], pays: null, indicatif: null, locale: null, devise: null, created_at/, "une organisation créée en démo part du défaut neutre");
  const neutre = E.contexteDe({ id: "demo-agence", fuseau: "UTC", langue: "en", options: [], pays: null, indicatif: null, locale: null, devise: null });
  assert.deepEqual([neutre.pays, neutre.indicatif, neutre.locale], ["", "", "en-GB"]);
  assert.equal(P.normaliserTelephone("081 555 0101", { local: true, contexte: neutre }).raison, "sans_indicatif");
});

test("Administration : aucun fuseau proposé que la base refuserait (R375-02)", () => {
  const a = lire("src/gestion/js/views/admin.mjs");
  const courts = a.match(/const FUSEAUX_COURTS = \[([^\]]*)\]/)[1].match(/"[^"]+"/g).map((x) => x.slice(1, -1));
  for (const z of courts) assert.doesNotThrow(() => new Intl.DateTimeFormat("en", { timeZone: z }), z);
  assert.ok(!courts.includes("Asia/Bali"), "Asia/Bali n'est pas un fuseau IANA");
});

test("Administration : un pays hors de la liste reste choisi, Enregistrer sans rien toucher le garde (R375-06)", () => {
  const a = lire("src/gestion/js/views/admin.mjs");
  // Le vrai code de optionsPays, exécuté avec la table PAYS du module et un nom de pays simple.
  const src = a.match(/const optionsPays = [\s\S]*?\.sort\(\(a, b\) => a\.nom\.localeCompare\(b\.nom\)\);/)[0];
  const optionsPays = new Function("PAYS", "nomPays", `${src} return optionsPays;`)(E.PAYS, (c) => "Pays " + c);
  assert.ok(!E.PAYS.LK, "LK n'est pas dans la liste des 30");
  const avecLK = optionsPays("LK").map((p) => p.code);
  assert.ok(avecLK.includes("LK") && avecLK.length === Object.keys(E.PAYS).length + 1, "le pays enregistré est ajouté aux options");
  assert.equal(optionsPays("PT").length, Object.keys(E.PAYS).length, "un pays déjà listé n'est pas doublé");
  assert.equal(optionsPays(null).length, Object.keys(E.PAYS).length);
  assert.match(a, /\.\.\.optionsPays\(o\.pays\)\.map\(/);
  assert.match(a, /pays\.value = o\.pays \|\| "";/, "la valeur affichée est celle de la base, listée ou non");
  assert.match(a, /if \(Object\.keys\(patch\)\.length\) await modifier\("organisations", o\.id, patch\);/);
});

test("Administration : seuls les champs modifiés partent en base, jamais un null sur un champ laissé tel quel (R375-06)", () => {
  const a = lire("src/gestion/js/views/admin.mjs");
  const m = a.match(/const champsOrganisationModifies = [\s\S]*?\n};\n/);
  assert.ok(m, "la règle d'écriture est une fonction à part, testable");
  const f = new Function("indicatifValide", "indicatifDuPays", `${m[0]} return champsOrganisationModifies;`)(E.indicatifValide, E.indicatifDuPays);
  assert.deepEqual(f({ pays: "LK", indicatif: "+94" }, { pays: "LK", indicatif: "+94" }), {}, "rien touché : rien n'est écrit");
  assert.deepEqual(f({ pays: null, indicatif: null }, { pays: "", indicatif: "" }), {}, "vide reste vide sans écriture");
  assert.deepEqual(f({ pays: "LK", indicatif: "+94" }, { pays: "PT", indicatif: "+94" }), { pays: "PT" }, "le pays seul change, l'indicatif tapé est gardé");
  assert.deepEqual(f({ pays: null, indicatif: null }, { pays: "PT", indicatif: "" }), { pays: "PT", indicatif: "+351" }, "un pays choisi donne son indicatif");
  assert.deepEqual(f({ pays: "PT", indicatif: "+351" }, { pays: "", indicatif: "" }), { pays: null, indicatif: null }, "vider volontairement écrit null");
  assert.deepEqual(f({ pays: "TH", indicatif: "+66" }, { pays: "TH", indicatif: " +66 " }), {}, "espaces ignorés");
  assert.match(a, /const patch = champsOrganisationModifies\(o, \{ pays: pays\.value, indicatif: indicatif\.value \}\);/);
  assert.doesNotMatch(a, /modifier\("organisations", o\.id, \{ pays: pays\.value \|\| null/, "plus d'écriture systématique des deux champs");
});

test("début du jour : un passage à l'heure d'été qui saute minuit commence le jour à 01:00, pas à 23:00 la veille (R375-08)", () => {
  const ctx = (fuseau) => E.contexteDe({ fuseau, pays: null, indicatif: null, locale: null, devise: null });
  for (const [z, j, attendu] of [["America/Santiago", "2026-09-06", "2026-09-06T04:00:00.000Z"], ["America/Havana", "2027-03-14", "2027-03-14T05:00:00.000Z"]]) {
    const d = E.debutJourLocal(ctx(z), new Date(`${j}T18:00:00Z`));
    assert.equal(d, attendu, z);
    assert.equal(E.jourLocal(ctx(z), new Date(d)), j, `${z} : le début est bien dans le jour`);
    assert.equal(E.jourLocal(ctx(z), new Date(Date.parse(d) - 1)), new Date(Date.parse(`${j}T12:00:00Z`) - 864e5).toISOString().slice(0, 10), `${z} : la milliseconde d'avant est la veille`);
  }
  // Les fuseaux ordinaires et Zwald ne bougent pas.
  for (const [z, j, attendu] of [["Europe/Lisbon", "2026-03-29", "2026-03-29T00:00:00.000Z"], ["Asia/Bangkok", "2026-11-30", "2026-11-29T17:00:00.000Z"], ["Pacific/Tongatapu", "2026-11-30", "2026-11-30T11:00:00.000Z"], ["Asia/Kathmandu", "2026-11-30", "2026-11-29T18:15:00.000Z"]]) {
    assert.equal(E.debutJourLocal(ctx(z), new Date(`${j}T12:00:00Z`)), attendu, z);
  }
  assert.equal(F.debutJourLocal(ctx("America/Santiago"), new Date("2026-09-06T18:00:00Z")), "2026-09-06T04:00:00.000Z", "copie des fonctions identique");
});

test("migration 161 : pays et devise dans des listes fermées ISO, locale BCP 47, garde avant écriture, retour vers la 157 (R375-09)", () => {
  const m = lire("docs/gestion/migration-161-contexte-contraintes.sql");
  const m157 = lire("docs/gestion/migration-157-contexte-organisation.sql");
  assert.match(m157, /check \(pays is null or pays ~ '\^\[A-Z\]\{2\}\$'\);/, "la 157 (en production, gelée) garde ses contraintes de forme");
  assert.ok(m.indexOf("raise exception") < m.indexOf("alter table organisations drop constraint"), "la garde passe avant toute écriture");
  for (const c of ["pays", "devise", "locale"]) assert.match(m, new RegExp(`organisations\\.${c} « % »`), `la garde nomme ${c} et sa valeur`);
  const r = lire("docs/gestion/retour-161-contexte-contraintes.sql");
  for (const l of m157.split("\n").filter((x) => /organisations_(pays|locale|devise)_format/.test(x))) assert.ok(r.includes(l), "retour : " + l.slice(0, 60));
  const liste = (nom) => m.match(new RegExp(`constraint organisations_${nom}_format check \\(${nom} is null or ${nom} = any \\(array\\[([\\s\\S]*?)\\]\\)\\)`))[1].match(/'([A-Z]+)'/g).map((x) => x.slice(1, -1));
  const pays = liste("pays");
  const devises = liste("devise");
  assert.equal(pays.length, 249, "ISO 3166-1 alpha-2");
  assert.equal(new Set(pays).size, 249);
  for (const c of Object.keys(E.PAYS)) assert.ok(pays.includes(c), `les pays proposés à la mise en route sont tous dans la liste (${c})`);
  for (const c of ["UK", "EU", "XK", "QO", "SU", "ZZ"]) assert.ok(!pays.includes(c), `${c} n'est pas un code de pays ISO`);
  assert.deepEqual(devises, Intl.supportedValuesOf("currency"));
  for (const c of ["THB", "CHF", "EUR", "USD", "LKR"]) assert.ok(devises.includes(c), c);
  const locale = new RegExp(m.match(/organisations_locale_format check \(locale is null or locale ~ '([^']+)'\)/)[1]);
  for (const l of ["fr-CH", "en-GB", "pt-PT", "es-419", "zh-Hant-TW", "sr-Latn", "de"]) assert.ok(locale.test(l), l);
  for (const l of ["pt_PT", "PT", "fr-ch", "zh-hant-TW"]) assert.ok(!locale.test(l), l);
  assert.equal(E.contexteDe({ fuseau: "UTC", pays: null, indicatif: null, locale: "es-419", devise: null }).locale, "es-419", "l'écran accepte la même forme");
  assert.equal(E.contexteDe({ fuseau: "UTC", pays: null, indicatif: null, locale: "zh-Hant-TW", devise: null }).locale, "zh-Hant-TW");
});

test("Administration : le fuseau enregistré est toujours proposé, « Enregistrer » sans rien toucher le renvoie tel quel (AU-05, R375-11)", () => {
  const a = lire("src/gestion/js/views/admin.mjs");
  const courts = a.match(/const FUSEAUX_COURTS = \[[^\]]*\];/)[0];
  const src = a.match(/const fuseaux = \(actuel = ""\) => \{[\s\S]*?\n\};/)[0];
  const fuseaux = new Function(`${courts}\n${src}\nreturn fuseaux;`)();
  for (const z of ["UTC", "Asia/Bangkok", "Europe/Lisbon", "America/Nuuk"]) assert.ok(fuseaux(z).includes(z), z);
  assert.equal(new Set(fuseaux("UTC")).size, fuseaux("UTC").length, "sans doublon");
  assert.match(a, /fuseaux\(o\.fuseau\)/, "la liste reçoit le fuseau de la ligne lue");
  assert.match(a, /fuseau: fuseau\.value/, "le formulaire renvoie la valeur choisie, donc celle de la base si rien n'a bougé");
});
