// D19, « Prévenu par l'hôtel » : la logique pure de la note. Fichier à part de envoi-voucher-calc.mjs (qui est dans le code de l'accueil) : seuls la fenêtre
// d'envoi (chargée à la demande) et les listes qui montrent la pastille l'importent. Tests : tests/gestion-listes-demandes-voucher.test.js.
// ---- D19 : « Prévenu par l'hôtel » (client sans numéro) -------------------------------------------------------------------------------------
// La note vit dans `details.prevenu_hotel` de la réservation (champ libre, aucune migration). Elle n'est JAMAIS un envoi : `details.envois.client`
// ne bouge pas, donc l'alerte « voucher à envoyer » reste partout (point du soir, fiche, Assistant, feuille du jour) tant que le voucher n'est pas
// réellement parti ou marqué envoyé. Elle garde ce que l'hôtel a su (date, heure, lieu) : si la réservation change ensuite, la note est périmée.
const nette = (v) => String(v ?? "").trim();
const instantane = (r) => ({ date: nette(r && r.date_service), heure: nette(r && r.heure_pickup), lieu: nette(r && r.lieu_pickup) });
export const detailsAvecPrevenuHotel = (details, { reservation, le, par = null }) => ({ ...(details || {}), prevenu_hotel: { le, par, ...instantane(reservation) } });
export function detailsSansPrevenuHotel(details) {
  const d = { ...(details || {}) };
  delete d.prevenu_hotel;
  return d;
}
// La note d'une réservation, ou null. `modifie` : le voucher a changé depuis son envoi (vouchersDuDossier, envoi.modifie).
//   - « a_confirmer » : l'hôtel a été prévenu, le voucher n'est pas parti : l'alerte reste, avec la pastille « Prévenu par l'hôtel, à confirmer » ;
//   - « perime » : la date, l'heure ou le lieu ont changé depuis : l'hôtel doit être prévenu de nouveau ;
//   - null : pas de note, réservation annulée, ou voucher réellement envoyé (et pas modifié depuis) : rien à signaler.
export function prevenuHotel(reservation, { modifie = false } = {}) {
  const r = reservation || {};
  const note = r.details && r.details.prevenu_hotel;
  if (!note || typeof note !== "object" || typeof note.le !== "string" || r.statut === "annule") return null;
  const envoye = !!(r.details.envois && r.details.envois.client);
  if (envoye && !modifie) return null;
  const maintenant = instantane(r);
  const meme = maintenant.date === nette(note.date) && maintenant.heure === nette(note.heure) && maintenant.lieu === nette(note.lieu);
  return { etat: meme ? "a_confirmer" : "perime", le: note.le, par: note.par || null };
}
