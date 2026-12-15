// Le message au client qui accompagne la Booking confirmation (Taxi) ou le voucher (Secret) : les deux modèles de Jérémy du 22.11.2026,
// rangés dans les messages de l'entreprise (defauts.mjs, usage « voucher »), modifiables dans l'écran Messages. Logique pure : les variables
// propres à ce message, d'après la réservation et le dossier seulement, jamais un fait absent.
//   {paiement} (Taxi) : la phrase de Jérémy sur le paiement au chauffeur ; « The remaining … THB will be collected in cash directly by the
//     driver. » après un acompte ; « Your transfer is already paid. » quand le dossier est payé ;
//   {pickup} (Secret) : la ligne de pickup, seulement si la réservation elle-même porte une heure ou un lieu de pickup et que le voucher
//     l'imprime (pickupInclus de views/voucher.mjs) : jamais l'hôtel de la fiche client, jamais pour une location ni pour un billet sans
//     pickup inclus ; sinon la ligne disparaît ;
//     Ramassage partagé (joint tour, minivan partagé, billet) : « around 08:00 » et la phrase PHRASE_RAMASSAGE (29.11.2026) ;
//   {jour} (Secret) : « trip » pour un billet ou un bateau de transport, « transfer » pour un transfert, « activity » sinon ;
//   {ENTREPRISE} : le nom de l'entreprise en capitales (« VIP TAXI LANTA », comme dans le modèle de Jérémy).
// Un voucher porte une réservation (vouchersDuDossier, views/voucher.mjs) : une seule ligne de pickup.
// Utilisé par l'envoi direct du voucher dans la conversation (PR 304), le lien wa.me et les cartes « Voucher » de l'Assistant, par
// messageClientVoucher (views/voucher-envoi.mjs). Le point du soir garde son modèle « rappel ». Tests : tests/gestion-assistant-court-modeles.test.js.

// La phrase sur le paiement au chauffeur se règle (clé « m_paiement » de Réglages > Vouchers, textes-voucher.mjs, lot L7) : celle-ci est le
// défaut neutre, sans moyen de paiement propre à une agence.
import { nombreTexte } from "./calc.mjs";
import { heureBooking, nombreLangue } from "./voucher-formats.mjs";

export const PAIEMENT_CHAUFFEUR = "Payment will be collected in cash directly by the driver.";
export const DEJA_PAYE = "Your transfer is already paid.";
export const TYPES_TRAJET = ["billet", "bateau"];

const propre = (v) => String(v || "").replace(/\s+/g, " ").trim();
const montant = (n) => nombreTexte(n, "en");

// Le voucher imprime-t-il un pickup ? Comme views/voucher.mjs (pickupInclus) : une heure ou un lieu saisis sur la réservation ; pour un
// billet, seulement avec un lieu de pickup (14.12.2026) ; pour un bateau, avec un trajet du catalogue ou un lieu. Une location n'en a jamais.
export function pickupDuVoucher(reservation, { type = "", trajet = false } = {}) {
  const r = reservation || {};
  if (type === "location") return null;
  const heure = propre(r.heure_pickup);
  const lieu = propre(r.lieu_pickup);
  if (!heure && !lieu) return null;
  if (!lieu && (type === "billet" || (TYPES_TRAJET.includes(type) && !trajet))) return null;
  return { heure, lieu };
}
// `partage` : ramassage partagé (ramassagePartage, operations-calc.mjs) : l'heure devient « around » et le client sait que le chauffeur
// prend d'autres clients en route (Jérémy, 29.11.2026). Sans heure, rien à nuancer.
export const PHRASE_RAMASSAGE = "The driver picks up other guests along the way and may come a little earlier or later, so please be ready a few minutes before.";
// « around » seulement devant une heure saisie au format HH:MM (relecture de la PR 383, R383-12) : des espaces, « around 07:15 », une plage
// ou « TBC » restent tels quels, sans phrase sur le chauffeur. Sert au voucher (views/voucher.mjs) et au message.
const RE_HEURE = /^\s*\d{1,2}:\d{2}(?::\d{2})?\s*$/;
export const heureNette = (heure) => RE_HEURE.test(String(heure ?? ""));
export const heureAutour = (heure, partage, mot = "around") => (partage && heureNette(heure) ? `${mot || "around"} ${String(heure).trim()}` : heure);
// `mot` et `phrase` : le mot et la phrase réglables dans Réglages > Vouchers (clés « environ » et « phrase_ramassage »), le mot le même que sur
// le voucher (relecture de la PR 383, R383-07 et R383-08). La phrase de Jérémy par défaut.
export function lignePickup(p, { partage = false, mot = "around", phrase = PHRASE_RAMASSAGE } = {}) {
  if (!p) return "";
  const approx = partage && heureNette(p.heure);
  const ou = [p.heure ? `${approx ? `${mot || "around"} ${p.heure}` : `at ${p.heure}`}` : "", p.lieu ? `at ${p.lieu}` : ""].filter(Boolean).join(" ");
  return ou ? `Your pickup will be ${ou}.${approx && phrase ? ` ${phrase}` : ""}` : "";
}

