// Les relevés du mois dans un vrai navigateur, sur la démo : une archive d'un PDF par partenaire, la sélection, et le « PDF du mois »
// condensé qui prend moins de pages qu'une page par partenaire.
import fs from "node:fs";
import { test, expect, CLES, ORDINATEUR, TELEPHONE } from "./aides.mjs";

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
    await page.locator('[id^="fid-reg-releves"]').check();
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

    const choix = page.locator('[id^="rel-mise-en-page"]');
    await expect(choix).toHaveValue("condense");
    const condense = await sortir("PDF du mois");
    await choix.selectOption("separe");
    const separe = await sortir("PDF du mois");
    expect(pages(separe.octets)).toBeGreaterThanOrEqual(total + 1);
    expect(pages(condense.octets)).toBeLessThan(pages(separe.octets));
    // Retenu sur l'appareil.
    await gestion.aller("#/fiduciaire");
    await gestion.aller("#/fiduciaire/releves/2026-11");
    await expect(page.locator('[id^="rel-mise-en-page"]')).toHaveValue("separe");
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
  await page.locator('[id^="fid-reg-releves"]').check();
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
    // « Net paid » et « Commission received » : le bord droit de chaque montant tombe sous celui du total, la date passe avant.
    const bord = (noeud) => {
      const r = document.createRange();
      r.selectNodeContents(noeud);
      return r.getBoundingClientRect();
    };
    const total = [...feuilles[0].querySelectorAll("tr.rel-groupe-total")][0];
    const colonnes = { 6: bord(total.children[3]).right, 7: bord(total.children[4]).right };
    const alignement = { ecart: 0, montants: 0, dateApres: 0 };
    for (const [n, droite] of Object.entries(colonnes)) {
      for (const bloc of feuilles[0].querySelectorAll(`.rel-continu tbody tr:not([class]) td:nth-child(${n}) > div`)) {
        const montant = bord(bloc.firstChild);
        alignement.montants++;
        alignement.ecart = Math.max(alignement.ecart, Math.abs(montant.right - droite));
        const date = bloc.querySelector("small");
        if (date && date.getBoundingClientRect().right > montant.left) alignement.dateApres++;
      }
    }
    hote.remove();
    const morceaux = Object.keys(condenses).map((n) => coupes.filter((c) => n in c).map((c) => c[n]));
    return { separes, condenses, morceaux, debordent, alignement };
  });
  expect(Object.keys(r.condenses)).toHaveLength(12);
  expect(r.condenses).toEqual(r.separes);
  expect(Object.values(r.condenses).reduce((s, x) => s + x.lignes.length, 0)).toBe(74);
  expect(r.debordent).toBe(0);
  expect(r.alignement.montants).toBeGreaterThan(0);
  expect(r.alignement.ecart).toBeLessThan(1);
  expect(r.alignement.dateApres).toBe(0);
  for (const m of r.morceaux) if (m.length > 1) expect(Math.min(...m)).toBeGreaterThanOrEqual(2);
});

