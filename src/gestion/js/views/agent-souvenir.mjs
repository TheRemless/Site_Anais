// « Retenu : … » sous une réponse de l'Assistant (outil retenir, migration 186) : une ligne discrète, un bouton Oublier (la personne qui
// l'a fait retenir, pendant 24 heures, ou l'administratrice) et, pour l'administratrice, un lien vers l'écran « Mémoire de l'assistant ».
import { etat } from "../etat.mjs";
import { h, toast } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { MESSAGES_REFUS, raisonErreur } from "../memoire-calc.mjs";

export function ligneSouvenir(sv, { admin = false } = {}) {
  const texte = h("span", { class: "agent-souvenir-texte" }, h("strong", null, sv.client ? tr("Retenu pour {nom} :", { nom: sv.client }) : tr("Retenu :")), " ", sv.texte);
  const etatTexte = h("span", { class: "agent-souvenir-etat", "aria-live": "polite" });
  const bouton = h(
    "button",
    {
      class: "lien agent-souvenir-oublier",
      type: "button",
      onclick: async () => {
        bouton.disabled = true;
        try {
          const ok = await etat.store.memoireOublier(sv.id);
          ligne.classList.add("oublie");
          etatTexte.textContent = ok ? tr("Oublié.") : tr("Déjà retiré de la mémoire.");
          bouton.remove();
        } catch (err) {
          bouton.disabled = false;
          const r = raisonErreur(err);
          toast(r === "non_permise" ? tr("Trop tard pour l'oublier ici : l'administratrice peut le retirer dans la mémoire de l'assistant.") : r ? tr(MESSAGES_REFUS[r]) : err.message, true);
        }
      },
    },
    tr("Oublier")
  );
  const ligne = h("p", { class: "agent-souvenir" }, texte, bouton, admin ? h("a", { class: "lien agent-souvenir-voir", href: "#/memoire" }, tr("Voir la mémoire")) : null, etatTexte);
  return ligne;
}
