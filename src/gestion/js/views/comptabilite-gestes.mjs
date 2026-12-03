// Les petits gestes qui débloquent la clôture sans quitter l'écran Comptabilité : le moyen d'un paiement noté sans moyen, l'adresse d'un partenaire que ses
// factures attendent. Chacun écrit dans l'entreprise de SA ligne.
import { h, modal, toast, champ } from "../ui.mjs";
import { contexteDeLaLigne, contexteEntreprise } from "../contexte-entreprise.mjs";
import { relireNets } from "../etat.mjs";
import { versementsDe } from "../paiements-partenaire-calc.mjs";
import { messageRefus } from "../refus-paiement.mjs";
import { tr } from "../i18n.mjs";

// Un formulaire d'un champ : la fenêtre reste ouverte si l'enregistrement échoue, rien n'est perdu.
function petit({ titre, texte, corps, vise, bouton, faire, fait, apres }) {
  const envoyer = h("button", { class: "principal", type: "submit" }, bouton);
  const fermer = modal(titre, h("form", {
    class: "modal-corps",
    onsubmit: async (e) => {
      e.preventDefault();
      if (!String(vise.value).trim()) return vise.focus();
      envoyer.disabled = true;
      try {
        await faire(vise.value.trim());
        fermer();
        toast(fait);
        apres();
      } catch (err) {
        envoyer.disabled = false;
        toast(tr("Enregistrement impossible : {message}", { message: messageRefus(err) }), true);
      }
    },
  }, texte ? h("p", null, texte) : null, corps, h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), envoyer)));
  vise.focus();
}

// `lignes` : [{ reservation, net, sens, sans, moyen }], d'une même entreprise. `sans` : on ne remplit que ce qui est vide. Sinon la personne corrige le moyen
// d'UN montant noté par la banque et introuvable.
export function noterMoyen(lignes, apres) {
  const [l] = lignes;
  const cx = contexteDeLaLigne(l.reservation);
  const seule = lignes.length === 1;
  const moyens = ((cx.reglages().listes || {}).moyens || []).filter((m) => !m.archive && (l.sans || m.id !== l.moyen));
  const choix = h("select", { id: "cg-moyen", required: true }, h("option", { value: "" }, tr("Choisir")), moyens.map((m) => h("option", { value: m.id }, tr(m.label))));
  petit({
    titre: l.sans ? tr("Noter le moyen de paiement") : tr("Changer le moyen de paiement"),
    texte: seule ? [cx.nomPartenaire(l.reservation.partenaire_id), l.reservation.libelle, cx.prix(l.sens === "commission" ? l.net.commission_recue : l.net.net_paye)].filter(Boolean).join(", ") : tr("Le même pour les {n} montants. Pour un seul d'entre eux, passez par sa ligne.", { n: lignes.length }),
    corps: champ(!seule ? tr("Moyen de paiement") : l.sens === "commission" ? tr("La commission est arrivée par") : tr("Le partenaire a été payé par"), choix),
    vise: choix, bouton: tr("Enregistrer"), fait: tr("Moyen de paiement noté."), apres,
    faire: async (moyen) => {
      // Relues juste avant : un versement noté par quelqu'un d'autre depuis l'affichage ne s'écrase pas.
      if (!(await relireNets(lignes.map((x) => x.reservation.id)))) throw new Error(tr("Ce service n'a pas pu être relu : rien n'a été enregistré. Réessayez."));
      for (const x of lignes) {
        // La ligne telle qu'elle est maintenant : ce qui a reçu un moyen depuis l'affichage le garde.
        const n = cx.netReservation(x.reservation) || x.net;
        const pose = (actuel) => (x.sans ? actuel || moyen : actuel === x.moyen ? moyen : actuel);
        const valeurs = x.sens === "commission" ? { commission_recue_moyen: pose(n.commission_recue_moyen) } : { paye_moyen: pose(n.paye_moyen), ...(versementsDe(n).length ? { paye_versements: n.paye_versements.map((v) => ({ ...v, moyen: pose(v.moyen) })) } : {}) };
        await cx.enregistrerLie("reservations_nets", "reservation_id", x.reservation.id, valeurs);
      }
    },
  });
}

// L'adresse du partenaire, demandée par ses factures. Seul ce champ change : le reste de la fiche est relu au moment d'écrire.
export const peutCompleterPartenaire = (cx) => cx.peut("partenaires.ecrire");
export function completerAdresse(entiteId, partenaireId, apres) {
  const cx = contexteEntreprise(entiteId);
  const p = cx.partenaireDe(partenaireId);
  const adresse = h("textarea", { id: "cg-adresse", rows: 3, required: true });
  adresse.value = ((p || {}).contact || {}).adresse || "";
  petit({
    titre: tr("Adresse de {nom}", { nom: (p || {}).nom || "" }),
    texte: tr("Elle s'imprime sur ses factures. Toutes celles qui l'attendent se débloquent."),
    corps: champ(tr("Adresse"), adresse),
    vise: adresse, bouton: tr("Enregistrer"), fait: tr("Adresse enregistrée."), apres,
    faire: (texte) => {
      const actuel = contexteEntreprise(entiteId).partenaireDe(partenaireId);
      if (!actuel) throw new Error(tr("Partenaire introuvable"));
      return cx.modifier("partenaires", partenaireId, { contact: { ...(actuel.contact || {}), adresse: texte } }, { verrou: true, version: actuel.updated_at });
    },
  });
}
