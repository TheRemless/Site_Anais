// PDF des relevés par partenaire : A4 en paysage, un relevé commence sur sa page, les longues listes continuent avec les titres répétés.
// Une page de synthèse peut précéder les relevés d'un mois. Textes en anglais (releves-textes.mjs).
import { h } from "../ui.mjs";
import { construirePdf, A4_PT } from "../pdf-simple.mjs";
import { dateEn } from "../fiduciaire-calc.mjs";
import { calculerLigne, totaux, totauxSynthese, comparer } from "../releves-calc.mjs";
import { PDF, moisEn, montantEn, notesLigne, paiementsEn, changementsEn } from "../releves-textes.mjs";
import { enchainer, groupesDe } from "../releves-pages.mjs";
import { tr } from "../i18n.mjs";

export const LARGEUR = 1123; // A4 paysage à 96 dpi
export const HAUTEUR = 794;
const ECHELLE = 2;

const cellule = (classe, ...contenu) => h("td", { class: classe }, ...contenu);
const montant = (v) => cellule("pc-num", v ? montantEn(v) : "");

function ligneService(l) {
  const notes = notesLigne(l);
  const paiements = paiementsEn(l);
  return h(
    "tr",
    { class: l.annule || l.origine !== "service" ? "rel-grise" : null },
    cellule("pc-date", l.date_service ? dateEn(l.date_service) : ""),
    cellule("pc-ref", l.dossier),
    cellule("pc-service", h("div", null, l.libelle, l.client ? h("span", { class: "rel-client" }, ` (${l.client})`) : null), notes.map((n) => h("div", { class: "rel-pnote" }, n))),
    cellule("pc-factures", l.factures.map((f) => h("div", { class: "rel-pf" }, h("span", null, f.numero), h("span", null, montantEn(f.montant))))),
    cellule("pc-num", l.vente !== null && l.vente !== undefined && l.origine === "service" ? montantEn(l.vente) : ""),
    cellule("pc-num", paiements.map((p) => h("div", null, montantEn(p.montant), p.date ? h("small", null, p.date) : null))),
    cellule("pc-num", l.entree ? h("div", null, montantEn(l.entree), l.commission_recue_le ? h("small", null, dateEn(l.commission_recue_le)) : null) : ""),
    cellule("pc-num", l.origine === "service" && l.part !== null ? montantEn(l.part) : "")
  );
}

const enTetes = (devise) => PDF.colonnes.map(([c, t]) => h("th", { class: c }, c.startsWith("pc-num") ? [t, h("small", null, devise)] : t));

const emetteurBloc = (e) =>
  h("div", { class: "rel-emetteur" }, h("strong", null, e.nom), [e.sous_titre, e.adresse, e.telephone, e.licence, e.contact].filter(Boolean).map((t) => h("div", null, t)));

const chiffre = (titre, valeur, devise, classe = "") => h("div", { class: `rel-chiffre ${classe}` }, h("span", null, titre), h("strong", null, montantEn(valeur), " ", h("small", null, devise)));

