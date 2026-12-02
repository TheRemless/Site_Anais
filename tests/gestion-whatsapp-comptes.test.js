// Comptes WhatsApp par organisation (lot L10, supabase/functions/whatsapp/comptes.js) : routage d'un événement Telnyx vers une organisation
// et expéditeur d'un envoi. Logique pure : aucune base, aucun réseau. La même logique tourne sur PGlite avec un faux Telnyx dans
// docs/gestion/verif-whatsapp-comptes.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { citeParEvenement, router, idPourOrganisation, finDeNumero, expediteur, brutPourNumeros, repliEnvironnement, lireComptes, lireCompte } from "../supabase/functions/whatsapp/comptes.js";
import { lireEnveloppe } from "../supabase/functions/whatsapp/calc.js";
import { interpreterWaba } from "../supabase/functions/whatsapp/manquants.js";

const A = "aaaaaaaa-0000-4000-8000-00000000000a";
const B = "bbbbbbbb-0000-4000-8000-00000000000b";
const C = "cccccccc-0000-4000-8000-00000000000c";
const NA = "+15550000001";
const NB = "+15550000002";
const NC = "+15550000003";
const comptes = [
  { id: "ca", organisation_id: A, numero_e164: NA, profil_messagerie: "profil-a", statut: "actif" },
  { id: "cb", organisation_id: B, numero_e164: NB, profil_messagerie: "profil-b", statut: "actif" },
  { id: "cc", organisation_id: C, numero_e164: NC, profil_messagerie: null, statut: "en_synchro" },
];
const recu = (to, extra = {}) => ({ type: "message.received", payload: { type: "WHATSAPP", from: { phone_number: "+447700900001" }, to: [{ phone_number: to }], ...extra } });

test("routage : le numéro appelé décide, chaque agence reçoit les siens", () => {
  for (const [n, org] of [[NA, A], [NB, B], [NC, C]]) {
    const d = router(citeParEvenement(recu(n)), comptes, { organisation: A, numeroAppris: NA });
    assert.deepEqual(d.organisations.map((o) => [o.organisation, o.par]), [[org, "numero"]], n);
  }
  // Format différent du même numéro (Meta sans « + », espaces) : normalisé une fois.
  assert.equal(router(citeParEvenement(recu("1 555 000 0002")), comptes, null).organisations[0].organisation, B);
  // Écho (réponse depuis l'app) et statut : notre numéro est l'expéditeur.
  assert.equal(router(citeParEvenement({ type: "message.echo", payload: { from: { phone_number: NB }, to: [{ phone_number: "+447700900001" }] } }), comptes, null).organisations[0].organisation, B);
  assert.equal(router(citeParEvenement({ type: "message.finalized", payload: { id: "tx-1", direction: "outbound", from: { phone_number: NC }, to: [{ phone_number: "+44", status: "delivered" }] } }), comptes, null).organisations[0].organisation, C);
});

test("routage : numéro inconnu, mal formé, compte retiré, conflit numéro et profil : jamais rangé chez une autre agence", () => {
  const repliPose = { organisation: A, numeroAppris: NA };
  assert.deepEqual(router(citeParEvenement(recu("+15559999999")), comptes, repliPose), { ignore: "numero_inconnu" });
  assert.deepEqual(router(citeParEvenement(recu("pas un numéro")), comptes, repliPose), { ignore: "sans_numero" });
  assert.deepEqual(router(citeParEvenement(recu(undefined)), comptes, repliPose), { ignore: "sans_numero" });
  const retire = [...comptes.slice(0, 2), { ...comptes[2], statut: "retire" }];
  assert.deepEqual(router(citeParEvenement(recu(NC)), retire, repliPose), { ignore: "compte_retire" });
  assert.deepEqual(router(citeParEvenement(recu(NA, { messaging_profile_id: "profil-b" })), comptes, repliPose), { ignore: "conflit" });
  // Profil seul (numéro absent) : le compte du profil.
  assert.equal(router(citeParEvenement({ type: "whatsapp.account.update", payload: { messaging_profile_id: "profil-b", event: "ACCOUNT_RECONNECTED" } }), comptes, repliPose).organisations[0].organisation, B);
  // Profil d'un compte et numéro inconnu cité : refusé.
  assert.deepEqual(router(citeParEvenement(recu("+15559999999", { messaging_profile_id: "profil-b" })), comptes, repliPose), { ignore: "conflit" });
});

