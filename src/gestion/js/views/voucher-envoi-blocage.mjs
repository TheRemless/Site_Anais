// Fenêtre d'envoi du voucher, D19 et D20 : ce qui s'ajoute quand le lieu de pickup manque (le voucher ne part pas) et quand le client n'a pas de numéro
// (« Prévenu par l'hôtel »). Chargé à la demande par views/voucher-envoi.mjs, qui est dans le code de l'accueil : ni l'un ni l'autre n'est utile à l'ouverture.
// La règle elle-même est dans operations-calc.mjs (controlesVoucher : le code « sans_lieu » ; lieuRenseigne ; voucherBloque) : une seule lecture pour
// tous les chemins. Ce fichier ne dessine que la fenêtre. Écritures : le lieu (colonne lieu_pickup) et la note details.prevenu_hotel, chacune avec le verrou
// de version de la réservation (jamais d'écrasement d'un changement fait ailleurs), annulables.
import { etat, modifier, peut, reglages, partenaireDe } from "../etat.mjs";
import { h, toast, champ } from "../ui.mjs";
import { tr, langueActive } from "../i18n.mjs";
import { aujourdhui, formatDate } from "../calc.mjs";
import { lieuParDefaut, voucherBloque, controlesVoucher, lieuRenseigne } from "../operations-calc.mjs";
import { chiffres } from "../partenaires-calc.mjs";
import { estBookingConfirmation } from "../taxi-calc.mjs";
import { etatConsigne } from "./voucher.mjs";
import { textesSeulementEn } from "../textes-voucher.mjs";
import { nomDansPhrase } from "../voucher-langue-calc.mjs";
import { contexteOrg } from "../contexte-org.mjs";
import { prevenuHotel, detailsAvecPrevenuHotel, detailsSansPrevenuHotel } from "../prevenu-hotel-calc.mjs";

const courante = (r) => (etat.db.reservations || []).find((y) => y.id === r.id) || r;
// Une réservation modifiée par quelqu'un d'autre depuis la lecture : l'écriture est refusée, la personne le sait et recommence sur la version à jour.
const messageEcriture = (err) => (err && err.conflit ? tr("Quelqu'un a modifié cette réservation pendant ce temps : fermez cette fenêtre et rouvrez-la.") : (err && err.message) || tr("Enregistrement impossible."));

// La phrase qui dit pourquoi le voucher ne part pas, aussi pour les autres chemins (cartes de l'Assistant, point du soir).
export const phraseBlocage = (booking) => (booking ? tr("La confirmation de réservation ne part pas sans lieu de prise en charge.") : tr("Le voucher ne part pas sans lieu de pickup."));

// La pastille des listes « à envoyer » : « Prévenu par l'hôtel, à confirmer » tant que le voucher n'est pas parti. null s'il n'y a rien à dire.
export function pastillePrevenu(reservation, options = {}) {
  const note = prevenuHotel(reservation, options);
  if (!note) return null;
  return h("span", { class: "tag prevenu-hotel" }, note.etat === "perime" ? tr("Prévenu par l'hôtel avant un changement, à refaire") : tr("Prévenu par l'hôtel, à confirmer"));
}

