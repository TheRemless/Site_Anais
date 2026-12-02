// Payer un partenaire (01.12.2026, migration 236) : la fenêtre d'enregistrement d'un paiement et la section « À payer aux partenaires » du
// dossier. La même fenêtre sert dans « Dû aux partenaires » (un ou plusieurs services d'un même partenaire).
// Réservé au droit « partenaires.nets » ; écrire demande aussi « dossiers.ecrire », comme tous les nets. Rien en Taxi (le client paie le chauffeur).
import { etat, peut, modeTaxi, moduleActif, reglages, netReservation, payerNets, annulerPaiementNets, trancherSortiesNets, relireNets, nomPartenaire, nomClient, naviguer } from "../etat.mjs";
import { h, champ, modal, confirmer, toast, num, erreurChamp } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { uid } from "../defauts.mjs";
import { aPayerDuDossier, erreurPaiement, totalAPayer, refusBase, refusPerime, reponsePerdue, conflitPassager, vuPourAnnuler, sortisParNet, netAvecBanque, payable, reponseSortie, reponseSortieFaite, NOTE_PAIEMENT_MAX } from "../paiements-partenaire-calc.mjs";
import { prix } from "./partenaires.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";

export const TITRE_A_PAYER = N_("À payer aux partenaires");
export const voitAPayer = () => peut("partenaires.nets") && !modeTaxi();
export const peutPayer = () => voitAPayer() && peut("dossiers.ecrire");

// Sorties en banque des nets de l'entreprise (migration 217, RB-02), relues à chaque affichage du dû ou d'un dossier. Tant que la réponse
// n'est pas là, ou sans module Banque, l'écran montre le net noté payé seul. `apres` : redessiner quand les sorties ont changé.
// Plusieurs demandeurs dans le même rendu (une ligne de relevé par service) partagent un seul appel : chacun est prévenu si les sorties
// ont changé.
let sortis = { entite: null, carte: new Map(), cle: "" };
let lecture = null;
export function chargerSortisBanque(apres = () => {}) {
  const entite = etat.entiteId;
  if (!entite || !voitAPayer() || typeof etat.store.banqueNetsSortis !== "function") return;
  if (sortis.entite !== entite) sortis = { entite, carte: new Map(), cle: "" };
  if (!lecture || lecture.entite !== entite) {
    const promesse = etat.store.banqueNetsSortis(entite).then((lignes) => {
      const carte = sortisParNet(lignes);
      const cle = JSON.stringify([...carte].sort());
      if (etat.entiteId !== entite || cle === sortis.cle) return false;
      sortis = { entite, carte, cle };
      return true;
    }, () => false);
    lecture = { entite, promesse };
    promesse.then(() => { if (lecture && lecture.promesse === promesse) lecture = null; });
  }
  lecture.promesse.then((change) => { if (change) apres(); });
}
// Le net d'un service, complété de ce que la banque a déjà sorti pour lui.
export const netAvecSortie = (r) => netAvecBanque(netReservation(r), sortis.entite === etat.entiteId ? sortis.carte : null);

const dossierDe = (r) => etat.db.dossiers.find((d) => d.id === r.dossier_id) || null;
export const clientDuService = (r) => {
  const d = dossierDe(r);
  const c = d ? etat.db.clients.find((x) => x.id === d.client_id) || null : null;
  return c ? nomClient(c) : "";
};
export const refDuService = (r) => (dossierDe(r) || {}).ref || "";
// Le nom d'un moyen de paiement des réglages (un moyen archivé garde son nom), ou le code tel quel.
export const nomMoyenPaiement = (id) => {
  if (!id) return "";
  // « banque » : le versement noté par la Banque à la validation d'une sortie (migration 255), hors de la liste des moyens de l'agence.
  if (id === "banque") return tr("Banque");
  const m = ((reglages().listes || {}).moyens || []).find((x) => x.id === id);
  return m ? tr(m.label) : id;
};
// « Payé le 30.11.2026 · Virement · REF-0001 » : ce qu'on sait d'un paiement fait.
export const textePaiement = (l) => [l.paye_le ? tr("Payé le {date}", { date: formatDate(l.paye_le) }) : tr("Payé, sans date"), nomMoyenPaiement(l.moyen), l.note].filter(Boolean).join(" · ");

