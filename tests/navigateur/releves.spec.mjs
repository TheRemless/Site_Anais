// Les relevés du mois dans un vrai navigateur, sur la démo : une archive d'un PDF par partenaire, la sélection, et le « PDF du mois »
// condensé qui prend moins de pages qu'une page par partenaire.
import fs from "node:fs";
import { test, expect, ORDINATEUR, TELEPHONE } from "./aides.mjs";

// Les noms des fichiers d'une archive, lus dans son index (zip-simple.mjs : sans compression, noms en UTF-8).
function noms(zip) {
  const fin = zip.length - 22;
  let p = zip.readUInt32LE(fin + 16);
  return Array.from({ length: zip.readUInt16LE(fin + 10) }, () => {
    const n = zip.readUInt16LE(p + 28);
    const nom = zip.toString("utf8", p + 46, p + 46 + n);
    p += 46 + n;
    return nom;
  });
}
const pages = (pdf) => (pdf.toString("latin1").match(/\/Type \/Page /g) || []).length;

for (const viewport of [ORDINATEUR, TELEPHONE]) {
  test(`relevés du mois, ${viewport.width} px : archive, sélection, PDF condensé`, async ({ gestion, page }) => {
    await page.setViewportSize(viewport);
    await gestion.demo();
    await gestion.entreprise("Excursions démo");
    await gestion.aller("#/fiduciaire");
    await page.locator("details.fid-reglages > summary").click();
    await page.locator("#fid-reg-releves").check();
    await page.locator("details.fid-reglages button[type=submit]").click();
    await gestion.aller("#/fiduciaire/releves/2026-11");

    const cases = page.locator(".rel-ligne input[type=checkbox]");
    const total = await cases.count();
    expect(total).toBeGreaterThan(2);
    const sortir = async (nom) => {
      const [d] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), gestion.bouton(nom).click()]);
      return { nom: d.suggestedFilename(), octets: fs.readFileSync(await d.path()) };
    };

    const tout = await sortir("Un PDF par partenaire");
    expect(tout.nom).toBe("statements-2026-11-excursions.zip");
    expect(noms(tout.octets).filter((n) => n.startsWith("statement-"))).toHaveLength(total);
    expect(noms(tout.octets)).toContain("statements-2026-11-excursions-summary.pdf");

    await cases.first().uncheck();
    expect(await gestion.hash()).toBe("#/fiduciaire/releves/2026-11");
    const partiel = await sortir("Un PDF par partenaire");
    expect(partiel.nom).toBe("statements-2026-11-excursions-partial.zip");
    expect(noms(partiel.octets).filter((n) => n.startsWith("statement-"))).toHaveLength(total - 1);
    await page.locator(".rel-ligne input[type=checkbox]").first().check();

    const choix = page.locator("#rel-mise-en-page");
    await expect(choix).toHaveValue("condense");
    const condense = await sortir("PDF du mois");
    await choix.selectOption("separe");
    const separe = await sortir("PDF du mois");
    expect(pages(separe.octets)).toBeGreaterThanOrEqual(total + 1);
    expect(pages(condense.octets)).toBeLessThan(pages(separe.octets));
    // Retenu sur l'appareil.
    await gestion.aller("#/fiduciaire");
    await gestion.aller("#/fiduciaire/releves/2026-11");
    await expect(page.locator("#rel-mise-en-page")).toHaveValue("separe");
  });
}

// ---- Relecture de la PR 468 (03.12.2026) ------------------------------------------------------------------------------
async function releves(gestion, page) {
  await gestion.demo();
  await gestion.entreprise("Excursions démo");
  await gestion.aller("#/fiduciaire");
  await page.locator("details.fid-reglages > summary").click();
  await page.locator("#fid-reg-releves").check();
  await page.locator("details.fid-reglages button[type=submit]").click();
  await gestion.aller("#/fiduciaire/releves/2026-11");
}

