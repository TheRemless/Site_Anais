// PDF d'une fiche de salaire : le rendu de l'aperçu (salaires-document.mjs), capturé en image puis posé sur une page A4 (pdf-simple.mjs).
import { h } from "../ui.mjs";
import { feuilleSalaire } from "../salaires-document.mjs";
import { construirePdf, decouperPages, hauteurPage } from "../pdf-simple.mjs";
import { nomFichierFiche } from "../salaires-calc.mjs";
import { tr } from "../i18n.mjs";

const LARGEUR = 794; // A4 à 96 dpi
const ECHELLE = 2;

// Rend un File prêt à enregistrer ou à partager.
export async function fabriquerPdfSalaire(fiche, options) {
  const { default: html2canvas } = await import("../../vendor/html2canvas.mjs");
  const hote = h("div", { class: "hote-image hote-document", "aria-hidden": "true" }, feuilleSalaire(fiche, options));
  document.body.append(hote);
  const pages = [];
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    await Promise.all([...hote.querySelectorAll("img")].map((i) => (i.decode ? i.decode().catch(() => {}) : null)));
    const plein = await html2canvas(hote.firstChild, { scale: ECHELLE, backgroundColor: "#ffffff", useCORS: true, logging: false, width: LARGEUR, windowWidth: LARGEUR });
    const hp = hauteurPage(LARGEUR) * ECHELLE;
    for (const p of decouperPages(Math.round(plein.height / ECHELLE), LARGEUR)) {
      const c = document.createElement("canvas");
      c.width = plein.width;
      c.height = hp;
      const g = c.getContext("2d");
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(plein, 0, p.debut * ECHELLE, plein.width, p.hauteur * ECHELLE, 0, 0, plein.width, p.hauteur * ECHELLE);
      const blob = await new Promise((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error(tr("Le PDF n'a pas pu être fabriqué.")))), "image/jpeg", 0.92));
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), largeur: c.width, hauteur: c.height });
    }
  } finally {
    hote.remove();
  }
  return new File([construirePdf(pages, { titre: `${fiche.modele?.titre || "Salary Payment Record"} ${fiche.numero}` })], nomFichierFiche(fiche), { type: "application/pdf" });
}
