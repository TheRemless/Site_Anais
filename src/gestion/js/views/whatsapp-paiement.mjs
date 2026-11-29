// « Noter un paiement » depuis une conversation WhatsApp (WA-16, vague 2 du 29.11.2026) : la saisie s'ouvre en fenêtre au-dessus de la
// conversation, avec la preuve envoyée par le client sous les yeux ; on reste dans la conversation. Mêmes règles que le formulaire du
// dossier (views/dossier.mjs) : montant positif, confirmation au-delà du reste à payer ou pour un second paiement identique à trois jours
// près, type acompte ou solde (typePaiement), premier paiement qui vaut acceptation. Un paiement reçu seulement : un remboursement se fait
// depuis le dossier. Le signal de la conversation tombe une fois le paiement noté.
import { etat, inserer, modifier, chargerDossier, resumeDossierDans, reglagesDe } from "../etat.mjs";
import { h, champ, modal, confirmer, toast, num } from "../ui.mjs";
import { formatMontant, formatDate, aujourdhui, arrondi, acceptationAuPaiement, acompteDu } from "../calc.mjs";
import { typePaiement, paiementEnDouble } from "../dossier-gestes-calc.mjs";
import { tr } from "../i18n.mjs";

// Le montant proposé : l'acompte qui manque, sinon le reste à payer (comme le dossier).
export function montantPropose(r, acompte = 0) {
  if (!r) return 0;
  const recu = Number(r.recu) || 0;
  if (acompte > 0 && recu < acompte) return arrondi(acompte - recu);
  return Math.max(0, arrondi(Number(r.reste) || 0));
}

// `preuve` : { url, nom } de l'image ou du document du client (lien court), ou null.
export async function noterPaiementWhatsApp({ conversation, dossier, preuve = null, apres = () => {} }) {
  try {
    await chargerDossier(dossier.id);
  } catch (err) {
    return toast(tr("Le dossier n'a pas pu être lu ({message})", { message: err.message }), true);
  }
  const d = (etat.brut.dossiers || []).find((x) => x.id === dossier.id) || dossier;
  const r = resumeDossierDans(d.id);
  if (!r) return toast(tr("Votre rôle ne permet pas de voir les montants de ce dossier."), true);
  const regl = reglagesDe(d.entite_id);
  const devise = r.devise || regl.devise;
  const fm = (n) => formatMontant(n, devise);
  const paiements = r.paiements || [];
  const acompte = acompteDu(r.total, r.pct ?? (regl.conditions && regl.conditions.acompte_pct));
  const moyens = ((regl.listes && regl.listes.moyens) || []).filter((m) => !m.archive);
  const dateP = h("input", { id: "wap-date", type: "date", value: aujourdhui(), required: true });
  const montantP = h("input", { id: "wap-montant", type: "number", step: "0.01", min: "0", required: true, inputmode: "decimal" });
  const propose = montantPropose(r, Number(acompte) || 0);
  if (propose > 0) montantP.value = propose;
  const moyenP = h("select", { id: "wap-moyen" }, moyens.map((m) => h("option", { value: m.id }, tr(m.label))));
  const noteP = h("input", { id: "wap-note", value: tr("Preuve reçue sur WhatsApp") });
  const bouton = h("button", { type: "submit", class: "principal" }, tr("Enregistrer le paiement"));
  let fermer = () => {};
  const form = h(
    "form",
    {
      class: "formulaire wa-paiement",
      onsubmit: async (e) => {
        e.preventDefault();
        const montant = num(montantP.value);
        if (!montant || montant <= 0) return toast(tr("Indiquez un montant supérieur à zéro."), true);
        if (r.total > 0 && arrondi(montant - Math.max(0, r.reste)) > 0 && !(await confirmer(tr("Ce montant dépasse le reste à payer ({reste}). L'enregistrer quand même ?", { reste: fm(Math.max(0, r.reste)) }), tr("Enregistrer quand même")))) return;
        const double = paiementEnDouble(paiements, { date: dateP.value, montant });
        if (double && !(await confirmer(tr("Un paiement de {montant} du {date} est déjà enregistré sur ce dossier. Enregistrer ce second paiement quand même ?", { montant: fm(double.montant), date: formatDate(double.date) }), tr("Enregistrer quand même")))) return;
        bouton.disabled = true;
        try {
          await inserer("paiements", { dossier_id: d.id, date: dateP.value, montant, type: typePaiement({ montant, recu: r.recu, total: r.total }), moyen: moyenP.value, origine_montant: null, origine_devise: "", note: noteP.value.trim() });
          const acceptation = acceptationAuPaiement(d, dateP.value, false);
          if (acceptation) await modifier("dossiers", d.id, { accepte_le: acceptation });
          try {
            await modifier("whatsapp_conversations", conversation.id, { paiement_signale: null });
          } catch {
            // le signal reste : la personne peut l'ignorer à la main
          }
          toast(tr("Paiement enregistré."));
          fermer();
          apres();
        } catch (err) {
          bouton.disabled = false;
          toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
        }
      },
    },
    preuve && preuve.url ? h("figure", { class: "wa-paiement-preuve" }, /\.(pdf)$/i.test(preuve.nom || "") ? h("a", { href: preuve.url, target: "_blank", rel: "noopener" }, preuve.nom || tr("Ouvrir la preuve")) : h("img", { src: preuve.url, alt: tr("Preuve de paiement envoyée par le client") })) : null,
    h("p", { class: "aide" }, tr("Dossier {ref} : reste à payer {reste}.", { ref: d.ref || "", reste: fm(Math.max(0, r.reste)) })),
    h("div", { class: "grille-form" }, champ(tr("Date de réception"), dateP), champ(tr("Montant reçu ({x})", { x: devise }), montantP), moyens.length ? champ(tr("Moyen de paiement"), moyenP) : null, champ(tr("Note"), noteP)),
    h("div", { class: "barre-modal" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), bouton)
  );
  fermer = modal(tr("Noter un paiement"), h("div", { class: "modal-corps" }, form), { protege: false });
}
