// « Ses champs » sur les fiches des partenaires et des tarifs : la fenêtre de réglage (créer, ordonner, masquer), les champs de saisie
// d'une fiche et leur lecture. Les règles sont dans champs-fiches-calc.mjs.
import { etat, reglages, enregistrerReglages } from "../etat.mjs";
import { h, champ, modal, toast, confirmer, erreurChamp } from "../ui.mjs";
import { tr, pluriel, N_ } from "../i18n.mjs";
import { formatDate } from "../calc.mjs";
import { TYPES_CHAMPS, choixDepuisTexte, valeurDepuisSaisie, champRempli } from "../champs-calc.mjs";
import { champsFiches, valeursFiche, lectureFiche, rechercheFiche, champsDeFicheAEcrire, erreurChampsFiches, listeAEnregistrer, OBJETS_FICHES } from "../champs-fiches-calc.mjs";
import { controle } from "./champs.mjs";
import { chargerListesCss } from "./listes-css.mjs";

const formats = () => ({ oui: tr("Oui"), non: tr("Non"), date: (d) => formatDate(d) });

// Les valeurs d'une fiche, « libellé : valeur » par ligne ; une liste vide quand rien n'est rempli.
export const lignesLecture = (objet, ligne) => lectureFiche(reglages(), objet, ligne, formats()).map(({ def, texte }) => [def.libelle, texte]);
export const rechercheChamps = (objet, ligne) => rechercheFiche(reglages(), objet, ligne);

// Les champs de saisie d'une fiche : `noeud` (ou null sans champ) ; `lire()` rend les valeurs à écrire, ou null (la raison sous le champ).
// `undefined` : aucun champ à l'écran et aucune valeur avant, la fiche ne change pas.
export function saisieFiche(objet, ligne) {
  const defs = champsFiches(reglages(), objet);
  const avant = valeursFiche(objet, ligne);
  const controles = defs.map((d) => ({ d, c: controle(d, avant[d.cle], { lectureSeule: false, prefixe: `cf-${objet}` }) }));
  for (const x of controles) x.c.removeAttribute("aria-required");
  const noeud = controles.length
    ? h("div", { class: "grille-form cf-saisie" }, controles.map(({ d, c }) => champ(d.libelle, c, d.type === "liste" && avant[d.cle] && !(d.choix || []).includes(avant[d.cle]) ? tr("« {valeur} » n'est plus dans la liste.", { valeur: avant[d.cle] }) : null)))
    : null;
  const lire = () => {
    const saisies = {};
    for (const { d, c } of controles) {
      erreurChamp(c, null);
      // Une valeur d'une liste d'avant, inchangée, reste.
      if (d.type === "liste" && c.value === String(avant[d.cle] ?? "") && c.value) continue;
      const r = valeurDepuisSaisie(d, c.value);
      if (r.erreur) {
        erreurChamp(c, tr("Cette valeur ne se lit pas."));
        c.focus();
        return null;
      }
      saisies[d.cle] = r.valeur;
    }
    return champsDeFicheAEcrire(avant, saisies);
  };
  return { noeud, lire };
}

