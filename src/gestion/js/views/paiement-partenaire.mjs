// Payer un partenaire (01.12.2026, migration 236) : la fenêtre d'enregistrement d'un paiement et la section « À payer aux partenaires » du
// dossier. La même fenêtre sert dans « Dû aux partenaires » (un ou plusieurs services d'un même partenaire).
// Réservé au droit « partenaires.nets » ; écrire demande aussi « dossiers.ecrire », comme tous les nets. Rien en Taxi (le client paie le chauffeur).
import { etat, payerNets, annulerPaiementNets, trancherSortiesNets, relireNets, nomClient, naviguer } from "../etat.mjs";
import { contexteEntreprise, contexteDeLaLigne } from "../contexte-entreprise.mjs";
import { accesDeLaPersonne } from "../comptabilite-personne.mjs";
import { h, champ, modal, confirmer, toast, erreurChamp } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { uid } from "../defauts.mjs";
import { aPayerDuDossier, ligneAPayer, compteDansDu, erreurPaiement, totalAPayer, refusPerime, reponsePerdue, conflitPassager, vuPourAnnuler, sortisParNet, attentesParNet, netAvecBanque, payable, dejaNote, reponseSortie, reponseSortieFaite, reponsesSortie, MOYEN_SORTIE_BANQUE, NOTE_PAIEMENT_MAX, dernierMoyen } from "../paiements-partenaire-calc.mjs";
import { messageRefus } from "../refus-paiement.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { entreeMontant, montrerCompris, refuserMontant, refusMontant } from "./champ-montant.mjs";
import { lireMontant } from "../montant-calc.mjs";
import { blocBanque } from "./banque-partenaire.mjs";

export const TITRE_A_PAYER = N_("À payer aux partenaires");
// `cx` : l'entreprise (l'active par défaut). Noms, montants, moyens et droits viennent de l'entreprise de chaque ligne (contexteDeLaLigne).
export const voitAPayer = (cx = contexteEntreprise()) => cx.peut("partenaires.nets") && !cx.modeTaxi();
export const peutPayer = (cx = contexteEntreprise()) => voitAPayer(cx) && cx.peut("dossiers.ecrire");