test("repli d'environnement : seulement tant que le numéro de son organisation n'est pas posé, et jamais pour un autre numéro appris", () => {
  // Avant la migration 233 (table absente) : comme avant le lot, tout va à l'organisation de repli si le numéro est le sien ou inconnu.
  assert.equal(router(citeParEvenement(recu(NA)), null, { organisation: A, numeroAppris: NA }).organisations[0].par, "repli");
  assert.equal(router(citeParEvenement(recu(NA)), null, { organisation: A, numeroAppris: null }).organisations[0].organisation, A, "premier message : numéro appris ensuite");
  assert.deepEqual(router(citeParEvenement(recu(NB)), null, { organisation: A, numeroAppris: NA }), { ignore: "numero_inconnu" }, "un autre numéro du compte Telnyx n'arrive jamais chez Zwald");
  // 233 passée, compte de A sans numéro (« a_connecter ») : repli ; B posé reçoit les siens.
  const sansNumeroA = [{ ...comptes[0], numero_e164: null, profil_messagerie: null, statut: "a_connecter" }, comptes[1]];
  assert.equal(router(citeParEvenement(recu(NA)), sansNumeroA, { organisation: A, numeroAppris: NA }).organisations[0].par, "repli");
  assert.equal(router(citeParEvenement(recu(NB)), sansNumeroA, { organisation: A, numeroAppris: NA }).organisations[0].organisation, B);
  // Numéro de A posé : plus de repli, un numéro inconnu est ignoré.
  assert.deepEqual(router(citeParEvenement(recu("+15559999999")), comptes, { organisation: A, numeroAppris: NA }), { ignore: "numero_inconnu" });
  // Statut sans numéro reconnu : l'organisation du message sortant, trouvée par son id.
  const statut = citeParEvenement({ type: "message.sent", payload: { id: "tx-9", direction: "outbound", to: [{ status: "sent" }] } });
  assert.equal(statut.telnyxId, "tx-9");
  assert.deepEqual(router(statut, comptes, { organisation: A, numeroAppris: NA }), { ignore: "sans_numero" });
  assert.equal(router(statut, comptes, { organisation: A, numeroAppris: NA }, { organisationDuMessage: C }).organisations[0].organisation, C);
});

test("lot du compte WhatsApp : chaque organisation ne garde que les « value » de ses numéros", () => {
  const corps = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [
    { field: "messages", value: { metadata: { display_phone_number: NA.slice(1) }, messages: [{ from: "447700900001", id: "wamid.A", type: "text", text: { body: "pour A" } }] } },
    { field: "messages", value: { metadata: { display_phone_number: NB.slice(1) }, messages: [{ from: "447700900002", id: "wamid.B", type: "text", text: { body: "pour B" } }] } },
  ] }] });
  const ev = lireEnveloppe(corps);
  const d = router(citeParEvenement(ev), comptes, null);
  assert.deepEqual(d.organisations.map((o) => o.organisation).sort(), [A, B].sort());
  const pourA = brutPourNumeros(ev.brut, d.organisations.find((o) => o.organisation === A).numeros);
  assert.doesNotMatch(JSON.stringify(pourA), /pour B|wamid\.B/, "rien de B sur la ligne de A");
  const actions = interpreterWaba({ type: ev.type, payload: pourA.data.payload, survenu_le: null }, { numero: NA });
  assert.ok(JSON.stringify(actions).includes("wamid.A"));
  assert.equal(idPourOrganisation(ev.id, A, true), `${ev.id}:${A}`);
  assert.equal(idPourOrganisation(ev.id, A, false), ev.id, "un seul destinataire : l'id d'avant le lot (déduplication inchangée)");
  assert.match(idPourOrganisation(ev.id, A, true), /^[A-Za-z0-9._:-]{1,100}$/, "accepté par la contrainte de whatsapp_evenements.id");
});

