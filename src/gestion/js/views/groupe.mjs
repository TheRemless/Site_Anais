// Vue d'ensemble : toutes les sociétés sur une même période, dans une devise de consolidation.
// Chaque société est calculée par la base avec ses propres droits ; ici on convertit, on additionne et on compare.
import { etat, entitesAnalysables, peut } from "../etat.mjs";
import { completerReglages } from "../defauts.mjs";
import { h, vider, toast } from "../ui.mjs";
import { aujourdhui, formatNombre, montantEnDevise, nomMois } from "../calc.mjs";
import { tauxDepuisReglages, periodePrecedente, syntheseEntite, consolider, seriesMensuelles, classementGroupe, avecDevis } from "../groupe.mjs";
import { s, periodes, listeMois, libelleMois, libelleSpecial, barresHorizontales } from "./analyses.mjs";
import { vide, telecharger } from "./commun.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { enteteArgent } from "./comptabilite-vues.mjs";
import { finDe } from "../comptabilite-calc.mjs";

const CLE_TAUX = "gestion-groupe-taux";
const montant = (n, dev) => montantEnDevise(Math.round(Number(n) || 0), dev, { centimes: false });

const lireTauxPerso = (cible) => {
  try {
    return JSON.parse(localStorage.getItem(`${CLE_TAUX}:${cible}`) || "{}");
  } catch {
    return {};
  }
};
const ecrireTauxPerso = (cible, v) => {
  try {
    localStorage.setItem(`${CLE_TAUX}:${cible}`, JSON.stringify(v));
  } catch {
    // sans importance
  }
};

// Évolution par rapport à la période précédente, avec le signe en toutes lettres pour les lecteurs d'écran.
function evol(pct) {
  if (pct === null || pct === undefined) return h("span", { class: "evol neutre" }, "—");
  const signe = pct > 0 ? "+" : "";
  return h("span", { class: pct > 0 ? "evol plus" : pct < 0 ? "evol moins" : "evol neutre", "aria-label": `${pct > 0 ? "en hausse de" : pct < 0 ? "en baisse de" : "stable,"} ${Math.abs(pct)} %` }, tr("{signe}{pct} %", { signe, pct }));
}

// Barres empilées par mois : une couleur par société.
function graphiqueEmpile(mois, series, devise) {
  const L = 760, H = 280, g = 56, b = 34, h0 = H - b - 16;
  const totalMois = (m) => series.reduce((t, x) => t + (x.valeurs[m] || 0), 0);
  const max = Math.max(1, ...mois.map(totalMois));
  const pas = 10 ** Math.floor(Math.log10(max));
  const plafond = Math.ceil(max / pas) * pas;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(plafond * t));
  const largeur = (L - g) / mois.length;
  const bw = Math.max(8, Math.min(36, largeur / 1.8));
  const y = (v) => 16 + h0 - (v / plafond) * h0;
  return s(
    "svg",
    { viewBox: `0 0 ${L} ${H}`, class: "graphique", role: "img", "aria-label": tr("Montants par mois et par société, en {devise}. Les chiffres sont dans le tableau en dessous.", { devise }) },
    ticks.map((t) => s("g", {}, s("line", { x1: g, x2: L, y1: y(t), y2: y(t), class: "grille" }), s("text", { x: g - 8, y: y(t) + 4, class: "axe", "text-anchor": "end" }, formatNombre(t)))),
    mois.map((m, i) => {
      const x = g + i * largeur + largeur / 2;
      let cumul = 0;
      const rects = series.map((serie, k) => {
        const v = serie.valeurs[m] || 0;
        const haut = y(cumul + v);
        const bas = y(cumul);
        cumul += v;
        return v > 0 ? s("rect", { x: x - bw / 2, y: haut, width: bw, height: Math.max(0, bas - haut), class: `serie-${k % 5}` }, s("title", {}, `${libelleMois(m)} · ${serie.entite.nom} : ${formatNombre(v)} ${devise}`)) : null;
      });
      return s("g", {}, rects, s("text", { x, y: H - 14, class: "axe", "text-anchor": "middle" }, libelleMois(m)));
    })
  );
}

