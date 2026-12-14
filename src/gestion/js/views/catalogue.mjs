import { etat, inserer, modifier, supprimer, naviguer, peut, reglages } from "../etat.mjs";
import { h, champ, modal, confirmer, toast } from "../ui.mjs";
import { entreeMontant, montrerCompris, montantDuChamp } from "./champ-montant.mjs";
import { lireMontant } from "../montant-calc.mjs";
import { formatMontant } from "../calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { listeFiltrable } from "./liste-filtrable.mjs";
import { teteSection } from "./listes-commun.mjs";

const GENRES = [
  ["formule", N_("Formules"), N_("Un bloc avec son titre et sa liste de prestations, éventuellement avec un prix par jour.")],
  ["region", N_("Régions et villes"), N_("Une ligne par région ou ville, avec son prix.")],
  ["supplement", N_("Suppléments"), N_("Lignes à ajouter au besoin, comme une réservation de train.")],
];

function formulaire(entree, apres) {
  const genre = h("select", { id: "k-genre" }, GENRES.map(([v, l]) => h("option", { value: v }, tr(l))));
  genre.value = entree.kind || "formule";
  const libelle = h("input", { id: "k-lib", value: entree.libelle || "", required: true });
  const intro = h("input", { id: "k-intro", value: entree.intro || "", placeholder: "comprenant:" });
  const puces = h("textarea", { id: "k-puces", rows: 5 });
  puces.value = (entree.puces || []).join("\n");
  const prix = entreeMontant({ id: "k-prix", value: entree.prix ?? "" });
  const actif = h("input", { id: "k-actif", type: "checkbox", checked: entree.actif !== false });
  const bloc = h("div", null, champ(tr("Complément après le libellé"), intro), champ(tr("Prestations comprises, une par ligne"), puces));
  const maj = () => (bloc.hidden = genre.value !== "formule");
  genre.addEventListener("change", maj);
  maj();
  const noeud = h(
    "form",
    {
      class: "modal-corps",
      onsubmit: async (e) => {
        e.preventDefault();
        const montant = montantDuChamp(prix, lireMontant);
        if (montant === undefined) return;
        const valeurs = {
          kind: genre.value,
          libelle: libelle.value.trim(),
          intro: genre.value === "formule" ? intro.value.trim() : "",
          puces: genre.value === "formule" ? puces.value.split("\n").map((x) => x.trim()).filter(Boolean) : [],
          prix: montant,
          actif: actif.checked,
        };
        if (entree.id) await modifier("catalogue", entree.id, valeurs);
        else await inserer("catalogue", { ...valeurs, ordre: Math.max(0, ...etat.db.catalogue.map((x) => x.ordre || 0)) + 1 });
        toast(tr("Catalogue mis à jour."));
        apres();
      },
    },
    champ(tr("Genre"), genre),
    champ(tr("Libellé"), libelle),
    bloc,
    champ(tr("Prix en {devise} (prix par jour pour une formule)", { devise: reglages().devise }), prix, tr("Laissez vide quand le prix dépend du dossier.")),
    h("label", { class: "case", for: "k-actif" }, actif, tr("Proposé dans l'éditeur de devis")),
    h("div", { class: "actions" }, entree.id ? h("button", { class: "danger", type: "button", onclick: async () => { if (await confirmer(tr("Supprimer « {libelle} » du catalogue ? Les devis déjà créés ne changent pas.", { libelle: entree.libelle }), tr("Supprimer"), true)) { const avant = structuredClone(etat.brut.catalogue.find((x) => x.id === entree.id) || entree); await supprimer("catalogue", entree.id); apres(); (await import("./annuler-suppression.mjs")).catalogueSupprime(avant, () => naviguer(location.hash)); } } }, tr("Supprimer")) : null, h("button", { class: "principal", type: "submit" }, tr("Enregistrer")))
  );
  montrerCompris(prix, () => reglages().devise, lireMontant);
  return noeud;
}

