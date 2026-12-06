// Changer le jour, l'heure, le lieu ou les personnes d'une réservation depuis sa carte. Rien n'est envoyé au prestataire : Anaïs lui écrit
// elle-même (Jérémy, 14.11.2026), et le dossier n'entre dans l'outil qu'une fois la place confirmée.
import { etat, modifier, modeExcursions } from "../etat.mjs";
import { h, champ, modal, toast } from "../ui.mjs";
import { suivreFacture, appliquerChangements, synchroniserDatesDossier, apercuFacture, texteRaisonEnfant } from "./suivi-facture.mjs";
import { formatMontant } from "../calc.mjs";
import { tr } from "../i18n.mjs";


// Renvoie true si c'est enregistré. La réservation relue ici est la version courante : une synchronisation peut avoir changé la carte affichée.
const courante = (r) => etat.db.reservations.find((x) => x.id === r.id) || r;
const enregistrer = async (r, champs, apres, message) => {
  try {
    await modifier("reservations", r.id, typeof champs === "function" ? champs(courante(r)) : champs);
    if (message) toast(message);
    apres();
    return true;
  } catch (err) {
    toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    return false;
  }
};

// Changer le jour, l'heure, le lieu ou les personnes sans ouvrir tout le formulaire. Sur une réservation déjà demandée au prestataire, on peut
// enregistrer.
export function changerReservation(r, apres) {
  const p = r.personnes || {};
  const date = h("input", { id: "ch-date", type: "date", value: r.date_service || "" });
  const heure = h("input", { id: "ch-heure", type: "time", value: r.heure_pickup || "" });
  const lieu = h("input", { id: "ch-lieu", value: r.lieu_pickup || "", autocomplete: "off", placeholder: tr("Hôtel, chambre, vol") });
  const adultes = h("input", { id: "ch-ad", type: "number", min: "0", step: "1", inputmode: "numeric", value: p.adultes ?? 0 });
  const enfants = h("input", { id: "ch-enf", type: "number", min: "0", step: "1", inputmode: "numeric", value: p.enfants ?? 0 });
  // Un bébé déjà noté se montre ici aussi : il s'imprime, il doit pouvoir se corriger (01.12.2026).
  const bebes = h("input", { id: "ch-beb", type: "number", min: "0", step: "1", inputmode: "numeric", value: p.bebes ?? 0 });
  const nombre = (i) => Math.max(0, Math.floor(Number(i.value) || 0));
  const champs = () => ({ date_service: date.value || null, heure_pickup: heure.value, lieu_pickup: lieu.value.trim(), personnes: { ...p, adultes: nombre(adultes), enfants: nombre(enfants), ...(p.bebes > 0 ? { bebes: nombre(bebes) } : {}) } });
  // Un seul chemin : la facture suit la date et les personnes (total montré, confirmation si elle est partie), puis la réservation.
  // `base` : la réservation telle qu'elle est avant cet enregistrement (la version à jour pour défaire un report).
  async function sauver(message = null, base = r) {
    const valeurs = champs();
    const suivi = await suivreFacture(base, valeurs, { avant: { date_service: base.date_service, personnes: base.personnes }, apres: { date_service: valeurs.date_service, personnes: valeurs.personnes }, montantSuit: true });
    if (!suivi) return false;
    try {
      await appliquerChangements(suivi.changements);
    } catch (err) {
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
      return false;
    }
    const extra = suivi.montantVente !== null ? { montant_vente: suivi.montantVente } : {};
    const fait = await enregistrer(base, { ...valeurs, ...extra }, apres, suivi.ecartRestant && suivi.ecartRestant.length ? `${tr("Réservation modifiée.")} ${tr("La facture garde l'ancienne valeur, à corriger dans la facture :")} ${suivi.ecartRestant.join(" ; ")}` : message ?? tr("Réservation modifiée."));
    if (fait && (valeurs.date_service || null) !== (base.date_service || null)) await synchroniserDatesDossier(base.dossier_id);
    return fait;
  }
  // Le nouveau total de la facture, recalculé à chaque saisie (date, adultes, enfants), comme le promet l'aide de la fenêtre.
  const apercu = h("p", { class: "aide apercu-total", "aria-live": "polite", hidden: true });
  const majApercu = () => {
    const a = apercuFacture(r, champs());
    const placeChange = !!a && a.placeAvant !== a.placeApres;
    apercu.hidden = !a || (a.avant === a.apres && !placeChange && !a.raison);
    if (!a) return;
    const total = a.avant === a.apres ? tr("Total de la facture inchangé : {montant}.", { montant: formatMontant(a.apres, a.devise) }) : tr("Total de la facture : {avant} → {apres}.", { avant: formatMontant(a.avant, a.devise), apres: formatMontant(a.apres, a.devise) });
    // Service payé sur place : le total de la facture ne bouge pas, ce que le client paie au prestataire si (contrôle du 17.11.2026, D9).
    const place = placeChange ? tr("À payer sur place au prestataire : {avant} → {apres}.", { avant: formatMontant(a.placeAvant, a.devise), apres: formatMontant(a.placeApres, a.devise) }) : "";
    apercu.textContent = [place && a.avant === a.apres ? "" : total, place, a.enfantAjoute ? tr("La ligne enfant est ajoutée au tarif enfant du catalogue.") : "", a.raison ? texteRaisonEnfant(a.raison) : ""].filter(Boolean).join(" ");
  };
  for (const i of [date, adultes, enfants]) i.addEventListener("input", majApercu);
  // Prévenir sans bloquer (D15) : une nouvelle date passée, ou après la fin du contrat du partenaire. Le code des avertissements se charge à la première
  // saisie de date (avertissements-saisie.mjs) : la fenêtre s'ouvre sans lui.
  const avert = h("div", { "aria-live": "polite" });
  date.addEventListener("input", () => {
    const saisie = date.value;
    // Si la date a encore changé pendant le chargement, la dernière saisie l'emporte.
    import("./avertissements-saisie.mjs").then((m) => date.value === saisie && m.avertirChangementDate(avert, { reservation: r, date: saisie }));
  });
  // D6 (maquette, branché à l'assemblage) : « Reporter, date à fixer » retire la date et l'heure par le même chemin que « Enregistrer » (la facture suit,
  // confirmation si elle est partie), dit « Défaire » (même chemin, date et heure d'avant), puis propose le message au client (modèles du dossier, rien ne
  // part tout seul). La raison du report n'est pas supposée : « autre » d'office, la météo se choisit dans la fenêtre. Excursions et taxi.
  const reportable = !!r.date_service && modeExcursions();
  let reportEnCours = false;
  async function reporter() {
    if (reportEnCours) return;
    reportEnCours = true;
    const dateOrigine = r.date_service;
    const avant = { date: date.value, heure: heure.value };
    try {
      date.value = "";
      heure.value = "";
      if (!(await sauver(""))) {
        date.value = avant.date;
        heure.value = avant.heure;
        majApercu();
        return;
      }
    } finally {
      reportEnCours = false;
    }
    fermer();
    // La fenêtre du message, refermée si le report est défait (son texte dirait encore « reporté »).
    let fermerMessage = null;
    const remettre = async () => {
      if (typeof fermerMessage === "function") fermerMessage();
      date.value = avant.date;
      heure.value = avant.heure;
      await sauver(tr("Report défait."), courante(r));
    };
    toast(tr("Reporté, date à fixer."), false, { action: tr("Défaire"), faire: remettre });
    import("./messages.mjs").then((m) => m.ouvrirModelesWhatsApp({ dossierId: r.dossier_id, reservationId: r.id, dateOrigine })).then((f) => (fermerMessage = f));
  }
  const fermer = modal(
    tr("Changer la réservation"),
    h(
      "div",
      { class: "modal-corps changer-reservation" },
      h("p", { class: "aide" }, r.libelle),
      h("div", { class: "grille-form compacte" }, champ(tr("Date du service"), date), champ(tr("Heure de pickup"), heure)),
      avert,
      champ(tr("Lieu de pickup"), lieu),
      h("div", { class: "grille-form compacte" }, champ(tr("Adultes"), adultes), champ(tr("Enfants"), enfants), p.bebes > 0 ? champ(tr("Bébés"), bebes) : null),
      h("p", { class: "aide" }, tr("La facture suit la date et les personnes : le nouveau total s'affiche avant l'enregistrement.")),
      apercu,
      h("div", { class: "actions" },
        reportable ? h("button", { class: "secondaire", type: "button", onclick: reporter }, tr("Reporter, date à fixer")) : null,
        h("button", { class: "principal", type: "button", onclick: async () => { if (await sauver()) { fermer(); } } }, tr("Enregistrer"))
      )
    ),
    { protege: false }
  );
}

// Ce que la carte de réservation propose : changer le jour, l'heure ou les personnes.
export function gestesPrestataire(r, { apres }) {
  if (!r.partenaire_id || r.statut === "annule") return { faire: {} };
  return { faire: { changer: () => changerReservation(r, apres) } };
}