export function vueGroupe() {
  const entites = entitesAnalysables();
  if (!entites.length) return vide(tr("Accès réservé"), tr("La vue d'ensemble est réservée aux personnes qui ont les droits « analyses » et « montants » dans au moins une société."), h("a", { class: "bouton secondaire", href: "#/" }, tr("Retour au tableau de bord")));
  const jour = aujourdhui();
  const reglagesDe = (e) => completerReglages(etat.brut.reglages[e.id]);
  const entreprises = entites.map((e) => ({ entite: e, nom: e.nom, reglages: reglagesDe(e), devise: reglagesDe(e).devise, taux: reglagesDe(e).taux }));
  // Fonctionnement de chaque entreprise : « sur_mesure » (devis puis facture), « excursions » (facture directe), « taxi » (aucune facture client).
  const modeDe = (e) => reglagesDe(e).fonctionnement || "sur_mesure";
  const devisesConnues = [...new Set(entreprises.map((x) => x.devise).filter(Boolean))];
  const etatVue = { periode: "douze", du: periodes.douze[1](jour)[0], au: jour, cible: devisesConnues[0] || "CHF", serie: "facture_par_mois" };
  const corps = h("div", { "aria-live": "polite" });
  let brut = null; // [{ entite, donnees, precedent }]

  const selPeriode = h(
    "select",
    {
      id: "gr-periode",
      onchange: (e) => {
        etatVue.periode = e.target.value;
        perso.hidden = e.target.value !== "perso";
        if (e.target.value !== "perso") {
          [etatVue.du, etatVue.au] = periodes[e.target.value][1](jour);
          du.value = etatVue.du;
          au.value = etatVue.au;
          charger();
        }
      },
    },
    Object.entries(periodes).map(([k, [l]]) => h("option", { value: k }, tr(l)))
  );
  selPeriode.value = etatVue.periode;
  const du = h("input", { id: "gr-du", type: "date", value: etatVue.du, onchange: (e) => ((etatVue.du = e.target.value), charger()) });
  const au = h("input", { id: "gr-au", type: "date", value: etatVue.au, onchange: (e) => ((etatVue.au = e.target.value), charger()) });
  const perso = h("div", { class: "grille-form filtres", hidden: true }, h("div", { class: "champ" }, h("label", { for: "gr-du" }, tr("Du")), du), h("div", { class: "champ" }, h("label", { for: "gr-au" }, tr("Au")), au));
  const choixDevise = h("div", { class: "champ" });

  async function charger() {
    if (!etatVue.du || !etatVue.au || etatVue.du > etatVue.au) return;
    vider(corps).append(h("p", { class: "aide" }, tr("Calcul en cours pour chaque société…")));
    const [duPrec, auPrec] = periodePrecedente(etatVue.du, etatVue.au);
    try {
      brut = await Promise.all(
        entites.map(async (entite) => {
          const [donnees, precedent] = await Promise.all([etat.store.analyses({ entiteId: entite.id, du: etatVue.du, au: etatVue.au, jour }), etat.store.analyses({ entiteId: entite.id, du: duPrec, au: auPrec, jour })]);
          return { entite, donnees, precedent, mode: modeDe(entite) };
        })
      );
      dessiner();
    } catch (err) {
      vider(corps).append(h("p", { class: "erreur-form", role: "alert" }, tr("Impossible de calculer la vue d'ensemble : {message}", { message: err.message })));
    }
  }

  function tauxActuels() {
    const { taux, source } = tauxDepuisReglages(entreprises, etatVue.cible);
    const perso = lireTauxPerso(etatVue.cible);
    for (const [k, v] of Object.entries(perso)) if (Number(v) > 0) (taux[k] = Number(v)), (source[k] = "saisi ici");
    return { taux, source };
  }

  function dessiner() {
    const cible = etatVue.cible;
    const devisesVues = [...new Set([...devisesConnues, ...brut.flatMap(({ donnees }) => [...donnees.facture_par_mois, ...donnees.encaisse_par_mois, ...donnees.impayes, ...(donnees.pipeline || [])].map((x) => x.devise))])].filter(Boolean);
    vider(choixDevise).append(h("label", { for: "gr-devise" }, tr("Tout ramener en")), h("select", { id: "gr-devise", onchange: (e) => ((etatVue.cible = e.target.value), dessiner()) }, devisesVues.map((x) => h("option", { value: x, selected: x === cible }, x))));
    const { taux, source } = tauxActuels();
    const syntheses = brut.map(({ entite, donnees, precedent, mode }) => syntheseEntite({ entite, donnees, precedent, cible, taux, mode }));
    const groupe = consolider(syntheses);
    const mois = listeMois(etatVue.du, etatVue.au);
    const series = seriesMensuelles(brut, etatVue.serie, cible, taux);
    const manquantes = devisesVues.filter((d) => d !== cible && !(Number(taux[d]) > 0));

    // Chaque chiffre ouvre sa liste (audit argent, n° 19). `societes` : les identifiants concernés, toutes par défaut.
    const toutes = brut.map((x) => x.entite.id);
    const ouvrirListe = (mesure, titre, { societes = toutes, du = etatVue.du, au = etatVue.au, filtre = null } = {}) =>
      import("./groupe-listes.mjs").then(
        (m) => m.ouvrirListeGroupe({ titre, mesure, societes: brut.filter((x) => societes.includes(x.entite.id)).map(({ entite, mode }) => ({ entite, mode })), du, au, jour, cible, taux, filtre }),
        () => toast(tr("Impossible d'ouvrir la fenêtre. Vérifiez la connexion, puis réessayez."), true)
      );
    // Un chiffre touchable : le même texte, souligné. Sans ligne derrière (`n` à zéro), il reste un texte.
    const touche = (contenu, n, mesure, titre, options) => (n ? h("button", { class: "gr-chiffre", type: "button", "aria-label": tr("{titre} : voir la liste", { titre }), onclick: () => ouvrirListe(mesure, titre, options) }, contenu) : contenu);
    const de = (sy) => ({ societes: [sy.entite.id] });

    const chiffre = (libelle, valeur, detail) => h("div", { class: "chiffre" }, h("p", { class: "chiffre-libelle" }, libelle), h("p", { class: "chiffre-valeur" }, valeur), h("p", { class: "chiffre-detail" }, detail || " "));
    const pastille = (k) => h("i", { class: `pastille serie-${k % 5}`, "aria-hidden": "true" });
    const num = (v, extra) => h("td", { class: "num", ...extra }, v);
    // Un chiffre qui ne concerne pas l'entreprise (devis hors ZTP, facture en Taxi) : on le dit, plutôt qu'un « — » qui ferait croire à un manque.
    const sansObjet = () => h("span", { class: "sec" }, tr("sans objet"));

    const ligneSociete = (sy, k) =>
      h(
        "tr",
        null,
        h("td", { "data-label": tr("Société") }, pastille(k), " ", h("strong", null, sy.entite.nom), sy.manquantes.length ? h("span", { class: "aide-inline" }, tr(" (hors {liste})", { liste: sy.manquantes.join(", ") })) : null),
        num(sy.avecFactures ? touche(montant(sy.facture, cible), sy.nbFactures, "facture", tr("Facturé, {nom}", { nom: sy.entite.nom }), de(sy)) : sansObjet(), { "data-label": tr("Facturé") }),
        num(sy.avecFactures ? evol(sy.evolFacture) : sansObjet(), { "data-label": tr("Évolution") }),
        h("td", { class: "num part-cellule", "data-label": tr("Part") }, !sy.avecFactures ? sansObjet() : groupe.parts[k].part === null ? "—" : [h("span", { class: "barre-piste", "aria-hidden": "true" }, h("span", { class: `barre-h serie-${k % 5}`, style: `width:${Math.max(2, groupe.parts[k].part)}%` })), `${groupe.parts[k].part} %`]),
        // Écarts soldés (frais Wise, change) : à part, sous l'encaissé qu'ils ne gonflent pas (lot I).
        num([touche(montant(sy.encaisse, cible), sy.encaisse, "encaisse", tr("Encaissé, {nom}", { nom: sy.entite.nom }), de(sy)), sy.nbEcarts ? h("span", { class: "sec bloc" }, touche(tr("écarts soldés à part : {montant}", { montant: montant(sy.ecarts, cible) }), sy.nbEcarts, "ecarts", tr("Écarts soldés, {nom}", { nom: sy.entite.nom }), de(sy))) : null], { "data-label": tr("Encaissé") }),
        num(!sy.avecFactures ? sansObjet() : sy.nbImpayes ? touche(montant(sy.impayes, cible), sy.nbImpayes, "impayes", tr("Impayés, {nom}", { nom: sy.entite.nom }), de(sy)) : "—", { "data-label": tr("Impayés") }),
        num(!sy.avecDevis ? sansObjet() : sy.nbPipeline ? touche(`${montant(sy.pipeline, cible)} (${sy.nbPipeline})`, sy.nbPipeline, "pipeline", tr("Devis en attente, {nom}", { nom: sy.entite.nom }), de(sy)) : "—", { "data-label": tr("Devis en attente") }),
        num(!sy.avecDevis ? sansObjet() : sy.devisEmis ? touche(`${sy.devisAcceptes} / ${sy.devisEmis}${sy.tauxAcceptation !== null ? ` (${sy.tauxAcceptation} %)` : ""}`, sy.devisEmis, "devis", tr("Devis émis, {nom}", { nom: sy.entite.nom }), de(sy)) : "—", { "data-label": tr("Devis acceptés / émis") }),
        num(touche(`${sy.dossiers} · ${sy.clients}`, sy.dossiers, "vendu", tr("Dossiers, {nom}", { nom: sy.entite.nom }), de(sy)), { "data-label": tr("Dossiers · clients") }),
        num(!sy.avecFactures ? sansObjet() : sy.panierMoyen === null ? "—" : touche(montant(sy.panierMoyen, cible), sy.nbFactures, "facture", tr("Facturé, {nom}", { nom: sy.entite.nom }), de(sy)), { "data-label": tr("Facture moyenne") })
      );
    const ligneTotal = h(
      "tr",
      { class: "total-ligne" },
      h("td", { "data-label": tr("Société") }, h("strong", null, tr("Toutes les sociétés"))),
      num(touche(h("strong", null, montant(groupe.facture, cible)), groupe.nbFactures, "facture", tr("Facturé, toutes sociétés")), { "data-label": tr("Facturé") }),
      num(evol(groupe.evolFacture), { "data-label": tr("Évolution") }),
      num("100 %", { "data-label": tr("Part") }),
      num([touche(h("strong", null, montant(groupe.encaisse, cible)), groupe.encaisse, "encaisse", tr("Encaissé, toutes sociétés")), groupe.nbEcarts ? h("span", { class: "sec bloc" }, touche(tr("écarts soldés à part : {montant}", { montant: montant(groupe.ecarts, cible) }), groupe.nbEcarts, "ecarts", tr("Écarts soldés, toutes sociétés"))) : null], { "data-label": tr("Encaissé") }),
      num(groupe.nbImpayes ? touche(montant(groupe.impayes, cible), groupe.nbImpayes, "impayes", tr("Impayés, toutes sociétés")) : "—", { "data-label": tr("Impayés") }),
      num(!groupe.avecDevis ? sansObjet() : groupe.nbPipeline ? touche(`${montant(groupe.pipeline, cible)} (${groupe.nbPipeline})`, groupe.nbPipeline, "pipeline", tr("Devis en attente, toutes sociétés")) : "—", { "data-label": tr("Devis en attente") }),
      num(!groupe.avecDevis ? sansObjet() : groupe.devisEmis ? touche(`${groupe.devisAcceptes} / ${groupe.devisEmis}${groupe.tauxAcceptation !== null ? ` (${groupe.tauxAcceptation} %)` : ""}`, groupe.devisEmis, "devis", tr("Devis émis, toutes sociétés")) : "—", { "data-label": tr("Devis acceptés / émis") }),
      num(touche(`${groupe.dossiers} · ${groupe.clients}`, groupe.dossiers, "vendu", tr("Dossiers, toutes sociétés")), { "data-label": tr("Dossiers · clients") }),
      num(groupe.panierMoyen === null ? "—" : touche(montant(groupe.panierMoyen, cible), groupe.nbFactures, "facture", tr("Facturé, toutes sociétés")), { "data-label": tr("Facture moyenne") })
    );

    // Maquette D : le tableau par société garde ses colonnes courantes et la clôture du mois ; les rares (évolution, devis) se déplient.
    const RARES = [2, 6, 7];
    const tableauSocietes = () => {
      const table = h("table", { class: `tableau tableau-groupe${colonnesGroupe.toutes ? " toutes-colonnes" : ""}` }, h("thead", null, h("tr", null, [tr("Société"), tr("Facturé"), tr("Évolution"), tr("Part"), tr("Encaissé"), tr("Impayés"), tr("Devis en attente"), tr("Devis acceptés / émis"), tr("Dossiers · clients"), tr("Facture moyenne")].map((t, i) => h("th", { scope: "col", class: i ? "num" : null }, t)), h("th", { scope: "col" }, tr("Clôture")))), h("tbody", null, syntheses.map(ligneSociete), ligneTotal));
      for (const tr_ of table.querySelectorAll("tr")) RARES.forEach((i) => tr_.children[i] && tr_.children[i].classList.add("col-rare"));
      syntheses.forEach((sy, k) => table.tBodies[0].rows[k].append(h("td", { class: "groupe-cloture", "data-label": tr("Clôture"), "data-entite": sy.entite.id }, "…")));
      ligneTotal.append(h("td", { "data-label": tr("Clôture") }));
      remplirClotures(table);
      const bascule = h("button", { type: "button", class: "lien groupe-colonnes", "aria-pressed": colonnesGroupe.toutes ? "true" : "false", onclick: () => ((colonnesGroupe.toutes = !colonnesGroupe.toutes), table.classList.toggle("toutes-colonnes", colonnesGroupe.toutes), bascule.setAttribute("aria-pressed", String(colonnesGroupe.toutes)), (bascule.textContent = colonnesGroupe.toutes ? tr("Moins de colonnes") : tr("Évolution et devis"))) }, colonnesGroupe.toutes ? tr("Moins de colonnes") : tr("Évolution et devis"));
      return [h("div", { class: "tableau-defilant" }, table), bascule];
    };

    // Taux de conversion : d'où ils viennent, et la possibilité de les corriger ici.
    const champsTaux = devisesVues
      .filter((d) => d !== cible)
      .map((d) => {
        const input = h("input", { id: `gr-taux-${d}`, type: "number", step: "0.000001", min: "0", value: Number(taux[d]) > 0 ? taux[d] : "", placeholder: tr("Taux manquant") });
        input.addEventListener("change", () => {
          const perso = lireTauxPerso(cible);
          if (Number(input.value) > 0) perso[d] = Number(input.value);
          else delete perso[d];
          ecrireTauxPerso(cible, perso);
          dessiner();
        });
        return h("div", { class: "champ" }, h("label", { for: `gr-taux-${d}` }, `1 ${d} =`), h("div", { class: "taux-ligne" }, input, h("span", null, cible)), h("p", { class: "aide" }, source[d] === "saisi ici" ? tr("Taux saisi ici (remplace celui des réglages).") : source[d] ? tr("D'après les réglages de {x}.", { x: source[d] }) : tr("Aucun taux dans les réglages : à saisir.")));
      });

    const mesureSerie = etatVue.serie === "facture_par_mois" ? "facture" : "encaisse";
    const bornes = (m) => ({ du: `${m}-01` > etatVue.du ? `${m}-01` : etatVue.du, au: finDe(m) < etatVue.au ? finDe(m) : etatVue.au });
    const caseMois = (valeur, m, societes, qui) => touche(formatNombre(valeur), valeur, mesureSerie, `${mesureSerie === "facture" ? tr("Facturé") : tr("Encaissé")}, ${qui}, ${nomMois(`${m}-01`)} ${m.slice(0, 4)}`, { societes, ...bornes(m) });
    const tableauMois = h(
      "table",
      { class: "tableau simple" },
      h("thead", null, h("tr", null, h("th", { scope: "col" }, tr("Mois")), series.map((x) => h("th", { scope: "col", class: "num" }, x.entite.nom)), h("th", { scope: "col", class: "num" }, tr("Total")))),
      h(
        "tbody",
        null,
        mois.map((m) =>
          h("tr", null, h("td", null, `${nomMois(`${m}-01`)} ${m.slice(0, 4)}`), series.map((x) => h("td", { class: "num" }, caseMois(x.valeurs[m] || 0, m, [x.entite.id], x.entite.nom))), h("td", { class: "num" }, h("strong", null, caseMois(series.reduce((t, x) => t + (x.valeurs[m] || 0), 0), m, toutes, tr("Toutes les sociétés")))))
        )
      )
    );

    // La liste d'une barre. Pour un client, `comptes` dit les rangs que la barre a additionnés (partDuClassement) ; les pays sont tous classés.
    const ouvrirRang = (x, cle, titre) => () => {
      const siennes = brut.filter((b) => b.entite.nom === x.entite);
      const comptes = cle === "client" ? siennes.flatMap((b) => (b.donnees.top_clients || []).filter((l) => (l.client || "—") === x.libelle)) : null;
      ouvrirListe("vendu", titre, { societes: siennes.map((b) => b.entite.id), filtre: { [cle]: x.libelle, comptes } });
    };
    const topClients = classementGroupe(brut, "top_clients", "client", cible, taux).map((x) => ({ libelle: `${libelleSpecial(x.libelle)} · ${x.entite}`, montant: x.montant, nombre: x.nombre, ouvrir: ouvrirRang(x, "client", `${libelleSpecial(x.libelle)}, ${x.entite}`) }));
    // Les destinations n'existent que pour le voyage sur mesure : Secret et Taxi n'ont pas de pays sur leurs dossiers.
    const surMesure = brut.filter((x) => avecDevis(x.mode));
    const parService = classementGroupe(surMesure, "par_pays", "pays", cible, taux, 10).map((x) => ({ libelle: `${libelleSpecial(x.libelle)} · ${x.entite}`, montant: x.montant, nombre: x.nombre, ouvrir: ouvrirRang(x, "pays", `${libelleSpecial(x.libelle)}, ${x.entite}`) }));
    const meilleureSociete = [...syntheses].sort((a, b) => b.facture - a.facture)[0];
    // Facturé et Part ne comptent que ce qui passe par une facture client : à dire sous le tableau quand une société vend sur place.
    const noms = (f) => syntheses.filter(f).map((sy) => sy.entite.nom).join(", ");
    const surPlace = noms((sy) => sy.mode === "excursions");
    const sansFacture = noms((sy) => !sy.avecFactures);
    const noteFacture = [surPlace ? tr("Pour {liste}, le facturé et la part ne comptent pas les services payés sur place au prestataire.", { liste: surPlace }) : null, sansFacture ? tr("Pour {liste}, il n'y a pas de facture client (le client paie le chauffeur), donc ni facturé, ni impayés, ni facture moyenne.", { liste: sansFacture }) : null].filter(Boolean).join(" ");
    const meilleurMois = mois.map((m) => [m, series.reduce((t, x) => t + (x.valeurs[m] || 0), 0)]).sort((a, b) => b[1] - a[1])[0];

    vider(corps).append(
      ...[
      manquantes.length ? h("p", { class: "bandeau-info", role: "status" }, tr("Les montants en {liste} ne sont pas convertis en {cible} (taux manquant) et n'entrent pas dans les totaux. Indiquez le taux dans la section « Taux de conversion » en bas de page.", { liste: manquantes.join(", "), cible })) : null,
      h(
        "div",
        { class: "chiffres" },
        chiffre(tr("Facturé, toutes sociétés"), touche(montant(groupe.facture, cible), groupe.nbFactures, "facture", tr("Facturé, toutes sociétés")), h("span", null, evol(groupe.evolFacture), tr(" par rapport à la période précédente · {factures}", { factures: pluriel(groupe.nbFactures, N_("{n} facture"), N_("{n} factures")) }))),
        chiffre(tr("Encaissé"), touche(montant(groupe.encaisse, cible), groupe.encaisse, "encaisse", tr("Encaissé, toutes sociétés")), h("span", null, evol(groupe.evolEncaisse), tr(" par rapport à la période précédente"))),
        // Petits restes soldés sans que l'argent arrive (frais Wise, change) : ni dans l'encaissé, ni perdus de vue (lot I, contrôle du 17.11.2026).
        groupe.nbEcarts ? chiffre(tr("Écarts soldés"), touche(montant(groupe.ecarts, cible), groupe.nbEcarts, "ecarts", tr("Écarts soldés, toutes sociétés")), tr("Frais Wise ou de change soldés sans arriver chez nous : hors de l'encaissé.")) : null,
        chiffre(tr("Factures à encaisser"), groupe.nbImpayes ? touche(montant(groupe.impayes, cible), groupe.nbImpayes, "impayes", tr("Impayés, toutes sociétés")) : "—", groupe.nbImpayes ? pluriel(groupe.nbImpayes, N_("{n} facture non soldée à ce jour, hors devis pas encore facturés"), N_("{n} factures non soldées à ce jour, hors devis pas encore facturés")) : tr("Aucune facture en attente de paiement"))
      ),
      h(
        "div",
        { class: "chiffres" },
        // Les devis n'existent qu'en sur mesure : sans société de ce type, ces deux chiffres n'ont pas lieu d'être.
        !groupe.avecDevis ? null : chiffre(tr("Devis en attente"), groupe.nbPipeline ? touche(montant(groupe.pipeline, cible), groupe.nbPipeline, "pipeline", tr("Devis en attente, toutes sociétés")) : "—", groupe.nbPipeline ? pluriel(groupe.nbPipeline, N_("{n} devis envoyé sans réponse, chiffre d'affaires possible"), N_("{n} devis envoyés sans réponse, chiffre d'affaires possible")) : tr("Aucun devis en attente")),
        !groupe.avecDevis ? null : chiffre(tr("Devis acceptés"), groupe.devisEmis ? touche(tr("{acceptes} sur {emis}", { acceptes: groupe.devisAcceptes, emis: groupe.devisEmis }), groupe.devisEmis, "devis", tr("Devis émis, toutes sociétés")) : "—", groupe.tauxAcceptation !== null ? tr("{taux} % des devis émis sur la période", { taux: groupe.tauxAcceptation }) : tr("Aucun devis émis sur la période")),
        chiffre(tr("Facture moyenne"), groupe.panierMoyen === null ? "—" : touche(montant(groupe.panierMoyen, cible), groupe.nbFactures, "facture", tr("Facturé, toutes sociétés")), tr("{dossiers} pour {clients}", { dossiers: pluriel(groupe.dossiers, N_("dossier"), N_("dossiers")), clients: pluriel(groupe.clients, N_("client"), N_("clients")) }))
      ),
      h(
        "section",
        null,
        h("h2", null, tr("Par société")),
        meilleureSociete && meilleureSociete.facture > 0 ? h("p", { class: "aide" }, tr("{nom} représente {part} % du facturé du groupe sur la période.", { nom: meilleureSociete.entite.nom, part: groupe.parts.find((p) => p.entite.id === meilleureSociete.entite.id).part })) : null,
        tableauSocietes(),
        noteFacture ? h("p", { class: "aide" }, noteFacture) : null
      ),
      h(
        "section",
        null,
        h("div", { class: "entete-section" }, h("h2", null, tr("Par mois et par société")), h("div", { class: "champ" }, h("label", { for: "gr-serie" }, tr("Afficher")), h("select", { id: "gr-serie", onchange: (e) => ((etatVue.serie = e.target.value), dessiner()) }, h("option", { value: "facture_par_mois", selected: etatVue.serie === "facture_par_mois" }, tr("Le facturé")), h("option", { value: "encaisse_par_mois", selected: etatVue.serie === "encaisse_par_mois" }, tr("L'encaissé"))))),
        h("div", { class: "legende" }, series.map((x, k) => h("span", null, pastille(k), ` ${x.entite.nom}`))),
        graphiqueEmpile(mois, series, cible),
        meilleurMois && meilleurMois[1] > 0 ? h("p", { class: "aide" }, tr("Meilleur mois : {mois} {annee}, {montant}.", { mois: nomMois(`${meilleurMois[0]}-01`), annee: meilleurMois[0].slice(0, 4), montant: montant(meilleurMois[1], cible) })) : null,
        h("details", null, h("summary", null, tr("Voir les chiffres")), tableauMois)
      ),
      h(
        "div",
        { class: "deux-colonnes" },
        h("section", null, h("h2", null, tr("Meilleurs clients, toutes sociétés")), topClients.length ? barresHorizontales(topClients, cible) : h("p", { class: "vide-court" }, tr("Aucune donnée sur la période."))),
        surMesure.length ? h("section", null, h("h2", null, tr("Destinations et services")), parService.length ? barresHorizontales(parService, cible) : h("p", { class: "vide-court" }, tr("Aucune donnée sur la période."))) : null
      ),
      h(
        "section",
        null,
        h("h2", null, tr("Taux de conversion")),
        h("p", { class: "aide" }, tr("Les montants sont ramenés en {cible} à titre indicatif, avec les taux ci-dessous. Chaque société garde ses chiffres exacts dans sa propre devise (écran Analyses).", { cible })),
        champsTaux.length ? h("div", { class: "taux-grille" }, champsTaux) : h("p", { class: "vide-court" }, tr("Toutes les sociétés travaillent dans la même devise.")),
        Object.keys(lireTauxPerso(cible)).length ? h("button", { class: "lien", type: "button", onclick: () => (ecrireTauxPerso(cible, {}), dessiner(), toast(tr("Taux des réglages rétablis."))) }, tr("Rétablir les taux des réglages")) : null
      ),
      peut("exports.faire") ? h("div", { class: "actions gauche" }, h("button", { class: "secondaire", type: "button", onclick: () => exporter(syntheses, groupe, series, mois, cible) }, tr("Exporter ces chiffres (Excel)"))) : null,
      ].filter(Boolean)
    );
  }

  function exporter(syntheses, groupe, series, mois, cible) {
    const cellule = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
    const lignes = [[tr("Société"), tr("Facturé ({cible})", { cible }), tr("Évolution %"), tr("Part %"), tr("Encaissé ({cible})", { cible }), tr("Écarts soldés ({cible})", { cible }), tr("Impayés ({cible})", { cible }), tr("Devis en attente ({cible})", { cible }), tr("Devis émis"), tr("Devis acceptés"), tr("Dossiers"), tr("Clients"), tr("Facture moyenne ({cible})", { cible })]];
    // Un chiffre sans objet pour la société (devis hors sur mesure, facture en taxi) reste une case vide, pas un zéro.
    const si = (oui, v) => (oui ? v : "");
    syntheses.forEach((sy, k) => lignes.push([sy.entite.nom, si(sy.avecFactures, sy.facture), sy.evolFacture ?? "", groupe.parts[k].part ?? "", sy.encaisse, sy.ecarts || 0, si(sy.avecFactures, sy.impayes), si(sy.avecDevis, sy.pipeline), si(sy.avecDevis, sy.devisEmis), si(sy.avecDevis, sy.devisAcceptes), sy.dossiers, sy.clients, sy.panierMoyen ?? ""]));
    lignes.push([tr("Toutes les sociétés"), groupe.facture, groupe.evolFacture ?? "", 100, groupe.encaisse, groupe.ecarts, groupe.impayes, si(groupe.avecDevis, groupe.pipeline), si(groupe.avecDevis, groupe.devisEmis), si(groupe.avecDevis, groupe.devisAcceptes), groupe.dossiers, groupe.clients, groupe.panierMoyen ?? ""]);
    lignes.push([]);
    lignes.push([tr("Mois"), ...series.map((x) => `${x.entite.nom} (${cible})`), tr("Total ({cible})", { cible })]);
    for (const m of mois) lignes.push([m, ...series.map((x) => x.valeurs[m] || 0), series.reduce((t, x) => t + (x.valeurs[m] || 0), 0)]);
    telecharger(`vue-ensemble-${etatVue.du}-${etatVue.au}.csv`, "﻿" + lignes.map((l) => l.map(cellule).join(";")).join("\r\n"), "text/csv;charset=utf-8");
  }

  charger();

  return h(
    "div",
    { "data-titre": tr("Toutes les entreprises"), "data-large": "1", class: "groupe-argent" },
    // Maquette D : une vue d'Argent, « Toutes les entreprises ».
    enteteArgent("societes"),
    h("p", { class: "aide groupe-liste" }, pluriel(entites.length, N_("{n} société : {liste}"), N_("{n} sociétés : {liste}"), { liste: entites.map((e) => e.nom).join(", ") })),
    h("div", { class: "barre-outils" }, h("div", { class: "grille-form filtres" }, h("div", { class: "champ" }, h("label", { for: "gr-periode" }, tr("Période")), selPeriode), choixDevise), perso),
    corps
  );
}

