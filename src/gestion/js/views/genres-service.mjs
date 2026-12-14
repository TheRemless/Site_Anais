// « Genres de service » : ce que l'agence vend, décrit par elle. Pour chaque genre, son nom, sa façon de se comporter (voucher et calculs),
// son unité de prix et les informations à demander à la réservation, avec de nouveaux champs au besoin, imprimables sur le voucher.
import { etat, reglages, enregistrerReglages, estSuperAdmin, modeExcursions, modeTaxi } from "../etat.mjs";
import { MODELES_VOUCHER, SANS_VOUCHER, TITRES_VOUCHER } from "../operations-calc.mjs";
import { h, champ, modal, toast, confirmer } from "../ui.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { FAMILLES, UNITES, libelleUnite } from "../partenaires-calc.mjs";
import { TYPES_CHAMPS, actives, cleDepuisLibelle, choixDepuisTexte, erreursDefinition } from "../champs-calc.mjs";
import { genresService, genresProposes, retenusParLesSupprimes, nouvelleCleGenre, erreurGenres, LONGUEUR_NOM_GENRE } from "../genres-service-calc.mjs";
import { chargerChamps } from "./champs.mjs";
import { chargerListesCss } from "./listes-css.mjs";

// `ajouter` : ouvre avec un genre neuf, prêt à nommer. `apres(cle)` : après enregistrement, avec la clé du genre ajouté (ou null).
export async function ouvrirGenresService({ ajouter = false, apres = () => {} } = {}) {
  chargerListesCss();
  const versionLue = (etat.brut.reglages_maj || {})[etat.entiteId];
  const defs = await chargerChamps({ forcer: true });
  const champsReservation = actives(defs, "reservation");
  const enregistres = genresService(reglages());
  const genres = genresProposes(enregistres).map((g) => ({ ...g, champs: [...g.champs], requis: [...g.requis] }));
  // Les genres supprimés restent gardés, avec leurs champs : sinon ces champs seraient demandés sur toutes les réservations.
  const supprimes = enregistres.filter((g) => g.supprime);
  const liberes = []; // champs d'un genre supprimé qu'on redemande partout
  const imprimes = new Map(champsReservation.map((d) => [d.cle, !!d.sur_documents]));
  const neufs = []; // champs à créer à l'enregistrement
  const admin = estSuperAdmin();
  let cleAjoutee = null;
  const liste = h("div", { class: "genres-liste" });
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const tousLesChamps = () => [...champsReservation, ...neufs];
  const bascule = (l, cle, oui) => (oui ? (l.includes(cle) ? l : [...l, cle]) : l.filter((x) => x !== cle));
  const caseA = (libelle, coche, surChange) => {
    const c = h("input", { type: "checkbox", checked: coche, onchange: () => surChange(c.checked) });
    return h("label", { class: "case" }, c, " ", libelle);
  };

  const ligneChamp = (g, d) => {
    const demande = g.champs.includes(d.cle);
    const options = h("div", { class: "genres-champ-options", hidden: !demande },
      caseA(tr("Obligatoire"), g.requis.includes(d.cle), (v) => (g.requis = bascule(g.requis, d.cle, v))),
      admin || d.neuf ? caseA(tr("Imprimé sur le voucher"), !!imprimes.get(d.cle), (v) => imprimes.set(d.cle, v)) : null);
    return h("li", { class: "genres-champ" },
      caseA(d.libelle, demande, (v) => {
        g.champs = bascule(g.champs, d.cle, v);
        if (!v) g.requis = bascule(g.requis, d.cle, false);
        options.hidden = !v;
      }),
      options);
  };

  const nouveauChamp = (g, redessiner) => {
    const libelle = h("input", { maxlength: 60, autocomplete: "off", placeholder: tr("Niveau, taille, langue du guide…") });
    const type = h("select", {}, TYPES_CHAMPS.map(([v, l]) => h("option", { value: v }, tr(l))));
    const choix = h("textarea", { rows: 3 });
    const zoneChoix = champ(tr("Choix, un par ligne"), choix);
    zoneChoix.hidden = true;
    type.addEventListener("change", () => (zoneChoix.hidden = type.value !== "liste"));
    const souci = h("p", { class: "erreur-form", role: "alert" });
    const poser = () => {
      souci.textContent = "";
      const existants = tousLesChamps().map((x) => ({ ...x, objet: "reservation" }));
      const def = { objet: "reservation", libelle: libelle.value.trim(), type: type.value, choix: type.value === "liste" ? choixDepuisTexte(choix.value) : [], cle: cleDepuisLibelle(libelle.value, [...defs.filter((x) => x.objet === "reservation").map((x) => x.cle), ...neufs.map((x) => x.cle)]) };
      const refus = erreursDefinition(def, existants, { creation: true });
      if (refus.length) return (souci.textContent = tr(refus[0]));
      neufs.push({ ...def, neuf: true });
      imprimes.set(def.cle, true);
      g.champs.push(def.cle);
      redessiner();
    };
    const boite = h("details", { class: "genres-nouveau" }, h("summary", null, tr("Créer un champ")),
      champ(tr("Question posée"), libelle), champ(tr("Réponse attendue"), type), zoneChoix, souci,
      h("button", { type: "button", class: "secondaire", onclick: poser }, tr("Ajouter ce champ")));
    return boite;
  };

  const carte = (g, ouvert) => {
    const titre = h("strong", null, g.nom || tr("Nouveau genre"));
    const nom = h("input", { class: "genres-nom", value: g.nom, maxlength: LONGUEUR_NOM_GENRE, placeholder: tr("Cours de cuisine, Plongée, Scooter…"), oninput: () => ((g.nom = nom.value), (titre.textContent = nom.value || tr("Nouveau genre"))) });
    const base = h("select", {}, FAMILLES.map(([v, l]) => h("option", { value: v }, tr(l))));
    base.value = g.base;
    base.addEventListener("change", () => (g.base = base.value));
    // Le modèle de voucher de ses services : « Automatique » le déduit, comme avant, du tarif et de ses mots.
    const modele = h("select", {}, h("option", { value: "" }, tr("Automatique")), MODELES_VOUCHER.map((m) => h("option", { value: m }, TITRES_VOUCHER[m])), h("option", { value: SANS_VOUCHER }, tr("Pas de voucher")));
    modele.value = g.modele || "";
    modele.addEventListener("change", () => (g.modele = modele.value));
    const unite = h("select", {}, Object.keys(UNITES).map((k) => h("option", { value: k }, k ? libelleUnite(k) : tr("sans unité"))));
    unite.value = g.unite;
    unite.addEventListener("change", () => (g.unite = unite.value));
    const champs = h("ul", { class: "genres-champs" });
    const dessinerChamps = () => champs.replaceChildren(...tousLesChamps().map((d) => ligneChamp(g, d)));
    dessinerChamps();
    const boite = h("details", { class: "genres-carte", open: ouvert || undefined },
      h("summary", null, titre),
      champ(tr("Nom du genre"), nom),
      h("div", { class: "grille-form" },
        champ(tr("Se comporte comme"), base, tr("Choisit le modèle de voucher et la manière de compter.")),
        champ(tr("Unité du prix"), unite),
        modeExcursions() && !modeTaxi() ? champ(tr("Modèle de voucher"), modele, tr("Celui de ses tarifs et réservations, sauf choix différent sur l'un d'eux.")) : null),
      h("h3", null, tr("Informations à demander à la réservation")),
      tousLesChamps().length ? null : h("p", { class: "vide-court" }, admin ? tr("Aucun champ pour l'instant : créez le premier.") : tr("Aucun champ pour l'instant. L'administratrice les crée.")),
      champs,
      tousLesChamps().length ? h("p", { class: "aide" }, tr("Un champ qui n'est coché dans aucun genre est demandé à toutes les réservations.")) : null,
      admin ? nouveauChamp(g, () => dessiner(g.cle)) : null,
      h("button", { type: "button", class: "lien danger-texte", onclick: async () => {
        if (!(await confirmer(tr("Supprimer le genre « {nom} » ? Ses tarifs et réservations restent, sans genre. Les champs qu'il était seul à demander ne seront plus demandés.", { nom: g.nom || tr("Nouveau genre") }), tr("Supprimer"), true))) return;
        genres.splice(genres.indexOf(g), 1);
        if (g.champs.length && g.cle !== cleAjoutee) supprimes.push({ ...g, supprime: true });
        dessiner();
      } }, tr("Supprimer ce genre")));
    boite.dataset.cle = g.cle;
    return boite;
  };

  const retenus = h("div", { class: "genres-retenus" });
  const dessinerRetenus = () => {
    const cles = new Set(retenusParLesSupprimes(supprimes, genres, liberes).flatMap((g) => g.champs));
    const liste_ = champsReservation.filter((d) => cles.has(d.cle));
    retenus.hidden = !liste_.length;
    retenus.replaceChildren(h("h3", null, tr("Champs plus demandés (genre supprimé)")), h("ul", { class: "genres-champs" }, liste_.map((d) => h("li", { class: "genres-champ genres-retenu" }, h("span", null, d.libelle),
      h("button", { type: "button", class: "lien", onclick: () => (liberes.push(d.cle), dessinerRetenus()) }, tr("Demander à toutes les réservations"))))));
  };

  function dessiner(ouverte = null) {
    liste.replaceChildren(...genres.map((g) => carte(g, g.cle === ouverte || genres.length === 1)));
    dessinerRetenus();
    if (!genres.length) liste.append(h("p", { class: "vide-court" }, tr("Aucun genre. Un genre décrit ce que vous vendez et ce qu'il faut demander au client.")));
  }
  const ajouterGenre = () => {
    const g = { cle: nouvelleCleGenre(genres), nom: "", base: "activite", unite: "pp", champs: [], requis: [] };
    genres.push(g);
    cleAjoutee = g.cle;
    dessiner(g.cle);
    liste.querySelector(`[data-cle="${g.cle}"] .genres-nom`)?.focus();
  };

  const enregistrer = async () => {
    erreur.textContent = "";
    const propres = genres.map((g) => ({ cle: g.cle, nom: g.nom.trim(), base: g.base, unite: g.unite, champs: g.champs, requis: g.requis, ...(g.modele ? { modele: g.modele } : {}) }));
    const refus = erreurGenres(propres);
    if (refus) return (erreur.textContent = tr(refus));
    try {
      let ordre = Math.max(0, ...champsReservation.map((d) => d.ordre || 0));
      // Chaque champ créé quitte la file aussitôt : si la suite échoue, « Enregistrer » une seconde fois ne le recrée pas.
      for (const d of [...neufs]) {
        if (!propres.some((g) => g.champs.includes(d.cle))) continue;
        const { neuf, ...def } = d;
        const cree = await etat.store.enregistrerChamp({ ...def, ordre: (ordre += 10), obligatoire: false, sur_documents: !!imprimes.get(d.cle) });
        neufs.splice(neufs.indexOf(d), 1);
        champsReservation.push({ ...def, ...(cree || {}), sur_documents: !!imprimes.get(d.cle) });
      }
      for (const d of champsReservation) if (!!d.sur_documents !== !!imprimes.get(d.cle)) await etat.store.enregistrerChamp({ id: d.id, sur_documents: !!imprimes.get(d.cle) });
      await enregistrerReglages({ ...reglages(), genres_service: [...propres, ...retenusParLesSupprimes(supprimes, propres, liberes)] }, versionLue);
      await chargerChamps({ forcer: true });
    } catch (err) {
      return (erreur.textContent = tr("Enregistrement impossible : {message}", { message: err.message }));
    }
    fermer();
    toast(tr("Genres de service enregistrés."));
    apres(propres.some((g) => g.cle === cleAjoutee) ? cleAjoutee : null);
  };

  dessiner();
  const fermer = modal(tr("Genres de service"), h("form", { class: "modal-corps", onsubmit: (e) => (e.preventDefault(), enregistrer()) },
    h("p", { class: "aide" }, tr("Décrivez ce que vous vendez. Un tarif rattaché à un genre demande ses informations à chaque réservation.")),
    liste,
    h("button", { type: "button", class: "secondaire", onclick: ajouterGenre }, tr("Ajouter un genre")),
    retenus,
    erreur,
    h("div", { class: "actions" }, h("button", { class: "principal", type: "submit" }, tr("Enregistrer")))), { large: true });
  if (ajouter) ajouterGenre();
}
