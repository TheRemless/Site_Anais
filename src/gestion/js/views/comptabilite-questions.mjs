// Les questions du mois : l'outil a cherché l'argent, il dit ce qu'il ne trouve pas et propose des réponses. Une question à la fois au téléphone, les trois
// premières sur un ordinateur. Un seul bouton est mis en avant, quand la preuve est complète (`principal`) ; sinon les réponses sont à égalité.
// Rien ne s'écrit sans une confirmation qui dit ce qui va changer.
import { naviguer, etat } from "../etat.mjs";
import { h, modal, toast, icone, champ } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { MOTIFS_ECART } from "../encaisser-calc.mjs";
import { tr, N_, pluriel, moisLong } from "../i18n.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { nomMoyenDe } from "./comptabilite-noms.mjs";
import { delaiCommission } from "../controles-compta-calc.mjs";
import { executer } from "../controles-compta-actions.mjs";
import { retenirQuestions } from "../comptabilite-personne.mjs";
import { messagePartenaire } from "../comptabilite-textes.mjs";
import { entreeMontant, montrerCompris, refuserMontant, refusMontant } from "./champ-montant.mjs";
import { lireMontant } from "../montant-calc.mjs";

const jourApres = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const formatMois = (m) => moisLong(`${m}-01`);
const MONTREES = 3;
const SERVICES = 3;
const REPONSES = { rattacher: N_("C'est bien lui"), noter: N_("Noter la réception"), autrement: N_("Corriger le moyen"), moyen_especes: N_("Noter en espèces"), paye_especes: N_("Noter en espèces"), recu_especes: N_("Noter la réception"), corriger_montant: N_("Corriger le montant"), pas_recu: N_("Annuler la réception"), pas_paye: N_("Annuler le paiement"), supprimer_paiement: N_("Retirer ce paiement"), normal: N_("Ne plus demander"), attendre: N_("Pas encore"), relancer: N_("C'est envoyé") };
const FAIT = { rattacher: N_("Virement relié."), noter: N_("Réception notée."), autrement: N_("Moyen corrigé."), moyen_especes: N_("Noté en espèces."), paye_especes: N_("Noté en espèces."), recu_especes: N_("Réception notée."), corriger_montant: N_("Montant corrigé."), pas_recu: N_("Réception annulée : la commission est de nouveau attendue."), pas_paye: N_("Paiement annulé : le service est à payer."), supprimer_paiement: N_("Paiement retiré."), normal: N_("Réponse gardée."), attendre: N_("La question reviendra."), relancer: N_("La question reviendra.") };
// Après une réponse, l'écran se refait : la lecture reprend à la question qui suit, pas en haut de la page.
let reprendre = null;