// Sorties en banque des nets de l'entreprise (migration 217, RB-02), relues à chaque affichage du dû ou d'un dossier. Tant que la réponse
// n'est pas là, ou sans module Banque, l'écran montre le net noté payé seul. `apres` : redessiner quand les sorties ont changé.
// Plusieurs demandeurs dans le même rendu (une ligne de relevé par service) partagent un seul appel : chacun est prévenu si les sorties
// ont changé. Une mémoire par entreprise : la Comptabilité en montre plusieurs à la fois.
const RIEN = { carte: new Map(), attentes: null, cle: "" };
const sortis = new Map();
const lectures = new Map();
export function chargerSortisBanque(apres = () => {}, cx = contexteEntreprise()) {
  const entite = cx.id;
  if (!entite || !voitAPayer(cx) || typeof etat.store.banqueNetsSortis !== "function") return;
  if (!lectures.has(entite)) {
    const attente = typeof etat.store.netsSortiesEnAttente === "function" ? etat.store.netsSortiesEnAttente(entite) : Promise.resolve(null);
    const promesse = Promise.all([etat.store.banqueNetsSortis(entite), attente]).then(([lignes, enAttente]) => {
      const carte = sortisParNet(lignes);
      const attentes = enAttente ? attentesParNet(enAttente) : null;
      const cle = JSON.stringify([[...carte].sort(), attentes ? [...attentes].sort() : null]);
      if (cle === (sortis.get(entite) || RIEN).cle) return { lu: true, change: false };
      sortis.set(entite, { carte, attentes, cle });
      return relirePerimes(entite).then(() => ({ lu: true, change: true }));
      // Lecture ratée : l'écran garde ce qu'il avait et « Payer » ne s'ouvre pas (R465-D02).
    }, () => ({ lu: false, change: false }));
    lectures.set(entite, promesse);
    promesse.then(() => lectures.get(entite) === promesse && lectures.delete(entite));
  }
  const promesse = lectures.get(entite);
  promesse.then(({ change }) => { if (change) apres(); });
  return promesse;
}
// La Banque écrit le net payé en base (migration 255). Une ligne lue avant ce changement proposait « Payer » pour un service que la banque
// venait de payer (R465-02) : ces nets se relisent avant tout affichage. Une fois par état de la Banque, pour ne pas tourner en rond.
const relusPour = new Map();
async function relirePerimes(entite) {
  const { carte, cle } = sortis.get(entite);
  if (relusPour.get(entite) === cle) return;
  relusPour.set(entite, cle);
  const cx = contexteEntreprise(entite);
  const net = (r) => cx.netReservation(r) || {};
  const ids = (cx.db.reservations || []).filter((r) => r.partenaire_id && (carte.has(net(r).id) || (net(r).paye_liens || []).length) && ligneAPayer(r, netAvecSortie(r)).relire).map((r) => r.id);
  if (ids.length) await relireNets(ids);
}
// Avant d'ouvrir la fenêtre « Payer », le service est relu : un collègue ou la Banque a pu le payer depuis l'affichage, et la personne ferait le
// virement avant que la base ne refuse de l'enregistrer. Un onglet resté ouvert est couvert aussi (R465-C07). Si la lecture échoue, la fenêtre ne
// s'ouvre pas : sans réseau rien ne s'enregistrerait, et l'argent partirait peut-être deux fois.
// Un second appui pendant la relecture ne fait rien : sur un réseau lent il ouvrirait deux fenêtres.
// `options.ouverte` : appelé juste avant que la fenêtre du paiement s'ouvre, ou quand les services ont changé (la liste d'où l'on vient est périmée) ;
// jamais quand la relecture échoue ou qu'elle est déjà en cours : la sélection de la personne est gardée.
// Rend vrai quand la fenêtre du paiement s'est ouverte.
let ouverture = false;
export async function payerApresRelecture(lignes, options = {}) {
  if (ouverture) return false;
  ouverture = true;
  try {
    return await relirePuisPayer(lignes, options);
  } finally {
    ouverture = false;
  }
}
async function relirePuisPayer(lignes, options) {
  const avant = JSON.stringify(lignes.map((l) => [l.reservation.id, l.paye, l.prevu, l.reste]));
  // Une lecture des sorties déjà en route date d'avant l'appui : on la laisse finir, puis on relit.
  const sorties = async () => {
    const cx = contexteDeLaLigne(lignes[0].reservation);
    if (lectures.has(cx.id)) await lectures.get(cx.id);
    const r = await chargerSortisBanque(() => {}, cx);
    return r ? r.lu : true;
  };
  const ids = lignes.map((l) => l.reservation.id);
  const [netsLus, sortiesLues, etatLu] = await Promise.all([relireNets(ids), sorties(), import("./etat-reservations.mjs").then((m) => m.relireEtatReservations(ids), () => false)]);
  if (!netsLus || !sortiesLues || !etatLu) return void toast(tr("Impossible de vérifier si ce service est déjà payé. Attendez le retour du réseau avant de payer."), true);
  // Les services tels que la base les a maintenant : un service annulé, passé « sur place » ou dont le dossier est annulé ne se paie plus.
  const cx = contexteDeLaLigne(lignes[0].reservation);
  const courante = (r) => cx.db.reservations.find((x) => x.id === r.id) || r;
  const ecartees = cx.dossiersAnnules();
  const neuves = lignes.map((l) => ((r) => ligneAPayer(r, netAvecSortie(r), { horsDu: l.horsDu }))(courante(l.reservation)));
  const nePaieraPlus = neuves.some((l) => !compteDansDu(l.reservation, ecartees));
  if (nePaieraPlus || JSON.stringify(neuves.map((l) => [l.reservation.id, l.paye, l.prevu, l.reste])) !== avant || !neuves.every(payable)) {
    toast(nePaieraPlus ? tr("Ce service vient d'être annulé ou passé sur place : il ne se paie plus. Vérifiez avant de payer.") : tr("Ce service vient de changer : un paiement y a été noté, ici ou par la Banque. Vérifiez avant de payer."), true);
    if (options.ouverte) options.ouverte();
    (options.apres || (() => {}))();
    return false;
  }
  if (options.ouverte) options.ouverte();
  ouvrirPaiementPartenaire(neuves, options);
  return true;
}
// Le net d'un service, complété de ce que la banque a déjà sorti pour lui.
export const netAvecSortie = (r) => {
  const s = sortis.get(r.entite_id);
  return netAvecBanque(contexteDeLaLigne(r).netReservation(r), s ? s.carte : null, s ? s.attentes : null);
};

const dossierDe = (r) => contexteDeLaLigne(r).dossierDe(r.dossier_id);
export const clientDuService = (r) => {
  const d = dossierDe(r);
  const c = d ? contexteDeLaLigne(r).clientDe(d.client_id) : null;
  return c ? nomClient(c) : "";
};
export const refDuService = (r) => (dossierDe(r) || {}).ref || "";
// Le nom d'un moyen de paiement des réglages (un moyen archivé garde son nom), ou le code tel quel.
export const nomMoyenPaiement = (id, cx = contexteEntreprise()) => {
  if (!id) return "";
  // Le versement que la Banque note à la validation d'une sortie ou à la réponse (migration 255) : un code réservé, hors de la liste des
  // moyens de l'agence, qui peut avoir nommé l'un des siens « Banque » (R462-06).
  if (id === MOYEN_SORTIE_BANQUE) return tr("Banque");
  const m = ((cx.reglages().listes || {}).moyens || []).find((x) => x.id === id);
  return m ? tr(m.label) : id;
};
// « Payé le 30.11.2026 · Virement · REF-0001 » : ce qu'on sait d'un paiement fait.
export const textePaiement = (l) => [l.paye_le ? tr("Payé le {date}", { date: formatDate(l.paye_le) }) : tr("Payé, sans date"), nomMoyenPaiement(l.moyen, contexteDeLaLigne(l.reservation)), l.note].filter(Boolean).join(" · ");

export { messageRefus };

const ERREURS = {
  rien: () => tr("Rien à payer : tout est déjà réglé ou sans net."),
  sortie: () => tr("Une sortie en banque attend d'être notée sur ce service : notez-la d'abord."),
  vide: () => tr("Indiquez le montant payé."),
  nul: () => tr("Le montant doit être plus grand que zéro."),
  trop: () => tr("Le montant dépasse ce qui reste à payer. Corrigez d'abord le net prévu du service."),
  max: () => tr("50 versements au plus pour un service"),
  date: () => tr("Indiquez la date du paiement."),
  futur: () => tr("La date du paiement ne peut pas être dans le futur."),
  long: () => tr("Référence trop longue ({max} caractères au plus).", { max: NOTE_PAIEMENT_MAX }),
};