// Le bloc « le lieu manque » : la phrase, le champ du lieu et « Enregistrer le lieu ». `surEnregistre()` : la fenêtre relit le voucher et le fabrique.
export function afficherBlocage({ noeud, x, client, booking, surEnregistre }) {
  const r = x.reservation;
  noeud.hidden = false;
  const contenu = [h("p", null, h("strong", null, phraseBlocage(booking)))];
  if (!peut("dossiers.ecrire")) {
    contenu.push(h("p", null, tr("Votre rôle ne permet pas de modifier la réservation : demandez à une personne qui le peut de renseigner le lieu.")));
    return noeud.replaceChildren(...contenu);
  }
  const libelle = booking ? tr("Lieu de prise en charge") : tr("Lieu de pickup");
  const saisie = h("input", { type: "text", id: "voucher-lieu", lang: "en", maxlength: 200, autocomplete: "off", placeholder: booking ? tr("Où le chauffeur prend le client") : tr("Hôtel ou point de rendez-vous") });
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  // Le lieu d'un autre service du dossier : proposé, jamais posé tout seul (un transfert retour n'a pas le lieu de l'aller).
  const autres = (etat.db.reservations || []).filter((y) => y.dossier_id === r.dossier_id && y.id !== r.id && y.statut !== "annule");
  const propose = lieuParDefaut(autres, client, r.entite_id);
  const enregistrer = h("button", { class: "principal", type: "button" }, tr("Enregistrer le lieu"));
  enregistrer.addEventListener("click", async () => {
    erreur.textContent = "";
    const lieu = saisie.value.replace(/\s+/g, " ").trim();
    if (!lieuRenseigne(lieu)) return void (erreur.textContent = tr("Écrivez le lieu : des espaces ou un tiret ne suffisent pas."), saisie.focus());
    enregistrer.disabled = true;
    try {
      const maintenant = courante(r);
      await modifier("reservations", r.id, { lieu_pickup: lieu }, { verrou: true, version: maintenant.updated_at });
    } catch (err) {
      enregistrer.disabled = false;
      return void (erreur.textContent = messageEcriture(err));
    }
    toast(tr("Lieu enregistré."));
    // Les cartes de l'Assistant qui montrent ce voucher se refont (voucher-envoi.mjs envoie le même événement au changement de langue).
    window.dispatchEvent(new CustomEvent("gestion:voucher-langue", { detail: { dossier_id: r.dossier_id, reservation_id: r.id } }));
    await surEnregistre();
  });
  saisie.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), enregistrer.click()));
  const gestes = [enregistrer];
  if (lieuRenseigne(propose)) gestes.push(h("button", { class: "secondaire", type: "button", onclick: () => ((saisie.value = propose), saisie.focus()) }, tr("Même lieu que l'autre service : {lieu}", { lieu: propose })));
  contenu.push(h("p", null, tr("Saisissez-le en anglais, tel que le client le lira sur le document.")), champ(libelle, saisie), erreur, h("div", { class: "envoi-blocage-gestes" }, ...gestes));
  noeud.replaceChildren(...contenu);
}

// Le bloc « client sans numéro » : copier le message pour l'hôtel, puis noter que l'hôtel a prévenu le client. La note n'est jamais un envoi : l'alerte reste.
export function afficherPrevenu({ noeud, x, modifie = false, surEcrit }) {
  const r = x.reservation;
  noeud.hidden = false;
  const ecrire = async (details, dit) => {
    try {
      const maintenant = courante(r);
      await modifier("reservations", r.id, { details: details(maintenant) }, { verrou: true, version: maintenant.updated_at });
    } catch (err) {
      return void toast(messageEcriture(err), true);
    }
    toast(dit);
    surEcrit();
    afficherPrevenu({ noeud, x: { ...x, reservation: courante(r) }, modifie, surEcrit });
  };
  const note = prevenuHotel(courante(r), { modifie });
  const contenu = [h("p", null, tr("Ce client n'a pas de numéro WhatsApp. Copiez le message pour l'hôtel, puis notez que l'hôtel l'a prévenu. Le voucher reste à envoyer dans les listes tant qu'il n'est pas parti."))];
  const gestes = [];
  if (note && note.etat === "a_confirmer") {
    contenu.push(h("p", null, h("span", { class: "tag prevenu-hotel" }, tr("Prévenu par l'hôtel, à confirmer")), " ", tr("Noté le {date}. Le voucher n'est pas encore parti.", { date: formatDate(note.le) })));
    if (peut("dossiers.ecrire")) gestes.push(h("button", { class: "secondaire", type: "button", onclick: () => ecrire((m) => detailsSansPrevenuHotel(m.details), tr("Note retirée.")) }, tr("Retirer la note")));
  } else {
    if (note) contenu.push(h("p", { role: "status" }, tr("L'hôtel a été prévenu le {date}, avant un changement de date, d'heure ou de lieu : il faut le prévenir de nouveau.", { date: formatDate(note.le) })));
    if (peut("dossiers.ecrire")) gestes.push(h("button", { class: note ? "principal" : "secondaire", type: "button", onclick: () => ecrire((m) => detailsAvecPrevenuHotel(m.details, { reservation: m, le: aujourdhui(), par: (etat.session && etat.session.id) || null }), tr("Noté : l'hôtel a prévenu le client. Le voucher reste à envoyer.")) }, tr("Prévenu par l'hôtel")));
  }
  noeud.replaceChildren(...contenu, ...(gestes.length ? [h("div", { class: "envoi-prevenu-gestes" }, ...gestes)] : []));
}

