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

// Douze partenaires, 74 services, dont huit partenaires avec une ou deux lignes : le tableau continu dit les mêmes chiffres que les relevés
// séparés, ligne à ligne, tient en six pages synthèse comprise, et aucune coupe ne laisse un service seul.
test("PDF condensé : mêmes chiffres que les relevés séparés, six pages au plus pour douze partenaires", async ({ gestion, page }) => {
  await page.setViewportSize(ORDINATEUR);
  await gestion.demo();
  await gestion.entreprise("Excursions démo");
  await gestion.aller("#/fiduciaire");
  await page.locator("details.fid-reglages > summary").click();
  await page.locator("#fid-reg-releves").check();
  await page.locator("details.fid-reglages button[type=submit]").click();
  await page.evaluate(() => {
    const cle = "gestion-zwald-demo-v13";
    const d = JSON.parse(localStorage.getItem(cle));
    const e = d.entites.find((x) => x.slug === "excursions");
    const modele = d.reservations.find((r) => r.entite_id === e.id && r.paye_sur_place && r.partenaire_id);
    const duMois = new Set(d.reservations.filter((r) => r.entite_id === e.id && String(r.date_service).startsWith("2026-11")).map((r) => r.id));
    d.reservations = d.reservations.filter((r) => !duMois.has(r.id));
    d.fiduciaire_factures = (d.fiduciaire_factures || []).filter((f) => !duMois.has(f.reservation_id));
    [1, 2, 1, 1, 2, 1, 2, 1, 5, 6, 12, 40].forEach((n, i) => {
      const p = { ...structuredClone(d.partenaires.find((x) => x.id === modele.partenaire_id)), id: `essai-p${i}`, nom: `Partenaire essai ${String(i + 1).padStart(2, "0")}` };
      d.partenaires.push(p);
      for (let j = 0; j < n; j++) {
        const id = `essai-r${i}-${j}`;
        d.reservations.push({ ...structuredClone(modele), id, partenaire_id: p.id, date_service: `2026-11-${String((j % 28) + 1).padStart(2, "0")}`, montant_vente: 1000 + 10 * j, statut: "confirme" });
        // Une commission sur deux pas encore reçue : les montants restants existent.
        d.reservations_nets.push({ id: `n-${id}`, entite_id: e.id, reservation_id: id, commission_prevue: 100 + j, commission_recue: j % 5 === 4 ? null : 100 + j, commission_recue_le: j % 5 === 4 ? null : "2026-11-29" });
      }
    });
    localStorage.setItem(cle, JSON.stringify(d));
  });
  await gestion.demo();
  await gestion.entreprise("Excursions démo");
  await gestion.aller("#/fiduciaire/releves/2026-11");
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), gestion.bouton("PDF du mois").click()]);
  expect(pages(fs.readFileSync(await dl.path()))).toBeLessThanOrEqual(6);

  const r = await page.evaluate(async () => {
    const { composerPages } = await import("/gestion/js/views/releves-pdf.mjs");
    const versions = JSON.parse(localStorage.getItem("gestion-zwald-demo-v13")).fiduciaire_releves.sort((a, b) => a.contenu.partenaire.nom.localeCompare(b.contenu.partenaire.nom));
    const hote = document.createElement("div");
    hote.className = "hote-releves";
    document.body.append(hote);
    const cellules = (tr) => [...tr.children].map((td) => td.textContent);
    const separes = {};
    for (const version of versions) {
      hote.replaceChildren();
      const p = composerPages(hote, { releves: [{ version, precedente: null }] });
      const chiffres = [...p.at(-1).querySelectorAll(".rel-chiffre strong")].map((x) => x.firstChild.textContent);
      const [entrees, sorties, solde, part, facture] = chiffres;
      const vente = p.at(-1).querySelector(".rel-totaux > p").textContent.match(/total sale ([\d,.-]+)/)[1];
      separes[version.contenu.partenaire.nom] = { lignes: p.flatMap((x) => [...x.querySelectorAll(".rel-table:not(.rel-table-changements) tbody tr")].map(cellules)), totaux: [facture, vente, sorties, entrees, part], solde };
    }
    hote.replaceChildren();
    const feuilles = composerPages(hote, { releves: versions.map((version) => ({ version, precedente: null })), condense: true });
    const condenses = {};
    const coupes = [];
    let nom = null;
    for (const feuille of feuilles) {
      const surLaPage = {};
      for (const tr of feuille.querySelectorAll(".rel-continu tbody tr")) {
        if (tr.classList.contains("rel-groupe")) {
          nom = tr.querySelector("strong").textContent.replace(/, version \d+ \(continued\)$/, "");
          condenses[nom] ||= { lignes: [], totaux: null, solde: null };
          surLaPage[nom] = 0;
        } else if (tr.classList.contains("rel-groupe-total")) {
          condenses[nom].totaux = cellules(tr).slice(1);
          condenses[nom].solde = tr.firstChild.textContent.match(/minus out\): ([\d,.-]+)/)[1];
        } else {
          condenses[nom].lignes.push(cellules(tr));
          surLaPage[nom]++;
        }
      }
      coupes.push(surLaPage);
    }
    const debordent = feuilles.filter((f) => f.querySelector(".rel-corps").scrollHeight > f.querySelector(".rel-corps").clientHeight + 1).length;
    hote.remove();
    const morceaux = Object.keys(condenses).map((n) => coupes.filter((c) => n in c).map((c) => c[n]));
    return { separes, condenses, morceaux, debordent };
  });
  expect(Object.keys(r.condenses)).toHaveLength(12);
  expect(r.condenses).toEqual(r.separes);
  expect(Object.values(r.condenses).reduce((s, x) => s + x.lignes.length, 0)).toBe(74);
  expect(r.debordent).toBe(0);
  for (const m of r.morceaux) if (m.length > 1) expect(Math.min(...m)).toBeGreaterThanOrEqual(2);
});

test("factures : le filtre « Mois » nomme les mois, « Tout créer » passe les lignes refusées", async ({ gestion, page }) => {
  await page.setViewportSize(ORDINATEUR);
  await gestion.demo();
  await gestion.entreprise("Excursions démo");
  await gestion.aller("#/fiduciaire");
  const avant = await page.locator(".fid-facture").count();
  await page.getByRole("button", { name: /^Tout créer/ }).click();
  // La démo porte une commission datée dans le futur : les autres factures se créent et elle est nommée.
  const refus = /service(s)? non facturé(s)?/;
  await page.getByRole("dialog").getByRole("button", { name: gestion.t("Créer la facture") }).click();
  const alerte = page.locator("#toasts .erreur");
  await expect(alerte).toContainText(refus, { timeout: 60_000 });
  await expect(alerte).toContainText("dans le futur");
  expect(await page.locator(".fid-facture").count()).toBeGreaterThan(avant);
  const mois = await page.locator("#fid-f-mois option").allInnerTexts();
  expect(mois.slice(1).every((m) => /^\p{Lu}\p{L}+ \d{4}$/u.test(m))).toBe(true);
});