// La fenêtre « Payer {partenaire} ». `lignes` : celles de ligneAPayer avec un reste, toutes du même partenaire.
// Un service : le montant se corrige (versement partiel). Plusieurs : chacun est soldé, le total est celui du virement.
// `sortieDejaNotee` : la personne vient de répondre que ce qui est noté fait partie de la sortie en banque, et rien ne manque au noté.
export function ouvrirPaiementPartenaire(lignes, { apres = () => {}, sortieDejaNotee = false } = {}) {
  // Un service dont une sortie en banque attend d'être notée ou départagée ne se paie pas ici (R404-19) : il est écarté d'un paiement groupé.
  const dues = (lignes || []).map((l) => (sortieDejaNotee ? dejaNote(l) : l)).filter(payable);
  if (!dues.length) return toast((lignes || []).some((l) => l.aNoter > 0 || l.question) ? ERREURS.sortie() : ERREURS.rien());
  const seul = dues.length === 1;
  const { prix, reglages, nomPartenaire, db, netReservation } = contexteDeLaLigne(dues[0].reservation);
  // Le jour dans le fuseau de l'organisation, pas celui de l'appareil (relecture R404-07) : depuis l'Europe en soirée, la date d'un
  // virement fait le jour même en Thaïlande était refusée comme future. La base contrôle avec le même jour (jour_organisation).
  const ajd = jourLocal();
  const partenaire = nomPartenaire(dues[0].partenaire_id) || tr("ce partenaire");
  // Où verser, avant ce qu'on enregistre : le compte de sa fiche, à copier dans l'application de la banque (audit du 07.12.2026).
  const cxLigne = contexteDeLaLigne(dues[0].reservation);
  const prive = cxLigne.voitNets() ? (cxLigne.db.partenaires_prives || []).find((x) => x.partenaire_id === dues[0].partenaire_id) : null;
  // La fenêtre s'ouvre en haut, sur le compte : sans cela le focus allait au bouton du bas (au doigt) ou à la date, le compte hors de vue.
  // Un seul service au clavier garde le focus sur le montant, la fenêtre est courte.
  const enTete = !seul || matchMedia("(pointer: coarse)").matches;
  const ouPayer = h("section", { class: "pp-ou", "aria-label": tr("Où payer"), tabindex: "-1", "data-autofocus": enTete ? "" : null }, blocBanque(prive) || h("p", { class: "aide" }, tr("Aucun compte bancaire sur la fiche de {partenaire}.", { partenaire })), prive && prive.paiement ? h("p", { class: "aide pp-comment" }, prive.paiement) : null);
  const total = totalAPayer(dues);
  const montant = entreeMontant({ id: "pp-montant", required: true, value: String(total) });
  const date = h("input", { id: "pp-date", type: "date", value: ajd, max: ajd, required: true });
  const moyens = ((reglages().listes || {}).moyens || []).filter((m) => !m.archive);
  const moyen = h("select", { id: "pp-moyen" }, h("option", { value: "" }, tr("Non précisé")), moyens.map((m) => h("option", { value: m.id }, tr(m.label))));
  // Le dernier moyen utilisé avec ce partenaire : sans moyen noté, la banque ne retrouve aucun paiement. Il reste modifiable.
  moyen.value = dernierMoyen(db.reservations, netReservation, dues[0].partenaire_id, moyens.map((m) => m.id));
  const note = h("input", { id: "pp-note", maxlength: NOTE_PAIEMENT_MAX });
  const bouton = h("button", { type: "submit", class: "principal" }, tr("Enregistrer le paiement"));
  const CHAMPS = { montant, date, note };
  const lot = uid();
  const TEXTE_CONFLIT = () => tr("Un autre enregistrement touchait ces services au même moment (un collègue, ou une validation dans Banque). Rien n'a été écrit. Réessayez : le paiement ne sera pas compté deux fois.");
  const TEXTE_PERDU = () => tr("La réponse n'est pas arrivée : le paiement est peut-être enregistré. Réessayez ici sans rien changer : il ne sera pas compté deux fois. Si vous fermez, le service sera relu avant tout nouveau paiement.");
  const alerte = h("p", { class: "pp-conflit", role: "alert", hidden: true });
  // Après une erreur, l'écran ne sait plus ce qui est en base : à la fermeture il relit les services, puis se redessine.
  let aRelire = false;
  const ids = dues.map((l) => l.reservation.id);
  const fermer = modal(
    tr("Payer {partenaire}", { partenaire }),
    h(
      "form",
      {
        class: "modal-corps",
        novalidate: true,
        onsubmit: async (e) => {
          e.preventDefault();
          Object.values(CHAMPS).forEach((c) => erreurChamp(c, null));
          alerte.hidden = true;
          const lu = seul ? lireMontant(montant.value) : {};
          // Un montant qui ne se lit pas : sa raison, jamais un nombre deviné. Vide : le contrôle ci-dessous le demande.
          if (lu.erreur && lu.erreur !== "vide") return refuserMontant(montant, refusMontant(lu.erreur));
          const saisi = { montant: lu.valeur ?? null, date: date.value, moyen: moyen.value || null, note: note.value };
          const erreur = erreurPaiement(dues, saisi, ajd);
          if (erreur) {
            erreurChamp(CHAMPS[erreur.champ], ERREURS[erreur.code]());
            return CHAMPS[erreur.champ].focus();
          }
          bouton.disabled = true;
          try {
            // Un seul appel : la base verrouille les services, recalcule le reste et écrit tout le lot, ou rien (migration 236).
            // Le lot est celui de la fenêtre : un second envoi après une coupure ne paie pas deux fois.
            // `vu` : le net payé affiché. La base refuse s'il a changé (un collègue a payé, ou un premier envoi est passé).
            await payerNets({ lignes: dues.map((l) => ({ reservation_id: l.reservation.id, vu: l.paye, ...(seul ? { montant: saisi.montant } : {}) })), lot, date: saisi.date, moyen: saisi.moyen, note: saisi.note.trim() || null });
            aRelire = false;
            fermer();
            toast(tr("Paiement à {partenaire} enregistré.", { partenaire }));
            apres();
          } catch (err) {
            bouton.disabled = false;
            // Interblocage avec un autre geste (collègue, validation de la Banque) : la base a annulé celui-ci en entier. Le message le
            // dit dans la fenêtre, le bouton devient « Réessayer » et renvoie le MÊME lot : un second essai ne paie jamais deux fois.
            // Réponse perdue (relecture R404-16) : le paiement est peut-être passé. Même message, même bouton, même lot.
            if (conflitPassager(err) || reponsePerdue(err)) {
              aRelire = !conflitPassager(err);
              alerte.textContent = conflitPassager(err) ? TEXTE_CONFLIT() : TEXTE_PERDU();
              alerte.hidden = false;
              bouton.textContent = tr("Réessayer");
              return bouton.focus();
            }
            // Le service a changé depuis son affichage, ou ce lot est déjà écrit autrement (R404-14, R404-15) : la fenêtre se ferme,
            // l'écran relit le service et montre ce qui est vraiment payé.
            if (refusPerime(err.message)) {
              aRelire = true;
              fermer();
              return toast(messageRefus(err), true);
            }
            toast(tr("Enregistrement impossible : {message}", { message: messageRefus(err) }), true);
          }
        },
      },
      ouPayer,
      h(
        "ul",
        { class: "pp-services" },
        dues.map((l) =>
          h(
            "li",
            null,
            h("span", { class: "pp-quoi" }, h("strong", null, clientDuService(l.reservation) || refDuService(l.reservation)), h("span", null, [refDuService(l.reservation), l.reservation.date_service ? formatDate(l.reservation.date_service) : "", l.reservation.libelle].filter(Boolean).join(" · "))),
            h("span", { class: "pp-combien" }, prix(l.reste))
          )
        )
      ),
      seul
        ? champ(tr("Montant payé"), montant, dues[0].paye ? tr("Déjà payé {paye} sur {prevu}.", { paye: prix(dues[0].paye), prevu: prix(dues[0].prevu) }) : tr("Le net prévu. À baisser pour un versement partiel."))
        : h("p", { class: "pp-total" }, tr("Total du paiement"), h("strong", null, prix(total))),
      h("div", { class: "grille-form" }, champ(tr("Date du paiement"), date, tr("Le jour où l'argent est sorti.")), champ(tr("Moyen"), moyen)),
      champ(tr("Référence ou note"), note, tr("Par exemple la référence du virement, pour le retrouver sur le relevé.")),
      alerte,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), bouton)
    ),
    { ferme: () => { if (aRelire) relireNets(ids).then(apres); } }
  );
  if (seul) montrerCompris(montant, () => reglages().devise, lireMontant);
  return fermer;
}