// Remplit des pages avec des blocs, dans l'ordre. `table` : un tableau dont les lignes passent d'une page à l'autre, titres répétés.
function paginer(hote, { tete, suite, blocs }) {
  const pages = [];
  let corps;
  const nouvelle = (premiere) => {
    corps = h("div", { class: "rel-corps" }, premiere ? tete() : suite());
    const page = h("div", { class: "rel-page" }, corps, h("div", { class: "rel-pied" }));
    hote.append(page);
    pages.push(page);
  };
  const deborde = () => corps.scrollHeight > corps.clientHeight + 1;
  nouvelle(true);
  for (const bloc of blocs) {
    if (!bloc.table) {
      corps.append(bloc.noeud);
      if (deborde() && corps.children.length > 2) {
        bloc.noeud.remove();
        nouvelle(false);
        corps.append(bloc.noeud);
      }
      continue;
    }
    let tbody;
    const ouvrir = () => {
      tbody = h("tbody");
      const table = h("table", { class: bloc.classe }, h("thead", null, h("tr", null, bloc.entetes())), tbody);
      corps.append(table);
      return table;
    };
    let table = ouvrir();
    for (const rangee of bloc.rangees) {
      tbody.append(rangee);
      if (!deborde()) continue;
      // Une rangée plus haute que la page entière reste où elle est : elle ne tiendrait pas mieux ailleurs.
      if (tbody.children.length === 1 && corps.children.length <= 2) continue;
      rangee.remove();
      // Un tableau resté vide part à la page suivante avec son titre, qui ne reste pas seul en bas de page.
      let titre = null;
      if (!tbody.children.length) {
        if (table.previousElementSibling && table.previousElementSibling.tagName === "H2") titre = table.previousElementSibling;
        table.remove();
        if (titre) titre.remove();
      }
      nouvelle(false);
      if (titre) corps.append(titre);
      table = ouvrir();
      tbody.append(rangee);
    }
  }
  return pages;
}

// version : { mois: « AAAA-MM… », version, contenu, envoye_le }. precedente : la dernière version envoyée avant elle, ou null.
export function blocsReleve({ version, precedente = null }) {
  const c = version.contenu;
  const lignes = c.lignes.map(calculerLigne);
  const t = totaux(lignes);
  const periode = moisEn(version.mois);
  const changements = precedente ? changementsEn(comparer(precedente.contenu.lignes, c.lignes)) : [];
  const tete = () =>
    h(
      "header",
      { class: "rel-tete" },
      emetteurBloc(c.emetteur),
      h("div", { class: "rel-titre" }, h("h1", null, PDF.titre), h("p", { class: "rel-periode" }, periode), h("p", null, PDF.version(version.version)), h("p", { class: "rel-mention" }, PDF.mention)),
      h("div", { class: "rel-partenaire" }, h("span", null, PDF.partenaire), h("strong", null, c.partenaire.nom || PDF.nomManque), c.partenaire.adresse ? h("div", null, c.partenaire.adresse) : null)
    );
  const suite = () => h("header", { class: "rel-suite" }, h("strong", null, c.partenaire.nom || PDF.nomManque), h("span", null, PDF.suite(periode, version.version)));
  const blocs = [];
  if (precedente) blocs.push({ noeud: h("p", { class: "rel-revision" }, PDF.revision(precedente.version, dateEn(precedente.envoye_le))) });
  if (!lignes.length) blocs.push({ noeud: h("p", { class: "rel-vide" }, PDF.vide) });
  else blocs.push({ table: true, classe: "rel-table", entetes: () => enTetes(c.devise), rangees: lignes.map(ligneService) });
  blocs.push({
    noeud: h(
      "section",
      { class: "rel-totaux" },
      h("div", { class: "rel-chiffres" }, chiffre(PDF.entrees, t.entrees, c.devise), chiffre(PDF.sorties, t.sorties, c.devise), chiffre(PDF.solde, t.solde, c.devise, "fort"), chiffre(PDF.part, t.part, c.devise), chiffre(PDF.facture, t.facture, c.devise)),
      h("p", null, PDF.resume(t.services, montantEn(t.vente), montantEn(t.reste_net), montantEn(t.reste_commission), c.devise)),
      t.sans_facture ? h("p", { class: "rel-alerte" }, PDF.sansFacture(t.sans_facture)) : null
    ),
  });
  if (changements.length) {
    blocs.push({ noeud: h("h2", null, PDF.changements(precedente.version)) });
    blocs.push({ table: true, classe: "rel-table rel-table-changements", entetes: () => PDF.colonnesChangements.map((x, i) => h("th", { class: i ? null : "pc-ref" }, x)), rangees: changements.map((x) => h("tr", null, cellule("pc-ref", x.dossier), cellule("", x.libelle), cellule("", x.texte))) });
  }
  return { tete, suite, blocs };
}

