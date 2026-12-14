// Tarifs : toutes les prestations des partenaires par famille, avec recherche, prix de vente, net et marge.
import { etat, peut, naviguer, nomPartenaire, partenaireDe, modeTaxi, reglages, netPrestation } from "../etat.mjs";
import { h, toast } from "../ui.mjs";
import { FAMILLES, nomFamille, familleInitiale, libelleUnite, marge } from "../partenaires-calc.mjs";
import { TRANCHE, boutonPlus } from "./plus.mjs";
import { listeFiltrable, chargerFeuille } from "./liste-filtrable.mjs";
import { ouvrirPrestation, voitNets, prix, detailPrestation, mentionAujourdhui } from "./partenaires.mjs";
import { resumeVariantes } from "../tarif-infos-calc.mjs";
import { ouvrirChampsFiches, rechercheChamps } from "./champs-fiches.mjs";
import { tr, pluriel, N_ } from "../i18n.mjs";
import { teteSection, ongletsPartenaires } from "./listes-commun.mjs";
import { colonnesDe, colonnesChoisies, triDeDepart } from "../ecrans-listes-calc.mjs";
import { contexteListes, cleListe, barreVues, vueSelonAdresse, texteCourt } from "./ecrans-listes.mjs";

export function vueTarifs() {
  vueSelonAdresse("tarifs");
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const presentes = FAMILLES.filter(([code]) => etat.db.prestations.some((p) => p.famille === code));
  // Taxi : on ouvre sur les transferts, la famille des courses (audit n° 20).
  const parDefaut = presentes.some(([c]) => c === familleInitiale({}, modeTaxi())) ? familleInitiale({}, modeTaxi()) : (presentes[0] || [familleInitiale({}, modeTaxi())])[0];
  // Plusieurs tarifs à la fois (14.12.2026) : `choix` est l'ensemble coché, null hors de ce mode. Il ouvre l'onglet « Toutes les familles ».
  let choix = params.get("choisir") === "1" && peut("partenaires.ecrire") ? new Set() : null;
  let famille = presentes.some(([c]) => c === params.get("famille")) ? params.get("famille") : choix ? "" : parDefaut;
  const corps = h("div");
  const choisirFamille = (code, bouton) => {
    famille = code;
    for (const b of onglets.children) b.setAttribute("aria-pressed", b === bouton ? "true" : "false");
    monter();
  };
  const onglet = (code, libelle, n) => h("button", { type: "button", "aria-pressed": code === famille ? "true" : "false", onclick: (e) => choisirFamille(code, e.currentTarget) }, libelle, h("span", { class: "n" }, String(n)));
  const toutes = onglet("", tr("Toutes les familles"), etat.db.prestations.filter((x) => x.actif !== false).length);
  toutes.hidden = !choix;
  const onglets = h("div", { class: "onglets sous-onglets" }, toutes, presentes.map(([code, libelle]) => onglet(code, tr(libelle), etat.db.prestations.filter((x) => x.famille === code && x.actif !== false).length)));
  const rafraichir = () => naviguer(location.hash);
  // Sans le droit des nets (et jamais en Taxi, où le prix de la course reste interne) : ni colonne, ni tri, ni marge.
  const ecrit = peut("partenaires.ecrire");
  const nets = voitNets() && !modeTaxi();
  const devise = reglages().devise || "";
  const chiffre = (n) => (n === null || n === undefined || n === "" ? "" : prix(n).replace(devise, "").trim());
  const sansPrix = (x) => x.prix_vente === null || x.prix_vente === undefined || x.prix_vente === "";
  const netDe = (x) => { const n = netPrestation(x); return n && n.net != null ? Number(n.net) : null; };
  const margeDe = (x) => { const m = nets ? marge(x.prix_vente, netDe(x)) : null; return m ? m.montant : null; };
  // Les partenaires masqués restent dans le filtre, marqués : leurs tarifs se retrouvent et se réactivent (audit n° 5).
  const partenaires = [...etat.db.partenaires].sort((a, b) => (a.actif === false) - (b.actif === false) || a.nom.localeCompare(b.nom));
  let courante = null;
  // L'adresse dit tous les filtres à la première ouverture : ce qu'une visite d'avant avait laissé (recherche, puce) ne s'y ajoute pas.
  let depart = { recherche: params.get("q") || "", puce: params.get("p") || "", extras: { partenaire: params.get("partenaire") || "" } };
  const colonnes = () => colonnesChoisies(cleListe(), "tarifs", contexteListes());
  const triReglage = () => {
    const t = triDeDepart(cleListe(), "tarifs", contexteListes());
    return t ? { cle: t.cle, decroissant: t.sens < 0 } : null;
  };

  let limite = TRANCHE;
  function monter() {
    // L'adresse du départ (q, partenaire) ne compte qu'à la première ouverture : ensuite la liste garde ses choix d'une famille à l'autre.
    const lignes = etat.db.prestations
      .filter((x) => !famille || x.famille === famille)
      .sort((a, b) => nomPartenaire(a.partenaire_id).localeCompare(nomPartenaire(b.partenaire_id)) || (a.groupe || "").localeCompare(b.groupe || "") || (a.ordre || 0) - (b.ordre || 0));
    courante = listeFiltrable({
      id: `tarifs|${etat.entiteId}`,
      lignes,
      texte: (x) => `${x.libelle} ${x.libelle_en} ${x.groupe} ${nomPartenaire(x.partenaire_id)} ${JSON.stringify(x.details || {})} ${rechercheChamps("tarif", x)}`,
      recherche: { placeholder: tr("Prestation, partenaire, île, horaire"), libelle: tr("Rechercher") },
      puces: [{ valeur: "", libelle: tr("Toutes") }, { valeur: "a_saisir", libelle: tr("Prix à saisir"), test: sansPrix }, { valeur: "masquees", libelle: tr("Masquées"), test: (x) => x.actif === false }],
      extras: [{ cle: "partenaire", libelle: tr("Partenaire"), neutre: tr("Tous les partenaires"), options: partenaires.map((p) => ({ valeur: p.id, libelle: p.actif === false ? tr("{nom} (masqué)", { nom: p.nom }) : p.nom })), test: (x, v) => x.partenaire_id === v }],
      depart: (() => { const d = depart; depart = null; return d; })(),
      tris: [
        { cle: "libelle", titre: tr("Prestation"), valeur: (x) => x.libelle },
        { cle: "partenaire", titre: tr("Partenaire"), valeur: (x) => nomPartenaire(x.partenaire_id) },
        { cle: "unite", titre: tr("Unité"), valeur: (x) => libelleUnite(x.unite) },
        { cle: "vente", titre: tr("Vente"), valeur: (x) => (sansPrix(x) ? null : Number(x.prix_vente)) },
        ...(nets ? [{ cle: "net", titre: tr("Net"), valeur: netDe }, { cle: "marge", titre: tr("Marge"), valeur: margeDe }] : []),
        ...colonnesDe("tarifs", contexteListes()).filter((c) => c.extra && c.cle !== "partenaire").map((c) => ({ cle: c.cle, titre: c.titre, valeur: c.valeur })),
      ],
      tri: triReglage(),
      rendre: (visibles, tri) => rendre(visibles, tri),
      vide: [tr("Aucun tarif pour l'instant"), tr("Les tarifs se créent depuis la fiche d'un partenaire ou avec le bouton ci-dessus.")],
      pied: (v) => [pluriel(v.length, N_("{n} tarif"), N_("{n} tarifs")), v.some((x) => x.actif === false) ? pluriel(v.filter((x) => x.actif === false).length, N_("{n} masqué"), N_("{n} masqués")) : null, v.some(sansPrix) ? pluriel(v.filter(sansPrix).length, N_("{n} prix à saisir"), N_("{n} prix à saisir")) : null].filter(Boolean),
      // L'adresse ne suit les filtres que tant que Tarifs est l'écran demandé : un code arrivé après un autre clic ne la reprend pas (R403-06).
      surChangement: (e) => {
        if (choix) queueMicrotask(majBarre);
        const p = new URLSearchParams({ famille, ...(e.recherche ? { q: e.recherche } : {}), ...(e.extras.partenaire ? { partenaire: e.extras.partenaire } : {}) });
        if (location.hash.startsWith("#/tarifs")) history.replaceState(null, "", `#/tarifs?${p}`);
      },
    });
    corps.replaceChildren(courante.noeud);
  }

  const barre = h("div", { class: "cr-barre", role: "group", "aria-label": tr("Tarifs cochés"), hidden: true });
  const compte = h("span", { class: "cr-compte", "aria-live": "polite" });
  const caches = () => {
    const vus = new Set((courante ? courante.visibles() : []).map((x) => x.id));
    return [...choix].filter((id) => !vus.has(id)).length;
  };
  const cocher = (id, oui) => (oui ? choix.add(id) : choix.delete(id), majBarre());
  const lot = async (geste, ...args) => {
    if (!choix.size) return toast(tr("Cochez au moins un tarif."), true);
    const m = await import("./tarifs-lot.mjs");
    m[geste](new Set(choix), rafraichir, ...args);
  };
  const boutonLot = (texte, classe, geste) => h("button", { class: classe, type: "button", onclick: geste }, texte);
  const tout = boutonLot("", "secondaire petit", () => {
    const vus = courante.visibles();
    const tousCoches = vus.every((x) => choix.has(x.id));
    for (const x of vus) tousCoches ? choix.delete(x.id) : choix.add(x.id);
    monter();
    majBarre();
  });
  const modifierLot = boutonLot(tr("Modifier"), "principal petit", () => lot("ouvrirModifierTarifs"));
  const deplacerLot = boutonLot(tr("Déplacer ou copier"), "secondaire petit", () => lot("ouvrirDeplacerTarifs"));
  barre.append(compte, tout, modifierLot, deplacerLot);
  function majBarre() {
    barre.hidden = !choix;
    if (!choix) return;
    const vus = courante ? courante.visibles() : [];
    const k = caches();
    compte.replaceChildren(pluriel(choix.size, N_("{n} tarif coché"), N_("{n} tarifs cochés")), ...(k ? [h("small", null, pluriel(k, N_("dont {n} hors de la liste affichée"), N_("dont {n} hors de la liste affichée")))] : []));
    tout.textContent = vus.length && vus.every((x) => choix.has(x.id)) ? tr("Tout décocher") : tr("Tout cocher ({n})", { n: vus.length });
    modifierLot.disabled = deplacerLot.disabled = !choix.size;
  }
  const boutonChoisir = h("button", { class: "secondaire petit", type: "button", "aria-pressed": choix ? "true" : "false", onclick: () => basculerChoix() }, choix ? tr("Terminer") : tr("Modifier plusieurs"));
  async function basculerChoix() {
    if (!choix) {
      chargerFeuille("corrections", "css/corrections.css");
      choix = new Set();
    } else choix = null;
    boutonChoisir.textContent = choix ? tr("Terminer") : tr("Modifier plusieurs");
    boutonChoisir.setAttribute("aria-pressed", choix ? "true" : "false");
    toutes.hidden = !choix;
    if (!choix && !famille) choisirFamille(parDefaut, [...onglets.children].find((b, i) => i && presentes[i - 1][0] === parDefaut));
    else monter();
    majBarre();
  }
  if (ecrit) {
    boutonChoisir.hidden = true;
    import("./corrections.mjs").then((m) => m.montrerSiDisponible(boutonChoisir), () => {});
  }
  // La dernière modification en lot reste annulable tant que Gestion est ouvert.
  const dernier = h("div");
  if (ecrit) montrerDernier();
  async function montrerDernier() {
    let garde = false;
    try {
      garde = !!sessionStorage.getItem(`gestion-lot-tarifs:${etat.entiteId}:${(etat.session || {}).id}`);
    } catch {
      // stockage refusé : « Annuler » reste dans le message qui suit la modification
    }
    if (!garde) return;
    const m = await import("./tarifs-lot.mjs");
    const l = m.dernierLot();
    if (!l) return;
    chargerFeuille("corrections", "css/corrections.css");
    const heure = new Date(l.quand).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    dernier.replaceChildren(h("div", { class: "cr-dernier" },
      h("span", null, pluriel(l.lignes.length, N_("Dernière modification : {n} tarif à {heure}."), N_("Dernière modification : {n} tarifs à {heure}."), { heure })),
      h("span", null,
        h("button", { class: "secondaire petit", type: "button", onclick: () => m.annulerLot(l, rafraichir) }, tr("Annuler cette modification")),
        " ",
        h("button", { class: "lien", type: "button", onclick: () => (m.oublierLot(), dernier.replaceChildren()) }, tr("Masquer")))));
  }

  const caseTarif = (x, cadre) => h("input", { type: "checkbox", checked: choix.has(x.id), "aria-label": tr("Cocher « {libelle} »", { libelle: x.libelle }), onchange: (e) => (e.target.closest(cadre).classList.toggle("cr-coche", e.target.checked), cocher(x.id, e.target.checked)) });

  // Un seul tableau, groupé par « Partenaire · groupe » comme la maquette D (refonte fidèle, 07.12.2026) : la ligne ouvre la prestation
  // (Modifier) pour qui peut écrire ; sans ce droit, son détail se déplie sous le libellé. Une colonne triée défait les groupes : le partenaire passe sous le libellé.
  function rendre(toutes, tri) {
    // La première tranche seulement ; la recherche, le tri et le pied portent sur tous les tarifs.
    const ordonnees = tri.actif() ? tri.trier(toutes) : toutes;
    const lignes = ordonnees.slice(0, limite);
    const avecSuite = (noeud) => {
      const suite = boutonPlus(ordonnees.length - lignes.length, () => {
        limite += TRANCHE;
        noeud.parentNode.replaceWith(rendre(toutes, tri));
      });
      return h("div", { class: "lst-tranches" }, noeud, suite);
    };
    const groupes = [];
    if (tri.actif()) groupes.push({ cle: "", pid: "", groupe: "", lignes, plat: true });
    else
      for (const x of lignes) {
        const cle = `${x.partenaire_id || ""}|${x.groupe || nomFamille(x.famille)}`;
        let g = groupes.find((y) => y.cle === cle);
        if (!g) groupes.push((g = { cle, pid: x.partenaire_id || "", groupe: x.groupe || nomFamille(x.famille), lignes: [] }));
        g.lignes.push(x);
      }
    const sous = (x) => [x.details && x.details.horaires, x.details && x.details.capacite, x.details && x.details.duree, x.sur_place ? tr("à payer sur place") : "", resumeVariantes(x), mentionAujourdhui(x, chiffre)].filter(Boolean).join(" · ");
    const ouvrir = (x) => ecrit && ouvrirPrestation(x, rafraichir);
    const lienPartenaire = (pid) => (pid ? h("a", { href: `#/partenaire/${pid}` }, nomPartenaire(pid)) : tr("Sans partenaire"));
    const titreGroupe = (g) => [lienPartenaire(g.pid), g.pid && (partenaireDe(g.pid) || {}).actif === false ? h("span", { class: "tag" }, tr("partenaire masqué")) : null, " ", h("span", { class: "lst-groupe-nom" }, `· ${g.groupe}`)];
    const margeTexte = (x, n) => {
      const m = nets ? marge(x.prix_vente, n && n.net) : null;
      return m ? h("span", { class: m.montant <= 0 ? "alerte" : null }, chiffre(m.montant), h("small", null, ` ${m.pct} %`)) : "";
    };
    const vente = (x) => (sansPrix(x) ? h("span", { class: "tag attention" }, tr("prix à saisir")) : chiffre(x.prix_vente));
    const ajouts = (x) => {
      const textes = colonnes().filter((c) => c.extra).map((c) => texteCourt(c, x)).filter(Boolean);
      return textes.length ? h("span", { class: "l2 doux" }, textes.join(" · ")) : null;
    };
    if (matchMedia("not all and (min-width: 900px), (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse)").matches) {
      return avecSuite(h("ul", { class: "lst-liste lst-tarifs-liste" }, groupes.map((g) => [
        g.plat ? null : h("li", { class: "l-groupe" }, ...titreGroupe(g)),
        g.lignes.map((x) => {
          const n = nets ? netPrestation(x) : null;
          const venteTel = sansPrix(x) ? vente(x) : prix(x.prix_vente);
          const contenu = [
            h("span", { class: "l1" }, h("strong", null, x.libelle, x.actif === false ? h("span", { class: "tag" }, tr("masqué")) : null), h("span", { class: "num" }, venteTel)),
            h("span", { class: "l2 doux" }, [g.plat ? nomPartenaire(x.partenaire_id) : "", libelleUnite(x.unite), sous(x)].filter(Boolean).join(" · ")),
            x.details && x.details.enfant !== undefined ? h("span", { class: "l2 doux" }, tr("enfant {prix}", { prix: prix(x.details.enfant) })) : null,
            ajouts(x),
            nets ? h("span", { class: "l3" }, h("span", null, tr("net {prix}", { prix: n && n.net != null ? prix(n.net) : "n/d" })), margeTexte(x, n)) : null,
          ];
          // Le détail (inclus, conditions, frais de parc, remarque, tarif thaï) se déplie sous la ligne, pour tous ; la ligne ouvre la modification.
          const detail = detailPrestation(x);
          if (choix) return h("li", { class: x.actif === false ? "inactif" : null }, h("label", { class: `cr-choix${choix.has(x.id) ? " cr-coche" : ""}` }, h("span", { class: "cr-zone" }, caseTarif(x, ".cr-choix")), h("span", { class: "lst-ligne" }, ...contenu)));
          return h("li", { class: x.actif === false ? "inactif" : null }, ecrit ? h("button", { type: "button", class: "lst-ligne lst-ligne-bouton", "aria-label": tr("Modifier « {libelle} »", { libelle: x.libelle }), onclick: () => ouvrir(x) }, ...contenu) : h("div", { class: "lst-ligne" }, ...contenu), detail ? h("div", { class: "lst-detail-tel" }, detail) : null);
        }),
      ])));
    }
    const dispo = {
      libelle: [tri.entete("libelle", tr("Prestation")), (x, n, g) => h("td", null, h("span", { class: "fort" }, x.libelle), x.actif === false ? h("span", { class: "tag" }, tr("masqué")) : null, g.plat ? h("small", null, lienPartenaire(x.partenaire_id), x.groupe ? ` · ${x.groupe}` : "") : null, sous(x) ? h("small", null, sous(x)) : null, detailPrestation(x))],
      unite: [tri.entete("unite", tr("Unité"), "col-unite"), (x) => h("td", { class: "col-unite" }, libelleUnite(x.unite))],
      vente: [tri.entete("vente", devise ? tr("Vente {devise}", { devise }) : tr("Vente"), "montant col-vente"), (x) => h("td", { class: "montant col-vente" }, vente(x), x.details && x.details.enfant !== undefined ? h("small", null, tr("enfant {prix}", { prix: chiffre(x.details.enfant) })) : null)],
      net: nets ? [tri.entete("net", tr("Net"), "montant col-net"), (x, n) => h("td", { class: "montant col-net" }, n && n.net != null ? chiffre(n.net) : h("span", { class: "doux", title: tr("net n/d") }, "—"))] : null,
      marge: nets ? [tri.entete("marge", tr("Marge"), "montant col-marge"), (x, n) => h("td", { class: "montant col-marge" }, margeTexte(x, n))] : null,
    };
    // Les colonnes choisies, dans leur ordre.
    const cols = colonnes().map((c) => (c.extra ? [tri.entete(c.cle, c.titre, "col-extra"), (x) => h("td", { class: "col-extra" }, c.texte(x))] : dispo[c.cle])).filter(Boolean);
    return avecSuite(h("div", { class: "lst-boite" }, h(
      "table",
      { class: "lst-table lst-tarifs" },
      h("thead", null, h("tr", null, choix ? h("th", { scope: "col", class: "cr-case" }, h("span", { class: "visuellement-cache" }, tr("Coché"))) : null, cols.map(([th]) => th))),
      groupes.map((g) => h("tbody", null,
        g.plat ? null : h("tr", { class: "groupe" }, h("th", { colspan: String(cols.length + (choix ? 1 : 0)), scope: "rowgroup" }, ...titreGroupe(g))),
        g.lignes.map((x) => {
          const n = nets ? netPrestation(x) : null;
          // En mode « plusieurs », la ligne coche au lieu d'ouvrir ; la case garde le clavier.
          const clic = (e) => {
            if (e.target.closest("a, button, summary, details, input, label")) return;
            if (!choix) return ouvrir(x);
            const c = e.currentTarget.querySelector("input");
            c.checked = !c.checked;
            c.dispatchEvent(new Event("change"));
          };
          return h("tr", { class: `${ecrit ? "ligne" : ""}${x.actif === false ? " inactif" : ""}${choix && choix.has(x.id) ? " cr-coche" : ""}`, tabindex: ecrit && !choix ? "0" : null, "aria-label": ecrit && !choix ? tr("Modifier « {libelle} »", { libelle: x.libelle }) : null, onclick: clic, onkeydown: (e) => !choix && (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), ouvrir(x)) },
            choix ? h("td", { class: "cr-case" }, h("label", null, caseTarif(x, "tr"))) : null,
            cols.map(([, td]) => td(x, n, g))
          );
        })
      ))
    )));
  }
  const barreV = barreVues({
    liste: "tarifs",
    filtres: () => {
      const e = courante.etat();
      const t = courante.liste.tri.ordre();
      return { famille, q: e.recherche, p: e.puce, partenaire: e.extras.partenaire, tri: t.cle ? { cle: t.cle, sens: t.decroissant ? -1 : 1 } : null };
    },
    appliquer: (v) => {
      courante.liste.tri.poser(triReglage());
      const u = new URLSearchParams(Object.entries((v && v.filtres) || {}).filter(([k, x]) => k !== "tri" && x !== undefined && x !== null));
      naviguer(`#/tarifs${u.toString() ? `?${u}` : ""}`);
    },
    apres: () => (courante.liste.tri.poser(triReglage()), naviguer(location.hash)),
  });
  if (choix) chargerFeuille("corrections", "css/corrections.css");
  monter();
  majBarre();
  return h(
    "div",
    { class: "lst lst-sec", "data-titre": tr("Tarifs"), "data-large": "1" },
    teteSection({ titre: tr("Partenaires"), onglets: ongletsPartenaires("tarifs") }),
    // Les familles en boutons à gauche et « Nouvelle prestation » à droite ; la recherche, les puces et le partenaire sont dans la barre de la liste.
    h("h1", { class: "visuellement-cache" }, tr("Tarifs des partenaires")),
    h(
      "div",
      { class: "lst-barre-tarifs" },
      onglets,
      h("div", { class: "lst-tarifs-outils" }, ecrit && etat.db.prestations.length > 1 ? boutonChoisir : null, peut("reglages.ecrire") && peut("partenaires.ecrire") ? h("button", { class: "secondaire petit", type: "button", onclick: async () => (await import("./genres-service.mjs")).ouvrirGenresService({ apres: () => naviguer(location.hash) }) }, tr("Genres de service")) : null, peut("reglages.ecrire") && peut("partenaires.ecrire") ? h("button", { class: "secondaire petit", type: "button", onclick: () => ouvrirChampsFiches("tarif", () => naviguer(location.hash)) }, tr("Champs")) : null, peut("partenaires.ecrire") ? h("button", { class: "secondaire petit", type: "button", onclick: () => ouvrirPrestation({ ...(famille ? { famille } : {}), partenaire_id: courante.etat().extras.partenaire || null }, rafraichir) }, tr("Nouvelle prestation")) : null)
    ),
    h("p", { class: "aide lst-aide-cat" }, modeTaxi() ? tr("Prix de vente de toutes les courses, famille par famille.") : tr("Prix de vente, nets et marges de toutes les prestations, famille par famille."), voitNets() || modeTaxi() ? "" : tr(" Les prix nets et les marges demandent le droit « prix nets ».")),
    dernier,
    barre,
    barreV.noeud,
    corps
  );
}