// Annuler un paiement saisi par erreur : le service repasse « à payer », le net prévu reste. `lignes` : une ligne, ou toutes celles d'un
// paiement groupé.
//   * depuis le dossier : les versements AFFICHÉS du service s'annulent (la confirmation dit leur montant), pas « tout ce qui est en
//     base » ;
//   * depuis « Paiements faits » (`lot` : celui du paiement, lignes de paiementsFaits) : seul CE paiement s'en va.
// Relecture R404-14 : l'écran envoie ce qu'il a vu (net payé affiché, lots à retirer). Si le service a changé entre-temps (un collègue a
// payé), la base refuse, rien n'est annulé et l'écran se relit. Annuler deux fois est sans effet.
export async function annulerPaiementPartenaire(lignes, { apres = () => {}, lot = undefined } = {}) {
  const liste = [...new Map((Array.isArray(lignes) ? lignes : [lignes]).map((l) => [l.reservation.id, l])).values()];
  if (!liste.length) return;
  const versement = lot !== undefined;
  const { prix, nomPartenaire } = contexteDeLaLigne(liste[0].reservation);
  const partenaire = nomPartenaire(liste[0].partenaire_id) || tr("ce partenaire");
  const montant = prix(Math.round(liste.reduce((s, l) => s + (versement ? l.verse : l.annulable), 0) * 100) / 100);
  const plusieursFois = !versement && liste.some((l) => l.versements.filter((v) => !v.rapprochement).length > 1);
  const question = liste.length > 1
    ? tr("Annuler le paiement de {montant} à {partenaire} pour {services} ?", { montant, partenaire, services: pluriel(liste.length, N_("service"), N_("services")) })
    : plusieursFois
      ? tr("Annuler tout ce qui a été payé à {partenaire} pour ce service ({montant}, en plusieurs versements) ? Il repasse « à payer ».", { montant, partenaire })
      : tr("Annuler le paiement de {montant} à {partenaire} ? Le service repasse « à payer ».", { montant, partenaire });
  if (!(await confirmer(question, tr("Annuler le paiement"), true, tr("Garder")))) return;
  const vus = liste.map((l) => vuPourAnnuler(l, versement ? lot : undefined));
  const ids = liste.map((l) => l.reservation.id);
  // Rejouable : la base retire par lot, une annulation déjà faite est sans effet.
  const faire = async () => {
    try {
      const lus = await annulerPaiementNets(vus);
      // La base répond aussi quand il n'y avait plus rien à retirer (versements déjà annulés puis resaisis par un collègue, relecture
      // R404-20) : on n'annonce une annulation que pour les services dont le net payé a vraiment baissé par rapport à ce que l'écran
      // affichait. Dès qu'un service n'a pas bougé, ses nets sont relus en base : le message dit vrai même si l'appel n'a rien rendu.
      // Comparé à ce qui devait RESTER (relecture R462-02) : un collègue annule 250 puis resaisit 100, le net a baissé sans que cette
      // annulation y soit pour rien. `attendu` : le net payé après le retrait demandé (un versement précis, ou tout ce qui était affiché).
      const annules = liste.filter((l) => {
        const n = lus.find((x) => x.reservation_id === l.reservation.id);
        const attendu = versement ? Math.max(0, Math.round((l.paye - l.verse) * 100) / 100) : 0;
        return n && Math.round(Number(n.net_paye || 0) * 100) / 100 === attendu;
      }).length;
      if (annules < liste.length) await relireNets(ids).catch(() => {});
      toast(
        annules === liste.length
          ? tr("Paiement annulé.")
          : annules
            ? tr("Paiement annulé pour {faits} sur {total} services. Les autres avaient déjà changé : l'écran vient d'être relu.", { faits: annules, total: liste.length })
            : tr("Rien n'a été annulé : ce paiement l'était déjà, ou a changé depuis. L'écran vient d'être relu."),
        annules < liste.length
      );
      apres();
    } catch (err) {
      if (conflitPassager(err)) return toast(tr("Un autre enregistrement touchait ces services au même moment. Rien n'a été annulé."), true, { action: tr("Réessayer"), faire });
      // Le service a changé depuis son affichage : rien n'est annulé, l'écran relit et montre ce qui est payé maintenant.
      if (refusPerime(err.message) || reponsePerdue(err)) {
        toast(refusPerime(err.message) ? tr("{message}. Rien n'a été annulé.", { message: messageRefus(err) }) : tr("La réponse n'est pas arrivée : l'annulation est peut-être faite. Le service vient d'être relu."), true);
        return relireNets(ids).then(apres);
      }
      toast(tr("Annulation impossible : {message}", { message: messageRefus(err) }), true);
    }
  };
  await faire();
}

