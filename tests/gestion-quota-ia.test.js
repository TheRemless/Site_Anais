// Quota IA par organisation (lot L9, migration 231) : ce que voit l'écran d'une agence et de l'éditeur, la forme du refus des fonctions edge,
// le repli des secrets, et l'absence du nom du fournisseur chez un client. La base elle-même : docs/gestion/verif-quota-ia.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { etatQuota, contactQuota, dateReprise, messageQuotaAtteint, bandeauQuota, lignesEditeur, reglageDepuisFormulaire } from "../src/gestion/js/quota-ia-calc.mjs";
import { refusQuota, limiteRetenue, secretsRepli, reserverQuota, contactSur, definirRepliWhatsapp } from "../supabase/functions/_socle/quota.js";
import { messageQuota, planAlertes, envoiResume, messageBudget } from "../supabase/functions/assistant/budget.js";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("écran d'une agence : un pourcentage, la remise à zéro, les demandes, jamais un montant", () => {
  const Q = etatQuota({ option: true, regle: true, pct: 82, seuil: 80, atteint: false, reprise: "2026-12-01", demandes: 41, dollars: false, cout: 41, plafond: 50 });
  assert.equal(Q.pct, 82);
  assert.equal(Q.alerte, true);
  assert.equal(Q.cout, null, "un montant glissé dans la réponse n'est jamais repris");
  assert.equal(Q.plafond, null);
  assert.equal(etatQuota({ pct: 250, seuil: 80, regle: true }).barre, 100);
  assert.equal(etatQuota(null), null);
  const D = etatQuota({ pct: 10, dollars: true, cout: 5, plafond: 50, peut_regler: true });
  assert.equal(D.cout, 5);
  assert.equal(D.peutRegler, true);
});

test("date de remise à zéro en toutes lettres, en français et en anglais", () => {
  assert.equal(dateReprise("2026-12-01", "fr"), "1er décembre");
  assert.equal(dateReprise("2027-01-01T00:00:00Z", "en"), "1 January");
  assert.equal(dateReprise("2026-12-15", "fr"), "15 décembre");
  assert.equal(dateReprise("", "fr"), "");
});

test("contact de l'éditeur : https, mailto ou tel seulement", () => {
  assert.deepEqual(contactQuota({ libelle: "Support", lien: "https://exemple.test/contact" }), { libelle: "Support", lien: "https://exemple.test/contact" });
  assert.deepEqual(contactQuota({ libelle: "Support", lien: "javascript:alert(1)" }), { libelle: "Support", lien: null });
  assert.deepEqual(contactQuota({ lien: "mailto:aide@exemple.test" }), { libelle: "aide@exemple.test", lien: "mailto:aide@exemple.test" });
  assert.equal(contactQuota(null), null);
  assert.deepEqual(contactSur({ libelle: "Support", lien: "javascript:x" }), { libelle: "Support", lien: null });
});

