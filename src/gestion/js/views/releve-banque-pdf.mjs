// PDF du relevé de la fiduciaire : une feuille A4 en portrait, triée par partenaire (releve-banque-calc.mjs). Document en anglais, comme les autres pour la fiduciaire.
import { h } from "../ui.mjs";
import { construirePdf } from "../pdf-simple.mjs";
import { dateEn } from "../fiduciaire-calc.mjs";
import { moisEn, montantEn } from "../releves-textes.mjs";
import { MOTS, paginer } from "../releve-banque-calc.mjs";
import { tr } from "../i18n.mjs";

const LARGEUR = 794;
const HAUTEUR = 1123;

export function composerReleveBanque({ mois, emetteur: e, licence, devise, releve }) {
  const pages = paginer(releve.groupes, { premiere: 41, suivantes: 44 });
  return pages.map((groupes, i) =>
    h(
      "div",
      { class: "rb-page", lang: "en" },
      h(
        "header",
        null,
        h("div", null, h("strong", null, e.nom), i ? null : [e.sous_titre, e.adresse, e.licence ? `${licence} ${e.licence}` : null, ...String(e.contact || e.telephone || "").split("\n")].filter(Boolean).map((t) => h("div", null, t))),
        h("div", { class: "rb-droite" }, h("h1", null, MOTS.titre), h("div", null, moisEn(mois)), h("div", null, MOTS.devise(devise)))
      ),
      h(
        "table",
        null,
        h("thead", null, h("tr", null, h("th", null, MOTS.partenaire), h("th", null, MOTS.date), h("th", { class: "rb-num" }, MOTS.commission))),
        groupes.map((g) => {
          const rangs = g.lignes.length + (g.sousTotal ? 1 : 0);
          return h(
            "tbody",
            null,
            g.lignes.map((l, n) => h("tr", null, n ? null : h("td", { class: "rb-partenaire", rowspan: String(rangs) }, h("strong", null, g.nom || MOTS.sansNom, g.repris ? MOTS.suite : ""), g.adresse && !g.repris ? h("small", null, g.adresse) : null), h("td", null, dateEn(l.date)), h("td", { class: "rb-num" }, montantEn(l.commission)))),
            g.sousTotal ? h("tr", { class: "rb-fort" }, h("td", null, MOTS.sousTotal), h("td", { class: "rb-num" }, montantEn(g.total))) : null
          );
        }),
        i === pages.length - 1 ? h("tbody", { class: "rb-total" }, h("tr", null, h("td", { colspan: "2" }, MOTS.total), h("td", { class: "rb-num" }, montantEn(releve.total)))) : null
      ),
      pages.length > 1 ? h("div", { class: "rb-pied" }, MOTS.page(i + 1, pages.length)) : null
    )
  );
}

export async function fabriquerReleveBanque(demande, nom) {
  const { default: html2canvas } = await import("../../vendor/html2canvas.mjs");
  const hote = h("div", { class: "hote-releves", "aria-hidden": "true" });
  document.body.append(hote);
  try {
    if (document.fonts && document.fonts.load) await Promise.all(["400", "700"].map((p) => document.fonts.load(`${p} 12px Montserrat`).catch(() => {})));
    const feuilles = composerReleveBanque(demande);
    hote.append(...feuilles);
    if (feuilles.some((f) => f.scrollHeight > f.clientHeight + 1)) throw new Error(tr("Une page déborde et couperait une ligne. Aucun fichier n'est sorti : signalez-le."));
    const pages = [];
    for (const f of feuilles) {
      const toile = await html2canvas(f, { scale: 2, backgroundColor: "#ffffff", logging: false, width: LARGEUR, height: HAUTEUR, windowWidth: LARGEUR });
      const blob = await new Promise((ok, ko) => toile.toBlob((b) => (b ? ok(b) : ko(new Error(tr("Le PDF n'a pas pu être fabriqué.")))), "image/jpeg", 0.92));
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), largeur: toile.width, hauteur: toile.height });
    }
    return new File([construirePdf(pages, { titre: nom })], `${nom}.pdf`, { type: "application/pdf" });
  } finally {
    hote.remove();
  }
}