// `paiement` : statutPaiementVoucher (« paye », « acompte », « sur_place », « en_attente ») ; `solde` : ce qui reste dû sur le dossier ;
// `devise` : celle du dossier (THB par défaut).
// `chauffeur` : la phrase réglée de l'entreprise (clé « m_paiement »). Sans devise connue, le montant s'écrit seul.
export function phrasePaiement({ paiement = "", solde = null, devise = "", chauffeur = PAIEMENT_CHAUFFEUR } = {}) {
  if (paiement === "paye") return DEJA_PAYE;
  if (paiement === "acompte" && Number(solde) > 0) return `The remaining ${[montant(Number(solde)), devise].filter(Boolean).join(" ")} will be collected in cash directly by the driver.`;
  return chauffeur || PAIEMENT_CHAUFFEUR;
}

// Le même message dans une autre langue (V3, 02.12.2026) : les phrases viennent de la table de textes de cette langue (`t`, textesVoucher), jamais
// de l'anglais ci-dessus. `t` donne aussi le mot et la phrase du ramassage partagé et la phrase du paiement au chauffeur.
const JOUR_MESSAGE = { billet: "msg_jour_billet", bateau: "msg_jour_bateau", transfert: "msg_jour_transfert" };
const remplirModele = (modele, vars) => String(modele).replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined || vars[k] === null ? "" : String(vars[k])));
export function variablesVoucherLangue({ reservation = null, type = "", trajet = false, partage = false, paiement = "", solde = null, devise = "", entreprise = "", langue = "fr", t }) {
  const p = pickupDuVoucher(reservation, { type, trajet });
  const approx = !!p && partage && heureNette(p.heure);
  // L'heure s'écrit comme sur la Booking confirmation de cette langue (« 8 h », « 14 h 30 »), le lieu tel qu'il est saisi.
  const heure = p && p.heure ? heureBooking(p.heure, langue) : "";
  const quand = !heure ? "" : approx ? `${t("environ")} ${heure}` : remplirModele(t("msg_a_heure"), { heure });
  const phrases = p ? [quand ? remplirModele(t("msg_pickup_heure"), { heure: quand }) : "", p.lieu ? remplirModele(t("msg_pickup_lieu"), { lieu: p.lieu }) : ""].filter(Boolean) : [];
  const reste = Number(solde) > 0 ? remplirModele(t("msg_reste"), { montant: [nombreLangue(Number(solde), langue), devise].filter(Boolean).join(" ") }) : "";
  return {
    paiement: paiement === "paye" ? t("msg_deja_paye") : paiement === "acompte" && reste ? reste : t("m_paiement"),
    // L'heure, puis le lieu, puis ce que le ramassage partagé change.
    pickup: phrases.length ? `${phrases.join(" ")}${approx && quand && t("phrase_ramassage") ? ` ${t("phrase_ramassage")}` : ""}` : "",
    jour: t(JOUR_MESSAGE[type] || "msg_jour_activite"),
    ENTREPRISE: propre(entreprise).toUpperCase(),
  };
}

export function variablesVoucher({ reservation = null, type = "", trajet = false, partage = false, mot = "around", phrase = PHRASE_RAMASSAGE, paiement = "", solde = null, devise = "", entreprise = "", chauffeur = PAIEMENT_CHAUFFEUR, langue = "en", t = null } = {}) {
  if (langue !== "en" && t) return variablesVoucherLangue({ reservation, type, trajet, partage, paiement, solde, devise, entreprise, langue, t });
  return {
    paiement: phrasePaiement({ paiement, solde, devise, chauffeur }),
    pickup: lignePickup(pickupDuVoucher(reservation, { type, trajet }), { partage, mot, phrase }),
    jour: TYPES_TRAJET.includes(type) ? "trip" : type === "transfert" ? "transfer" : "activity",
    ENTREPRISE: propre(entreprise).toUpperCase(),
  };
}

// Après remplissage : une variable vide ne laisse ni ligne vide en trop ni paragraphe vide (« {pickup} » sans pickup).
export const sansLignesVides = (t) =>
  String(t || "")
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