// releves : [{ version, precedente }] ; sansPartenaire : les services du mois qui ne sont sur aucun relevé.
// partiel : { choisis, total, sansNonInclus } quand la synthèse ne couvre qu'une partie des partenaires du mois. Elle le dit en tête et sur la
// ligne du total, pour qu'une fiduciaire ne la prenne pas pour le mois entier.
export function blocsSynthese({ mois, emetteur, devise, releves, sansPartenaire = [], partiel = null }) {
  const periode = moisEn(mois);
  const rangees = releves.map(({ version }) => {
    const t = totaux(version.contenu.lignes.map(calculerLigne));
    return { version, t };
  });
  const { sans, total } = totauxSynthese(releves.map((r) => r.version), sansPartenaire);
  const rangee = (nom, t, mention, classe) => h("tr", { class: classe || null }, cellule("pc-service", nom), cellule("pc-num", String(t.services)), montant(t.entrees), montant(t.sorties), cellule("pc-num", montantEn(t.solde)), montant(t.part), montant(t.facture), cellule("pc-num", t.sans_facture ? String(t.sans_facture) : ""), cellule("pc-ref", mention));
  const tete = () =>
    h("header", { class: "rel-tete" }, emetteurBloc(emetteur), h("div", { class: "rel-titre" }, h("h1", null, PDF.titreSynthese), h("p", { class: "rel-periode" }, periode), h("p", null, PDF.nombre(releves.length)), h("p", { class: "rel-mention" }, PDF.mentionSynthese)));
  const suite = () => h("header", { class: "rel-suite" }, h("strong", null, emetteur.nom), h("span", null, PDF.suiteSynthese(periode)));
  const blocs = [
    ...(partiel ? [{ noeud: h("p", { class: "rel-revision" }, [PDF.partiel(partiel.choisis, partiel.total), partiel.sansNonInclus ? PDF.sansNonInclus(partiel.sansNonInclus) : null].filter(Boolean).join(" ")) }] : []),
    {
      table: true,
      classe: "rel-table rel-synthese",
      entetes: () => PDF.synthese.map(([c, t]) => h("th", { class: c }, c === "pc-num" ? [t, h("small", null, devise)] : t)),
      rangees: [...rangees.map(({ version, t }) => rangee(version.contenu.partenaire.nom || PDF.nomManque, t, `v${version.version}`)), ...(sans ? [rangee(PDF.rangeeSansPartenaire, sans, PDF.aucunReleve, "rel-grise")] : []), rangee(partiel ? PDF.totalPartiel : PDF.total, total, "", "rel-total")],
    },
  ];
  // En tableau : une longue liste passe d'une page à l'autre au lieu d'être coupée.
  if (sansPartenaire.length) {
    blocs.push({ noeud: h("p", { class: "rel-alerte" }, PDF.sansPartenaire(sansPartenaire.length)) });
    blocs.push({ table: true, classe: "rel-table rel-table-changements", entetes: () => PDF.colonnesSansPartenaire.map(([c, t]) => h("th", { class: c }, t)), rangees: sansPartenaire.map((l) => h("tr", null, cellule("pc-ref", l.dossier), cellule("pc-date", l.date_service ? dateEn(l.date_service) : ""), cellule("", l.libelle))) });
  }
  return { tete, suite, blocs };
}

// ---- Mise en page condensée : les relevés s'enchaînent, l'émetteur une fois par page ---------------------------------------------------
// Un élément à poser : un nœud, ou une rangée d'un tableau (`table` : le même objet pour toutes les rangées d'un même tableau).
const libre = (noeud, rappel = false) => ({ noeud, rappel });
const rangeeDe = (table, noeud) => ({ noeud, table });

