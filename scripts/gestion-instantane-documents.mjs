// Instantané des documents de la démo d'Anaïs (?demo) : chaque devis, facture, facture locale, avoir, voucher et booking confirmation,
// sur un jeu fictif fixe (acompte, payé sur place, options, enfant gratuit, devise étrangère, montant à décimales, adresse longue).
// Sert à prouver qu'un lot ne change rien chez Zwald (lot V0, 02.12.2026) : même HTML octet pour octet, mêmes pixels à l'écran et à l'impression.
//
//   node scripts/gestion-instantane-documents.mjs --sortie <dossier> [--racine <autre copie du dépôt>]     écrit html.json et les captures
//   node scripts/gestion-instantane-documents.mjs --comparer tests/instantanes/v0-zwald-documents.json     compare le HTML à la référence
//   node scripts/gestion-instantane-documents.mjs --sortie B --captures-de A                               compare les pixels aux captures de A
//
// Playwright n'est pas une dépendance du dépôt : cherché dans PLAYWRIGHT_DIR, sinon dans le cache npx (comme gestion-images-demarrage.mjs).
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ici = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (nom) => (process.argv.includes(`--${nom}`) ? process.argv[process.argv.indexOf(`--${nom}`) + 1] : "");

export function chargerPlaywright() {
  const dossiers = [process.env.PLAYWRIGHT_DIR, path.join(ici, "node_modules")];
  const npx = path.join(os.homedir(), ".npm/_npx");
  if (fs.existsSync(npx)) for (const d of fs.readdirSync(npx)) dossiers.push(path.join(npx, d, "node_modules"));
  for (const d of dossiers.filter(Boolean)) if (fs.existsSync(path.join(d, "playwright"))) return createRequire(path.join(d, "/"))("playwright");
  throw new Error("Playwright introuvable : npx playwright install chromium, ou PLAYWRIGHT_DIR=<dossier node_modules> (et CHROMIUM_PATH=<navigateur>)");
}