test("journal des ignorés : jamais le numéro entier", () => {
  assert.equal(finDeNumero(citeParEvenement(recu("+15559998877"))), "8877");
  assert.equal(finDeNumero(citeParEvenement(recu(undefined))), null);
});

test("expéditeur : le compte de l'organisation, le profil d'environnement seulement pour l'organisation de repli", () => {
  const repli = repliEnvironnement(A, { organisation: undefined, profil: "profil-env" });
  assert.deepEqual(repli, { organisation: A, profil: "profil-env" });
  assert.deepEqual(expediteur({ organisation: B, compte: comptes[1], repli }), { ok: true, numero: NB, profil: "profil-b" });
  // Zwald avant sa ligne : numéro appris, profil d'environnement (comme avant le lot).
  assert.deepEqual(expediteur({ organisation: A, compte: null, numeroAppris: NA, repli }), { ok: true, numero: NA, profil: "profil-env" });
  // Une autre agence sans profil : jamais le profil de Zwald.
  assert.deepEqual(expediteur({ organisation: C, compte: comptes[2], repli }), { ok: false, erreur: "non_configure" });
  assert.deepEqual(expediteur({ organisation: B, compte: null, numeroAppris: NB, repli }), { ok: false, erreur: "non_configure" });
  // Le compte d'une autre organisation, un compte retiré, aucun numéro : refus.
  assert.equal(expediteur({ organisation: B, compte: comptes[0], repli }).ok, false);
  assert.equal(expediteur({ organisation: B, compte: { ...comptes[1], statut: "retire" }, repli }).ok, false);
  assert.deepEqual(expediteur({ organisation: A, compte: null, numeroAppris: null, repli }), { ok: false, erreur: "numero_inconnu" });
});

test("lectures : table absente (233 pas passée) = aucun compte ; autre erreur = panne, jamais « aucun compte »", async () => {
  const client = (r) => ({ from: () => { const q = { select: () => q, eq: () => q, neq: () => q, maybeSingle: async () => r, then: (ok) => Promise.resolve(r).then(ok) }; return q; } });
  assert.deepEqual(await lireComptes(client({ data: null, error: { code: "42P01" } })), { ok: true, comptes: null });
  assert.deepEqual(await lireComptes(client({ data: null, error: { code: "PGRST205" } })), { ok: true, comptes: null });
  assert.deepEqual(await lireComptes(client({ data: null, error: { code: "57014" } })), { ok: false });
  assert.deepEqual(await lireCompte(client({ data: null, error: { code: "08006" } }), A), { ok: false });
});