// La fenêtre de réglage des champs d'un objet (« partenaire » ou « tarif »).
export function ouvrirChampsFiches(objet, apres = () => {}) {
  chargerListesCss();
  const versionLue = (etat.brut.reglages_maj || {})[etat.entiteId];
  const toutes = Array.isArray(reglages().champs_fiches) ? reglages().champs_fiches : [];
  const fiches = objet === "partenaire" ? etat.db.partenaires : etat.db.prestations;
  // Combien de fiches ont rempli un champ : un champ rempli se masque, un champ jamais rempli peut se supprimer.
  const remplies = (cle) => fiches.filter((f) => champRempli(valeursFiche(objet, f)[cle])).length;
  let liste = champsFiches(reglages(), objet, { masques: true }).map((d) => ({ ...d, choix: [...(d.choix || [])] }));
  const boite = h("ol", { class: "cf-liste" });
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const bouton = (libelle, texte, faire, inactif) => h("button", { type: "button", class: "secondaire icone-seule", "aria-label": libelle, title: libelle, disabled: inactif, onclick: faire }, texte);
  const dessiner = (focus = -1) => {
    boite.replaceChildren(
      ...liste.map((d, i) => {
        const libelle = h("input", { id: `cfr-lib-${i}`, class: "cf-libelle", value: d.libelle || "", maxlength: 60, autocomplete: "off", placeholder: objet === "tarif" ? tr("Niveau requis, langue du guide…") : tr("Licence, moyen de paiement préféré…") });
        libelle.addEventListener("input", () => (d.libelle = libelle.value));
        const type = h("select", { id: `cfr-type-${i}`, disabled: !!d.cle, onchange: () => ((d.type = type.value), dessiner(i)) }, TYPES_CHAMPS.map(([v, l]) => h("option", { value: v }, tr(l))));
        type.value = d.type;
        const choix = h("textarea", { id: `cfr-choix-${i}`, rows: 3 });
        choix.value = (d.choix || []).join("\n");
        choix.addEventListener("input", () => (d.choix = choixDepuisTexte(choix.value)));
        const n = d.cle ? remplies(d.cle) : 0;
        return h("li", { class: `cf-ligne${d.masque ? " masque" : ""}` },
          h("div", { class: "cf-ordre" },
            bouton(tr("Monter « {libelle} »", { libelle: d.libelle }), "↑", () => ([liste[i - 1], liste[i]] = [liste[i], liste[i - 1]], dessiner()), i === 0),
            bouton(tr("Descendre « {libelle} »", { libelle: d.libelle }), "↓", () => ([liste[i + 1], liste[i]] = [liste[i], liste[i + 1]], dessiner()), i === liste.length - 1)),
          h("div", { class: "cf-corps" },
            champ(tr("Libellé"), libelle),
            champ(tr("Réponse attendue"), type),
            d.type === "liste" ? champ(tr("Choix, un par ligne"), choix) : null,
            h("div", { class: "cf-pied" },
              d.cle ? h("p", { class: "aide" }, d.masque ? tr("Masqué : ses valeurs sont gardées.") : pluriel(n, N_("Rempli sur {n} fiche"), N_("Rempli sur {n} fiches"))) : null,
              d.cle && (n || d.masque)
                ? h("button", { type: "button", class: "lien", onclick: () => ((d.masque = !d.masque), dessiner()) }, d.masque ? tr("Réafficher") : tr("Masquer"))
                : h("button", { type: "button", class: "lien danger-texte", onclick: () => (liste.splice(i, 1), dessiner()) }, tr("Supprimer")))));
      })
    );
    if (!liste.length) boite.replaceChildren(h("li", { class: "vide-court" }, tr("Aucun champ pour l'instant.")));
    if (focus >= 0) boite.children[focus]?.querySelector("input.cf-libelle")?.focus();
  };
  dessiner();
  const titre = tr((OBJETS_FICHES.find(([c]) => c === objet) || [, ""])[1]);
  let depart = JSON.stringify(liste);
  const fermer = modal(titre, h("form", {
    class: "modal-corps",
    onsubmit: async (e) => {
      e.preventDefault();
      erreur.textContent = "";
      const refus = erreurChampsFiches(liste);
      if (refus) return (erreur.textContent = tr(refus));
      try {
        await enregistrerReglages({ ...reglages(), champs_fiches: listeAEnregistrer(toutes, objet, liste) }, versionLue);
      } catch (err) {
        return (erreur.textContent = tr("Enregistrement impossible : {message}", { message: err.message }));
      }
      depart = JSON.stringify(liste);
      fermer();
      toast(tr("Champs enregistrés."));
      apres();
    },
  },
  h("p", { class: "aide" }, objet === "tarif" ? tr("Ils s'ajoutent à la fiche de chaque tarif et se cherchent dans la liste des tarifs. Tous ceux qui voient les partenaires les lisent : n'y notez pas de prix net.") : tr("Ils s'ajoutent à la fiche de chaque partenaire et se cherchent dans la liste. Tous ceux qui voient les partenaires les lisent : n'y notez ni prix net ni compte bancaire.")),
  boite,
  h("button", { type: "button", class: "secondaire", onclick: () => {
    liste.push({ cle: "", objet, libelle: "", type: "texte", choix: [] });
    dessiner(liste.length - 1);
  } }, tr("Ajouter un champ")),
  erreur,
  h("div", { class: "actions" }, h("button", { class: "principal", type: "submit" }, tr("Enregistrer")))), { large: true, protege: false, retenue: { attend: () => JSON.stringify(liste) !== depart, demander: () => confirmer(tr("Fermer sans enregistrer les champs ?"), tr("Fermer")) } });
}