test("arrêt de l'Assistant et bandeau : la date de retour, sans montant", () => {
  const m = messageQuotaAtteint({ reprise: "2026-12-01" }, "fr");
  assert.match(m.cle, /L'Assistant reprend le \{jour\}/);
  assert.equal(m.valeurs.jour, "1er décembre");
  assert.match(messageQuotaAtteint({}, "fr").cle, /pas encore de quota/);
  assert.equal(bandeauQuota(etatQuota({ regle: true, pct: 50, seuil: 80 })), null);
  assert.equal(bandeauQuota(etatQuota({ regle: true, pct: 85, seuil: 80 })).niveau, "seuil");
  assert.equal(bandeauQuota(etatQuota({ regle: true, pct: 100, seuil: 80, atteint: true, reprise: "2026-12-01" })).niveau, "atteint");
  assert.equal(bandeauQuota(etatQuota({ regle: true, pct: 100, seuil: 80, atteint: true, dollars: true })), null, "qui voit les dollars garde le bandeau d'avant");
});

test("refus des fonctions edge : Zwald garde « plafond_du_mois », une agence reçoit « quota_atteint » sans montant", () => {
  assert.deepEqual(refusQuota({ raison: "quota_atteint", dollars: true, plafond: 50, cout: 51.234, reprise: "2026-12-01" }), { statut: 429, corps: { erreur: "plafond_du_mois", plafond: 50, depense: 51.23, reprise: "2026-12-01" } });
  const a = refusQuota({ raison: "quota_atteint", dollars: false, plafond: 10, cout: 12, reprise: "2026-12-01", contact: { libelle: "Support", lien: "https://exemple.test" } });
  assert.equal(a.corps.erreur, "quota_atteint");
  assert.ok(!("plafond" in a.corps) && !("depense" in a.corps));
  assert.deepEqual(refusQuota({ raison: "option_inactive" }), { statut: 403, corps: { erreur: "option_inactive", option: "assistant" } });
  assert.equal(refusQuota({ raison: "quota_non_regle" }).corps.reprise, null);
  assert.deepEqual(refusQuota({ raison: "plafond_whatsapp" }).corps, { erreur: "limite" });
  assert.deepEqual(refusQuota({ raison: "base" }), { statut: 500, corps: { erreur: "base" } });
});

test("limites : la colonne du quota, sinon le secret d'avant, sinon le défaut", () => {
  assert.equal(limiteRetenue({ agent_limite_jour: 12 }, "agent_limite_jour", 60, { agent_limite_jour: 75 }), 12);
  assert.equal(limiteRetenue({ agent_limite_jour: null }, "agent_limite_jour", 60, { agent_limite_jour: 75 }), 75);
  assert.equal(limiteRetenue(null, "agent_limite_jour", 60, {}), 60);
  assert.equal(limiteRetenue({ ameliorations_limite_jour: 0 }, "ameliorations_limite_jour", 3, {}), 0, "zéro est une limite voulue");
  assert.deepEqual(secretsRepli(() => ""), { plafond: null, wa_plafond_mois: null, agent_limite_jour: null, assistant_limite_jour: null, ameliorations_limite_jour: null });
  assert.equal(secretsRepli((n) => (n === "AGENT_LIMITE_JOUR" ? "61" : "")).agent_limite_jour, 61);
});

test("sans la migration 231 (R399-03) : le contrôle d'avant chez l'éditrice, aucun dollar ailleurs, WhatsApp de l'éditrice ouvert", async () => {
  const absente = { code: "PGRST202", message: "Could not find the function" };
  const db = (cout) => ({ rpc: async (nom) => (nom === "assistant_cout_depuis" ? { data: cout, error: null } : nom === "organisation_editrice" ? { data: "Z", error: null } : { data: null, error: absente }) });
  assert.equal((await reserverQuota(db(10), { org: "Z", famille: "agent" })).ok, true);
  const z = await reserverQuota(db(60), { org: "Z", famille: "agent" });
  assert.deepEqual(refusQuota(z).corps.erreur, "plafond_du_mois");
  const a = await reserverQuota(db(60), { org: "A", famille: "banque" });
  assert.equal(a.raison, "quota_atteint");
  assert.equal(refusQuota(a).corps.erreur, "quota_atteint", "une agence ne reçoit jamais la dépense de la plateforme");
  assert.ok(!("depense" in refusQuota(a).corps));
  definirRepliWhatsapp(async () => true);
  assert.equal((await reserverQuota(db(0), { org: "Z", famille: "whatsapp" })).ok, true, "WhatsApp de l'éditrice : le contrôle d'avant");
  assert.equal((await reserverQuota(db(0), { org: "A", famille: "whatsapp" })).ok, false, "WhatsApp d'une autre organisation : fermé");
  definirRepliWhatsapp(async () => false);
  assert.equal((await reserverQuota(db(0), { org: "Z", famille: "whatsapp" })).raison, "plafond_whatsapp");
  definirRepliWhatsapp(null);
  assert.equal((await reserverQuota({ rpc: async () => ({ data: null, error: { code: "XX000", message: "panne" } }) }, { org: "o", famille: "agent" })).raison, "base");
  assert.equal((await reserverQuota(db(0), { org: null, famille: "agent" })).raison, "option_inactive");
  await assert.rejects(reserverQuota(db(0), { org: "o", famille: "autre" }));
});

test("alertes : une agence reçoit un pourcentage, l'éditeur un résumé en dollars, sans doublon ni fuite", () => {
  const profils = [
    { user_id: "ed", actif: true, plateforme: true, organisation_id: "Z" },
    { user_id: "zadmin", actif: true, super_admin: true, organisation_id: "Z" },
    { user_id: "aadmin", actif: true, super_admin: true, organisation_id: "A" },
    { user_id: "badmin", actif: true, super_admin: true, organisation_id: "B" },
  ];
  const bilan = [
    { organisation_id: "Z", nom: "Zwald", editrice: true, dollars: true, cout: 45, plafond: 50, seuil: 80, mois: "2026-11", reprise: "2026-12-01" },
    { organisation_id: "A", nom: "Agence A", dollars: false, cout: 10, plafond: 10, seuil: 80, mois: "2026-11", reprise: "2026-12-01" },
    { organisation_id: "B", nom: "Agence B", dollars: false, cout: 1, plafond: 10, seuil: 80, mois: "2026-11", reprise: "2026-12-01" },
  ];
  const p = planAlertes({ bilan, editrice: "Z", profils, maintenant: Date.parse("2026-11-20T05:00:00Z") });
  assert.deepEqual(p.cles, ["Z:2026-11:80:50", "A:2026-11:100:10"]);
  const z = p.envois.find((x) => x.organisation === "Z");
  assert.deepEqual(z.cible, { personnes: ["zadmin"], plateforme: true });
  assert.equal(z.type, "plateforme.budget");
  const a = p.envois.find((x) => x.organisation === "A");
  assert.deepEqual(a.cible, { personnes: ["aadmin"] });
  assert.equal(a.type, "quota.atteint");
  assert.doesNotMatch(JSON.stringify(a.texte("fr")) + JSON.stringify(a.texte("en")), /\$|Anthropic|Claude|console/);
  const r = envoiResume(p.envois, "Z");
  assert.deepEqual(r.cible, { plateforme: true });
  assert.match(r.texte("fr").corps, /Agence A : 100 % \(10,00 \$ \/ 10,00 \$\), arrêtée/);
  assert.equal(envoiResume(p.envois.filter((x) => x.organisation === "Z"), "Z"), null, "l'alerte de l'éditrice ne se répète pas dans le résumé");
  // Zwald : le texte d'avant, mot pour mot.
  assert.equal(z.texte("fr").titre, messageBudget("seuil", { cout: 45, plafond: 50, pct: 90, langue: "fr" }).title);
  assert.match(messageQuota("plafond", { reprise: "2026-12-01", langue: "fr" }).body, /jusqu'au 1er décembre/);
  const credit = planAlertes({ bilan, editrice: "Z", profils, creditEpuise: true }).envois.find((x) => x.type === "plateforme.credit");
  assert.deepEqual(credit.cible, { personnes: ["zadmin"], plateforme: true });
});

test("écran de l'éditeur : une ligne par organisation et un réglage borné", () => {
  const L = lignesEditeur([
    { organisation_id: "Z", nom: "Zwald", option: true, regle: true, plafond: 50, seuil: 80, cout: 41, demandes: 120 },
    { organisation_id: "A", nom: "Agence", option: true, regle: false, plafond: null, cout: 0 },
    { organisation_id: "S", nom: "Sans", option: false, regle: false },
  ]);
  assert.deepEqual(L.map((l) => [l.pct, l.niveau]), [[82, "seuil"], [null, "non_regle"], [null, "sans_option"]]);
  assert.deepEqual(reglageDepuisFormulaire({ ia_plafond_mois: "60", ia_seuil_alerte_pct: "80", agent_limite_jour: "" }, { ia_plafond_mois: 50, ia_seuil_alerte_pct: 80, agent_limite_jour: 60 }), { reglage: { ia_plafond_mois: 60, agent_limite_jour: null } });
  assert.ok(reglageDepuisFormulaire({ ia_plafond_mois: "2000" }).erreur);
  assert.ok(reglageDepuisFormulaire({ ia_seuil_alerte_pct: "" }).erreur);
  assert.ok(reglageDepuisFormulaire({ agent_limite_jour: "2.5" }).erreur);
});

test("le nom du fournisseur et des modèles n'apparaît dans aucun texte d'écran d'un client, sauf l'alerte de l'éditeur", async () => {
  const { EN } = await import("../src/gestion/js/i18n-en.mjs");
  const fournisseur = /Anthropic|\bClaude\b|\bHaiku\b|\bSonnet\b|\bOpus\b/;
  const exception = /console Anthropic/;
  const fautifs = Object.entries(EN).filter(([fr, en]) => (fournisseur.test(fr) || fournisseur.test(en)) && !exception.test(fr));
  assert.deepEqual(fautifs, []);
  const editeur = lire("src/gestion/js/views/quota-ia-editeur.mjs");
  assert.equal((editeur.match(/Anthropic/g) || []).length, 1, "la seule alerte de l'éditeur");
  assert.match(editeur, /if \(!\(etat\.moi && etat\.moi\.plateforme\)/);
  // L'Assistant n'envoie le coût et le modèle à l'écran que dans une organisation qui voit ses dollars.
  assert.match(lire("supabase/functions/agent/index.ts"), /\.\.\.\(place\.dollars === true \? \{ cout_usd: ligne\.cout_estime_usd, modele: ligne\.modele \} : \{\}\)/);
});

test("chaque appel au modèle passe par le contrôle du quota", () => {
  assert.match(lire("supabase/functions/agent/index.ts"), /const place = await reserverQuota\(admin, \{ org: optionAssistant\.organisation, famille: "agent", userId \}\);[\s\S]{0,900}const surArret/);
  const assistant = lire("supabase/functions/assistant/index.ts");
  assert.ok(assistant.indexOf("reserverQuota(") < assistant.indexOf("anthropic.beta.messages.create(") && assistant.indexOf("reserverQuota(") > 0);
  const reponse = lire("supabase/functions/whatsapp/reponse.ts");
  assert.match(reponse, /&& \(await quotaWhatsapp\(db, conv\)\);/);
  assert.equal((lire("supabase/functions/whatsapp/suivi.ts").match(/const place = await quotaWhatsapp\(db, conv\);\n\s+if \(!place\) return;/g) || []).length, 2, "promesse et résumé");
  assert.doesNotMatch(reponse + lire("supabase/functions/whatsapp/suivi.ts"), /plafondsOuverts/);
  // Banque (migration 205) : la lecture d'un relevé et le rapprochement passent par controlerBudget(), qui réserve après la limite du jour.
  const banque = lire("supabase/functions/banque/index.ts");
  assert.match(banque, /LIMITE_JOUR\) return json\(\{ erreur: "limite_jour"[\s\S]{0,80}reserverQuota\(admin, \{ org: compte\.organisation_id, famille: "banque", userId \}\)/);
  assert.equal((banque.match(/const refus = await controlerBudget\(\);/g) || []).length, 2, "lecture PDF et rapprochement");
  assert.doesNotMatch(banque, /plafondRetenu|cout >= plafond/);
  for (const f of ["agent/index.ts", "assistant/index.ts", "whatsapp/reponse.ts", "whatsapp/suivi.ts", "ameliorations/index.ts", "rappels/index.ts"]) {
    assert.doesNotMatch(lire(`supabase/functions/${f}`), /Deno\.env\.get\("(AGENT_PLAFOND_MOIS_USD|WHATSAPP_PLAFOND_MOIS_USD|AGENT_LIMITE_JOUR|ASSISTANT_LIMITE_JOUR|AMELIORATIONS_LIMITE_JOUR)"\)/, f);
  }
});

test("décision du 01.12.2026 : qui voit les dollars voit aussi le pourcentage du quota", () => {
  const vue = lire("src/gestion/js/views/assistant-suivi.mjs");
  assert.match(vue, /enDollars \? \[Q \? blocQuota\(Q\) : "", blocCredit\(etatCredit\(budget\), charger\)\] : \[blocQuota\(Q\)\]/);
  assert.match(lire("docs/gestion/migration-231-quota-ia.sql"), /select p_org is not null and p_org = organisation_editrice\(\)/);
});

// Garde-fou (orchestration, 02.12.2026) : tout fichier d'une fonction edge qui crée le client du fournisseur d'IA ou lui écrit en direct
// doit passer par le quota (reserverQuota ou quotaWhatsapp, _socle/quota.js). Un futur lot qui ajoute un appel sans quota fait échouer ce test.
// Seule exception : agent/boucle.js, qui reçoit le client déjà créé par agent/index.ts et whatsapp/reponse.ts, qui contrôlent avant.
// Le contrôle est textuel (R399-16) : il repère le client du SDK, un appel direct à l'API, et aussi toute lecture de la clé du fournisseur
// (ANTHROPIC_API_KEY) ou tout en-tête x-api-key, pour qu'un fetch vers une adresse rangée dans une variable ne passe pas inaperçu. Un
// détour plus obscur (nom de la clé reconstruit, autre fournisseur) lui échapperait : la relecture reste le second filet.
test("aucun appel au fournisseur d'IA dans supabase/functions sans passer par le quota", () => {
  const racine = new URL("../supabase/functions/", import.meta.url);
  const tous = (dossier) => fs.readdirSync(dossier, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tous(new URL(`${e.name}/`, dossier)) : /\.(ts|js|mjs)$/.test(e.name) ? [new URL(e.name, dossier)] : []));
  const sansCommentaires = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const RECOIT_LE_CLIENT = { "agent/boucle.js": "client passé par agent/index.ts et whatsapp/reponse.ts", "agent/relecture.js": "client passé par agent/boucle.js, après le quota et le plafond du mois (agent/index.ts)" };
  const appelants = [];
  const fautifs = [];
  for (const u of tous(racine)) {
    const nom = u.pathname.slice(racine.pathname.length);
    const code = sansCommentaires(fs.readFileSync(u, "utf8"));
    const appelle = /new Anthropic\s*\(|\.messages\.(create|stream)\s*\(|api\.anthropic\.com|ANTHROPIC_API_KEY|x-api-key/i.test(code);
    if (!appelle) continue;
    appelants.push(nom);
    if (RECOIT_LE_CLIENT[nom]) continue;
    if (!/\b(reserverQuota|quotaWhatsapp)\s*\(/.test(code)) fautifs.push(nom);
  }
  assert.deepEqual(fautifs, [], "appel au fournisseur sans contrôle du quota (_socle/quota.js)");
  // Le relevé : si un nouveau fichier appelle le fournisseur, il apparaît ici et la liste se met à jour consciemment.
  assert.deepEqual(appelants.sort(), ["agent/boucle.js", "agent/index.ts", "agent/relecture.js", "assistant/index.ts", "banque/index.ts", "retours/index.ts", "whatsapp/reponse.ts", "whatsapp/suivi.ts"]);
  // Le témoin : le contrôle reconnaît bien un appel sans quota.
  assert.ok(/new Anthropic\s*\(/.test("const a = new Anthropic({ apiKey })") && !/\b(reserverQuota|quotaWhatsapp)\s*\(/.test("const a = new Anthropic({ apiKey })"));
  // Le témoin de la mutation de la relecture : un fetch vers une adresse en variable, avec la clé lue dans l'environnement, est repéré.
  const mutation = 'const u = adresse; await fetch(u, { headers: { "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") } });';
  assert.ok(/new Anthropic\s*\(|\.messages\.(create|stream)\s*\(|api\.anthropic\.com|ANTHROPIC_API_KEY|x-api-key/i.test(mutation));
});

test("R399-05 : un compte éditeur sans entreprise règle les quotas sous « Options des organisations »", () => {
  const o = lire("src/gestion/js/views/options-organisation.mjs");
  assert.match(o, /import \{ blocQuotaEditeur \} from "\.\/quota-ia-editeur\.mjs";/);
  assert.match(o, /const quotas = blocQuotaEditeur\(\);[\s\S]{0,400}contact,\n\s+quotas \|\| ""/);
  assert.match(lire("src/gestion/js/views/quota-ia-editeur.mjs"), /\]\.filter\(Boolean\)\);/, "aucun « null » écrit quand il n'y a pas d'alerte");
});

// R399-07 : les fonctions à redéployer avec ce lot sont toutes celles dont l'empaquetage contient _socle/quota.js (par les imports, de
// proche en proche). La liste est celle de l'ordre de mise en ligne de la PR : une fonction oubliée (whatsapp-preparer) garderait l'ancien
// contrôle, sans quota d'agence.
export const FONCTIONS_A_DEPLOYER_L9 = ["agent", "ameliorations", "assistant", "banque", "rappels", "retours", "whatsapp", "whatsapp-preparer"];
test("R399-07 : chaque fonction qui embarque _socle/quota.js est dans la liste à déployer, et rien d'autre", () => {
  const racine = new URL("../supabase/functions/", import.meta.url);
  const vus = new Map();
  const imports = (chemin) => {
    if (vus.has(chemin)) return vus.get(chemin);
    vus.set(chemin, new Set());
    let code = "";
    try { code = fs.readFileSync(new URL(chemin, racine), "utf8"); } catch { return vus.get(chemin); }
    const dossier = chemin.includes("/") ? chemin.slice(0, chemin.lastIndexOf("/") + 1) : "";
    for (const m of code.matchAll(/(?:import|export)\s[^;]*?from\s+"(\.{1,2}\/[^"]+)"/g)) {
      const cible = new URL(m[1], new URL(dossier, racine)).pathname.slice(racine.pathname.length);
      vus.get(chemin).add(cible);
      for (const c of imports(cible)) vus.get(chemin).add(c);
    }
    return vus.get(chemin);
  };
  const fonctions = fs.readdirSync(racine, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith("_")).map((e) => e.name);
  const avecQuota = fonctions.filter((f) => fs.existsSync(new URL(`${f}/index.ts`, racine)) && imports(`${f}/index.ts`).has("_socle/quota.js")).sort();
  assert.deepEqual(avecQuota, FONCTIONS_A_DEPLOYER_L9);
});

test("R399-08 : au-delà du plafond, une agence lit 100 %, jamais le dépassement", () => {
  assert.equal(etatQuota({ regle: true, pct: 298, seuil: 80, atteint: true }).pctAffiche, 100);
  assert.equal(etatQuota({ regle: true, pct: 42, seuil: 80 }).pctAffiche, 42);
  assert.match(lire("src/gestion/js/views/assistant-suivi.mjs"), /tr\("\{pct\} % utilisés", \{ pct: Q\.pctAffiche \}\)/);
});

test("R399-09 : une agence ne lit ni « Clé API refusée » ni un code d'erreur de l'API", async () => {
  const { libelleStatut } = await import("../src/gestion/js/assistant-suivi-calc.mjs");
  assert.equal(libelleStatut("cle_refusee", false), "Service d'IA mal configuré");
  assert.equal(libelleStatut("erreur_api_400", false), "Erreur du service d'IA");
  assert.equal(libelleStatut("cle_refusee", true), "Clé API refusée", "l'éditeur garde le libellé précis");
  assert.match(lire("src/gestion/js/views/assistant-suivi.mjs"), /technique: enDollars \}\);/);
});

test("R399-01 (suite) : chaque journalEnCours reçoit l'organisation d'une conversation qui existe dans sa portée", () => {
  const r = lire("supabase/functions/whatsapp/reponse.ts");
  // preparerALaDemande ne connaît que lu.conv : un « conv » nu y serait une ReferenceError à l'exécution.
  const corps = r.slice(r.indexOf("export async function preparerALaDemande"), r.indexOf("export async function iaOuverte"));
  assert.match(corps, /journalEnCours\(db, appels, lu\.conv\.organisation_id\)/);
  assert.doesNotMatch(corps, /[^.]\bconv\.organisation_id/);
});

test("R399-10 : aucune place sans appel ne reste 10 minutes (clé absente, tri ou suivi en panne, refus de la préparation à la demande)", () => {
  const r = lire("supabase/functions/whatsapp/reponse.ts");
  assert.ok(r.indexOf('const cle = Deno.env.get("ANTHROPIC_API_KEY");') < r.indexOf("const placeTri = decision ? null : await budgetOuvert(db, conv);"), "la clé avant la place");
  const demande = r.slice(r.indexOf("export async function preparerALaDemande"), r.indexOf("export async function iaOuverte"));
  assert.ok(demande.indexOf('return { erreur: "agent_eteint" }') < demande.indexOf("const place = await budgetOuvert(db, lu.conv);"), "la place après les refus");
  assert.match(demande, /j\.inseree \? undefined : libererQuota\(db, place\)/, "rendue sans ligne seulement");
  assert.match(r, /j\.inseree \? undefined : libererQuota\(db, placeTri\)/);
  assert.equal((lire("supabase/functions/whatsapp/suivi.ts").match(/if \(!j\.inseree\) await libererQuota\(db, place\);/g) || []).length, 2);
  // La place rendue dans chaque sortie (tri, promesse, résumé, préparation, Banque) est jouée dans gestion-ia-comportement.test.js.
});

test("R399-11 : la passe des alertes n'est relancée qu'une fois par minute et par organisation", async () => {
  const { alerteAPropos } = await import("../supabase/functions/_socle/quota.js");
  assert.equal(alerteAPropos("org-essai-11", { maintenant: 1_000 }), true);
  assert.equal(alerteAPropos("org-essai-11", { maintenant: 30_000 }), false);
  assert.equal(alerteAPropos("autre-essai-11", { maintenant: 30_000 }), true, "une autre organisation n'attend pas");
  assert.equal(alerteAPropos("org-essai-11", { maintenant: 61_001 }), true);
  const agent = lire("supabase/functions/agent/index.ts");
  assert.equal((agent.match(/alerteAPropos\(optionAssistant\.organisation\)\) alerterEnFond\(\{\}\)/g) || []).length, 3);
  assert.match(agent, /if \(statut === "credit_epuise"\) alerterEnFond\(\{ credit_epuise: true \}\);/, "le crédit épuisé part toujours");
});

test("R399-12 : un plafond à 0 est atteint, jamais lu comme 50 $", async () => {
  const { etatBudget, alertesBudget } = await import("../supabase/functions/assistant/budget.js");
  assert.deepEqual(etatBudget({ cout: 0, plafond: 0 }), { cout: 0, plafond: 0, seuil: 80, pct: 100, alerte: true, atteint: true });
  assert.equal(etatBudget({ cout: 10, plafond: undefined }).plafond, 50, "sans plafond, le défaut d'avant");
  assert.deepEqual(alertesBudget({ cout: 0, plafond: 0, organisation: "o", mois: "2026-12" }), [{ cle: "o:2026-12:100:0", niveau: "plafond" }]);
});

// R399-15 : hors des fonctions edge, quelques scripts appellent le modèle, hors journal et donc hors quota. Exceptions assumées :
//   - scripts/amelioration-agent/agent.mjs : l'agent des demandes d'amélioration, lancé par GitHub Actions (amelioration-gestion.yml),
//     réservé à l'organisation éditrice (estEditriceLue, auteur et label contrôlés) et limité par ameliorations_limite_jour ; une ligne de
//     journal par passage (coût rapporté par le script) viendra dans un lot à part ;
//   - scripts/eval-agent/run.mjs, scripts/eval-assistant/run-eval.mjs, scripts/eval-whatsapp/run.mjs, scripts/eval-banque/run.mjs et leur
//     client commun scripts/eval-commun/client.mjs : évaluations lancées à la main sur le poste, hors production, plafond par passage.
// Un nouveau script qui appelle le modèle fait échouer ce test : il entre dans cette liste avec sa raison, ou passe par le quota.
test("R399-15 : hors des fonctions edge, seuls les scripts connus appellent le modèle", () => {
  const racine = new URL("../", import.meta.url);
  const tous = (dossier) => fs.readdirSync(dossier, { withFileTypes: true }).flatMap((e) => (e.name === "node_modules" ? [] : e.isDirectory() ? tous(new URL(`${e.name}/`, dossier)) : /\.(ts|js|mjs)$/.test(e.name) ? [new URL(e.name, dossier)] : []));
  const appelants = [...tous(new URL("scripts/", racine)), ...(fs.existsSync(new URL(".github/", racine)) ? tous(new URL(".github/", racine)) : [])]
    .filter((u) => /new Anthropic\s*\(|\.messages\.(create|stream)\s*\(|api\.anthropic\.com|ANTHROPIC_API_KEY|x-api-key/i.test(fs.readFileSync(u, "utf8")))
    .map((u) => u.pathname.slice(racine.pathname.length))
    .sort();
  assert.deepEqual(appelants, ["scripts/amelioration-agent/agent.mjs", "scripts/eval-agent/run.mjs", "scripts/eval-assistant/run-eval.mjs", "scripts/eval-banque/run.mjs", "scripts/eval-commun/client.mjs", "scripts/eval-whatsapp/run.mjs"]);
});
