// Photo ou document joint depuis le champ de saisie WhatsApp (WA-01, médias, migration 137). La logique de la fonction
// (supabase/functions/whatsapp-envoi/piece.js) tourne ici avec une base, un stockage et un Telnyx simulés : aucun appel réseau, aucune clé.
// Puis la logique de l'écran (whatsapp-piece-calc.mjs), la démo et les branchements.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { envoyerPiece } from "../supabase/functions/whatsapp-envoi/piece.js";
import { viderCacheCoexistence } from "../supabase/functions/whatsapp-envoi/voucher.js";
import * as S from "../supabase/functions/whatsapp-envoi/calc.js";
import { expediteurDe } from "../supabase/functions/whatsapp/comptes.js";
import * as P from "../src/gestion/js/whatsapp-piece-calc.mjs";
import { etatMedia } from "../src/gestion/js/whatsapp-calc.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const ORG = "00000000-0000-0000-0000-00000000a000";
const C = "cccccccc-0000-4000-8000-000000000001";
const M = "ffffffff-0000-4000-8000-000000000001";
const E = "eeeeeeee-0000-4000-8000-000000000001";
const ID = "1234abcd-0000-4000-8000-000000000001";
const AUTEUR = "aaaaaaaa-0000-4000-8000-0000000000aa";
const MAINTENANT = Date.parse("2026-11-29T08:00:00Z");
const octets = (...parts) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const bloc = (type, d = []) => [...be32(d.length), ...[...type].map((c) => c.charCodeAt(0)), ...d, 0, 0, 0, 0];
const PNG = octets([0x89], "PNG", [0x0d, 0x0a, 0x1a, 0x0a], bloc("IHDR", [...be32(800), ...be32(600), 8, 6, 0, 0, 0]), bloc("IDAT", [1, 2, 3]), bloc("IEND"));
const PDF = octets("%PDF-1.7\n%âãÏÓ\n1 0 obj\n<<>>\nendobj\n%%EOF");
const ZIP = octets([0x50, 0x4b, 0x03, 0x04], new Array(40).fill(0));
const OLE = octets([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], new Array(40).fill(0));

