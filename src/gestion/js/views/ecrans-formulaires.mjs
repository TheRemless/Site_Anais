// Appliquer à un formulaire ce que l'agence a réglé (ecrans-formulaires-calc.mjs) : nom, champ masqué, obligatoire, valeur de départ.
// Rien n'est retiré du formulaire : un champ masqué reste là, avec sa valeur, et s'enregistre tel quel. Sans réglage, rien ne change.
import { etat, peut } from "../etat.mjs";
import { h, erreurChamp } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { lireEntreprise } from "../ecrans-calc.mjs";
import { FORMULAIRES } from "../ecrans-formulaires-calc.mjs";

const regles = (form) => ((lireEntreprise().formulaires || {})[form]) || {};
const trouver = (racine, ids) => ids.map((id) => racine.querySelector(`#${id}`)).find(Boolean) || null;
const boiteDe = (controle) => controle.closest(".champ, label.case") || controle.parentElement;
const enfantDe = (boite, test) => [...boite.children].find(test);
const etiquetteDe = (boite) => (boite.tagName === "LABEL" ? null : enfantDe(boite, (x) => x.tagName === "LABEL" || x.classList.contains("etiquette")) || boite.querySelector("label"));
const vide = (controle, def) => {
  if (controle.type === "checkbox") return !controle.checked;
  const v = String(controle.value ?? "").trim();
  return v === "" || (def.neutres || []).includes(v);
};
// Masqué par le formulaire lui-même (famille sans frais de parc…) : ce champ n'est pas demandé.
const cacheParLeFormulaire = (controle) => {
  for (let n = controle; n && n.tagName !== "FORM"; n = n.parentElement) if (n.hidden || n.style.display === "none") return true;
  return false;
};

function poserDefaut(controle, def, valeur) {
  if (controle.disabled || controle.readOnly) return;
  const actuel = String(controle.value ?? "");
  const libre = controle.tagName === "SELECT" ? def.sansVide || actuel === "" : actuel.trim() === "" || actuel === def.initial;
  if (!libre || (controle.tagName === "SELECT" && ![...controle.options].some((o) => o.value === valeur))) return;
  controle.value = valeur;
  controle.dispatchEvent(new Event("input"));
  controle.dispatchEvent(new Event("change"));
}

// Rend { verifier() } : faux, la raison sous le champ, quand un champ rendu obligatoire est vide. `fournis` : les champs que l'appelant apporte
// (champsFournis), qu'aucune valeur de départ ne remplace. `defauts: false` : aucune valeur de départ (carte de l'Assistant, ce qui a été validé
// s'écrit tel quel). `exiger: false` : formulaire envoyé sans être montré, personne ne peut remplir un champ obligatoire.
export function appliquerFormulaire(form, racine, { nouveau = false, lien = true, fournis = [], defauts = true, exiger = true } = {}) {
  const champs = (FORMULAIRES[form] || { champs: [] }).champs;
  const vus = new WeakMap(); // contrôle → portait une valeur à l'ouverture
  const poses = []; // ce qu'il faut défaire avant de réappliquer un réglage changé

  const passer = () => {
    const reglage = regles(form);
    for (const def of champs) {
      const r = reglage[def.cle];
      const controle = trouver(racine, def.ids);
      if (!controle) continue;
      if (!vus.has(controle)) {
        if (nouveau && defauts && r && r.defaut !== undefined && !fournis.includes(def.cle)) poserDefaut(controle, def, String(r.defaut));
        // Fiche existante : toute valeur compte. Nouvelle fiche : seulement ce qui arrive prérempli.
        const porte = nouveau ? (controle.tagName === "SELECT" ? controle.selectedIndex > 0 && !vide(controle, def) : !vide(controle, def) && String(controle.value) !== def.initial) : !vide(controle, def);
        vus.set(controle, porte);
      }
      if (!r) continue;
      const boite = boiteDe(controle);
      const etiquette = etiquetteDe(boite);
      if (etiquette && (r.nom || r.requis)) {
        if (etiquette.dataset.pose === undefined || etiquette.textContent !== etiquette.dataset.pose) {
          const origine = etiquette.textContent;
          const nom = r.nom || origine;
          const texte = r.requis && !r.masque ? tr("{libelle} (obligatoire)", { libelle: nom }) : nom;
          etiquette.textContent = texte;
          etiquette.dataset.pose = texte;
          poses.push(() => ((etiquette.textContent = origine), delete etiquette.dataset.pose));
        }
      }
      if (r.masque && !def.fixe) {
        if (vus.get(controle)) {
          if (!enfantDe(boite, (x) => x.classList.contains("ec-rempli"))) {
            const note = h("p", { class: "aide ec-rempli" }, tr("Champ masqué dans vos réglages, montré parce qu'il est rempli ici."));
            boite.append(note);
            poses.push(() => note.remove());
          }
        } else if (boite.style.display !== "none") {
          boite.style.display = "none";
          boite.dataset.ecranMasque = def.cle;
          poses.push(() => ((boite.style.display = ""), delete boite.dataset.ecranMasque));
        }
      } else if (r.requis && exiger) controle.setAttribute("aria-required", "true");
    }
    // Un intertitre dont tous les champs sont masqués disparaît avec eux.
    for (const titre of racine.querySelectorAll("h3")) {
      const bloc = titre.nextElementSibling;
      const sous = bloc ? [...bloc.querySelectorAll(".champ")] : [];
      const tout = sous.length > 0 && sous.every((x) => x.dataset.ecranMasque);
      if (tout && !titre.style.display) (titre.style.display = "none"), poses.push(() => (titre.style.display = ""));
    }
  };

  const verifier = () => {
    const reglage = exiger ? regles(form) : {};
    let premier = null;
    for (const def of champs) {
      const r = reglage[def.cle];
      const controle = r && r.requis && !r.masque ? trouver(racine, def.ids) : null;
      if (!controle || controle.disabled || controle.readOnly || cacheParLeFormulaire(controle) || !vide(controle, { ...def, neutres: [] })) continue;
      erreurChamp(controle, tr("Champ obligatoire."));
      controle.addEventListener("input", () => erreurChamp(controle, null), { once: true });
      controle.addEventListener("change", () => erreurChamp(controle, null), { once: true });
      premier ||= controle;
    }
    if (premier) premier.focus();
    return !premier;
  };

  const formulaire = racine.matches("form") ? racine : racine.querySelector("form") || racine.closest("form");
  if (formulaire) formulaire.addEventListener("submit", (e) => { if (racine.isConnected && !verifier()) (e.preventDefault(), e.stopImmediatePropagation()); }, true);
  passer();
  // Un formulaire qui redessine une partie (dates d'une location, client neuf) garde ses réglages.
  if (typeof MutationObserver !== "undefined") new MutationObserver(() => Object.keys(regles(form)).length && passer()).observe(racine, { childList: true, subtree: true });

  // « Personnaliser ce formulaire », pour qui règle l'entreprise.
  if (lien && peut("reglages.ecrire") && etat.db) {
    const bouton = h("button", { type: "button", class: "lien ec-personnaliser", onclick: async () => {
      const m = await import("./personnaliser.mjs");
      m.ouvrirFormulaire(form, () => {
        for (const defaire of poses.splice(0).reverse()) defaire();
        passer();
      });
    } }, tr("Personnaliser ce formulaire"));
    const actions = [...racine.children].reverse().find((x) => x.classList.contains("actions"));
    const bloc = h("p", { class: "ec-lien" }, bouton);
    if (actions) actions.before(bloc);
    else racine.append(bloc);
  }
  return { verifier };
}