// Les colonnes rares montrées ou non : gardé pour la visite, l'écran se refait à chaque retour.
const colonnesGroupe = { toutes: false };

// La clôture du mois à boucler, par société où la personne a un accès comptable : lue après le dessin, par le module du mois d'Argent (déjà un
// fichier à part : aucun découpage nouveau du code de l'ouverture).
async function remplirClotures(table) {
  const cellules = [...table.querySelectorAll("td.groupe-cloture")];
  try {
    const { etatsDeCloture } = await import("./comptabilite-mois.mjs");
    const { mois, entreprises } = await etatsDeCloture();
    const nomDuMois = nomMois(`${mois}-01`);
    for (const td of cellules) {
      const e = entreprises.find((x) => x.id === td.dataset.entite);
      if (!e) {
        td.textContent = "—";
        continue;
      }
      const texte = e.n ? pluriel(e.n, N_("{n} étape pour boucler {mois}"), N_("{n} étapes pour boucler {mois}"), { mois: nomDuMois }) : e.etapes ? tr("{mois} est bouclé", { mois: nomDuMois }) : tr("Rien à boucler en {mois}", { mois: nomDuMois });
      td.replaceChildren(h("a", { href: `#/comptabilite/${mois}?entite=${e.id}` }, texte));
    }
  } catch (err) {
    console.error("vue d'ensemble : clôture", err);
    for (const td of cellules) td.textContent = "—";
  }
}