test("pieceAcceptee : le type vient des octets, jamais du nom seul", () => {
  const im = S.pieceAcceptee(PNG, "capture.png");
  assert.equal(im.ok, true);
  assert.deepEqual([im.genre, im.mime, im.ext, im.largeur, im.hauteur], ["image", "image/png", "png", 800, 600]);
  const pdf = S.pieceAcceptee(PDF, "Programme Koh.pdf");
  assert.deepEqual([pdf.genre, pdf.mime, pdf.nom], ["document", "application/pdf", "Programme Koh.pdf"]);
  assert.equal(S.pieceAcceptee(PDF, "sans-extension").nom, "sans-extension.pdf", "l'extension suit le vrai type");
  assert.equal(S.pieceAcceptee(ZIP, "devis.xlsx").mime, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(S.pieceAcceptee(ZIP, "archive.zip").erreur, "type_non_pris", "une archive n'est pas un document Office");
  assert.equal(S.pieceAcceptee(OLE, "ancien.doc").mime, "application/msword");
  assert.equal(S.pieceAcceptee(new TextEncoder().encode("Bonjour\nà demain"), "note.txt").mime, "text/plain");
  assert.equal(S.pieceAcceptee(octets([0, 1, 2, 3]), "binaire.txt").erreur, "type_non_pris", "un binaire nommé .txt est refusé");
  assert.equal(S.pieceAcceptee(octets("MZ", new Array(20).fill(0)), "facture.pdf").erreur, "type_non_pris", "un exécutable renommé en .pdf est refusé");
  assert.equal(S.pieceAcceptee(octets("<html>"), "page.html").erreur, "type_non_pris");
  assert.equal(S.pieceAcceptee(new Uint8Array(), "x.pdf").erreur, "fichier_invalide");
  assert.equal(S.pieceAcceptee(new Uint8Array(S.PIECE_MAX_OCTETS + 1), "x.pdf").erreur, "fichier_trop_gros");
  assert.equal(S.nomPiece("../../etc/passwd", "pdf"), "etcpasswd.pdf", "aucun chemin dans le nom");
  assert.equal(S.nomPiece("", "pdf"), "document.pdf");
});

test("lireEnvoiPiece : identifiant d'envoi exigé, légende bornée à 1 024 octets", () => {
  assert.deepEqual(S.lireEnvoiPiece({ conversation_id: C, envoi_id: E.toUpperCase(), legende: " Voici le plan \r\n" }), { conversation_id: C, envoi_id: E, legende: "Voici le plan", montants_confirmes: [] });
  assert.equal(S.lireEnvoiPiece({ conversation_id: C }).erreur, "demande_invalide");
  assert.equal(S.lireEnvoiPiece({ conversation_id: "x", envoi_id: E }).erreur, "conversation_invalide");
  assert.equal(S.lireEnvoiPiece({ conversation_id: C, envoi_id: E, legende: "é".repeat(513) }).erreur, "legende_trop_longue");
  assert.ok(S.cheminSortantValide(S.cheminSortant(ORG, ID, "application/pdf", MAINTENANT), ORG), "un document a un chemin que la purge accepte");
  assert.ok(!S.cheminSortantValide(`${ORG}/1-${ID}.exe`, ORG));
  const doc = S.corpsTelnyxDocument({ de: "+1", vers: "+2", lien: "https://x/y", nom: "plan.pdf", legende: "Voici", webhook: "https://w" });
  assert.deepEqual(doc.whatsapp_message, { type: "document", document: { link: "https://x/y", filename: "plan.pdf", caption: "Voici" } });
});

function monde(o = {}) {
  const w = {
    conv: { id: C, organisation_id: ORG, telephone: "+447700900311", entite_id: "s", dossier_id: null, reponses: "auto", type_contact: "client", partenaire_id: null },
    peutEcrire: true,
    dernierEntrant: new Date(MAINTENANT - 10 * 60_000).toISOString(),
    numero: "+447700900100",
    connu: [],
    range: { conversation_id: C, message_id: M, nouveau: true },
    coexistence: { status: 200, corps: { data: { coexistence_state: "active" } } },
    fenetre: { status: 200, corps: { data: { window_active: true, window_expires_at: new Date(MAINTENANT + 3600_000).toISOString() } } },
    envoi: { status: 200, corps: { data: { id: "tx-piece-1" } } },
    ...o,
  };
  const appels = { fetch: [], depots: [], effaces: [], rpc: [], ordre: [], maj: [] };
  const resultat = (e) => {
    const f = Object.fromEntries(e.filtres.map((x) => [x[0], x[1]]));
    if (e.table === "whatsapp_conversations") return { data: f.id === w.conv.id ? w.conv : null, error: null };
    if (e.table === "whatsapp_reglages") return { data: { numero: w.numero }, error: null };
    // Lot L10 : le compte WhatsApp de l'organisation (aucun ici : le numéro appris et le repli, comme avant le lot).
    if (e.table === "whatsapp_comptes") return { data: w.compte ?? null, error: null };
    if (e.table === "whatsapp_messages" && e.op === "update") return (appels.maj.push(e.valeurs), { data: [{ id: M }], error: null });
    if (e.table === "whatsapp_messages" && f.sens === "entrant") return { data: w.dernierEntrant ? [{ sens: "entrant", envoye_le: w.dernierEntrant }] : [], error: null };
    if (e.table === "whatsapp_messages" && f.envoi_id) return { data: w.connu, error: null };
    throw new Error(`requête inattendue ${e.table}`);
  };
  const client = () => {
    const chaine = (table, op, valeurs) => {
      const e = { table, op, valeurs, filtres: [] };
      const q = { select: () => q, order: () => q, limit: () => q, neq: () => q,  eq: (k, v) => (e.filtres.push([k, v]), q), in: () => q, maybeSingle: async () => resultat(e), then: (ok, ko) => Promise.resolve().then(() => resultat(e)).then(ok, ko) };
      return q;
    };
    return {
      from: (t) => ({ select: () => chaine(t, "select"), update: (v) => chaine(t, "update", v) }),
      rpc: async (nom, args) => {
        appels.rpc.push({ nom, args });
        appels.ordre.push(nom);
        if (nom === "whatsapp_peut_ecrire") return { data: w.peutEcrire, error: null };
        if (nom === "whatsapp_ranger_envoi") return w.sans136 && "auteur" in args ? { data: null, error: { code: "PGRST202" } } : { data: w.range, error: null };
        if (nom === "whatsapp_retirer_envoi") return { data: true, error: null };
        throw new Error(nom);
      },
      storage: {
        from: (bucket) => ({
          upload: async (chemin, o2, opts) => (appels.ordre.push("upload"), appels.depots.push({ bucket, chemin, opts }), { data: {}, error: null }),
          remove: async (chemins) => (appels.effaces.push({ bucket, chemins }), { data: [], error: null }),
          createSignedUrl: async (chemin, duree) => ({ data: { signedUrl: `https://projet.supabase.co/storage/v1/object/sign/${bucket}/${chemin}?token=t`, duree }, error: null }),
        }),
      },
    };
  };
  const fetch = async (url, init = {}) => {
    appels.fetch.push({ url, init, depots: appels.depots.length });
    const rep = (x) => {
      if (x === "coupure") throw new Error("réseau");
      return { status: x.status, json: async () => x.corps };
    };
    if (url.endsWith("/v2/messages/whatsapp")) return rep(w.envoi);
    if (url.includes("/conversation_window")) return rep(w.fenetre);
    return rep(w.coexistence);
  };
  const ctx = {
    sb: client(), admin: client(), fetch, cle: "test", webhook: "https://projet.supabase.co/functions/v1/whatsapp", organisationAppelant: ORG, expediteur: (org) => expediteurDe(ctx.admin, org, { organisation: ORG, profil: w.profil ?? null }), auteur: AUTEUR,
    contenuInterne: async (_a, _c, texte) => S.controleEnvoi(texte, { nets: [{ montant: 1500, prestation_id: "p" }], servicesEnCours: new Set(["p"]), prestataires: ["Lazy Day"] }),
    uuid: () => ID, maintenant: () => MAINTENANT, journal: () => {},
  };
  const demande = { conversation_id: C, envoi_id: E, legende: "Voici le plan", montants_confirmes: [], octets: PDF, piece: S.pieceAcceptee(PDF, "plan.pdf") };
  return { w, appels, envoyer: (d = {}) => envoyerPiece(ctx, { ...demande, ...d }) };
}
const telnyx = (a) => a.fetch.filter((x) => x.url.endsWith("/v2/messages/whatsapp"));
beforeEach(() => viderCacheCoexistence());

test("pièce : contrôlée, rangée sous l'identifiant d'envoi avec l'auteur, déposée, envoyée en document, complétée", async () => {
  const m = monde();
  const r = await m.envoyer();
  assert.equal(r.status, 200);
  assert.deepEqual(r.corps, { ok: true, message_id: M, complet: true, envoi_id: E });
  const range = m.appels.rpc.find((x) => x.nom === "whatsapp_ranger_envoi");
  assert.equal(range.args.envoi, E);
  assert.equal(range.args.auteur, AUTEUR, "le brouillon de l'auteur est vidé dans la même transaction (migration 136)");
  assert.equal(range.args.m.type, "document");
  assert.equal(range.args.m.texte, "Voici le plan", "la légende est le texte du message");
  assert.equal(range.args.m.medias[0].statut, "piece");
  assert.equal(range.args.m.medias[0].chemin, undefined, "jamais un chemin du stockage « whatsapp » : le fichier n'est pas gardé");
  assert.ok(m.appels.ordre.indexOf("whatsapp_ranger_envoi") < m.appels.ordre.indexOf("upload"), "rangé avant tout dépôt");
  assert.ok(m.appels.fetch.filter((x) => !x.url.endsWith("/v2/messages/whatsapp")).every((x) => x.depots === 0), "coexistence et fenêtre relues chez Telnyx avant le dépôt");
  assert.equal(m.appels.depots[0].bucket, "whatsapp-sortant");
  assert.equal(m.appels.depots[0].chemin, `${ORG}/${MAINTENANT}-${ID}.pdf`);
  const corps = JSON.parse(telnyx(m.appels)[0].init.body);
  assert.equal(corps.whatsapp_message.type, "document");
  assert.equal(corps.whatsapp_message.document.filename, "plan.pdf");
  assert.equal(corps.whatsapp_message.document.caption, "Voici le plan");
  assert.match(corps.whatsapp_message.document.link, /whatsapp-sortant\/.+&v=\d+$/);
  assert.equal(m.appels.maj[0].telnyx_id, "tx-piece-1");
  assert.equal(m.appels.effaces.length, 0, "le fichier reste jusqu'au statut ou à la purge");
});

test("pièce : une photo part en image", async () => {
  const m = monde();
  const r = await m.envoyer({ octets: PNG, piece: S.pieceAcceptee(PNG, "photo.png"), legende: "" });
  assert.equal(r.status, 200);
  const corps = JSON.parse(telnyx(m.appels)[0].init.body);
  assert.equal(corps.whatsapp_message.type, "image");
  assert.equal("caption" in corps.whatsapp_message.image, false, "sans légende, la photo part seule");
});

test("pièce : refus avant tout dépôt (droit, fenêtre, légende interne, déjà rangée, coexistence)", async () => {
  for (const [o, d, attendu] of [
    [{ peutEcrire: false }, {}, [403, "droit_manquant"]],
    [{ conv: { id: "autre" } }, {}, [403, "droit_manquant"]],
    [{ dernierEntrant: new Date(MAINTENANT - 25 * 3600_000).toISOString() }, {}, [409, "fenetre_fermee"]],
    [{}, { legende: "Le net est 1500" }, [422, "contenu_interne"]],
    [{}, { legende: "Avec Lazy Day demain" }, [422, "contenu_interne"]],
    [{ connu: [{ id: M }] }, {}, [409, "deja_recu"]],
    [{ coexistence: { status: 200, corps: { data: { coexistence_state: "pending" } } } }, {}, [409, "coexistence_inactive"]],
    [{ fenetre: { status: 200, corps: { data: { window_active: false } } } }, {}, [409, "fenetre_fermee"]],
  ]) {
    viderCacheCoexistence();
    const m = monde(o);
    const r = await m.envoyer(d);
    assert.deepEqual([r.status, r.corps.erreur], attendu, JSON.stringify(o) + JSON.stringify(d));
    assert.equal(m.appels.depots.length, 0, "rien n'est déposé");
    assert.equal(telnyx(m.appels).length, 0, "rien ne part");
  }
});

test("pièce : course entre deux appuis, refus sûr de Telnyx, délai dépassé, base sans la 136", async () => {
  let m = monde({ range: { conversation_id: C, message_id: M, nouveau: false, deja_recu: true } });
  let r = await m.envoyer();
  assert.deepEqual([r.status, r.corps.erreur], [409, "deja_recu"]);
  assert.equal(m.appels.depots.length, 0);
  m = monde({ envoi: { status: 422, corps: { errors: [{ code: "40008" }] } } });
  r = await m.envoyer();
  assert.deepEqual([r.status, r.corps.erreur], [502, "telnyx_refuse"]);
  assert.ok(m.appels.rpc.some((x) => x.nom === "whatsapp_retirer_envoi"), "le message sort du fil");
  assert.equal(m.appels.effaces.length, 1, "le fichier est effacé tout de suite");
  m = monde({ envoi: "coupure" });
  r = await m.envoyer();
  assert.deepEqual([r.status, r.corps.erreur], [504, "verifier_whatsapp"]);
  assert.equal(m.appels.effaces.length, 0, "le fichier reste lisible pour Telnyx");
  m = monde({ sans136: true });
  r = await m.envoyer();
  assert.equal(r.status, 200, "base sans la migration 136 : la version à quatre arguments range");
});

test("écran : nature du fichier, réduction des photos, légende, taille lisible", () => {
  assert.deepEqual(P.natureFichier({ name: "IMG_0001.HEIC", type: "image/heic", size: 3e6 }), { genre: "image", convertir: true });
  assert.deepEqual(P.natureFichier({ name: "photo.jpg", type: "image/jpeg", size: 9e6 }), { genre: "image", convertir: false });
  assert.deepEqual(P.natureFichier({ name: "plan.PDF", type: "application/pdf", size: 1e6 }), { genre: "document", convertir: false });
  assert.equal(P.natureFichier({ name: "film.mp4", type: "video/mp4", size: 1e6 }).erreur, "type_non_pris");
  assert.equal(P.natureFichier({ name: "gros.pdf", size: 17 * 1024 * 1024 }).erreur, "fichier_trop_gros");
  assert.equal(P.doitReduire({ size: 6e6 }), true);
  assert.equal(P.doitReduire({ size: 1e6, largeur: 5000, hauteur: 3000 }), true);
  assert.equal(P.doitReduire({ size: 1e6, largeur: 1600, hauteur: 1200 }), false);
  assert.equal(P.doitReduire({ size: 1e6, convertir: true }), true);
  assert.deepEqual(P.dimensionsReduites(4032, 3024, 2560), { largeur: 2560, hauteur: 1920 });
  assert.deepEqual(P.dimensionsReduites(800, 600, 2560), { largeur: 800, hauteur: 600 });
  assert.equal(P.legendeTropLongue("a".repeat(1024)), false);
  assert.equal(P.legendeTropLongue("é".repeat(513)), true, "1 024 octets, pas caractères");
  assert.equal(P.tailleLisible(840 * 1024), "840 Ko");
  assert.equal(P.tailleLisible(2.4 * 1024 * 1024), "2,4 Mo");
  assert.equal(P.tailleLisible(2.4 * 1024 * 1024, "en"), "2.4 MB");
  assert.deepEqual(P.premierFichier([{ name: "a" }, { name: "b" }]), { fichier: { name: "a" }, ignores: 1 });
  assert.deepEqual(P.premierFichier(null), { fichier: null, ignores: 0 });
  assert.match(P.ACCEPTE, /image\/jpeg/);
  assert.match(P.ACCEPTE, /\.pdf/);
  // Le fil : en route, l'aperçu local ; partie, le nom (fichier non gardé).
  assert.equal(etatMedia({ type: "image", statut: "local", apercu: "blob:x" }), "apercu_local");
  assert.equal(etatMedia({ type: "document", statut: "local" }), "piece_envoyee");
  assert.equal(etatMedia({ type: "image", statut: "piece", chemin_sortant: "x" }), "piece_envoyee");
});

test("démo : la pièce part avec les mêmes refus, brouillon vidé", async () => {
  const stockage = new Map();
  globalThis.localStorage = { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, String(v)), removeItem: (k) => stockage.delete(k) };
  const { creer } = await import(`../src/gestion/js/store-local.mjs?piece=${Date.now()}`);
  const store = creer();
  const brut = await store.charger();
  const c = brut.whatsapp_conversations.find((x) => x.entite_id);
  await store.simulerMessageWhatsApp(c.id, { texte: "Hello?", photo: false });
  await store.whatsappGarderBrouillon({ conversation_id: c.id, texte: "Voici" });
  const fichier = { name: "plan.pdf", type: "application/pdf", size: 1000 };
  const r = await store.whatsappEnvoyerPiece({ conversation_id: c.id, envoi_id: E, legende: "Voici", fichier });
  assert.equal(r.ok, true);
  const m = (await store.whatsappMessages(c.id)).find((x) => x.id === r.message_id);
  assert.deepEqual([m.type, m.texte, m.medias[0].statut, m.medias[0].nom], ["document", "Voici", "piece", "plan.pdf"]);
  assert.equal((await store.whatsappBrouillons()).length, 0);
  assert.deepEqual(await store.whatsappEnvoyerPiece({ conversation_id: c.id, envoi_id: E, fichier }), { erreur: "deja_recu", message_id: r.message_id });
  assert.equal((await store.whatsappEnvoyerPiece({ conversation_id: c.id, envoi_id: ID, fichier: { name: "x.exe", size: 10 } })).erreur, "type_non_pris");
  assert.equal((await store.whatsappEnvoyerPiece({ conversation_id: c.id, envoi_id: ID, fichier: { name: "x.jpg", type: "image/jpeg", size: 6e6 } })).erreur, "image_trop_grosse");
  delete globalThis.localStorage;
});

