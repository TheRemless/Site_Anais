// Ce que les listes partagent pour se ranger à la façon de l'agence : le contexte de leurs colonnes, les vues enregistrées en un toucher et le
// bouton « Personnaliser ». Le calcul est dans ecrans-listes-calc.mjs.
import { etat, reglages, peut, modeTaxi, modeExcursions, nomPartenaire, partenaireDe, clientParId } from "../etat.mjs";
import { h, icone } from "../ui.mjs";
import { tr, langueActive } from "../i18n.mjs";
import { formatDate } from "../calc.mjs";
import { definitionsConnues, chargerChamps } from "./champs.mjs";
import { voitNets } from "./prix.mjs";
import { vuesDe, vueActive, choisirVue, confListe } from "../ecrans-listes-calc.mjs";

export function contexteListes() {
  const taxi = modeTaxi();
  return {
    taxi,
    agence: !modeExcursions(),
    voir: peut("finances.voir"),
    netsDossiers: peut("partenaires.nets"),
    nets: voitNets() && !taxi,
    du: voitNets() && !taxi,
    devise: reglages().devise || "",
    reglages: reglages(),
    defs: definitionsConnues() || [],
    formats: { oui: tr("Oui"), non: tr("Non"), date: (x) => formatDate(x), nombre: (x) => Number(x).toLocaleString(langueActive() === "en" ? "en-GB" : "fr-CH") },
    nomPartenaire,
    partenaireDe,
    telephoneDe: (r) => {
      const d = etat.db.dossiers.find((x) => x.id === r.dossier_id);
      return d ? (clientParId(d.client_id) || {}).telephone : "";
    },
  };
}
// Une liste par entreprise : la vue choisie ne suit pas dans une autre.
export const cleListe = () => etat.entiteId;

// Au téléphone (et sur les cartes), une colonne ajoutée se dit en une ligne ; un champ de l'agence garde son nom.
export const texteCourt = (colonne, ligne) => {
  const t = colonne.texte(ligne);
  return !t ? "" : colonne.cle.includes(":") ? tr("{champ} : {valeur}", { champ: colonne.titre, valeur: t }) : t;
};

// Les champs de l'agence se lisent après coup : la liste qui en montre un se redessine quand ils arrivent.
export function quandChampsPrets(liste, redessiner) {
  const conf = confListe(cleListe(), liste);
  if (definitionsConnues() || ![...(conf.colonnes || []), (conf.tri || {}).cle].some((c) => /^(cc|cd|cr):/.test(c || ""))) return;
  chargerChamps().then((defs) => defs.length && redessiner());
}

export function chargerStyleEcrans() {
  try {
    if (!document.querySelector('link[data-feuille="ecrans"]')) document.head.append(h("link", { rel: "stylesheet", "data-feuille": "ecrans", href: new URL("css/ecrans.css", document.baseURI).href }));
  } catch {
    // sans page réelle (essais en ligne de commande) : rien à charger
  }
}

// Un écran qui lit ses filtres dans l'adresse, rouvert sans eux (par le menu), quitte la vue filtrée : sa puce resterait allumée à tort.
export function vueSelonAdresse(liste) {
  const v = vueActive(cleListe(), liste);
  if (v && !location.hash.includes("?") && Object.values(v.filtres || {}).some(Boolean)) choisirVue(cleListe(), liste, "");
}

// La rangée des vues et le bouton « Personnaliser ». `filtres()` : ce que l'écran montre (à enregistrer comme vue) ; `appliquer(vue|null)` :
// remettre l'écran sur une vue (null : comme d'habitude) ; `apres()` : redessiner après un réglage.
export function barreVues({ liste, filtres = () => ({}), appliquer, apres }) {
  chargerStyleEcrans();
  const noeud = h("div", { class: "ec-barre" });
  const dessiner = () => {
    const vues = vuesDe(liste);
    const active = vueActive(cleListe(), liste);
    const puce = (libelle, id, vue) => h("button", { type: "button", class: "ec-vue", "aria-pressed": String((active ? active.id : "") === id), onclick: () => { choisirVue(cleListe(), liste, id); appliquer(vue); dessiner(); } }, libelle);
    noeud.replaceChildren(
      ...(vues.length ? [h("div", { class: "ec-vues", role: "group", "aria-label": tr("Vues enregistrées") }, puce(tr("Comme d'habitude"), "", null), ...vues.map((v) => puce(v.nom, v.id, v)))] : []),
      h("button", { type: "button", class: "lien ec-personnaliser", onclick: async () => {
        const m = await import("./personnaliser.mjs");
        m.ouvrirListe(liste, { filtres: filtres(), surVues: dessiner, apres: () => { dessiner(); apres(); } });
      } }, icone("crayon", 16), h("span", null, tr("Personnaliser")))
    );
  };
  dessiner();
  return { noeud, dessiner };
}