export function blocQuestions({ questions, mois, ajd, sortie, adresse, plusieurs, entier, aExpliquer = 0 }) {
  const { constats, garde, erreur, plusTard, bloques, repondues } = questions;
  // Pastille du menu : celle du mois à clôturer, toutes entreprises réunies. Une recherche en échec n'efface pas ce qu'on savait.
  if (!erreur && entier && !bloques.some((b) => b.compte && b.compte.illisible)) retenirQuestions(constats.length, mois);
  // Une fiche en une ligne : le client mène au dossier, la date est celle du montant.
  const nommer = (l) => {
    const cx = contexteEntreprise(l.entite_id);
    const dossier = l.dossier_id && cx.dossierDe(l.dossier_id);
    const client = dossier && cx.clientDe(dossier.client_id);
    const qui = (client && [client.prenom, client.nom].filter(Boolean).join(" ")) || (dossier && dossier.ref);
    return [dossier ? h("a", { href: sortie(cx, `#/dossier/${l.dossier_id}${l.reservation_id ? `?service=${l.reservation_id}` : ""}`) }, qui || tr("Ouvrir le dossier")) : h("strong", null, l.libelle || tr("Fiche supprimée depuis")), h("span", null, [l.date ? formatDate(l.date) : "", dossier ? l.libelle : "", l.partenaire_id ? cx.nomPartenaire(l.partenaire_id) : "", plusieurs ? cx.nom() : ""].filter(Boolean).join(", "))];
  };
  const NATURE = { commission: N_("commission"), net: N_("payé au partenaire"), paiement: N_("paiement du client"), facture: N_("facture"), part: N_("mouvement de la banque") };
  const releves = [...new Set(plusTard.map((l) => l.releve))].sort();
  const nomCompte = (b) => [(b.compte || {}).libelle || (b.compte || {}).banque, (b.compte || {}).devise].filter(Boolean).join(" ");
  const notes = [
    erreur ? h("p", { class: "compta-questions-erreur" }, tr("La recherche en banque n'a pas pu se faire : {message}", { message: erreur }), " ", h("button", { class: "lien", type: "button", onclick: () => naviguer(location.hash) }, tr("Réessayer"))) : null,
    ...bloques.map((b) => h("p", null, b.droits ? tr("Non vérifiable avec vos droits : un compte en {devise} peut être rangé sous une entreprise que vous ne voyez pas.", { devise: b.devise }) : b.debut ? tr("{compte} n'a pas de relevé avant ce mois : les virements des tout premiers jours ne sont pas vérifiés.", { compte: nomCompte(b) }) : b.compte && b.compte.illisible ? tr("{compte} n'a pas pu être lu : ses virements ne sont pas vérifiés.", { compte: nomCompte(b) }) : tr("Le relevé de {compte} manque ou s'arrête trop tôt pour {mois} : ses virements ne sont pas vérifiés.", { compte: nomCompte(b), mois: formatMois(b.periode) }))),
    plusTard.length ? h("details", { class: "compta-attente" },
      h("summary", null, h("span", null, pluriel(plusTard.length, N_("{n} montant de la fin du mois se vérifiera plus tard."), N_("{n} montants de la fin du mois se vérifieront plus tard.")), " ", releves.length > 1 ? tr("Les relevés jusqu'à {mois} suffiront.", { mois: formatMois(releves.at(-1)) }) : tr("Le relevé de {mois} suffira.", { mois: formatMois(releves[0]) })), icone("chevron", 16)),
      h("ul", { class: "compta-lignes" }, plusTard.map((l) => h("li", { class: "avec-geste" }, nommer(l), h("em", null, [NATURE[l.cible] && tr(NATURE[l.cible]), l.attendu ? tr("attendue, rien n'est noté") : l.moyen ? nomMoyenDe(contexteEntreprise(l.entite_id), l.moyen) : tr("sans moyen de paiement")].filter(Boolean).join(", ")), h("b", null, contexteEntreprise(l.entite_id).formatMontant(l.montant, l.devise)))))) : null,
  ].filter(Boolean);
  const dire = notes.length ? h("div", { class: "compta-questions-notes", role: "status" }, notes) : null;
  // Les réponses gardées de ce mois : le motif se relit, et la question se redemande.
  const redemander = (l) => async (e) => {
    const bouton = e.currentTarget;
    bouton.disabled = true;
    try {
      await etat.store.comptaRedemander(l.entite_id, l.cle);
      toast(tr("La question est de nouveau posée."));
    } catch (err) {
      toast(err.message === "compta_change" ? tr("Cette réponse a changé depuis. Les questions se relisent.") : err.message, true);
    }
    naviguer(location.hash);
  };
  const gardees = repondues.length
    ? h("details", { class: "compta-repondues" },
        h("summary", null, pluriel(repondues.length, N_("{n} réponse gardée"), N_("{n} réponses gardées")), icone("chevron", 16)),
        h("ul", { class: "compta-lignes" }, repondues.map((l) => h("li", { class: "avec-geste" }, nommer(l), h("em", null, l.reponse === "attendre" ? tr("Pas encore, la question revient le {date}", { date: formatDate(jourApres(l.jusqua)) }) : l.motif ? tr("En ordre : {motif}", { motif: tr(l.motif) }) : tr("En ordre")), contexteEntreprise(l.entite_id).peut("dossiers.ecrire") ? h("button", { class: "lien", type: "button", onclick: redemander(l) }, tr("Redemander")) : null, h("b", null, contexteEntreprise(l.entite_id).formatMontant(l.montant, l.devise))))))
    : null;
  if (!constats.length) return dire || gardees ? [dire, gardees] : null;

  const texte = (x, cx) => tr(x.texte, Object.fromEntries(Object.entries(x.vars || {}).map(([k, v]) => [k, v && typeof v === "object" ? cx.formatMontant(v.montant, v.devise) : /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v) : v])));
  const contexteDe = (c) => {
    const cx = contexteEntreprise(c.entite_id);
    const lignes = c.fiches.map((f) => {
      const dossier = f.dossier_id && cx.dossierDe(f.dossier_id);
      const client = dossier && cx.clientDe(dossier.client_id);
      return { f, dossier, client, service: f.reservation_id && cx.db.reservations.find((r) => r.id === f.reservation_id), qui: (client && [client.prenom, client.nom].filter(Boolean).join(" ")) || (dossier && dossier.ref) || "" };
    });
    return { cx, lignes, partenaire: c.partenaire_id ? cx.nomPartenaire(c.partenaire_id) : "" };
  };

  // ---- La confirmation : ce qui va être écrit, et rien d'autre ---------------------------------------------------------------------------------
  const NATURES = { commission: N_("commission"), net: N_("payé au partenaire"), paiement: N_("paiement du client"), autre: N_("autre"), rembourse_recu: N_("remboursement à reverser"), erreur: N_("virement par erreur") };
  function repondre(c, s, rang) {
    const { cx, lignes, partenaire } = contexteDe(c);
    const argent = (n) => cx.formatMontant(n, c.devise);
    const quiEst = new Map(lignes.map((l) => [l.f.fiche_id, l.qui]));
    const libellePart = (p) => [p.libelle || tr(NATURES[p.cible] || p.cible), quiEst.get(p.cible_id)].filter(Boolean).join(", ");
    const champs = {};
    const corps = [h("p", null, texte(s.raison, cx))];
    for (const m of s.mouvements || [])
      corps.push(
        h("dl", { class: "compta-decoupe" },
          h("div", null, h("dt", null, tr("Virement du {date}", { date: formatDate(m.date) })), h("dd", null, h("span", null, [argent(m.montant), m.nom].filter(Boolean).join(", ")), m.avant.length ? m.avant.map((p) => h("span", null, `${argent(p.montant)}, ${libellePart(p)}`)) : h("span", null, tr("à expliquer")))),
          h("div", null, h("dt", null, tr("Après")), h("dd", null, m.apres.map((p) => h("span", null, `${argent(p.montant)}, ${libellePart(p)}`)))))
      );
    const notees = (s.valeurs || []).filter((v) => v.valeurs.commission_recue !== undefined && s.code === "rattacher");
    if (notees.length) corps.push(h("p", { class: "aide" }, pluriel(notees.length, N_("La commission se note aussi reçue, à la date du virement."), N_("Les {n} commissions se notent aussi reçues, à la date du virement."))));
    if (s.code === "supprimer_paiement") {
      const ligne = (x, mot) => h("div", null, h("dt", null, mot), h("dd", null, h("span", null, [argent(x.montant), formatDate(x.date), lignes[0].qui].filter(Boolean).join(", "))));
      corps.push(h("dl", { class: "compta-decoupe" }, ligne({ montant: c.autre.montant, date: c.autre.date }, tr("Reste")), ligne({ montant: c.montant, date: c.date }, tr("Retiré"))));
    }
    if (s.code === "autrement") {
      const moyens = (cx.reglages().listes.moyens || []).filter((m) => !m.archive && m.id !== "virement" && m.id !== c.fiches[0].moyen);
      champs.moyen = h("select", { id: "cq-moyen", required: true }, moyens.map((m) => h("option", { value: m.id }, tr(m.label))));
      corps.push(champ(tr("Moyen de paiement"), champs.moyen));
    }
    if (s.code === "recu_especes") {
      const attendu = c.fiches[0].attendu;
      champs.montant = entreeMontant({ id: "cq-montant", required: true, value: String(attendu), oninput: () => suivre() });
      champs.date = h("input", { id: "cq-date", type: "date", required: true, value: c.date <= ajd ? c.date : ajd, max: ajd });
      champs.suite = h("select", { id: "cq-suite", onchange: () => suivre() }, h("option", { value: "plus_tard" }, tr("Le reste viendra plus tard")), h("option", { value: "solder" }, tr("C'est tout ce qu'on recevra")));
      champs.motif_ecart = h("select", { id: "cq-ecart" }, MOTIFS_ECART.map(([k, t]) => h("option", { value: k }, tr(t))));
      const blocSuite = champ(tr("Moins que prévu"), champs.suite);
      const blocMotif = champ(tr("Pourquoi le montant est différent"), champs.motif_ecart);
      const suivre = () => {
        // Un montant qui ne se lit pas encore : ni « moins que prévu » ni motif.
        const m = lireMontant(champs.montant.value).valeur;
        blocSuite.hidden = !(m < attendu);
        blocMotif.hidden = m === undefined || m === attendu || (m < attendu && champs.suite.value !== "solder");
      };
      suivre();
      corps.push(h("div", { class: "grille-form" }, champ(tr("Montant reçu"), champs.montant, tr("Prévu : {montant}", { montant: argent(attendu) })), champ(tr("Reçu le"), champs.date)), blocSuite, blocMotif);
      montrerCompris(champs.montant, c.devise, lireMontant);
    }
    if (s.code === "normal" && !s.motif) {
      champs.motif = h("input", { id: "cq-motif", type: "text", maxlength: 300, required: true });
      corps.push(champ(tr("Pourquoi c'est en ordre"), champs.motif, tr("Par exemple « compensé avec un autre service ».")));
    }
    if (s.code === "relancer") {
      // La personne corrige avant de copier. Rien ne part tout seul.
      const message = h("textarea", { id: "cq-message", rows: Math.min(14, 7 + lignes.length) });
      message.value = messagePartenaire({ partenaire, devise: c.devise, lignes: lignes.map((l) => ({ date: l.f.date, service: (l.service && l.service.libelle) || l.f.libelle, client: l.client, ref: l.dossier && l.dossier.ref, montant: l.f.montant })) });
      corps.push(champ(tr("Message à copier"), message), h("button", { class: "secondaire", type: "button", onclick: async () => { try { await navigator.clipboard.writeText(message.value); toast(tr("Message copié.")); } catch { message.select(); toast(tr("Sélectionnez le message pour le copier."), true); } } }, tr("Copier le message")));
    }
    const bouton = s.copie ? null : h("button", { class: ["supprimer_paiement", "pas_recu", "pas_paye"].includes(s.code) ? "danger" : "principal", type: "submit" }, tr(REPONSES[s.code]));
    const fermer = modal(
      texte(s.titre, cx),
      h("form", {
        class: "modal-corps compta-reponse",
        onsubmit: async (e) => {
          e.preventDefault();
          if (!bouton || bouton.disabled) return;
          const manque = Object.values(champs).find((x) => x.required && !String(x.value).trim());
          if (manque) return manque.focus();
          const recu = champs.montant ? lireMontant(champs.montant.value) : {};
          if (champs.montant && !(recu.valeur > 0)) return refuserMontant(champs.montant, recu.erreur ? refusMontant(recu.erreur) : tr("Indiquez un montant supérieur à zéro."));
          bouton.disabled = true;
          const lu = (k) => champs[k] && champs[k].value;
          try {
            await executer(c, s, { ajd, garde, saisie: { moyen: lu("moyen"), date: lu("date"), suite: lu("suite"), motif_ecart: lu("motif_ecart"), montant: recu.valeur, motif: lu("motif") } });
            reprendre = rang;
            fermer();
            toast(tr(FAIT[s.code]));
            naviguer(location.hash);
          } catch (err) {
            if (!err.perime) bouton.disabled = false;
            toast(err.message, true);
            if (!err.perime) return;
            reprendre = rang;
            fermer();
            naviguer(location.hash);
          }
        },
      }, corps, h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, s.copie ? tr("Fermer") : tr("Annuler")), bouton))
    );
    // Le message se lit depuis son début, pas depuis le curseur posé à la fin.
    const message = document.getElementById("cq-message");
    if (message) requestAnimationFrame(() => (message.setSelectionRange(0, 0), (message.scrollTop = 0)));
  }

  // ---- Une question ----------------------------------------------------------------------------------------------------------------------------
  const carte = (c, i, actuelle = 0) => {
    const { cx, lignes, partenaire } = contexteDe(c);
    const service = (l) => h("li", null, l.dossier ? h("a", { href: sortie(cx, `#/dossier/${l.f.dossier_id}`) }, l.qui || tr("Ouvrir le dossier")) : null, h("span", null, [(l.service && l.service.libelle) || l.f.libelle, l.f.date && c.fiches.length > 1 ? formatDate(l.f.date) : "", c.fiches.length > 1 ? cx.formatMontant(l.f.montant, c.devise) : ""].filter(Boolean).join(", ")));
    const trouve = c.solutions.find((s) => s.code === "rattacher");
    const geste = (s) =>
      s.code === "banque"
        ? h("a", { class: "bouton secondaire", title: texte(s.raison, cx), href: adresse({ onglet: "banque", entite: null, extra: s.compte_id ? { compte: s.compte_id } : {} }) }, texte(s.titre, cx))
        : s.code === "avoir"
          ? h("a", { class: "bouton secondaire", title: texte(s.raison, cx), href: adresse({ onglet: "fiduciaire", entite: c.entite_id }) }, texte(s.titre, cx))
          : h("button", { class: s.principal ? "principal" : "secondaire", type: "button", title: texte(s.raison, cx), onclick: () => repondre(c, s, i) }, texte(s.titre, cx));
    return h(
      "li",
      { class: "compta-question", "data-constat": c.id, "data-type": c.type, tabindex: "-1", "data-actuelle": i === actuelle ? "1" : null },
      h("div", { class: "compta-question-quoi" },
        h("h3", null, texte(c.pourquoi, cx)),
        partenaire || plusieurs ? h("p", null, [partenaire, plusieurs ? cx.nom() : ""].filter(Boolean).join(", ")) : null,
        h("ul", null, lignes.slice(0, SERVICES).map(service)),
        lignes.length > SERVICES ? h("details", null, h("summary", null, tr("Voir les {n} autres", { n: lignes.length - SERVICES }), icone("chevron", 16)), h("ul", null, lignes.slice(SERVICES).map(service))) : null),
      c.solutions.length
        ? h("div", { class: "compta-question-reponses" },
            trouve ? h("p", null, texte(trouve.raison, cx)) : null,
            h("div", { class: "compta-question-autres" }, c.solutions.map(geste)))
        : h("p", { class: "aide" }, tr("Vos droits ne permettent pas de répondre ici."))
    );
  };
  const n = constats.length;
  const depart = reprendre === null ? 0 : Math.min(reprendre, n - 1);
  const montrees = Math.max(MONTREES, reprendre === null ? 0 : depart + 1);
  const liste = h("ul", { class: "compta-questions-liste" }, constats.slice(0, montrees).map((c, i) => carte(c, i, depart)));
  const compteur = h("p", { class: "compta-question-rang", "aria-live": "polite" }, tr("{i} sur {n}", { i: depart + 1, n }));
  let rang = depart;
  // Téléphone : la suivante remplace celle-ci.
  const aller = (pas) => {
    rang = (rang + pas + n) % n;
    liste.replaceChildren(...constats.map((c, i) => carte(c, i, rang)));
    compteur.textContent = tr("{i} sur {n}", { i: rang + 1, n });
    liste.children[rang].focus({ preventScroll: true });
  };
  const suite = n > montrees ? h("button", { class: "lien compta-questions-suite", type: "button", onclick: () => (liste.append(...constats.slice(liste.children.length).map((c, i) => carte(c, i + montrees, -1))), suite.remove()) }, n - montrees === 1 ? tr("Voir l'autre") : tr("Voir les {n} autres", { n: n - montrees })) : null;
  const titre = h("h2", { id: "compta-questions" }, pluriel(n, N_("{n} question"), N_("{n} questions")));
  const pas = n > 1 ? h("div", { class: "compta-question-pas" }, h("button", { class: "bouton-icone", type: "button", "aria-label": tr("Question précédente"), onclick: () => aller(-1) }, icone("chevron-gauche", 20)), compteur, h("button", { class: "bouton-icone", type: "button", "aria-label": tr("Question suivante"), onclick: () => aller(1) }, icone("chevron-droite", 20))) : null;
  if (reprendre !== null) {
    reprendre = null;
    // Après l'insertion et le retour en haut que fait la coque.
    requestAnimationFrame(() => requestAnimationFrame(() => { const li = liste.children[depart]; if (li && li.isConnected) (li.focus({ preventScroll: true }), li.scrollIntoView({ block: "center" })); }));
  }
  const dedans = [dire, pas, liste, suite, gardees];
  if (!aExpliquer) return h("section", { class: "compta-questions", "aria-labelledby": "compta-questions" }, h("div", { class: "compta-questions-tete" }, titre, pas), dire, liste, suite, gardees);
  return h(
    "section",
    { class: "compta-questions", "aria-labelledby": "compta-questions" },
    h("div", { class: "compta-questions-tete" }, titre),
    h("p", { class: "aide" }, pluriel(aExpliquer, N_("Expliquez d'abord le mouvement de la banque qui reste : une partie de ces questions tombera d'elle-même."), N_("Expliquez d'abord les {n} mouvements de la banque : une bonne part de ces questions tombera d'elle-même."))),
    h("details", { class: "compta-questions-replie", open: ouvertes, ontoggle: (e) => (ouvertes = e.target.open) }, h("summary", null, tr("Voir les questions quand même"), icone("chevron", 18)), dedans)
  );
}
let ouvertes = false;