// Dessiné comme la maquette D (refonte fidèle, 07.12.2026) : titre moyen et « Nouvelle entrée » sur une ligne, puis un seul tableau groupé
// par genre (Formules, Régions et villes, Suppléments), libellé avec ses prestations en petit, prix, « Proposé » ou « Masqué ». Au téléphone,
// une ligne dense par entrée sous le titre de son genre.
const TELEPHONE_MQ = "not all and (min-width: 900px), (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse)";
export function catalogue() {
  const ouvrir = (entree) => {
    const fermer = modal(entree.id ? tr("Modifier l'entrée") : tr("Nouvelle entrée"), formulaire(entree, () => (fermer(), naviguer(location.hash))));
  };
  const ecrit = peut("catalogue.ecrire");
  const devise = reglages().devise || "";
  const toutes = etat.db.catalogue.slice().sort((a, b) => (a.ordre || 0) - (b.ordre || 0));
  const sous = (x) => (x.kind === "formule" ? [x.intro, (x.puces || []).join(", ")].filter(Boolean).join(" ") : "");
  const prixDe = (x) => (x.prix != null ? formatMontant(x.prix).replace(devise, "").trim() : tr("Variable"));
  const modifierBtn = (x) => (ecrit ? h("button", { class: "secondaire petit", type: "button", "aria-label": tr("Modifier « {libelle} »", { libelle: x.libelle }), onclick: () => ouvrir(x) }, tr("Modifier")) : null);
  const nomGenre = (g) => tr((GENRES.find(([v]) => v === g) || [g, g])[1]);
  const presents = GENRES.filter(([g]) => toutes.some((x) => x.kind === g));
  // Le dessin de la refonte (groupes par genre) reste tel quel tant qu'aucune colonne n'est triée ; trié, la liste devient une seule liste, sans groupes.
  const rendre = (visibles, tri) => {
    const groupes = tri.actif() ? [["", "", "", tri.trier(visibles)]] : GENRES.map(([genre, titre, aide]) => [genre, titre, aide, visibles.filter((x) => x.kind === genre)]).filter(([, , , l]) => l.length);
    return matchMedia(TELEPHONE_MQ).matches
      ? h("ul", { class: "lst-liste" }, groupes.map(([g, titre, aide, lignes]) => [
          g ? h("li", { class: "l-groupe", title: tr(aide) }, tr(titre), h("span", { class: "n" }, String(lignes.length))) : null,
          lignes.map((x) => h("li", null, h("div", { class: "lst-ligne lst-cat" }, h("span", { class: "l1" }, h("strong", null, x.libelle), h("span", { class: "num" }, x.prix != null ? formatMontant(x.prix) : tr("Variable"))), sous(x) ? h("span", { class: "l2 doux" }, sous(x)) : null, h("span", { class: "l3" }, h("span", null, x.actif ? tr("Proposé") : tr("Masqué")), modifierBtn(x))))),
        ]))
      : h("div", { class: "lst-boite lst-boite-catalogue" }, h(
          "table",
          { class: "lst-table lst-catalogue" },
          h("thead", null, h("tr", null, tri.entete("libelle", tr("Libellé")), tri.entete("prix", tr("Prix {devise}", { devise }), "montant col-prix"), tri.entete("etat", tr("Dans les devis"), "col-ed"), h("th", { scope: "col", class: "col-act" }, h("span", { class: "visuellement-cache" }, tr("Modifier"))))),
          groupes.map(([g, titre, aide, lignes]) => h("tbody", null,
            g ? h("tr", { class: "groupe" }, h("th", { colspan: "4", scope: "rowgroup", title: tr(aide) }, tr(titre), h("span", { class: "n" }, String(lignes.length)))) : null,
            lignes.map((x) => h("tr", null, h("td", null, h("span", { class: "fort" }, x.libelle), !g && presents.length > 1 ? h("small", null, nomGenre(x.kind)) : null, sous(x) ? h("small", null, sous(x)) : null), h("td", { class: "montant col-prix" }, prixDe(x)), h("td", { class: `col-ed${x.actif ? "" : " doux"}` }, x.actif ? tr("Proposé") : tr("Masqué")), h("td", { class: "col-act" }, modifierBtn(x))))
          ))
        ));
  };
  const corps = listeFiltrable({
    id: `catalogue|${etat.entiteId}`,
    lignes: toutes,
    texte: (x) => `${x.libelle} ${x.intro || ""} ${(x.puces || []).join(" ")} ${nomGenre(x.kind)}`,
    recherche: { placeholder: tr("Libellé, contenu"), libelle: tr("Rechercher dans le catalogue") },
    puces: presents.length > 1 ? [{ valeur: "", libelle: tr("Tous"), test: undefined }, ...presents.map(([g]) => ({ valeur: g, libelle: nomGenre(g), test: (x) => x.kind === g }))] : null,
    tris: [{ cle: "libelle", titre: tr("Libellé"), valeur: (x) => x.libelle }, { cle: "prix", titre: tr("Prix"), valeur: (x) => (x.prix == null ? null : Number(x.prix)) }, { cle: "etat", titre: tr("Dans les devis"), valeur: (x) => (x.actif ? 0 : 1) }],
    rendre,
    vide: [tr("Aucune entrée pour l'instant"), tr("Les formules, régions et suppléments que vous reprenez souvent dans les devis apparaissent ici.")],
    pied: (v) => [pluriel(v.length, N_("{n} entrée du catalogue"), N_("{n} entrées du catalogue")), pluriel(v.filter((x) => x.actif).length, N_("{n} proposée dans les devis"), N_("{n} proposées dans les devis")), v.some((x) => !x.actif) ? pluriel(v.filter((x) => !x.actif).length, N_("{n} masquée"), N_("{n} masquées")) : null].filter(Boolean),
  }).noeud;
  return h(
    "div",
    { class: "lst lst-catalogue-ecran", "data-titre": tr("Catalogue") },
    teteSection({ titre: tr("Catalogue"), droite: ecrit ? h("button", { class: "secondaire petit", type: "button", onclick: () => ouvrir({}) }, tr("Nouvelle entrée")) : null }),
    // L'explication de l'écran, en une ligne discrète (une infobulle ne se lit pas au doigt).
    h("p", { class: "aide lst-aide-discrete" }, tr("Les formules et les prix que vous reprenez souvent dans les devis. Un prix modifié ici ne change pas les documents déjà créés.")),
    corps
  );
}