test("factures : le filtre « Mois » nomme les mois, « Tout créer » passe les lignes refusées", async ({ gestion, page }) => {
  await page.setViewportSize(ORDINATEUR);
  await gestion.demo();
  await gestion.entreprise("Excursions démo");
  await gestion.aller("#/fiduciaire");
  const avant = await page.locator(".fid-facture").count();
  await page.getByRole("button", { name: /^Tout créer/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: gestion.t("Créer la facture") }).click();
  // La démo porte des commissions datées dans le futur : les autres factures se créent, et chaque refus reste dans une liste, avec sa raison
  // et un lien vers son service (R468-14).
  const liste = page.locator(".fid-refus");
  await expect(liste.locator("li").first()).toBeVisible({ timeout: 60_000 });
  const refus = await liste.locator("li").count();
  await expect(liste).toContainText("dans le futur");
  await expect(liste.locator("li a")).toHaveCount(refus);
  expect(await page.locator(".fid-facture").count()).toBeGreaterThan(avant);
  await liste.locator("li a").first().click();
  await expect(page).toHaveURL(/#\/reservation\/[\w-]+(\?|$)/);
  await gestion.aller("#/fiduciaire");
  await expect(page.locator(".fid-refus li")).toHaveCount(refus);
  const mois = await page.locator('[id^="fid-f-mois"] option').allInnerTexts();
  expect(mois.slice(1).every((m) => /^\p{Lu}\p{L}+ \d{4}$/u.test(m))).toBe(true);
});

// ---- Relecture de la PR 468 (03.12.2026) ------------------------------------------------------------------------------
async function releves(gestion, page) {
  await gestion.demo();
  await gestion.entreprise("Excursions démo");
  await gestion.aller("#/fiduciaire");
  await page.locator("details.fid-reglages > summary").click();
  await page.locator('[id^="fid-reg-releves"]').check();
  await page.locator("details.fid-reglages button[type=submit]").click();
  await gestion.aller("#/fiduciaire/releves/2026-11");
}

// R468-02 : quatre services payés en vingt-quatre versements forment un groupe plus haut qu'une page. Chaque ligne et chaque total sort une fois.
test("PDF condensé : un partenaire plus haut qu'une page ne perd ni ligne ni total", async ({ gestion, page }) => {
  await releves(gestion, page);
  const r = await page.evaluate(async () => {
    const { composerPages, deborde } = await import("/gestion/js/views/releves-pdf.mjs");
    const ligne = (i) => ({ reservation_id: `r${i}`, origine: "service", dossier: `EX-${i}`, client: "A.B.", libelle: `Service ${i}`, date_service: "2026-11-10", annule: false, sur_place: false, vente: 8000, net_prevu: 800, net_paye: 800, paye_le: "2026-11-11", versements: Array.from({ length: 24 }, (_, j) => ({ date: `2026-11-${String((j % 28) + 1).padStart(2, "0")}`, montant: 100 })), factures: [] });
    const version = (nom, lignes) => ({ mois: "2026-11-01", version: 1, contenu: { partenaire: { nom, adresse: "" }, emetteur: { nom: "Essai" }, devise: "THB", lignes } });
    const hote = document.createElement("div");
    hote.className = "hote-releves";
    document.body.append(hote);
    const compter = (demande) => {
      hote.replaceChildren();
      const feuilles = composerPages(hote, demande);
      const texte = (s) => feuilles.flatMap((f) => [...f.querySelectorAll(s)].map((x) => x.textContent));
      return { services: texte("td.pc-ref").filter((x) => /^EX-/.test(x)).sort(), totaux: texte("tr.rel-groupe-total").length, debordent: feuilles.filter(deborde).length };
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

// R468-12 et R468-13 : aucun montant ne se coupe ni ne sort de sa colonne, même avec un long numéro de facture, et la somme des montants non
// barrés d'une colonne est son total.
test("PDF : montants entiers sur une ligne, et chaque colonne s'additionne", async ({ gestion, page }) => {
  await releves(gestion, page);
  const r = await page.evaluate(async () => {
    const { composerPages } = await import("/gestion/js/views/releves-pdf.mjs");
    const facture = (numero, montant, type = "facture") => ({ numero, type, date: "2026-11-12", montant, devise: "THB" });
    const ligne = (i, extra) => ({ reservation_id: `r${i}`, origine: "service", dossier: `EX-2026-${1000 + i}`, client: "A.B.", libelle: "Excursion longue avec un libellé qui prend de la place", date_service: "2026-11-10", annule: false, sur_place: false, vente: 8888888.8, net_prevu: 888888.88, net_paye: 888888.88, paye_le: "2026-11-28", commission_recue: null, factures: [], ...extra });
    const lignes = [
      ligne(1, { factures: [facture("COM-2026-1234", 100000), facture("MARGE-2026-1234", 22400), facture("ABCDE-2026-12345", -88888.88, "avoir")] }),
      ligne(2, { annule: true, vente: 99000, net_paye: 300, factures: [facture("COM-2026-123", 100000)] }),
      ligne(3, { sur_place: true, vente: 152400, net_paye: null, commission_prevue: 888888.88, commission_recue: 888888.88, commission_recue_le: "2026-11-29" }),
      ligne(4, { vente: 8900.5, net_paye: 4000 }),
    ];
    const version = { mois: "2026-11-01", version: 1, contenu: { partenaire: { nom: "Colonnes", adresse: "" }, emetteur: { nom: "Essai" }, devise: "THB", lignes } };
    const hote = document.createElement("div");
    hote.className = "hote-releves";
    document.body.append(hote);
    const MONTANT = /^-?\d{1,3}(,\d{3})*\.\d{2}$/;
    const coupes = (feuilles) => {
      const fautes = [];
      let vus = 0;
      for (const f of feuilles) {
        const marche = document.createTreeWalker(f, NodeFilter.SHOW_TEXT);
        while (marche.nextNode()) {
          const n = marche.currentNode;
          const td = n.parentElement.closest("td");
          if (!td || !MONTANT.test(n.data.trim())) continue;
          vus++;
          const portee = document.createRange();
          portee.selectNodeContents(n);
          const rects = portee.getClientRects();
          const cadre = td.getBoundingClientRect();
          if (rects.length !== 1 || rects[0].left < cadre.left - 0.5 || rects[0].right > cadre.right + 0.5) fautes.push(n.data);
        }
      }
      return { vus, fautes };
    };
    const separe = composerPages(hote, { releves: [{ version }] });
    const resultatSepare = coupes(separe);
    const barresSepare = separe.flatMap((f) => [...f.querySelectorAll("td s")].map((x) => x.textContent));
    hote.replaceChildren();
    const feuilles = composerPages(hote, { releves: [{ version }], condense: true });
    const resultat = coupes(feuilles);
    const nombre = (t) => Math.round(Number(t.replace(/,/g, "")) * 100);
    // Les montants non barrés d'une cellule, sans les dates ni les numéros de facture.
    const montants = (td) => {
      const sortie = [];
      const marche = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
      while (marche.nextNode()) if (!marche.currentNode.parentElement.closest("s") && MONTANT.test(marche.currentNode.data.trim())) sortie.push(nombre(marche.currentNode.data.trim()));
      return sortie;
    };
    const rangees = feuilles.flatMap((f) => [...f.querySelectorAll(".rel-continu tbody tr:not([class]), .rel-continu tbody tr.rel-grise")]).filter((tr) => tr.children.length === 8);
    const total = feuilles.flatMap((f) => [...f.querySelectorAll("tr.rel-groupe-total")])[0];
    // Colonnes des services : factures, vente, net payé, commission, part ; sur la ligne de total, les mêmes à partir de la deuxième cellule.
    const colonnes = [3, 4, 5, 6, 7].map((c, i) => ({ somme: rangees.flatMap((tr) => montants(tr.children[c])).reduce((a, b) => a + b, 0), total: nombre(total.children[i + 1].textContent) }));
    const sortie = { separe: resultatSepare, condense: resultat, colonnes, services: rangees.length, barres: feuilles.flatMap((f) => [...f.querySelectorAll("td s")].map((x) => x.textContent)), barresSepare, mention: feuilles.some((f) => f.textContent.includes("Cancelled, sale not in the total")) };
    hote.remove();
    return sortie;
  });
  expect(r.separe.fautes).toEqual([]);
  expect(r.condense.fautes).toEqual([]);
  expect(r.condense.vus).toBeGreaterThan(15);
  expect(r.services).toBe(4);
  for (const c of r.colonnes) expect(c.somme).toBe(c.total);
  expect(r.barres).toEqual(["99,000.00"]);
  expect(r.barresSepare).toEqual(["99,000.00"]);
  expect(r.mention).toBe(true);
});

test("relevé pour la fiduciaire : un PDF par partenaire et date de banque, sans rien d'autre", async ({ gestion, page }) => {
  await page.setViewportSize(ORDINATEUR);
  await gestion.demo();
  await gestion.entreprise("Excursions démo");
  await gestion.aller("#/fiduciaire");
  await page.locator("details.fid-reglages > summary").click();
  await page.locator('[id^="fid-reg-releves"]').check();
  await page.locator("details.fid-reglages button[type=submit]").click();
  // La démo n'a rien de validé : une commission et un net rattachés à deux mouvements du mois.
  await page.evaluate((cle) => {
    const d = JSON.parse(localStorage.getItem(cle));
    const ent = d.entites.find((e) => e.nom === "Excursions démo").id;
    const mois = d.banque_mouvements.filter((m) => m.date.startsWith("2026-11"));
    const nets = d.reservations_nets.filter((n) => (d.reservations.find((r) => r.id === n.reservation_id) || {}).entite_id === ent);
    const commission = nets.find((n) => Number(n.commission_recue) > 0);
    const net = nets.find((n) => Number(n.net_paye) > 0);
    const entree = mois.find((m) => m.montant > 0);
    const sortie = mois.find((m) => m.montant < 0);
    d.banque_rapprochements = d.banque_rapprochements.filter((r) => ![entree.id, sortie.id].includes(r.mouvement_id));
    for (const [m, cible, n, montant] of [[entree, "commission", commission, 270], [sortie, "net", net, Number(net.net_paye)]])
      d.banque_rapprochements.push({ id: crypto.randomUUID(), mouvement_id: m.id, organisation_id: m.organisation_id, entite_id: m.entite_id, cible, cible_id: n.id, cible_entite_id: ent, montant, statut: "valide", lot: crypto.randomUUID(), libelle: "", categorie: "", raison: "", confiance: null, origine: "personne" });
    localStorage.setItem(cle, JSON.stringify(d));
  }, CLES["?demo"]);
  await page.reload();
  await gestion.aller("#/fiduciaire/releves/2026-11");
  const [d] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), gestion.bouton("Relevé pour la fiduciaire (PDF)").click()]);
  expect(d.suggestedFilename()).toBe("partner-commissions-2026-11-excursions.pdf");
  const chemin = process.env.RELEVE_BANQUE_PDF;
  if (chemin) fs.copyFileSync(await d.path(), chemin);
  expect(pages(fs.readFileSync(await d.path()))).toBe(1);
});
