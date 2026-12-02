// Administration, éditeur seul : les droits dont le gain alerte l'administration d'une agence (migration 256). Replié : un réglage rare.
import { etat } from "../etat.mjs";
import { h, champ, toast } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { listeEnVigueur, choixDe, aEnregistrer, parGroupe, DEPART } from "../droits-sensibles-calc.mjs";

export function blocDroitsSensibles() {
  if (!(etat.moi && etat.moi.plateforme) || !etat.store.reglerPlateforme) return null;
  const selects = new Map();
  const poser = (liste) => selects.forEach((s, code) => (s.value = choixDe(liste, code)));
  const groupes = parGroupe().map(({ groupe, droits }) =>
    h("fieldset", null, h("legend", null, tr(groupe)), h("div", { class: "grille-form" }, droits.map((p) => {
      const s = h("select", { id: `sensible-${p.code}` }, h("option", { value: "" }, tr("Aucune alerte")), h("option", { value: "role" }, tr("Rôle qui le gagne")), h("option", { value: "personne" }, tr("Rôle ou personne")));
      selects.set(p.code, s);
      return champ(tr(p.libelle), s);
    })))
  );
  const enregistrer = async () => {
    try {
      await etat.store.reglerPlateforme("droits_sensibles", aEnregistrer(Object.fromEntries([...selects].map(([c, s]) => [c, s.value]))));
      toast(tr("Alertes enregistrées."));
    } catch (err) {
      toast(/Réglage inconnu/.test(err.message || "") ? tr("Ce réglage attend la migration 256 de la base.") : tr("Enregistrement impossible : {message}", { message: err.message }), true);
    }
  };
  const bouton = h("button", { type: "button", class: "secondaire", disabled: true, onclick: enregistrer }, tr("Enregistrer les alertes"));
  const etatLecture = h("p", { class: "aide", role: "status" }, tr("Lecture du réglage…"));
  poser(listeEnVigueur(null));
  // Sans le réglage lu, rien ne s'enregistre : la liste de départ écraserait celle de l'éditeur.
  Promise.resolve(etat.store.plateformeReglages ? etat.store.plateformeReglages() : {}).then(
    (r) => (poser(listeEnVigueur(r && r.droits_sensibles)), (bouton.disabled = false), (etatLecture.textContent = "")),
    () => (etatLecture.textContent = tr("Réglage illisible pour l'instant. Rechargez la page."))
  );
  return h(
    "details",
    { class: "droits-sensibles" },
    h("summary", null, tr("Droits qui alertent l'administration")),
    h("p", { class: "aide" }, tr("« Rôle qui le gagne » : le droit est ajouté à un rôle. « Rôle ou personne » : une personne qui reçoit ou perd un rôle avec ce droit alerte aussi. Vaut pour toutes les agences. L'éditeur et les administrateurs reçoivent une alerte, une au plus toutes les dix minutes pour une même personne, une au plus pour l'ensemble des rôles d'une agence. Un rôle « tous droits » alerte toujours.")),
    h("p", { class: "aide" }, tr("Les droits Salaires et Banque de cette liste rendent aussi le second facteur obligatoire dans les agences qui l'exigent. En ajouter un oblige tout de suite les personnes qui l'ont, en enlever un les libère.")),
    etatLecture,
    groupes,
    h("div", { class: "actions gauche" }, bouton, h("button", { type: "button", class: "secondaire", onclick: () => poser(listeEnVigueur(DEPART)) }, tr("Reprendre la liste de départ")))
  );
}