function blocCondense({ version, precedente = null }) {
  const c = version.contenu;
  const lignes = c.lignes.map(calculerLigne);
  const t = totaux(lignes);
  const nom = c.partenaire.nom || PDF.nomManque;
  const mentions = [PDF.version(version.version), version.envoye_le ? PDF.envoye(dateEn(version.envoye_le)) : null].filter(Boolean).join(", ");
  const tete = [libre(h("div", { class: "rel-bloc-tete" }, h("div", null, h("strong", null, nom), c.partenaire.adresse ? h("span", null, c.partenaire.adresse) : null), h("span", null, mentions)))];
  if (precedente) tete.push(libre(h("p", { class: "rel-revision" }, PDF.revision(precedente.version, dateEn(precedente.envoye_le)))));
  if (!lignes.length) tete.push(libre(h("p", { class: "rel-vide" }, PDF.vide)));
  const table = { classe: "rel-table", entetes: () => enTetes(c.devise) };
  const chiffreCourt = (titre, valeur, fort) => h("span", { class: fort ? "fort" : null }, `${titre}: `, h("b", null, montantEn(valeur)));
  const pied = [
    libre(
      h(
        "div",
        { class: "rel-bloc-totaux" },
        h("p", { class: "rel-bloc-chiffres" }, chiffreCourt(PDF.entrees, t.entrees), chiffreCourt(PDF.sorties, t.sorties), chiffreCourt(PDF.solde, t.solde, true), chiffreCourt(PDF.part, t.part), chiffreCourt(PDF.facture, t.facture)),
        h("p", null, PDF.resume(t.services, montantEn(t.vente), montantEn(t.reste_net), montantEn(t.reste_commission), c.devise), t.sans_facture ? h("span", { class: "rel-alerte" }, ` ${PDF.sansFacture(t.sans_facture)}`) : null)
      )
    ),
  ];
  const groupes = groupesDe(tete, lignes.map((l) => rangeeDe(table, ligneService(l))), pied);
  const changements = precedente ? changementsEn(comparer(precedente.contenu.lignes, c.lignes)) : [];
  if (changements.length) {
    const suivi = { classe: "rel-table rel-table-changements", entetes: () => PDF.colonnesChangements.map((x, i) => h("th", { class: i ? null : "pc-ref" }, x)) };
    const rangees = changements.map((x) => rangeeDe(suivi, h("tr", null, cellule("pc-ref", x.dossier), cellule("", x.libelle), cellule("", x.texte))));
    groupes.push(...groupesDe([libre(h("h2", null, PDF.changements(precedente.version)))], rangees, []));
  }
  return { groupes, rappel: () => libre(h("p", { class: "rel-bloc-suite" }, PDF.continue(nom, version.version)), true) };
}

// Les pages, avec ce qu'il faut pour essayer de poser puis revenir en arrière.
function pagesCondensees(hote, tete) {
  const pages = [];
  const poses = [];
  let corps;
  const nouvelle = () => {
    corps = h("div", { class: "rel-corps" }, tete());
    const page = h("div", { class: "rel-page rel-condense" }, corps, h("div", { class: "rel-pied" }));
    hote.append(page);
    pages.push({ page, corps, poses: [] });
  };
  nouvelle();
  const courante = () => pages[pages.length - 1];
  return {
    pages,
    nouvelle,
    supprimer() {
      pages.pop().page.remove();
      corps = courante().corps;
    },
    poser({ noeud, table, rappel }) {
      const ici = courante();
      if (!table) {
        corps.append(noeud);
        ici.poses.push({ rappel, retirer: () => noeud.remove() });
        return;
      }
      const dernier = corps.lastElementChild;
      let el = dernier && dernier.tagName === "TABLE" && poses.find((x) => x.el === dernier && x.table === table);
      let neuf = false;
      if (!el) {
        const tbody = h("tbody");
        el = { table, tbody, el: h("table", { class: table.classe }, h("thead", null, h("tr", null, table.entetes())), tbody) };
        poses.push(el);
        corps.append(el.el);
        neuf = true;
      }
      el.tbody.append(noeud);
      ici.poses.push({ retirer: () => (noeud.remove(), neuf && el.el.remove()) });
    },
    deborde: () => corps.scrollHeight > corps.clientHeight + 1,
    vide: () => courante().poses.every((x) => x.rappel),
    marque: () => courante().poses.length,
    revenir(repere) {
      const ici = courante();
      while (ici.poses.length > repere) ici.poses.pop().retirer();
    },
  };
}