test("branchements : webhook, reprise, envoi, nuit passent par l'organisation routée ; plus de constante d'organisation", () => {
  const lire = (f) => fs.readFileSync(new URL(`../supabase/functions/${f}`, import.meta.url), "utf8");
  const wa = lire("whatsapp/index.ts");
  assert.doesNotMatch(wa, /const ORGANISATION =/);
  assert.match(wa, /route = await organisationsDe\(db, ev\)/);
  assert.match(wa, /await ignorer\(db, ev, route\.ignore as string, route\.cite\);\n\s+return repondre\(REPONSES\.ok\);/, "inconnu : 200 sans rien ranger, Telnyx ne rejoue pas");
  assert.match(wa, /organisation_id: org, brut: plusieurs \? brutPourNumeros\(ev\.brut, numeros\) : ev\.brut/);
  assert.match(wa, /for \(const org of await organisationsServies\(cron\)\)/);
  assert.match(wa, /\.eq\("whatsapp_conversations\.organisation_id", org\)\.or\(ids\)/, "un statut ne touche qu'un message de l'organisation");
  const envoi = lire("whatsapp-envoi/index.ts");
  assert.match(envoi, /if \(!verrou\.organisation \|\| conv\.organisation_id !== verrou\.organisation\) return json\(\{ erreur: "droit_manquant" \}, 403\);/);
  assert.match(envoi, /const de = await expediteurDe\(admin, conv\.organisation_id, REPLI\);/);
  for (const f of ["whatsapp-envoi/voucher.js", "whatsapp-envoi/piece.js"]) {
    assert.match(lire(f), /if \(!ctx\.organisationAppelant \|\| conv\.organisation_id !== ctx\.organisationAppelant\) return rep\(403, \{ erreur: "droit_manquant" \}\);/, f);
    assert.match(lire(f), /const de = await ctx\.expediteur\(conv\.organisation_id\);/, f);
  }
  assert.match(lire("whatsapp/nuit.ts"), /const de = await expediteurDe\(db, organisation, repli\)/);
});

test("R400-05 : une autre agence, tri sur son entreprise ou mots de Zwald : les étapes se calculent, une clé hors du numéro tombe dans « inconnu »", async () => {
  const { faitsAvancee } = await import("../supabase/functions/whatsapp/etapes.js");
  const m = (sens, texte, min) => ({ id: `m${min}`, sens, type: "text", texte, medias: [], envoye_le: new Date(Date.UTC(2026, 11, 2, 10, min)).toISOString() });
  const messages = [m("entrant", "Price for a transfer to the airport tomorrow?", 0), m("sortant", "The transfer is 1,500 THB.", 5)];
  const conv = (tri) => ({ id: "c", reponses: "auto", type_contact: null, partenaire_id: null, tri });
  // Tri sur l'entreprise de l'agence : ses faits sous sa clé, plus d'exception.
  const a = faitsAvancee(conv({ motif: "demande_client", entreprise: "ent-b" }), messages, "2026-12-02T11:00:00Z", { cles: ["ent-b"] });
  assert.ok(a.par && !Object.keys(a.par).some((k) => !["ent-b", "inconnu"].includes(k)), JSON.stringify(a.par));
  // Sans tri, les mots rendraient une clé de Zwald : hors du numéro, elle tombe dans « inconnu ».
  const b = faitsAvancee(conv(null), messages, "2026-12-02T11:00:00Z", { cles: ["ent-b"] });
  assert.deepEqual(Object.keys(b.par || {}), ["inconnu"]);
  // Zwald, sans liste (démonstration) ou avec la sienne : inchangé.
  const z = faitsAvancee(conv(null), messages, "2026-12-02T11:00:00Z", { cles: ["secret", "taxi"] });
  assert.ok(z.par && z.par.taxi && z.par.taxi.prix_le, JSON.stringify(z.par));
});

test("quota IA (lot L9) : pris sur l'organisation de la conversation, rangée par le numéro appelé ; aucun repli d'organisation", () => {
  const lire = (f) => fs.readFileSync(new URL(`../supabase/functions/${f}`, import.meta.url), "utf8");
  assert.match(lire("_socle/quota.js"), /reserverQuota\(db, \{ org: conv && conv\.organisation_id, famille: "whatsapp"/);
  assert.doesNotMatch(lire("_socle/quota.js"), /WHATSAPP_ORGANISATION/);
  // La conversation passée à la préparation est relue en base par son id, après whatsapp_ranger(org) : l'organisation routée.
  assert.match(lire("whatsapp/index.ts"), /db\.rpc\("whatsapp_ranger", \{ org, tel:/);
  assert.match(lire("whatsapp/index.ts"), /enFond\(apresMessageClient\(db, data\.conversation_id, data\.message_id\)\)/);
});