// Le délai avant de demander une commission que personne n'a notée : réglé par entreprise, par qui règle l'entreprise.
export function ligneDelai(ids) {
  const concernees = ids.map((id) => contexteEntreprise(id)).filter((cx) => cx.voitNets() && cx.modeExcursions());
  if (!concernees.length) return null;
  const jours = concernees.map((cx) => delaiCommission(cx.reglages()));
  const reglables = concernees.filter((cx) => cx.peut("reglages.ecrire"));
  const ouvrir = () => {
    const champs = reglables.map((cx) => ({ cx, champ: h("input", { type: "number", id: `cq-delai-${cx.id}`, min: 1, max: 90, step: 1, inputmode: "numeric", required: true, value: delaiCommission(cx.reglages()) }) }));
    const bouton = h("button", { class: "principal", type: "submit" }, tr("Enregistrer"));
    const fermer = modal(tr("Délai avant de demander une commission"), h("form", { class: "modal-corps", onsubmit: async (e) => {
      e.preventDefault();
      const faux = champs.find((x) => !(Number.isInteger(Number(x.champ.value)) && x.champ.value >= 1 && x.champ.value <= 90));
      if (faux) return faux.champ.focus();
      bouton.disabled = true;
      try {
        for (const { cx, champ: x } of champs) if (Number(x.value) !== delaiCommission(cx.reglages())) await cx.enregistrerReglages({ ...structuredClone(cx.reglages()), comptabilite: { ...(cx.reglages().comptabilite || {}), delai_commission: Number(x.value) } });
        fermer();
        naviguer(location.hash);
      } catch (err) {
        bouton.disabled = false;
        toast(err.message, true);
      }
    } }, champs.map(({ cx, champ: x }) => champ(tr("{entreprise}, jours après le service", { entreprise: cx.nom() }), x)), h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), bouton)));
  };
  const texte = new Set(jours).size === 1 ? pluriel(jours[0], N_("Une commission que personne n'a notée fait l'objet d'une question {n} jour après le service."), N_("Une commission que personne n'a notée fait l'objet d'une question {n} jours après le service.")) : concernees.map((cx, i) => pluriel(jours[i], N_("{entreprise} : question sur une commission non notée {n} jour après le service."), N_("{entreprise} : question sur une commission non notée {n} jours après le service."), { entreprise: cx.nom() })).join(" ");
  return h("p", { class: "aide compta-delai" }, texte, reglables.length ? [" ", h("button", { class: "lien", type: "button", onclick: ouvrir }, tr("Changer le délai"))] : null);
}
