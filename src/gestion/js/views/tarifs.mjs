// Tarifs : toutes les prestations des partenaires par famille, avec recherche, prix de vente, net et marge.
import { etat, peut, naviguer, nomPartenaire, partenaireDe, modeTaxi, reglages, netPrestation } from "../etat.mjs";
import { h, icone } from "../ui.mjs";
import { FAMILLES, nomFamille, correspond, familleInitiale, libelleUnite, marge } from "../partenaires-calc.mjs";
import { vide } from "./commun.mjs";
import { ouvrirPrestation, voitNets, prix, detailPrestation } from "./partenaires.mjs";
import { tr, pluriel, N_ } from "../i18n.mjs";
import { teteSection, ongletsPartenaires } from "./listes-commun.mjs";

export function vueTarifs() {
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const presentes = FAMILLES.filter(([code]) => etat.db.prestations.some((p) => p.famille === code));
  // Taxi : on ouvre sur les transferts, la famille des courses (audit n° 20).
  const parDefaut = presentes.some(([c]) => c === familleInitiale({}, modeTaxi())) ? familleInitiale({}, modeTaxi()) : (presentes[0] || [familleInitiale({}, modeTaxi())])[0];
  let famille = presentes.some(([c]) => c === params.get("famille")) ? params.get("famille") : parDefaut;
  const q = h("input", { id: "rech-tarifs", type: "search", value: params.get("q") || "", placeholder: tr("Prestation, partenaire, île, horaire"), oninput: () => dessiner() });
  // Les partenaires masqués restent dans le filtre, marqués : leurs tarifs se retrouvent et se réactivent (audit n° 5).
  const partenaire = h("select", { id: "filtre-part", onchange: () => dessiner() }, h("option", { value: "" }, tr("Tous les partenaires")), [...etat.db.partenaires].sort((a, b) => (a.actif === false) - (b.actif === false) || a.nom.localeCompare(b.nom)).map((p) => h("option", { value: p.id }, p.actif === false ? tr("{nom} (masqué)", { nom: p.nom }) : p.nom)));
  partenaire.value = params.get("partenaire") || "";
  const corps = h("div");
  const onglets = h("div", { class: "onglets sous-onglets" }, presentes.map(([code, libelle]) => h("button", { type: "button", "aria-pressed": code === famille ? "true" : "false", onclick: (e) => { famille = code; for (const b of onglets.children) b.setAttribute("aria-pressed", b === e.currentTarget ? "true" : "false"); dessiner(); } }, tr(libelle), h("span", { class: "n" }, String(etat.db.prestations.filter((x) => x.famille === code && x.actif !== false).length)))));
  const rafraichir = () => naviguer(location.hash);

  function dessiner() {
    const p = new URLSearchParams({ famille, ...(q.value ? { q: q.value } : {}), ...(partenaire.value ? { partenaire: partenaire.value } : {}) });
    // L'adresse ne suit les filtres que tant que Tarifs est l'écran demandé : un code arrivé après un autre clic ne la reprend pas (R403-06).
    if (location.hash.startsWith("#/tarifs")) history.replaceState(null, "", `#/tarifs?${p}`);
    corps.replaceChildren();
    const lignes = etat.db.prestations
      .filter((x) => x.famille === famille && (!partenaire.value || x.partenaire_id === partenaire.value))
      .filter((x) => correspond(`${x.libelle} ${x.libelle_en} ${x.groupe} ${nomPartenaire(x.partenaire_id)} ${JSON.stringify(x.details || {})}`, q.value))
      .sort((a, b) => nomPartenaire(a.partenaire_id).localeCompare(nomPartenaire(b.partenaire_id)) || (a.groupe || "").localeCompare(b.groupe || "") || (a.ordre || 0) - (b.ordre || 0));
    if (!lignes.length) {
      corps.append(vide(tr("Aucun tarif ne correspond"), etat.db.prestations.length ? tr("Essayez une autre famille, un autre partenaire ou effacez la recherche.") : tr("Les tarifs se créent depuis la fiche d'un partenaire ou avec le bouton ci-dessus.")));
      return;
    }
    // Un seul tableau, groupé par « Partenaire · groupe » comme la maquette D (refonte fidèle, 07.12.2026) : la ligne ouvre la prestation
    // (Modifier) pour qui peut écrire ; sans ce droit, son détail se déplie sous le libellé.
    const ecrit = peut("partenaires.ecrire");
    const nets = voitNets() && !modeTaxi();
    const devise = reglages().devise || "";
    const chiffre = (n) => (n === null || n === undefined || n === "" ? "" : prix(n).replace(devise, "").trim());
    const groupes = [];
    for (const x of lignes) {
      const cle = `${x.partenaire_id || ""}|${x.groupe || nomFamille(x.famille)}`;
      let g = groupes.find((y) => y.cle === cle);
      if (!g) groupes.push((g = { cle, pid: x.partenaire_id || "", groupe: x.groupe || nomFamille(x.famille), lignes: [] }));
      g.lignes.push(x);
    }
    const sous = (x) => [x.details && x.details.horaires, x.details && x.details.capacite, x.details && x.details.duree, x.sur_place ? tr("à payer sur place") : ""].filter(Boolean).join(" · ");
    const ouvrir = (x) => ecrit && ouvrirPrestation(x, rafraichir);
    const titreGroupe = (g) => [g.pid ? h("a", { href: `#/partenaire/${g.pid}` }, nomPartenaire(g.pid)) : tr("Sans partenaire"), g.pid && (partenaireDe(g.pid) || {}).actif === false ? h("span", { class: "tag" }, tr("partenaire masqué")) : null, h("span", { class: "lst-groupe-nom" }, `· ${g.groupe}`)];
    const margeTexte = (x, n) => {
      const m = nets ? marge(x.prix_vente, n && n.net) : null;
      return m ? h("span", { class: m.montant <= 0 ? "alerte" : null }, chiffre(m.montant), h("small", null, ` ${m.pct} %`)) : "";
    };
    const vente = (x) => (x.prix_vente === null || x.prix_vente === undefined || x.prix_vente === "" ? h("span", { class: "tag attention" }, tr("prix à saisir")) : chiffre(x.prix_vente));
    if (matchMedia("not all and (min-width: 900px), (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse)").matches) {
      corps.append(h("ul", { class: "lst-liste lst-tarifs-liste" }, groupes.map((g) => [
        h("li", { class: "l-groupe" }, ...titreGroupe(g)),
        g.lignes.map((x) => {
          const n = nets ? netPrestation(x) : null;
          const venteTel = x.prix_vente === null || x.prix_vente === undefined || x.prix_vente === "" ? vente(x) : prix(x.prix_vente);
          const contenu = [
            h("span", { class: "l1" }, h("strong", null, x.libelle, x.actif === false ? h("span", { class: "tag" }, tr("masqué")) : null), h("span", { class: "num" }, venteTel)),
            h("span", { class: "l2 doux" }, [libelleUnite(x.unite), sous(x)].filter(Boolean).join(" · ")),
            x.details && x.details.enfant !== undefined ? h("span", { class: "l2 doux" }, tr("enfant {prix}", { prix: prix(x.details.enfant) })) : null,
            nets ? h("span", { class: "l3" }, h("span", null, tr("net {prix}", { prix: n && n.net != null ? prix(n.net) : "n/d" })), margeTexte(x, n)) : null,
          ];
          // Le détail (inclus, conditions, frais de parc, remarque, tarif thaï) se déplie sous la ligne, pour tous ; la ligne ouvre la modification.
          const detail = detailPrestation(x);
          return h("li", { class: x.actif === false ? "inactif" : null }, ecrit ? h("button", { type: "button", class: "lst-ligne lst-ligne-bouton", "aria-label": tr("Modifier « {libelle} »", { libelle: x.libelle }), onclick: () => ouvrir(x) }, ...contenu) : h("div", { class: "lst-ligne" }, ...contenu), detail ? h("div", { class: "lst-detail-tel" }, detail) : null);
        }),
      ])));
    } else {
      corps.append(h("div", { class: "lst-boite" }, h(
        "table",
        { class: "lst-table lst-tarifs" },
        h("thead", null, h("tr", null, h("th", { scope: "col" }, tr("Prestation")), h("th", { scope: "col", class: "col-unite" }, tr("Unité")), h("th", { scope: "col", class: "montant col-vente" }, devise ? tr("Vente {devise}", { devise }) : tr("Vente")), nets ? h("th", { scope: "col", class: "montant col-net" }, tr("Net")) : null, nets ? h("th", { scope: "col", class: "montant col-marge" }, tr("Marge")) : null)),
        groupes.map((g) => h("tbody", null,
          h("tr", { class: "groupe" }, h("th", { colspan: String(nets ? 5 : 3), scope: "rowgroup" }, ...titreGroupe(g))),
          g.lignes.map((x) => {
            const n = nets ? netPrestation(x) : null;
            return h("tr", { class: `${ecrit ? "ligne" : ""}${x.actif === false ? " inactif" : ""}`, tabindex: ecrit ? "0" : null, "aria-label": ecrit ? tr("Modifier « {libelle} »", { libelle: x.libelle }) : null, onclick: (e) => !e.target.closest("a, button, summary, details") && ouvrir(x), onkeydown: (e) => (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), ouvrir(x)) },
              h("td", null, h("span", { class: "fort" }, x.libelle), x.actif === false ? h("span", { class: "tag" }, tr("masqué")) : null, sous(x) ? h("small", null, sous(x)) : null, detailPrestation(x)),
              h("td", { class: "col-unite" }, libelleUnite(x.unite)),
              h("td", { class: "montant col-vente" }, vente(x), x.details && x.details.enfant !== undefined ? h("small", null, tr("enfant {prix}", { prix: chiffre(x.details.enfant) })) : null),
              nets ? h("td", { class: "montant col-net" }, n && n.net != null ? chiffre(n.net) : h("span", { class: "doux", title: tr("net n/d") }, "—")) : null,
              nets ? h("td", { class: "montant col-marge" }, margeTexte(x, n)) : null
            );
          })
        ))
      )));
    }
    corps.append(h("p", { class: "aide" }, pluriel(lignes.length, N_("{n} tarif."), N_("{n} tarifs.")), voitNets() || modeTaxi() ? "" : tr(" Les prix nets et les marges demandent le droit « prix nets ».")));
  }
  dessiner();
  return h(
    "div",
    { class: "lst lst-sec", "data-titre": tr("Tarifs"), "data-large": "1" },
    teteSection({ titre: tr("Partenaires"), onglets: ongletsPartenaires("tarifs") }),
    // Comme la maquette : les familles en boutons à gauche, la recherche, le partenaire et « Nouvelle prestation » à droite, sur une ligne.
    h("h1", { class: "visuellement-cache" }, tr("Tarifs des partenaires")),
    h(
      "div",
      { class: "lst-barre-tarifs" },
      onglets,
      h("div", { class: "lst-tarifs-outils" },
        h("div", { class: "lst-ch" }, h("label", { for: "rech-tarifs", class: "visuellement-cache" }, tr("Rechercher")), icone("recherche", 16), q),
        h("label", { for: "filtre-part", class: "visuellement-cache" }, tr("Partenaire")), partenaire,
        peut("partenaires.ecrire") ? h("button", { class: "secondaire petit", type: "button", onclick: () => ouvrirPrestation({ famille, partenaire_id: partenaire.value || null }, rafraichir) }, tr("Nouvelle prestation")) : null
      )
    ),
    h("p", { class: "aide lst-aide-cat" }, modeTaxi() ? tr("Prix de vente de toutes les courses, famille par famille.") : tr("Prix de vente, nets et marges de toutes les prestations, famille par famille.")),
    corps
  );
}