// L'état d'une ligne, en une étiquette.
export function etiquetteAPayer(l) {
  const { prix } = contexteDeLaLigne(l.reservation);
  if (l.horsDu) return h("span", { class: "tag alerte" }, l.reservation.paye_sur_place && l.reservation.statut !== "annule" ? tr("Payé, service passé sur place") : tr("Payé, service annulé"));
  if (l.etat === "sans_net") return h("span", { class: "tag tag-alerte" }, tr("Net à saisir"));
  if (l.trop) return h("span", { class: "tag tag-alerte" }, tr("Payé en trop {montant}", { montant: prix(l.trop) }));
  if (l.sansPrevu) return h("span", { class: "tag tag-alerte" }, tr("Payé sans net prévu"));
  if (l.etat === "rien") return h("span", { class: "tag" }, tr("Rien à payer"));
  if (l.etat === "paye") return h("span", { class: "tag meilleur" }, tr("Payé"));
  if (l.etat === "partiel") return h("span", { class: "tag tag-alerte" }, tr("Payé en partie"));
  return h("span", { class: "tag" }, tr("À payer"));
}

// Ce qu'on sait des paiements d'un service : un versement par ligne quand il y en a plusieurs.
// « Sorti en banque : 350 le 30.11.2026 » : dit d'où vient le chiffre quand la banque prouve plus que ce qui est noté payé (RB-02).
export const texteSortiBanque = (montant, le = null, { prix } = contexteEntreprise()) => (le ? tr("Sorti en banque : {montant}, le {date}", { montant: prix(montant), date: formatDate(le) }) : tr("Sorti en banque : {montant}", { montant: prix(montant) }));
// La sortie en banque et, quand elle attend une réponse, la question : sous le service dans le dossier, au-dessus des réponses dans les relevés.
export const texteSortieEnAttente = (l) => {
  const { prix, moduleActif } = contexteDeLaLigne(l.reservation);
  return [texteSortiBanque(l.question ? l.sortieQuestion : l.sortiBanque, l.question ? l.sortieQuestionLe : l.sortiLe, { prix }), l.question && l.sortiesApres > 0 ? tr("{n} autre(s) sortie(s) ensuite", { n: l.sortiesApres }) : null, l.question ? tr("les {note} déjà notés à la main en font-ils partie ?", { note: prix(l.noteMain) }) : l.paye ? tr("noté payé : {montant}", { montant: prix(l.paye) }) : tr("rien de noté payé"), l.depasse ? tr("Noter cette sortie dépasserait le net prévu : corrigez d'abord le net prévu du service.") : null, l.sansPrevuSortie ? tr("Saisissez le net prévu du service pour noter cette sortie.") : null, l.question && moduleActif("fiduciaire") ? tr("pas de facture avant votre réponse") : null, l.perime ? tr("la Banque vient de noter ce paiement : rechargez avant de payer") : null].filter(Boolean).join(" · ");
};
export function detailPaiements(l) {
  const { prix } = contexteDeLaLigne(l.reservation);
  // Quand un paiement d'un autre montant est noté à la main, l'écran ne sait pas si la sortie est ce paiement : il le dit.
  if (l.sortiBanque) return [l.paye ? detailPaiementsNotes(l) : null, h("span", { class: "pp-fait pp-banque" }, texteSortieEnAttente(l))];
  return detailPaiementsNotes(l);
}
function detailPaiementsNotes(l) {
  const cx = contexteDeLaLigne(l.reservation);
  const { prix } = cx;
  if (!l.paye) return null;
  const tenu = (v) => (v && v.rapprochement ? tr("rapproché en banque") : "");
  if (l.versements.length > 1) return l.versements.map((v) => h("span", { class: "pp-fait" }, [v.date ? tr("Payé le {date}", { date: formatDate(v.date) }) : tr("Payé, sans date"), prix(v.montant), nomMoyenPaiement(v.moyen, cx), v.note, tenu(v)].filter(Boolean).join(" · ")));
  return h("span", { class: "pp-fait" }, [textePaiement(l), tenu(l.versements[0]), l.etat === "partiel" ? tr("{paye} sur {prevu}", { paye: prix(l.paye), prevu: prix(l.prevu) }) : ""].filter(Boolean).join(" · "));
}
// Le montant mis en avant et son mot : ce qui reste, sinon ce qui a été payé.
export function montantLigne(l) {
  const { prix } = contexteDeLaLigne(l.reservation);
  if (l.etat === "sans_net") return h("div", { class: "pp-combien" }, "—");
  if (l.etat === "rien") return h("div", { class: "pp-combien" }, h("strong", null, prix(0)));
  return h("div", { class: "pp-combien" }, h("strong", null, prix(l.reste > 0 ? l.reste : l.montre)), h("span", null, l.reste > 0 ? tr("à payer") : tr("payé")));
}