// ---- Ce que fait la fenêtre d'envoi (voucher-envoi.mjs), avec son contexte ---------------------------------------------------------------------------
// Appelée avant de fabriquer l'image, à l'ouverture et après chaque changement de la réservation. Rend true quand elle a pris la fenêtre (le lieu manque :
// le bouton d'envoi reste là, éteint, avec la phrase du blocage ; ni image, ni message, ni partage, ni PDF, ni « marquer envoyé »), false pour fabriquer l'image.
export function piloter(c) {
  const codes = controlesVoucher(c.x.reservation, c.client, c.x.type || "");
  c.liste.replaceChildren(...codes.map((k) => h("li", null, tr(c.AVERTISSEMENTS[k]))));
  c.liste.hidden = !codes.length;
  const bloque = voucherBloque(c.x.reservation, c.client, c.x.type || "");
  c.zone.noeud.hidden = bloque;
  c.extra.replaceChildren();
  if (!bloque) {
    // Premier passage : le message se copie dès l'ouverture, l'image s'enregistre dès qu'elle est prête.
    if (!c.actions.childNodes.length) c.actions.replaceChildren(...c.secours());
    return false;
  }
  c.actions.replaceChildren(h("button", { class: "principal", type: "button", disabled: true, "aria-describedby": "voucher-blocage" }, estBookingConfirmation(c.x.reservation, c.x.type, reglages()) ? tr("Envoyer la confirmation de réservation") : tr("Envoyer le voucher")));
  c.apercu.replaceChildren(h("p", { class: "aide" }, tr("L'image du voucher s'affichera une fois le lieu renseigné.")));
  const noeud = h("div", { class: "envoi-blocage", id: "voucher-blocage", role: "alert" });
  c.extra.append(noeud);
  afficherBlocage({ noeud, x: c.x, client: c.client, booking: estBookingConfirmation(c.x.reservation, c.x.type, reglages()), surEnregistre: () => { c.redessiner(); c.relancer(); } });
  return true;
}
// Client sans numéro WhatsApp valide : « Prévenu par l'hôtel », à côté de « Copier le message » et de « Marquer envoyé au client ».
export function prevenirFenetre(c) {
  if (chiffres(c.client.telephone) || !peut("dossiers.ecrire") || c.ferme() || voucherBloque(c.x.reservation, c.client, c.x.type || "")) return;
  const noeud = h("div", { class: "envoi-prevenu" });
  c.extra.replaceChildren(noeud);
  afficherPrevenu({ noeud, x: c.x, modifie: !!(c.x.envoi && c.x.envoi.modifie), surEcrit: c.redessiner });
}
// Plusieurs vouchers du dossier partent d'un trait : la phrase qui dit lesquels n'ont pas de lieu, ou "" quand tous peuvent partir.
export function freresBloques(freres, client) {
  const sansLieu = freres.filter((y) => voucherBloque(y.reservation, client, y.type || ""));
  return sansLieu.length ? tr("Les vouchers du dossier ne partent pas ensemble : il manque le lieu de pickup de « {liste} ». Ouvrez chacun pour le renseigner.", { liste: sansLieu.map((y) => y.reservation.libelle).join(" ; ") }) : "";
}