// Un refus de la base (nets_payer, nets_annuler_paiement, gardes de la migration 236) arrive en français : il se dit dans la langue de
// l'écran. Toute autre erreur garde son message.
export const messageRefus = (err) => {
  const refus = refusBase(err && err.message);
  return refus ? tr(refus) : (err && err.message) || "";
};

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
export function ouvrirPaiementPartenaire(lignes, { apres = () => {} } = {}) {
  // Un service dont une sortie en banque attend d'être notée ne se paie pas ici (R404-19) : il est écarté d'un paiement groupé.
  const dues = (lignes || []).filter(payable);
  if (!dues.length) return toast((lignes || []).some((l) => l.aNoter > 0) ? ERREURS.sortie() : ERREURS.rien());
  const seul = dues.length === 1;
  // Le jour dans le fuseau de l'organisation, pas celui de l'appareil (relecture R404-07) : depuis l'Europe en soirée, la date d'un
  // virement fait le jour même en Thaïlande était refusée comme future. La base contrôle avec le même jour (jour_organisation).
  const ajd = jourLocal();
  const partenaire = nomPartenaire(dues[0].partenaire_id) || tr("ce partenaire");
  const total = totalAPayer(dues);
  const montant = h("input", { id: "pp-montant", type: "number", step: "0.01", min: "0", inputmode: "decimal", required: true, value: total });
  const date = h("input", { id: "pp-date", type: "date", value: ajd, max: ajd, required: true });
  const moyens = ((reglages().listes || {}).moyens || []).filter((m) => !m.archive);
  const moyen = h("select", { id: "pp-moyen" }, h("option", { value: "" }, tr("Non précisé")), moyens.map((m) => h("option", { value: m.id }, tr(m.label))));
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
          const saisi = { montant: seul ? num(montant.value) : null, date: date.value, moyen: moyen.value || null, note: note.value };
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
      // R404-20) : on n'annonce une annulation que si un net payé a vraiment baissé par rapport à ce que l'écran affichait.
      const baisse = liste.some((l) => { const n = lus.find((x) => x.reservation_id === l.reservation.id); return n && Number(n.net_paye || 0) < l.paye; });
      toast(baisse ? tr("Paiement annulé.") : tr("Rien n'a été annulé : ce paiement l'était déjà, ou a changé depuis. L'écran vient d'être relu."), !baisse);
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
export const texteSortiBanque = (montant, le = null) => (le ? tr("Sorti en banque : {montant}, le {date}", { montant: prix(montant), date: formatDate(le) }) : tr("Sorti en banque : {montant}", { montant: prix(montant) }));
export function detailPaiements(l) {
  if (l.sortiBanque)
    return [
      l.paye ? detailPaiementsNotes(l) : null,
      h("span", { class: "pp-fait pp-banque" }, [texteSortiBanque(l.sortiBanque, l.sortiLe), l.question ? tr("est-ce le paiement déjà noté ?") : l.paye ? tr("noté payé : {montant}", { montant: prix(l.paye) }) : tr("rien de noté payé")].join(" · ")),
      l.depasse ? h("span", { class: "pp-fait pp-banque" }, tr("Noter cette sortie dépasserait le net prévu : corrigez d'abord le net prévu du service.")) : null,
    ];
  return detailPaiementsNotes(l);
}
function detailPaiementsNotes(l) {
  if (!l.paye) return null;
  const tenu = (v) => (v && v.rapprochement ? tr("rapproché en banque") : "");
  if (l.versements.length > 1) return l.versements.map((v) => h("span", { class: "pp-fait" }, [v.date ? tr("Payé le {date}", { date: formatDate(v.date) }) : tr("Payé, sans date"), prix(v.montant), nomMoyenPaiement(v.moyen), v.note, tenu(v)].filter(Boolean).join(" · ")));
  return h("span", { class: "pp-fait" }, [textePaiement(l), tenu(l.versements[0]), l.etat === "partiel" ? tr("{paye} sur {prevu}", { paye: prix(l.paye), prevu: prix(l.prevu) }) : ""].filter(Boolean).join(" · "));
}
// Le montant mis en avant et son mot : ce qui reste, sinon ce qui a été payé.
export function montantLigne(l) {
  if (l.etat === "sans_net") return h("div", { class: "pp-combien" }, "—");
  if (l.etat === "rien") return h("div", { class: "pp-combien" }, h("strong", null, prix(0)));
  return h("div", { class: "pp-combien" }, h("strong", null, prix(l.reste > 0 ? l.reste : l.montre)), h("span", null, l.reste > 0 ? tr("à payer") : tr("payé")));
}

// Une sortie validée dans Banque attend sur ce service (R404-19, puis quatrième relecture R404-21 et R404-22).
//   * rien n'est noté à la main : la sortie EST le paiement, un geste la note (« Noter la sortie en banque ») ;
//   * un paiement est déjà noté à la main : la base ne peut pas savoir si c'est le même. La personne répond « C'est le même paiement »
//     (rien ne s'ajoute, la sortie est reliée) ou « C'est un autre paiement » (la sortie s'ajoute, moyen « banque », date du mouvement).
// La base écrit la réponse (nets_trancher_sorties) sur ce que l'écran affichait ; rouvrir le mouvement dans Banque la défait.
export async function repondreSortieBanque(l, meme, { apres = () => {} } = {}) {
  if (!(l.aNoter > 0)) return;
  const partenaire = nomPartenaire(l.partenaire_id) || tr("ce partenaire");
  const quand = l.sortiLe ? tr("du {date}", { date: formatDate(l.sortiLe) }) : "";
  const question = meme
    ? tr("La sortie en banque de {montant} {quand} est le paiement de {paye} déjà noté pour {partenaire} ? Rien ne sera ajouté.", { montant: prix(l.aNoter), quand, paye: prix(l.paye), partenaire })
    : l.question
      ? tr("La sortie en banque de {montant} {quand} est un autre paiement à {partenaire}, en plus des {paye} déjà notés ? Elle sera ajoutée.", { montant: prix(l.aNoter), quand, paye: prix(l.paye), partenaire })
      : tr("Noter la sortie en banque de {montant} {quand} comme payée à {partenaire} ?", { montant: prix(l.aNoter), quand, partenaire });
  if (!(await confirmer(question, meme ? tr("Même paiement") : l.question ? tr("Autre paiement") : tr("Noter la sortie"), false, tr("Annuler")))) return;
  // Rejouable : une réponse déjà écrite est sans effet (plus rien n'attend).
  const faire = async () => {
    try {
      const lus = await trancherSortiesNets(reponseSortie(l, meme));
      // La base répond aussi quand plus rien n'attendait (un autre onglet a déjà répondu, la sortie a été rouverte dans Banque) : on
      // n'annonce « notée » ou « reliée » que si la ligne rendue le montre. Sinon l'écran le dit et se relit, sorties en banque comprises.
      const fait = reponseSortieFaite(l, lus.find((x) => x.reservation_id === l.reservation.id), meme);
      if (fait) toast(meme ? tr("Sortie en banque reliée au paiement déjà noté.") : tr("Sortie en banque notée pour {partenaire}.", { partenaire }));
      else toast(tr("Rien n'a été noté : cette sortie a déjà reçu sa réponse, ou a été rouverte dans la Banque. L'écran vient d'être relu."), true);
      apres();
    } catch (err) {
      // La Banque rouvrait ou validait une ligne de ce service au même moment (interblocage) : rien n'est écrit, le geste se rejoue.
      if (conflitPassager(err)) return toast(tr("Un autre enregistrement touchait ce service au même moment. Rien n'a été noté."), true, { action: tr("Réessayer"), faire });
      if (refusPerime(err.message)) {
        toast(messageRefus(err), true);
        return relireNets([l.reservation.id]).then(apres);
      }
      toast(tr("Enregistrement impossible : {message}", { message: messageRefus(err) }), true);
    }
  };
  await faire();
}
// Le geste principal d'une ligne : régler la sortie en banque d'abord, sinon payer.
export const boutonPayer = (l, { apres, libelle = null, nom = "" }) =>
  l.aNoter > 0
    ? l.question
      ? [
          h("button", { class: "principal petit", type: "button", "aria-label": nom ? tr("C'est le même paiement, {nom}", { nom }) : null, onclick: () => repondreSortieBanque(l, true, { apres }) }, tr("C'est le même paiement")),
          l.depasse ? null : h("button", { class: "petit", type: "button", "aria-label": nom ? tr("C'est un autre paiement, {nom}", { nom }) : null, onclick: () => repondreSortieBanque(l, false, { apres }) }, tr("C'est un autre paiement")),
        ]
      : l.depasse
        ? null
        : h("button", { class: "principal petit", type: "button", "aria-label": nom ? tr("Noter la sortie en banque, {nom}", { nom }) : null, onclick: () => repondreSortieBanque(l, false, { apres }) }, tr("Noter la sortie en banque"))
    : l.reste > 0
      ? h("button", { class: "principal petit", type: "button", "aria-label": nom ? tr("Payer {nom}", { nom }) : null, onclick: () => ouvrirPaiementPartenaire([l], { apres }) }, libelle || tr("Payer"))
      : null;

// Vers l'écran Banque, au mois du paiement, pour qui le voit ; sinon une simple mention. Un paiement rapproché s'y rouvre.
export const banqueVisible = () => peut("banque.voir") && moduleActif("banque");
export const lienBanque = (date) => (banqueVisible() ? h("a", { class: "lien pp-lien-banque", href: /^\d{4}-\d{2}/.test(date || "") ? `#/banque?mois=${date.slice(0, 7)}` : "#/banque" }, tr("Voir dans la Banque")) : h("span", { class: "pp-fait" }, tr("Rapproché en banque")));

// « Dont payé en trop 49,50 · payé sans net prévu 300 » : ce qui ne réduit le reste d'aucun autre service (relecture R404-03).
export const texteTrop = (trop, sansPrevu) => [trop ? tr("Payé en trop : {montant}", { montant: prix(trop) }) : "", sansPrevu ? tr("Payé sans net prévu : {montant}", { montant: prix(sansPrevu) }) : ""].filter(Boolean).join(" · ");

// La section du dossier : un service par ligne, ce qui est dû à son partenaire, et « Payer » sans ouvrir la fiche du service.
// null quand la personne n'a pas le droit, en Taxi, ou quand aucun service du dossier n'est réglé chez nous à un partenaire.
export function sectionAPayerDossier(d) {
  if (!voitAPayer()) return null;
  const du = aPayerDuDossier(etat.db.reservations.filter((r) => r.dossier_id === d.id), netAvecSortie, { dossierAnnule: !!d.annule });
  if (!du.lignes.length) return null;
  const ecrit = peutPayer();
  const rafraichir = () => naviguer(location.hash);
  chargerSortisBanque(rafraichir);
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
    du.trop || du.sansPrevu ? h("p", { class: "pp-resume pp-trop" }, texteTrop(du.trop, du.sansPrevu)) : null,
    h(
      "ul",
      { class: "pp-lignes" },
      du.lignes.map((l) => {
        const r = l.reservation;
        return h(
          "li",
          { class: `pp-ligne ${l.etat}` },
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
                l.annulable > 0 ? h("button", { class: "lien", type: "button", "aria-label": tr("Annuler le paiement à {partenaire}, {libelle}", { partenaire: nomPartenaire(l.partenaire_id), libelle: r.libelle }), onclick: () => annulerPaiementPartenaire(l, { apres: rafraichir }) }, tr("Annuler le paiement")) : null,
                l.rapproche > 0 ? lienBanque(l.paye_le) : null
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
            h("button", { class: "secondaire petit", type: "button", onclick: () => ouvrirPaiementPartenaire(g, { apres: rafraichir }) }, tr("Tout payer à {partenaire} ({services}, {montant})", { partenaire: nomPartenaire(g[0].partenaire_id), services: pluriel(g.length, N_("service"), N_("services")), montant: prix(totalAPayer(g)) }))
          )
        )
      : null,
    h("p", { class: "aide" }, tr("Les services payés sur place n'y figurent pas : le partenaire nous y doit une commission."), moduleActif("du") ? [" ", h("a", { href: "#/du" }, tr("Voir tout le dû aux partenaires"))] : null)
  );
}
