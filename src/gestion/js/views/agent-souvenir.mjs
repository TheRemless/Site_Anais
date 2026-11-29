// « Retenu : … » sous une réponse de l'Assistant (outil retenir, migration 186) : une ligne discrète, un bouton Oublier (la personne qui
// l'a fait retenir, pendant 24 heures, ou l'administratrice) et, pour l'administratrice, un lien vers l'écran « Mémoire de l'assistant ».
// Oublier n'est pas proposé quand il ne marcherait pas : souvenir déjà connu (écrit avant, peut-être par une autre personne) ou ligne de
// plus de 24 heures pour qui n'administre pas l'entreprise.
const JOUR_MS = 24 * 3600 * 1000;
export const oubliPossible = (sv, { admin = false, t = Date.now(), maintenant = Date.now() } = {}) => admin || (!sv.deja && maintenant - t < JOUR_MS);
import { etat } from "../etat.mjs";
import { h, toast } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { MESSAGES_REFUS, raisonErreur } from "../memoire-calc.mjs";

// `annoncer` (R385-12) : la ligne arrive pendant la réponse (pas relue de l'historique) ; une région « status » vide est posée puis remplie,
// pour que le lecteur d'écran dise « Retenu : … » (le fil lui-même est en aria-live="off").
export function ligneSouvenir(sv, { admin = false, t = Date.now(), annoncer = false } = {}) {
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
          toast(r === "non_permise" ? tr("Déjà retiré, ou trop tard pour l'oublier ici : l'administratrice peut le retirer dans la mémoire de l'assistant.") : r ? tr(MESSAGES_REFUS[r]) : err.message, true);
        }
      },
    },
    tr("Oublier")
  );
  const annonce = annoncer ? h("span", { class: "visuellement-cache", role: "status" }) : null;
  const ligne = h("p", { class: "agent-souvenir" }, texte, oubliPossible(sv, { admin, t }) ? bouton : null, admin ? h("a", { class: "lien agent-souvenir-voir", href: "#/memoire" }, tr("Voir la mémoire")) : null, etatTexte, annonce);
  if (annonce) setTimeout(() => (annonce.textContent = sv.client ? tr("Retenu pour {nom} : {texte}", { nom: sv.client, texte: sv.texte }) : tr("Retenu : {texte}", { texte: sv.texte })), 50);
  return ligne;
}
