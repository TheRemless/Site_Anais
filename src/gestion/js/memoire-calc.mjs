// Écran « Mémoire de l'assistant » (#/memoire, migration 186) : calculs sans affichage, testés par tests/gestion-memoire.test.js.
// Les règles du texte (longueur, refus) viennent de agent-memoire.mjs, copie identique de supabase/functions/agent/memoire.js.
import { N_ } from "./i18n.mjs";
import { HABITUDES_MAX, SOUVENIRS_CLIENT_MAX, TEXTE_MAX, longueur, placeMemoire, raisonRefus, propre } from "./agent-memoire.mjs";

export { HABITUDES_MAX, SOUVENIRS_CLIENT_MAX, TEXTE_MAX, longueur, placeMemoire };

// Ce que l'écran dit d'un refus (base, démo ou contrôle avant envoi). Des mots de tous les jours, jamais un code.
export const MESSAGES_REFUS = {
  vide: N_("Écrivez une phrase courte."),
  trop_long: N_("200 caractères au plus : gardez l'essentiel en une phrase."),
  coordonnees: N_("Pas de téléphone, d'e-mail, de numéro de compte ni de passeport : ces données restent sur la fiche du client."),
  argent: N_("Pas de prix d'achat, de marge ni de commission dans la mémoire."),
  montant: N_("Pas de montant dans la mémoire : ni prix, ni somme, ni pourcentage, ni nombre de 100 ou plus."),
  sante: N_("Pas de donnée de santé. Un besoin de service reste permis, comme « fauteuil roulant »."),
  religion: N_("Pas de religion ni d'opinion. Un besoin de service reste permis, comme « repas sans porc »."),
  jugement: N_("Pas de jugement sur une personne : seulement un fait utile au service."),
  consigne: N_("Pas de consigne pour l'assistant, de lien ni de mise en forme : seulement un fait de travail, en une phrase."),
  plein: N_("La mémoire est pleine : retirez d'abord un souvenir."),
  doublon: N_("Ce souvenir existe déjà."),
  non_permise: N_("Seule l'administratrice de l'entreprise peut changer la mémoire."),
  absente: N_("La mémoire de l'assistant s'installe avec la mise à jour 186 de la base."),
};
// La raison d'une erreur levée par le magasin (« memoire_refusee:sante », « memoire_non_permise »…).
export function raisonErreur(err) {
  const m = String((err && err.message) || err || "");
  const r = /memoire_refusee:([a-z_]+)/.exec(m);
  if (r) return MESSAGES_REFUS[r[1]] ? r[1] : "vide";
  if (/memoire_non_permise|42501|row-level/i.test(m)) return "non_permise";
  if (/agent_memoire|memoire_\w+\(|does not exist|PGRST20[25]|schema cache/i.test(m)) return "absente";
  return null;
}
// Contrôle avant envoi, comme la base : rend la raison du refus ou null.
export const refusAvantEnvoi = (texte, { client = false } = {}) => raisonRefus(texte, { client });
export const texteSouvenir = propre;

// Les lignes lues (magasin) en deux parties : les habitudes, puis un groupe par client (le plus récent d'abord), chacune de la plus récente
// à la plus ancienne. `filtre` : texte cherché dans le souvenir ou le nom du client, sans accents ni casse.
const plat = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export function grouperMemoire(lignes = [], { filtre = "" } = {}) {
  const f = plat(filtre).trim();
  const garde = (l) => !f || plat(l.texte).includes(f) || plat(l.client_nom).includes(f);
  const recent = (a, b) => String(b.cree_le || "").localeCompare(String(a.cree_le || "")) || String(a.id).localeCompare(String(b.id));
  const toutes = Array.isArray(lignes) ? lignes : [];
  const habitudes = toutes.filter((l) => !l.client_id && garde(l)).sort(recent);
  const parClient = new Map();
  for (const l of toutes.filter((x) => x.client_id && garde(x)).sort(recent)) {
    const g = parClient.get(l.client_id) || { client_id: l.client_id, nom: l.client_nom || "", souvenirs: [] };
    g.souvenirs.push(l);
    parClient.set(l.client_id, g);
  }
  // La place prise se compte sur toutes les lignes (pas seulement celles que la recherche montre).
  for (const g of parClient.values()) g.place = placeMemoire(toutes.filter((l) => l.client_id === g.client_id), { client: true });
  return {
    habitudes,
    placeHabitudes: placeMemoire(toutes.filter((l) => !l.client_id)),
    clients: [...parClient.values()],
    nbHabitudes: toutes.filter((l) => !l.client_id).length,
    nbClients: new Set(toutes.filter((l) => l.client_id).map((l) => l.client_id)).size,
  };
}
// Qui a noté le souvenir, en clair : « l'assistant » (outil retenir) ou « à la main » (écran).
export const SOURCES = { assistant: N_("Retenu par l'assistant"), ecran: N_("Ajouté à la main") };