// Une sortie validée dans Banque attend sur ce service (migration 255). La base écrit la réponse (nets_trancher_sorties) sur ce que
// l'écran affichait ; rouvrir le mouvement dans Banque la défait.
//   * rien n'est noté à la main : la sortie EST le paiement, un geste la note (« Noter la sortie en banque ») ;
//   * quelque chose est noté à la main : la base ne peut pas savoir si c'est le même argent, même à montant égal. La personne répond à
//     « ce qui est noté fait-il partie de ce que la banque a sorti ? » (R462-01, règle de l'orchestration du 03.12.2026) :
//       « Oui » : la sortie est reliée à ce qui est noté ; si elle le dépasse, la différence s'écrit (`ouiNote`), car ce que la banque
//                 a sorti pour ce net est ce qui a été payé. Des frais à la charge de l'agence se rapprochent à part dans Banque ;
//       « Non, c'est en plus » : la sortie s'écrit en entier (`nonNote`), offert seulement si le total tient dans le net prévu.
export async function repondreSortieBanque(l, meme, { apres = () => {} } = {}) {
  if (!(l.sortiBanque > 0)) return;
  const { prix, nomPartenaire } = contexteDeLaLigne(l.reservation);
  const partenaire = nomPartenaire(l.partenaire_id) || tr("ce partenaire");
  // La question porte sur UNE sortie quand la base les donne une à une (R462-09), sinon sur leur total.
  const sortie = l.question ? l.sortieQuestion : l.sortiBanque;
  const le = l.question ? l.sortieQuestionLe : l.sortiLe;
  const quand = le ? tr("du {date}", { date: formatDate(le) }) : "";
  const texte = meme
    ? l.ouiNote > 0
      ? tr("Les {paye} déjà notés font partie des {sorti} sortis en banque : noter les {montant} restants comme payés à {partenaire} ?", { paye: prix(l.noteMain), sorti: prix(sortie), montant: prix(l.ouiNote), partenaire })
      : tr("La sortie en banque de {montant} {quand} fait partie des {paye} déjà notés pour {partenaire} ? Rien ne sera ajouté.", { montant: prix(sortie), quand, paye: prix(l.noteMain), partenaire })
    : l.question
      ? tr("Noter la sortie en banque de {montant} {quand} comme un autre paiement à {partenaire}, en plus des {paye} déjà notés ?", { montant: prix(sortie), quand, partenaire, paye: prix(l.paye) })
      : tr("Noter la sortie en banque de {montant} {quand} comme payée à {partenaire} ?", { montant: prix(sortie), quand, partenaire });
  if (!(await confirmer(texte, meme && !(l.ouiNote > 0) ? tr("Oui, le même argent") : tr("Noter la sortie"), false, tr("Annuler")))) return;
  // Rejouable : une réponse déjà écrite est sans effet (plus rien n'attend).
  const faire = async () => {
    try {
      const lus = await trancherSortiesNets(reponseSortie(l, meme));
      // La base répond aussi quand plus rien n'attendait (un autre onglet a déjà répondu, la sortie a été rouverte dans Banque) : on
      // n'annonce « notée » ou « reliée » que si la ligne rendue le montre. Sinon l'écran le dit et se relit, sorties en banque comprises.
      const fait = reponseSortieFaite(l, lus.find((x) => x.reservation_id === l.reservation.id), meme);
      if (fait) toast(meme && !(l.ouiNote > 0) ? tr("Sortie en banque reliée au paiement déjà noté.") : tr("Sortie en banque notée pour {partenaire}.", { partenaire }));
      else toast(tr("Rien n'a été noté : cette sortie a déjà reçu sa réponse, ou a été rouverte dans la Banque. L'écran vient d'être relu."), true);
      apres();
    } catch (err) {
      // La Banque rouvrait ou validait une ligne de ce service au même moment (interblocage) : rien n'est écrit, le geste se rejoue.
      if (conflitPassager(err)) return toast(tr("Un autre enregistrement touchait ce service au même moment. Rien n'a été noté."), true, { action: tr("Réessayer"), faire });
      if (refusPerime(err.message) || reponsePerdue(err)) {
        toast(refusPerime(err.message) ? messageRefus(err) : tr("La réponse n'est pas arrivée : la sortie est peut-être notée. Le service vient d'être relu."), true);
        return relireNets([l.reservation.id]).then(apres);
      }
      toast(tr("Enregistrement impossible : {message}", { message: messageRefus(err) }), true);
    }
  };
  await faire();
}
// Le geste principal d'une ligne : régler la sortie en banque d'abord, sinon payer. Tant qu'une sortie attend, pas de « Payer » : la
// base le refuserait.
// Quand quelque chose est noté à la main face à une sortie (`question`), la personne dit d'abord si ce qui est noté fait partie de ce
// que la banque a sorti (la question est écrite sur la ligne, detailPaiements). Les deux réponses sont toujours là, avec leur montant,
// et se valent à l'œil (relectures R462-05, R462-07 et R462-08). Avec la migration 255 la réponse s'enregistre en base :
//   « Oui » : la sortie est reliée à ce qui est noté, et ce qui manque au noté pour l'égaler s'écrit ; s'il ne manque rien, rien ne
//             s'ajoute et le solde se paie ensuite ;
//   « Non » : la sortie s'écrit en entier. Si noté plus sortie dépassent le net prévu, rien ne s'écrit : l'écran le dit et demande de
//             corriger d'abord le net prévu. Sans ce bouton, « oui » était la seule issue et faisait payer en trop.
export const boutonPayer = (l, { apres, libelle = null, nom = "" }) => {
  const { prix } = contexteDeLaLigne(l.reservation);
  const reponses = reponsesSortie(l);
  if (reponses) {
    const { oui, non } = reponses;
    const bouton = (texte, faire) => h("button", { class: "secondaire petit", type: "button", "aria-label": nom ? `${texte}, ${nom}` : null, onclick: faire }, texte);
    return [
      bouton(oui.geste === "noter" ? tr("Oui, noter les {montant} qui manquent", { montant: prix(oui.montant) }) : tr("Oui, c'est le même argent"), () => repondreSortieBanque(l, true, { apres })),
      bouton(tr("Non, noter {montant} en plus", { montant: prix(non.geste === "noter" ? non.montant : l.sortieQuestion) }), () =>
        non.geste === "noter"
          ? repondreSortieBanque(l, false, { apres })
          : toast(tr("{paye} déjà notés et {sorti} sortis en banque font {total} : c'est plus que le net prévu de {prevu}. Corrigez d'abord le net prévu du service.", { paye: prix(l.paye), sorti: prix(l.sortieQuestion), total: prix(non.total), prevu: prix(non.prevu) }), true)
      ),
    ];
  }
  if (l.perime) return null;
  if (l.sortiBanque > 0 && l.prevu !== null) return l.depasse ? null : h("button", { class: "principal petit", type: "button", "aria-label": nom ? tr("Noter la sortie en banque, {nom}", { nom }) : null, onclick: () => repondreSortieBanque(l, false, { apres }) }, tr("Noter la sortie en banque"));
  if (l.reste > 0) return h("button", { class: "principal petit", type: "button", "aria-label": nom ? tr("Payer {nom}", { nom }) : null, onclick: () => payerApresRelecture([l], { apres }) }, libelle || tr("Payer"));
  return null;
};