export function composerCondense(hote, releves, partiel = null) {
  const premier = releves[0].version;
  const periode = moisEn(premier.mois);
  // L'émetteur une fois par page, sur deux lignes : la place va aux relevés.
  const e = premier.contenu.emetteur;
  const tete = () =>
    h(
      "header",
      { class: "rel-tete" },
      h("div", { class: "rel-emetteur" }, h("strong", null, e.nom), h("div", null, [e.sous_titre, e.adresse, e.telephone, e.licence, e.contact].filter(Boolean).map((x) => String(x).replace(/\s*\n\s*/g, ", ")).join(" · "))),
      h("div", { class: "rel-titre" }, h("h1", null, `${PDF.titreCondense}, ${periode}`), partiel ? h("p", { class: "rel-partielle" }, PDF.selectionPartielle(partiel.choisis, partiel.total)) : null, h("p", { class: "rel-mention" }, PDF.mentionCondense))
    );
  const page = pagesCondensees(hote, tete);
  enchainer(releves.map(blocCondense), page);
  return page.pages.map((x) => x.page);
}

// Pages HTML d'un document (synthèse facultative puis relevés), posées hors écran le temps de les mesurer.
// condense : les relevés à la suite ; sans lui, chacun commence sa page (PDF d'un partenaire, archive).
export function composerPages(hote, { synthese = null, releves, condense = false }) {
  const numeroter = (liste) => {
    liste.forEach((page, i) => (page.querySelector(".rel-pied").textContent = PDF.page(i + 1, liste.length)));
    return liste;
  };
  if (condense && releves.length) {
    // Un document condensé se numérote d'un bout à l'autre, synthèse comprise : une feuille détachée se voit (R468-06).
    const debut = synthese ? paginer(hote, blocsSynthese(synthese)) : [];
    return numeroter([...debut, ...composerCondense(hote, releves, (synthese && synthese.partiel) || null)]);
  }
  const parties = [...(synthese ? [blocsSynthese(synthese)] : []), ...releves.map(blocsReleve)];
  return parties.flatMap((p) => numeroter(paginer(hote, p)));
}

export const deborde = (page) => {
  const corps = page.querySelector(".rel-corps");
  return corps.scrollHeight > corps.clientHeight + 1;
};

export async function fabriquerPdfReleves(demande, nom) {
  const { default: html2canvas } = await import("../../vendor/html2canvas.mjs");
  const hote = h("div", { class: "hote-releves", "aria-hidden": "true", lang: "en" });
  document.body.append(hote);
  try {
    if (document.fonts && document.fonts.load) await Promise.all(["400", "600", "700"].map((p) => document.fonts.load(`${p} 12px Montserrat`).catch(() => {})));
    const pages = [];
    const composees = composerPages(hote, demande);
    // Une page coupe sans le dire ce qui dépasse : plutôt aucun fichier qu'une ligne perdue (R468-02).
    if (composees.some(deborde)) throw new Error(tr("Une page déborde et couperait une ligne. Aucun fichier n'est sorti : signalez-le."));
    for (const page of composees) {
      const toile = await html2canvas(page, { scale: ECHELLE, backgroundColor: "#ffffff", logging: false, width: LARGEUR, height: HAUTEUR, windowWidth: LARGEUR });
      const blob = await new Promise((ok, ko) => toile.toBlob((b) => (b ? ok(b) : ko(new Error(tr("Le PDF n'a pas pu être fabriqué.")))), "image/jpeg", 0.92));
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), largeur: toile.width, hauteur: toile.height, format: { largeur: A4_PT.hauteur, hauteur: A4_PT.largeur } });
    }
    return { nom: `${nom}.pdf`, blob: new Blob([construirePdf(pages, { titre: nom })], { type: "application/pdf" }) };
  } finally {
    hote.remove();
  }
}