// Envoi direct dans WhatsApp (voucher-whatsapp.mjs) : vrai, et la phrase dite, quand le voucher n'a pas de lieu de pickup. Le client est celui de la fiche du dossier.
export function refuseSansLieu(x) {
  const dossier = (etat.db.dossiers || []).find((d) => d.id === x.reservation.dossier_id) || {};
  const fiche = (etat.db.clients || []).find((cl) => cl.id === dossier.client_id) || {};
  if (!voucherBloque(x.reservation, fiche, x.type || "")) return false;
  toast(phraseBlocage(estBookingConfirmation(x.reservation, x.type, etat.db.reglages)), true);
  return true;
}
// Carte de l'Assistant (agent-cartes-voucher.mjs) : le service sans lieu n'a ni image, ni téléchargement, ni copie, ni envoi dans la conversation ; il garde ses
// avertissements, la phrase du blocage et « Renseigner le lieu », qui ouvre la fenêtre d'envoi où le lieu se saisit.
export function carteBloquee(carte, v, { envoyer, AVERTISSEMENTS, relireLigne, refaire }) {
  // Le lieu s'enregistre dans la fenêtre d'envoi, qui envoie le même événement que le changement de langue : la carte se refait quand c'est son service.
  const surLieu = (ev) => {
    if (!carte.isConnected) return window.removeEventListener("gestion:voucher-langue", surLieu);
    if (ev.detail && ev.detail.reservation_id === v.r.id) relireLigne(v).then((neuf) => neuf && !neuf.bloque && carte.replaceWith(refaire(neuf)));
  };
  window.addEventListener("gestion:voucher-langue", surLieu);
  carte.append(
    ...[
      v.manque.length ? h("ul", { class: "bandeau-info avertissements-voucher", role: "status" }, v.manque.map((k) => h("li", null, tr(AVERTISSEMENTS[k])))) : null,
      h("p", { class: "erreur-form", role: "alert" }, phraseBlocage(v.booking)),
      h("div", { class: "actions gauche" }, h("button", { class: "principal", type: "button", onclick: () => envoyer(v) }, tr("Renseigner le lieu"))),
    ].filter(Boolean)
  );
}
// D19, listes : la pastille « Prévenu par l'hôtel » à poser à côté d'un voucher pas encore parti (le texte vide quand il n'y a rien à dire). Les listes
// ne chargent ce module qu'après avoir vu une note sur la réservation.
export const pastilleDeListe = (r, modifie) => pastillePrevenu(r, { modifie }) || "";

// Ce que le voucher dans cette langue imprime tel que le catalogue l'écrit (jamais traduit tout seul) : dit avant l'envoi.
export function replisLangue(x, langue) {
  const out = [];
  const p = x.prestation || null;
  const catalogue = contexteOrg().langue;
  // Le nom de la langue au milieu d'une phrase : en minuscules en français (« en anglais »), tel quel en anglais (« in English »).
  const dite = (code) => nomDansPhrase(code, langueActive());
  const sansLibelle = langue === "en" ? !p || !p.libelle_en : !p || !(p.details || {})[`libelle_${langue}`];
  if (p && catalogue !== langue && sansLibelle) out.push(tr("La prestation « {nom} » n'a pas de libellé en {langue} : le voucher l'imprime dans la langue du catalogue.", { nom: p.libelle, langue: dite(langue) }));
  if (langue !== "en" && p && catalogue !== langue && p.details && (p.details.parc || p.details.horaires || p.details.duree || p.details.bateau)) out.push(tr("Frais de parc, horaires, durée et bateau viennent du catalogue, écrit en {langue} : ils s'impriment tels quels.", { langue: dite(catalogue) }));
  const fiche = partenaireDe(x.reservation.partenaire_id);
  // Un texte personnalisé en anglais n'a pas de français : le voucher français imprime le texte livré, l'agence le choisit dans Réglages > Vouchers.
  if (langue !== "en") {
    const seuls = textesSeulementEn(reglages(), langue, estBookingConfirmation(x.reservation, x.type, reglages()));
    if (seuls.length) out.push(tr("Ces textes personnalisés en anglais n'existent pas en français : {liste}. Le voucher français imprime le texte livré. À saisir en français ou à reprendre tels quels dans Réglages > Vouchers.", { liste: seuls.map((s) => `« ${s.texte.length > 40 ? `${s.texte.slice(0, 40)}…` : s.texte} »`).join(", ") }));
  }
  // La consigne de check-in réellement imprimée (passeport ou ordinaire, selon le trajet) : un délai est un fait de la compagnie, jamais une valeur par défaut.
  if (x.type === "billet" && langue !== "en") {
    const consigne = etatConsigne(x, langue);
    if (consigne === "absente") out.push(tr("Aucune consigne de check-in sur la fiche de la compagnie : le voucher n'en imprime pas. À saisir dans sa fiche."));
    else if (consigne === "autre") out.push(tr("La consigne de check-in de {nom} n'est écrite qu'en anglais : le voucher l'imprime telle quelle, à compléter dans sa fiche.", { nom: (fiche || {}).nom || "" }));
  }
  return out;
}