// Vers l'écran Banque, au mois du paiement, pour qui le voit ; sinon une simple mention. Un paiement rapproché s'y rouvre.
// La Banque se voit dans une entreprise au moins : le compte d'une autre paie aussi ce partenaire.
export const banqueVisible = () => accesDeLaPersonne().some((a) => a.onglets.includes("banque"));
export const lienBanque = (date) => (banqueVisible() ? h("a", { class: "lien pp-lien-banque", href: /^\d{4}-\d{2}/.test(date || "") ? `#/banque?mois=${date.slice(0, 7)}` : "#/banque" }, tr("Voir dans la Banque")) : h("span", { class: "pp-fait" }, tr("Rapproché en banque")));

// « Dont payé en trop 49,50 · payé sans net prévu 300 » : ce qui ne réduit le reste d'aucun autre service (relecture R404-03).
export const texteTrop = (trop, sansPrevu, { prix } = contexteEntreprise()) => [trop ? tr("Payé en trop : {montant}", { montant: prix(trop) }) : "", sansPrevu ? tr("Payé sans net prévu : {montant}", { montant: prix(sansPrevu) }) : ""].filter(Boolean).join(" · ");

// La section du dossier : un service par ligne, ce qui est dû à son partenaire, et « Payer » sans ouvrir la fiche du service.
// null quand la personne n'a pas le droit, en Taxi, ou quand aucun service du dossier n'est réglé chez nous à un partenaire.
export function sectionAPayerDossier(d) {
  const cx = contexteDeLaLigne(d);
  const { prix, nomPartenaire, moduleActif } = cx;
  if (!voitAPayer(cx)) return null;
  const du = aPayerDuDossier(cx.db.reservations.filter((r) => r.dossier_id === d.id), netAvecSortie, { dossierAnnule: !!d.annule });
  if (!du.lignes.length) return null;
  const ecrit = peutPayer(cx);
  const rafraichir = () => naviguer(location.hash);
  chargerSortisBanque(rafraichir, cx);
  // Un partenaire qui a plusieurs services à payer dans le dossier : un bouton pour tout lui régler d'un coup.
  const parPartenaire = new Map();
  for (const l of du.aPayer) parPartenaire.set(l.partenaire_id, [...(parPartenaire.get(l.partenaire_id) || []), l]);
  const groupes = [...parPartenaire.values()].filter((g) => g.length > 1);
  const resume = du.reste > 0 ? tr("Reste à payer : {reste}", { reste: prix(du.reste) }) : du.sansNet || !du.paye ? tr("Rien à payer pour l'instant") : tr("Tout est payé");
  return h(
    "section",
    { class: "a-payer-partenaires" },
    h("h2", null, tr(TITRE_A_PAYER)),
    h("p", { class: du.reste > 0 ? "pp-resume du" : "pp-resume" }, resume),
    du.trop || du.sansPrevu ? h("p", { class: "pp-resume pp-trop" }, texteTrop(du.trop, du.sansPrevu, cx)) : null,
    h(
      "ul",
      { class: "pp-lignes" },
      du.lignes.map((l) => {
        const r = l.reservation;
        return h(
          "li",
          { class: `pp-ligne ${l.etat}`, "data-reservation": r.id },
          h(
            "div",
            { class: "pp-quoi" },
            h("strong", null, nomPartenaire(l.partenaire_id), etiquetteAPayer(l)),
            h("span", null, [r.date_service ? formatDate(r.date_service) : tr("Sans date"), r.libelle].join(" · ")),
            detailPaiements(l),
            l.horsDu ? h("span", { class: "pp-fait" }, tr("Ce service ne compte plus dans le dû : le montant payé est à se faire rendre ou à annuler.")) : null,
            l.etat === "sans_net" ? h("span", { class: "pp-fait" }, tr("Saisissez le net prévu sur le service, plus bas.")) : null
          ),
          montantLigne(l),
          ecrit
            ? h(
                "div",
                { class: "pp-gestes" },
                boutonPayer(l, { apres: rafraichir, nom: `${nomPartenaire(l.partenaire_id)}, ${r.libelle}` }),
                // Ce qui est rapproché en banque ne s'annule pas ici : un lien y mène, pour rouvrir le rapprochement d'abord.
                // Tant qu'une sortie attend la réponse, la base refuse d'annuler : le lien vers la Banque seulement.
                l.annulable > 0 && !l.question && !l.perime ? h("button", { class: "lien", type: "button", "aria-label": tr("Annuler le paiement à {partenaire}, {libelle}", { partenaire: nomPartenaire(l.partenaire_id), libelle: r.libelle }), onclick: () => annulerPaiementPartenaire(l, { apres: rafraichir }) }, tr("Annuler le paiement")) : null,
                l.rapproche > 0 || l.question ? lienBanque(l.question ? l.sortieQuestionLe : l.paye_le) : null
              )
            : null
        );
      })
    ),
    ecrit && groupes.length
      ? h(
          "div",
          { class: "pp-groupes" },
          groupes.map((g) =>
            h("button", { class: "secondaire petit", type: "button", onclick: () => payerApresRelecture(g, { apres: rafraichir }) }, tr("Tout payer à {partenaire} ({services}, {montant})", { partenaire: nomPartenaire(g[0].partenaire_id), services: pluriel(g.length, N_("service"), N_("services")), montant: prix(totalAPayer(g)) }))
          )
        )
      : null,
    h("p", { class: "aide" }, tr("Les services payés sur place n'y figurent pas : le partenaire nous y doit une commission."), moduleActif("du") ? [" ", h("a", { href: "#/du" }, tr("Voir tout le dû aux partenaires"))] : null)
  );
}