test("branchements : trombone, dépôt, collage, même chemin serveur, purge et CI", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /wa-joindre/);
  assert.match(vue, /addEventListener\("paste"/);
  assert.match(vue, /document\.addEventListener\("drop"/);
  assert.match(vue, /etat\.store\.whatsappEnvoyerPiece\(\{ conversation_id: c\.id, envoi_id: envoiId, legende: texte\.trim\(\), fichier: piece\.fichier/);
  assert.match(vue, /createImageBitmap\(fichier, \{ imageOrientation: "from-image" \}\)/, "photo lue par le navigateur, réduite si besoin");
  const index = lire("supabase/functions/whatsapp-envoi/index.ts");
  assert.match(index, /searchParams\.get\("piece"\) === "1"/);
  assert.match(index, /lireBorne\(req, CORPS_PIECE_MAX_OCTETS, LECTURE_PIECE_MS\)/, "lecture du corps bornée en taille et en durée");
  assert.ok(S.LECTURE_PIECE_MS <= 60_000, "loin des 150 s de l'offre gratuite");
  assert.match(lire("docs/gestion/migration-137-whatsapp-pieces.sql"), /file_size_limit = 16777216/);
  assert.match(lire(".github/workflows/ci.yml"), /verif-whatsapp-pieces/);
});