// R468-02 : quatre services payés en huit versements forment un groupe plus haut qu'une page. Chaque ligne et chaque total sort une fois.
test("PDF condensé : un partenaire plus haut qu'une page ne perd ni ligne ni total", async ({ gestion, page }) => {
  await releves(gestion, page);
  const r = await page.evaluate(async () => {
    const { composerPages, deborde } = await import("/gestion/js/views/releves-pdf.mjs");
    const ligne = (i) => ({ reservation_id: `r${i}`, origine: "service", dossier: `EX-${i}`, client: "A.B.", libelle: `Service ${i}`, date_service: "2026-11-10", annule: false, sur_place: false, vente: 8000, net_prevu: 800, net_paye: 800, paye_le: "2026-11-11", versements: Array.from({ length: 8 }, (_, j) => ({ date: `2026-11-${String(j + 1).padStart(2, "0")}`, montant: 100 })), factures: [] });
    const version = (nom, lignes) => ({ mois: "2026-11-01", version: 1, contenu: { partenaire: { nom, adresse: "" }, emetteur: { nom: "Essai" }, devise: "THB", lignes } });
    const hote = document.createElement("div");
    hote.className = "hote-releves";
    document.body.append(hote);
    const compter = (demande) => {
      hote.replaceChildren();
      const feuilles = composerPages(hote, demande);
      const texte = (s) => feuilles.flatMap((f) => [...f.querySelectorAll(s)].map((x) => x.textContent));
      return { services: texte("td.pc-ref").filter((x) => /^EX-/.test(x)).sort(), totaux: texte(".rel-bloc-totaux").length, debordent: feuilles.filter(deborde).length };
    };
    const sortie = compter({ releves: [{ version: version("Premier", [1].map(ligne)) }, { version: version("Haut", [2, 3, 4, 5].map(ligne)) }], condense: true });
    hote.remove();
    return sortie;
  });
  expect(r).toEqual({ services: ["EX-1", "EX-2", "EX-3", "EX-4", "EX-5"], totaux: 2, debordent: 0 });
});

// R468-04 : au téléphone, le PDF du mois se partage, et les PDF séparés partent avec la synthèse.
test("téléphone : partager le PDF du mois, ou les PDF séparés avec la synthèse", async ({ gestion, page }) => {
  await page.setViewportSize(TELEPHONE);
  await page.addInitScript(() => {
    window.__partages = [];
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
    Object.defineProperty(navigator, "share", { configurable: true, value: async (d) => void window.__partages.push(d.files.map((f) => f.name)) });
  });
  await releves(gestion, page);
  const total = await page.locator(".rel-ligne input[type=checkbox]").count();
  for (const nom of ["Partager le PDF du mois", "Partager les PDF"]) {
    await gestion.bouton(nom).click();
    await gestion.bouton("Ouvrir le partage").click({ timeout: 120_000 });
    await expect(page.locator(".rel-pret")).toHaveCount(0);
  }
  const [mois, separes] = await page.evaluate(() => window.__partages);
  expect(mois).toEqual(["statements-2026-11-excursions.pdf"]);
  expect(separes).toHaveLength(total + 1);
  expect(separes.at(-1)).toBe("statements-2026-11-excursions-summary.pdf");
});

// R468-01 : un partenaire qui apparaît pendant la fabrication d'un mois entier arrête la sortie.
test("un partenaire apparu pendant la fabrication : aucun fichier, et il est nommé", async ({ gestion, page }) => {
  await releves(gestion, page);
  await page.evaluate(() => {
    const vrai = HTMLCanvasElement.prototype.toBlob;
    let fait = false;
    HTMLCanvasElement.prototype.toBlob = function (...a) {
      if (!fait) {
        fait = true;
        const cle = "gestion-zwald-demo-v13";
        const d = JSON.parse(localStorage.getItem(cle));
        const e = d.entites.find((x) => x.slug === "excursions");
        const modele = d.reservations.find((r) => r.entite_id === e.id && r.paye_sur_place && r.partenaire_id);
        d.partenaires.push({ ...structuredClone(d.partenaires.find((x) => x.id === modele.partenaire_id)), id: "nouveau", nom: "Nouveau Venu" });
        d.reservations.push({ ...structuredClone(modele), id: "r-nouveau", partenaire_id: "nouveau", date_service: "2026-11-20" });
        // Comme un second onglet de ce navigateur : la démo relit sur l'événement « storage ».
        localStorage.setItem(cle, JSON.stringify(d));
        window.dispatchEvent(new StorageEvent("storage", { key: cle }));
      }
      return vrai.apply(this, a);
    };
  });
  let sortis = 0;
  page.on("download", () => sortis++);
  await gestion.bouton("Un PDF par partenaire").click();
  await expect(page.locator("#toasts .erreur")).toContainText("Nouveau Venu", { timeout: 120_000 });
  expect(sortis).toBe(0);
});