const TYPES = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".json": "application/json" };
export function servir(racine) {
  return new Promise((ok) => {
    const s = http.createServer((q, r) => {
      let f = path.join(racine, "src", decodeURIComponent(new URL(q.url, "http://x").pathname));
      if (f.endsWith("/")) f += "index.html";
      if (!f.startsWith(path.join(racine, "src")) || !fs.existsSync(f)) return void r.writeHead(404).end();
      r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }).end(fs.readFileSync(f));
    }).listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${s.address().port}`, fermer: () => s.close() }));
  });
}

// Dans la page : tout le jeu, rendu avec les mêmes fonctions que l'outil (feuille, renderVoucher, feuilleFacture). Rien n'est enregistré.
async function rendreTout() {
  const E = await import("/gestion/js/etat.mjs");
  const { feuille } = await import("/gestion/js/views/commun.mjs");
  const { vouchersDuDossier, renderVoucher } = await import("/gestion/js/views/voucher.mjs");
  const { feuilleFacture } = await import("/gestion/js/views/fiduciaire-pdf.mjs");
  const { patchEnvoi } = await import("/gestion/js/documents-calc.mjs");
  const brut = E.etat.brut;
  const parMode = (m) => brut.entites.find((e) => ((brut.reglages[e.id] || {}).fonctionnement || "sur_mesure") === m);
  const [ztp, secret, taxi] = ["sur_mesure", "excursions", "taxi"].map(parMode);
  const sortie = [];
  const garder = (nom, noeud) => sortie.push({ nom, html: noeud.outerHTML });
  let n = 0;
  const id = (p) => `${p}-${++n}`;
  const ligne = (o) => ({ id: id("l"), kind: "ligne", libelle: "", intro: "", puces: [], unite: null, qte: null, montant: null, ...o });
  const CLIENTS = {
    simple: { civilite: "Madame", prenom: "Julie", nom: "Exemple", adresse: "", telephone: "+41 79 000 00 01" },
    long: { civilite: "Monsieur", prenom: "Jean-Christophe", nom: "Exemple-Delamontagne", adresse: "Résidence des Exemples, bâtiment C\n128 bis avenue du Général-Modèle\n00000 Villeneuve-des-Essais", telephone: "+33 6 00 00 00 02" },
  };
  const dossier = (e, client, extra = {}) => {
    const c = { id: id("c"), entite_id: e.id, email: "", notes: "", created_at: "2026-11-01", ...CLIENTS[client] };
    const d = { id: id("d"), entite_id: e.id, ref: `TEST-2026-${String(++n).padStart(4, "0")}`, client_id: c.id, pays: "Thaïlande", bandeau: "", date_depart: null, date_retour: null, accepte_le: "2026-11-10", annule: false, notes: "", created_at: "2026-11-01", ...extra };
    brut.clients.push(c);
    brut.dossiers.push(d);
    return d;
  };
  const doc = (e, d, type, contenu, { recu = 0, envoye = false } = {}) => {
    const x = { id: id("doc"), entite_id: e.id, dossier_id: d.id, type, date_emission: "2026-12-02", envoye_le: null, created_at: "2026-12-02", updated_at: "2026-12-02", contenu: { bandeau: "VOYAGE EN THAÏLANDE - DU 2 AU 12 DÉCEMBRE 2026", colonnes: "total", lignes: [], equivalents: { actif: false }, pied: "qr", variante: "", langue: "", ...contenu } };
    if (recu) brut.paiements.push({ id: id("p"), entite_id: e.id, dossier_id: d.id, type: "acompte", moyen: "virement", montant: recu, date: "2026-11-20", note: "", origine_montant: null, origine_devise: "", created_at: "2026-11-20" });
    brut.documents.push(x);
    return { x, envoye };
  };
  const rendre = (e, nom, { x, envoye }) => {
    E.changerEntite(e.id, { naviguer: false });
    if (envoye) Object.assign(x, patchEnvoi(x, E.etat.db.reglages, { date: "2026-12-02", paiements: E.etat.db.paiements.filter((p) => p.dossier_id === x.dossier_id) }));
    garder(nom, feuille(x).noeud);
  };
  // ---- ZTP : devis, factures, facture locale ----
  const formule = () => [
    ligne({ kind: "bloc", libelle: "Formule sur mesure", intro: "comprenant:", puces: ["création de l'itinéraire personnalisé", "carnet de voyage personnalisé"], montant: 1234.5 }),
    ligne({ libelle: "Jours supplémentaires", unite: 45, qte: 12 }),
    ligne({ libelle: "Conseil bagages", offert: true, unite: 60, qte: 1 }),
    ligne({ kind: "remise", libelle: "fidélité", pct: 10 }),
    ligne({ kind: "texte", libelle: "Les vols internationaux ne sont pas compris." }),
  ];
  rendre(ztp, "ztp-devis", doc(ztp, dossier(ztp, "simple"), "devis", { lignes: formule() }));
  rendre(ztp, "ztp-devis-detail-equivalents-adresse-longue", doc(ztp, dossier(ztp, "long"), "devis", { lignes: formule(), colonnes: "detail", equivalents: { actif: true, lignes: [{ code: "EUR", taux: 1.0732 }, { code: "THB", taux: 40.5 }] } }));
  rendre(ztp, "ztp-devis-anglais-email", doc(ztp, dossier(ztp, "simple"), "devis", { lignes: formule(), langue: "en", pied: "email", variante: "email" }));
  rendre(ztp, "ztp-facture-acompte", doc(ztp, dossier(ztp, "simple"), "facture", { lignes: formule(), tva: true }, { recu: 600.25 }));
  rendre(ztp, "ztp-facture-acompte-envoyee", doc(ztp, dossier(ztp, "long"), "facture", { lignes: formule(), tva: true }, { recu: 600.25, envoye: true }));
  rendre(ztp, "ztp-facture-soldee-euros", doc(ztp, dossier(ztp, "simple"), "facture", { lignes: formule(), devise: "EUR" }, { recu: 1597.05 }));
  rendre(ztp, "ztp-facture-locale", doc(ztp, dossier(ztp, "simple"), "facture_locale", { lignes: [ligne({ libelle: "Formule sur mesure", montant: 49980 })], devise: "THB" }));
  // ---- Secret : factures, payé sur place, options, enfant gratuit ----
  const part = brut.partenaires.find((p) => p.entite_id === secret.id);
  const presta = brut.prestations.find((p) => p.entite_id === secret.id && p.partenaire_id === part.id);
  const services = () => {
    const tour = ligne({ libelle: "4 Islands by longtail, full day, 2 adults, 1 child, 3 December 2026", unite: 1200, qte: 2, partenaire_id: part.id });
    return [tour, ligne({ libelle: "Snorkelling guide", unite: 350.5, qte: 1, option_de: tour.id, partenaire_id: part.id }), ligne({ libelle: "4 Islands by longtail, full day, child", intro: "(per child)", offert: true, unite: 600, qte: 1, partenaire_id: part.id })];
  };
  const surPlace = () => ligne({ libelle: "Krabi Airport → Koh Lanta, private minivan", unite: 2500, qte: 1, paye_sur_place: true, partenaire_id: part.id });
  rendre(secret, "secret-facture", doc(secret, dossier(secret, "simple"), "facture", { bandeau: "", lignes: services(), langue: "en", prestataire: "Longtail démo" }));
  rendre(secret, "secret-facture-acompte-detail", doc(secret, dossier(secret, "long"), "facture", { bandeau: "TOUR - 3 DECEMBER 2026", lignes: [...services(), surPlace()], colonnes: "detail", langue: "en" }, { recu: 1000 }));
  rendre(secret, "secret-facture-tout-sur-place", doc(secret, dossier(secret, "simple"), "facture", { bandeau: "", lignes: [surPlace()], langue: "en" }));
  rendre(secret, "secret-facture-soldee-envoyee", doc(secret, dossier(secret, "simple"), "facture", { bandeau: "", lignes: services(), langue: "en" }, { recu: 2750.5, envoye: true }));
  rendre(secret, "secret-facture-dollars", doc(secret, dossier(secret, "simple"), "facture", { bandeau: "", lignes: [ligne({ libelle: "Private tour", montant: 1234.56 })], devise: "USD", langue: "en" }));
  // L'en-tête centré (Réglages, Apparence), avec un logo, un sous-titre et « facturé à ».
  const avantCentre = structuredClone(brut.reglages[secret.id]);
  const regl = brut.reglages[secret.id];
  regl.apparence = { ...regl.apparence, entete: "centre", logo: brut.reglages[ztp.id].apparence.logo };
  rendre(secret, "secret-facture-entete-centre", doc(secret, dossier(secret, "simple"), "facture", { bandeau: "TOUR", lignes: services(), langue: "en", colonnes: "detail" }, { recu: 1000 }));
  regl.emetteur = { ...regl.emetteur, sous_titre: "Exemple Co., Ltd." };
  regl.libelles_en = { ...(regl.libelles_en || {}), facture_a: "Billed to:" };
  rendre(secret, "secret-facture-entete-centre-sous-titre", doc(secret, dossier(secret, "simple"), "facture", { bandeau: "TOUR", lignes: services(), langue: "en", colonnes: "detail" }, { recu: 1000 }));
  brut.reglages[secret.id] = avantCentre;
  E.changerEntite(secret.id, { naviguer: false });
  const rs = E.etat.db.reglages;
  const fid = (o) => ({ id: id("f"), entite_id: secret.id, numero: "FID-2026-0001", date_facture: "2026-12-02", type: "facture", montant: 750.5, devise: "THB", designation: "Commission, 4 Islands by longtail, 3 December 2026", libelle: "Commission, 4 Islands by longtail", date_service: "2026-12-03", periode: "2026-12", destinataire: { nom: "Longtail démo", adresse: "Pier 1\n00000 Ville", telephone: "", numero_fiscal: "0 0000 00000 00 1" }, emetteur: { ...rs.emetteur, entite_id: secret.id }, ...o });
  garder("secret-commission-fiduciaire", feuilleFacture(fid({})));
  garder("secret-avoir", feuilleFacture(fid({ numero: "AV-2026-0001", type: "avoir", montant: -750.5, avoir_de_numero: "FID-2026-0001" })));
  // ---- Vouchers et booking confirmations ----
  const reservation = (e, d, o) => brut.reservations.push({ id: id("r"), created_at: `2026-11-0${1 + (n % 9)}`, updated_at: "2026-11-01", entite_id: e.id, dossier_id: d.id, ligne_id: "", prestation_id: null, trajet_id: null, partenaire_id: part.id, libelle: "", date_service: "2026-12-03", heure_pickup: "08:00", lieu_pickup: "Hotel Sunset, Klong Dao", personnes: { adultes: 2, enfants: 1, bebes: 1 }, statut: "confirme", reference_partenaire: "LT-2211", montant_vente: 2400.5, notes: "", details: {}, ...o });
  const vouchers = (e, nom, client, o) => {
    const d = dossier(e, client);
    reservation(e, d, o);
    E.changerEntite(e.id, { naviguer: false });
    const liste = vouchersDuDossier(d.id);
    if (!liste.length) throw new Error(`aucun voucher : ${nom}`);
    liste.forEach((x, i) => garder(`${nom}${i ? `-${i + 1}` : ""}`, renderVoucher(x)));
  };
  for (const m of ["billet", "bateau", "transfert", "activite", "location"]) vouchers(secret, `secret-voucher-${m}`, m === "bateau" ? "long" : "simple", { libelle: m === "transfert" ? "Krabi Airport → Koh Lanta" : "4 Islands by longtail, full day", prestation_id: m === "bateau" ? presta.id : null, modele_voucher: m, details: { modele_voucher: m, options: [{ prestation_id: "x", libelle: "Snorkelling guide", prix: 350.5 }], drop_off: "Krabi Airport", bagages: "2" }, paye_sur_place: m === "activite" });
  vouchers(secret, "secret-booking-transfert-direct", "simple", { libelle: "Krabi Airport → Koh Lanta", partenaire_id: null, montant_vente: 2500, paye_sur_place: true, details: { modele_voucher: "transfert", drop_off: "Hotel Sunset", bagages: "2" } });
  vouchers(taxi, "taxi-booking", "simple", { libelle: "Krabi Airport → Koh Lanta", partenaire_id: brut.partenaires.find((p) => p.entite_id === taxi.id).id, montant_vente: 2300, paye_sur_place: true, details: { drop_off: "Lanta Demo Villas, Kantiang", vol: "FD3217 (lands 14:05)", bagages: "3", sieges: 1, remarques: "Child seat for a 3-year-old" } });
  vouchers(taxi, "taxi-booking-decimales-adresse-longue", "long", { libelle: "Phuket Airport → Koh Lanta", partenaire_id: brut.partenaires.find((p) => p.entite_id === taxi.id).id, montant_vente: 4500.5, paye_sur_place: true, lieu_pickup: "Phuket International Airport, international terminal, arrivals hall, exit number 2, name sign", details: { drop_off: "Very Long Name Resort and Spa, Klong Nin Beach, Koh Lanta Yai", bagages: "5" } });
  return sortie;
}

export async function instantane({ racine = ici, sortie = "", reference = "" } = {}) {
  const { chromium } = chargerPlaywright();
  const serveur = await servir(racine);
  const nav = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  try {
    const ctx = await nav.newContext({ viewport: { width: 1000, height: 1300 }, deviceScaleFactor: 2, locale: "fr-CH", timezoneId: "Asia/Bangkok", serviceWorkers: "block" });
    const page = await ctx.newPage();
    const erreurs = [];
    page.on("pageerror", (e) => erreurs.push(String(e)));
    await page.clock.setFixedTime(new Date("2026-12-02T09:00:00+07:00"));
    await page.goto(`${serveur.url}/gestion/?demo`);
    await page.waitForSelector("#principal h1");
    const docs = await page.evaluate(rendreTout);
    if (erreurs.length) throw new Error(erreurs.join("\n"));
    const ecarts = [];
    if (sortie) {
      fs.mkdirSync(sortie, { recursive: true });
      for (const media of ["screen", "print"]) {
        await page.emulateMedia({ media });
        for (const d of docs) {
          // À l'écran : la feuille seule sur fond blanc. À l'impression : dans la zone que « Imprimer » ajoute à la page (etat.mjs, imprimer).
          await page.evaluate(async ({ html, impression }) => {
            document.querySelectorAll(".hote-essai, #zone-impression").forEach((x) => x.remove());
            const z = document.createElement("div");
            z.className = "hote-essai";
            if (impression) z.id = "zone-impression";
            else z.style.cssText = "position:absolute;left:0;top:0;z-index:99999;background:#fff";
            z.innerHTML = html;
            document.body.append(z);
            await document.fonts.ready;
            await Promise.all([...z.querySelectorAll("img")].map((i) => i.decode().catch(() => {})));
          }, { html: d.html, impression: media === "print" });
          const nom = `${d.nom}-${media === "print" ? "impression" : "ecran"}.png`;
          const png = await page.locator(".hote-essai > *").first().screenshot({ path: path.join(sortie, nom), animations: "disabled" });
          if (reference && !png.equals(fs.readFileSync(path.join(reference, nom)))) ecarts.push(nom);
        }
      }
      fs.writeFileSync(path.join(sortie, "html.json"), `${JSON.stringify(Object.fromEntries(docs.map((d) => [d.nom, d.html])), null, 1)}\n`);
    }
    return { docs, ecarts };
  } finally {
    await nav.close();
    serveur.fermer();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { docs, ecarts } = await instantane({ racine: arg("racine") ? path.resolve(arg("racine")) : ici, sortie: arg("sortie"), reference: arg("captures-de") });
  console.log(`${docs.length} documents rendus.`);
  if (arg("comparer")) {
    const ref = JSON.parse(fs.readFileSync(arg("comparer"), "utf8"));
    const noms = [...new Set([...Object.keys(ref), ...docs.map((d) => d.nom)])];
    const faux = noms.filter((x) => ref[x] !== (docs.find((d) => d.nom === x) || {}).html);
    console.log(faux.length ? `HTML différent : ${faux.join(", ")}` : "HTML identique octet pour octet.");
    if (faux.length) process.exitCode = 1;
  }
  if (arg("captures-de")) {
    console.log(ecarts.length ? `Pixels différents : ${ecarts.join(", ")}` : "Captures identiques au pixel, écran et impression.");
    if (ecarts.length) process.exitCode = 1;
  }
}
