// « Types de partenaires » : la liste que l'agence règle elle-même (créer, renommer, ordonner, supprimer).
import { etat, reglages, modifier, enregistrerReglages } from "../etat.mjs";
import { h, modal, toast, confirmer } from "../ui.mjs";
import { tr, pluriel, N_ } from "../i18n.mjs";
import { estApporteur } from "../apporteurs-calc.mjs";
import { chargerListesCss } from "./listes-css.mjs";
import { typesPartenaires, nomType, typeDuPartenaire, nouvelleCleType, erreurTypes, suiviCategorie, LONGUEUR_NOM_TYPE, CLE_AUTRE } from "../types-partenaires-calc.mjs";

// Enregistre la liste et fait suivre la mention technique des fiches dont le type a changé de nature.
export async function enregistrerTypes(types, versionLue) {
  const anciens = typesPartenaires(reglages());
  await enregistrerReglages({ ...reglages(), partenaires: { ...(reglages().partenaires || {}), types } }, versionLue);
  for (const p of [...etat.db.partenaires]) {
    if (estApporteur(p)) continue;
    const suivi = suiviCategorie(p, typeDuPartenaire(p, anciens), typeDuPartenaire(p, types));
    if (suivi) await modifier("partenaires", p.id, suivi);
  }
}

export function ouvrirTypesPartenaires(apres = () => {}) {
  chargerListesCss();
  const versionLue = (etat.brut.reglages_maj || {})[etat.entiteId];
  const nombre = new Map();
  const actuels = typesPartenaires(reglages());
  for (const p of etat.db.partenaires) if (!estApporteur(p)) nombre.set(typeDuPartenaire(p, actuels).cle, (nombre.get(typeDuPartenaire(p, actuels).cle) || 0) + 1);
  let types = actuels.map((t) => ({ ...t, nom: nomType(t), depart: nomType({ ...t, nom: "" }), neuf: false }));
  const liste = h("ol", { class: "types-liste" });
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const bouton = (libelle, texte, faire, inactif) => h("button", { type: "button", class: "secondaire icone-seule", "aria-label": libelle, title: libelle, disabled: inactif, onclick: faire }, texte);
  const dessiner = (focus = -1) => {
    liste.replaceChildren(...types.map((t, i) => {
      const nom = h("input", { class: "types-nom", value: t.nom, maxlength: LONGUEUR_NOM_TYPE, "aria-label": tr("Nom du type"), placeholder: tr("Plongée, Spa, Location de scooters…"), oninput: () => (t.nom = nom.value) });
      const route = h("input", { type: "checkbox", checked: t.route, onchange: () => (t.route = route.checked) });
      const n = nombre.get(t.cle) || 0;
      return h("li", { class: "types-ligne" },
        h("div", { class: "types-ordre" },
          bouton(tr("Monter « {libelle} »", { libelle: t.nom }), "↑", () => ([types[i - 1], types[i]] = [types[i], types[i - 1]], dessiner()), i === 0),
          bouton(tr("Descendre « {libelle} »", { libelle: t.nom }), "↓", () => ([types[i + 1], types[i]] = [types[i], types[i + 1]], dessiner()), i === types.length - 1)),
        h("div", { class: "types-corps" }, nom,
          h("label", { class: "case types-route" }, route, " ", tr("Trajets par la route (voucher transfert, message au chauffeur)")),
          h("span", { class: "aide" }, pluriel(n, N_("{n} partenaire"), N_("{n} partenaires")))),
        t.cle === CLE_AUTRE
          ? h("span", { class: "types-fixe" })
          : h("button", { type: "button", class: "lien danger-texte", "aria-label": tr("Supprimer « {libelle} »", { libelle: t.nom }), onclick: async () => {
              if (n && !(await confirmer(pluriel(n, N_("Supprimer ce type ? {n} partenaire passe dans « Autres »."), N_("Supprimer ce type ? {n} partenaires passent dans « Autres ».")), tr("Supprimer"), true))) return;
              types = types.filter((x) => x !== t);
              dessiner();
            } }, tr("Supprimer")));
    }));
    if (focus >= 0) liste.children[focus]?.querySelector("input.types-nom")?.focus();
  };
  const ajouter = h("button", { type: "button", class: "secondaire", onclick: () => {
    const i = types.findIndex((t) => t.cle === CLE_AUTRE);
    types.splice(i < 0 ? types.length : i, 0, { cle: nouvelleCleType(types), nom: "", depart: "", route: false, neuf: true });
    dessiner(i < 0 ? types.length - 1 : i);
  } }, tr("Ajouter un type"));
  dessiner();
  const fermer = modal(tr("Types de partenaires"), h("form", {
    class: "modal-corps",
    onsubmit: async (e) => {
      e.preventDefault();
      erreur.textContent = "";
      // Un nom de départ laissé tel quel reste vide en base : il suit la langue de chaque personne.
      const propres = types.map((t) => ({ cle: t.cle, nom: t.nom.trim() === t.depart ? "" : t.nom.trim(), route: t.route }));
      const refus = erreurTypes(propres);
      if (refus) return (erreur.textContent = tr(refus));
      try {
        await enregistrerTypes(propres, versionLue);
      } catch (err) {
        return (erreur.textContent = tr("Enregistrement impossible : {message}", { message: err.message }));
      }
      fermer();
      toast(tr("Types enregistrés."));
      apres();
    },
  },
  h("p", { class: "aide" }, tr("Les types rangent la liste des partenaires. Créez ceux dont vous avez besoin.")),
  liste, ajouter, erreur,
  h("div", { class: "actions" }, h("button", { class: "principal", type: "submit" }, tr("Enregistrer")))), { large: true });
}
