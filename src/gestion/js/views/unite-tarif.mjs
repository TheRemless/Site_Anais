// Un tarif sans unité compte une fois, quel que soit le nombre de personnes (V-12). L'outil le dit là où on s'en sert et le corrige en un
// geste : la personne choisit, le prix ne change jamais. Utilisé par « Ajouter un service » et par « À vérifier ».
import { modifier, peut } from "../etat.mjs";
import { h, toast } from "../ui.mjs";
import { libelleUnite } from "../partenaires-calc.mjs";
import { tr } from "../i18n.mjs";

// L'unité est réservée à qui modifie les prix de vente, comme dans la fiche du tarif (la base le vérifie aussi).
export const peutFixerUnite = () => peut("partenaires.ecrire") && peut("partenaires.prix");
export function boutonsUnite(x, apres = () => {}, attributs = {}) {
  if (!peutFixerUnite()) return null;
  const boutons = ["pp", "grp"].map((u) => h("button", { class: "secondaire petit", type: "button", onclick: () => poser(u) }, u === "pp" ? tr("Prix par personne") : tr("Prix par groupe")));
  async function poser(unite) {
    for (const b of boutons) b.disabled = true;
    try {
      await modifier("prestations", x.id, { unite });
      toast(tr("{nom} : prix {unite}.", { nom: x.libelle, unite: libelleUnite(unite) }));
      apres();
    } catch (err) {
      for (const b of boutons) b.disabled = false;
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    }
  }
  return h("div", { class: "actions gauche", ...attributs, role: "group", "aria-label": tr("Unité du prix de {nom}", { nom: x.libelle }) }, boutons);
}
