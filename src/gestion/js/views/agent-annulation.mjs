// La carte « Annulation » de l'Assistant (06.12.2026) : annuler plusieurs services d'un dossier d'un coup, avec la facture, le reste ou le remboursement et
// le message au client. Chargée seulement quand une discussion en contient une.
// Au clic, l'ordre ne change jamais : relire le dossier et ses documents, refaire le plan avec les fonctions des écrans (agent-annulation-calc.mjs), comparer
// à ce que la carte a montré, puis UN appel à la base (agent_annulation, migration 270) qui appelle la fonction de la fiche (services_annuler, migration 267 : compare encore,
// écrit services, facture et dossier, garde la trace) et note la carte, ou rien.
import { etat, appliquerLignes, chargerDossier, entitesAccessibles, modifier } from "../etat.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { h, icone, confirmer, toast } from "../ui.mjs";
import { formatDate, resume as resumeDe } from "../calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { planAnnulation, messageAnnulation, DELAI_DEFAIRE_MIN } from "../agent-annulation-calc.mjs";
import { langueMessageEntreprise, datesDepuisReservations } from "../operations-calc.mjs";
import { signerDe } from "../agent-reglages.mjs";
import { numeroWhatsApp, lienMessage } from "../agent-numero.mjs";
import { poserFeuille } from "./agent-feuille.mjs";

poserFeuille();

// Ce que la personne change sur la carte avant de valider : les services décochés, la facture, le texte du message.
const saisies = new Map();
// Combien de fois les documents d'un dossier ont été relus pour une carte : trois au plus (un dossier peut n'avoir aucun document).
const tentatives = new Map();
// Les cartes dont la fiche a bougé depuis : elles ne s'écriront plus, la personne en demande une autre.
const perimees = new Set();
const CHANGE = () => tr("Le dossier a changé depuis cette carte : rien n'a été enregistré. Demandez-la de nouveau à l'Assistant.");

export const genreAnnulation = () => N_("Annulation");

const permise = (id) => entitesAccessibles().some((e) => e.id === id);
const choixDe = (c) => {
  const s = saisies.get(c.id) || {};
  const ids = c.donnees.reservation_ids.filter((id) => !(s.decoches || new Set()).has(id));
  return { ids, retirer: s.retirer !== undefined ? s.retirer : true };
};

// Les fiches telles que l'écran les a en mémoire, pour l'entreprise de la carte.
function lire(c) {
  const d = c.donnees;
  const cx = contexteEntreprise(d.entite_id);
  const dossier = cx.dossierDe(d.dossier_id);
  const resume = dossier && cx.peut("finances.voir") ? resumeDe(dossier, cx.db, cx.reglages()) : null;
  return {
    cx,
    dossier,
    reservations: cx.db.reservations.filter((r) => r.dossier_id === d.dossier_id),
    documents: cx.db.documents.filter((x) => x.dossier_id === d.dossier_id),
    recu: resume ? Number(resume.recu) || 0 : 0,
    devise: cx.devise(),
    modeTaxi: cx.modeTaxi(),
    modeExcursions: cx.modeExcursions(),
    peutDocuments: cx.peut("documents.ecrire"),
    nomPartenaire: cx.nomPartenaire || (() => ""),
    // La démonstration garde les nets dans le contenu des documents (rien n'y est confidentiel) ; en ligne, ils restent dans documents_nets.
    enDemo: etat.store.mode !== "supabase",
    // Le motif noté sur la trace de la fiche : celui que l'Assistant a compris, sinon dit comme venant de lui.
    motif: String(d.raison || "").trim().slice(0, 300) || tr("Annulé depuis l'Assistant"),
  };
}
// Le dossier, ses documents et ses paiements, et ses services tels qu'ils sont en base maintenant (statut et version).
async function relire(c) {
  const id = c.donnees.dossier_id;
  const [, lignes] = await Promise.all([chargerDossier(id), etat.store.reservationsDuDossier(id)]);
  await appliquerLignes(async () => ({ lignes: { reservations: lignes } }));
}
// Ce que la carte montre : les versions des fiches qu'elle va écrire et ses chiffres. Au clic, les fiches sont relues ; si elles ne disent plus la même chose,
// rien n'est écrit, la carte se redessine avec ce qu'elles disent maintenant.
const montre = new Map();
const signature = (p) => JSON.stringify([p.geste.services.map((x) => [x.id, x.vu]), (p.geste.documents || []).map((x) => [x.id, x.vu]), p.finDossier, p.facture, p.reste, p.aRembourser, p.lignes]);
const client = (c, l) => (l.cx.db.clients || []).find((x) => l.dossier && x.id === l.dossier.client_id) || {};
// Le message proposé pour ce qui sera annulé, dans la langue de l'entreprise (anglais sans signature chez Secret et Taxi).
function messagePropose(c, l, plan) {
  const regl = l.cx.reglages();
  const e = l.cx.entite() || {};
  const services = plan.services.map((x) => l.reservations.find((r) => r.id === x.id)).filter(Boolean);
  return messageAnnulation({ services, client: client(c, l), dossier: l.dossier || {}, entreprise: { nom: (regl.emetteur || {}).nom || e.nom || "", devise: regl.devise || "" }, langue: langueMessageEntreprise(regl), signer: signerDe(regl) });
}

const ligne = (mot, ...valeur) => h("div", null, h("dt", null, mot), h("dd", null, ...valeur));

// `changer()` : la carte se redessine (un choix a changé). Rend { corps, action } pour views/agent.mjs.
export function carteAnnulation(c, { valider, changer }) {
  const d = c.donnees;
  if (!permise(d.entite_id)) return { corps: [h("p", { class: "aide" }, tr("Cette carte concerne une entreprise que vous ne voyez pas."))], action: null };
  const attend = c.statut === "proposee";
  const l = lire(c);
  const cx = l.cx;
  // Les documents du dossier (facture, paiements) se relisent pour la carte tant qu'ils manquent (un rechargement des fiches les retire), puis elle se redessine.
  if (attend && l.dossier && !l.documents.length && (tentatives.get(c.id) || 0) < 3) {
    tentatives.set(c.id, (tentatives.get(c.id) || 0) + 1);
    relire(c).then(changer, () => {});
  }
  const choix = choixDe(c);
  const plan = l.dossier && attend ? planAnnulation({ ...choix, retirer: choix.retirer }, l) : null;
  const montrerArgent = cx.peut("finances.voir");
  const poser = (k) => (e) => {
    const s = saisies.get(c.id) || { decoches: new Set() };
    if (k === "retirer") s.retirer = e.target.checked;
    else if (e.target.checked) s.decoches.delete(k);
    else s.decoches.add(k);
    saisies.set(c.id, s);
    changer(e.target.id);
  };
  const id = (k) => `annulation-${k}-${c.id}`;
  const services = h(
    "ul",
    { class: "agent-services annulation-services" },
    d.services.map((s) => {
      const r = l.reservations.find((x) => x.id === s.id);
      const deja = !!r && r.statut === "annule" && attend;
      const coche = choix.ids.includes(s.id);
      return h(
        "li",
        null,
        attend && d.services.length > 1 && !deja
          ? h("label", { class: "case annulation-service" }, h("input", { id: id(s.id), type: "checkbox", checked: coche, onchange: poser(s.id) }), h("span", null, h("strong", null, s.libelle), h("small", null, s.date ? formatDate(s.date) : "")))
          : h("span", null, h("strong", null, s.libelle), h("small", null, [s.date ? formatDate(s.date) : "", deja ? tr("déjà annulé") : ""].filter(Boolean).join(", ")))
      );
    })
  );
  const tete = h("p", { class: "agent-carte-client" }, [d.dossier_ref, d.client].filter(Boolean).join(", "));
  if (!attend) return { corps: [tete, services], action: null };
  if (perimees.has(c.id) || !l.dossier || !plan || plan.erreur) {
    return { corps: [tete, services, h("p", { class: "argent-alerte", role: "note" }, CHANGE())], action: null };
  }
  montre.set(c.id, signature(plan));
  const montant = (n) => cx.formatMontant(n, plan.devise);
  const corps = [tete, services];
  if (plan.sansDroitFacture) corps.push(h("p", { class: "aide" }, tr("Votre rôle ne permet pas de modifier la facture : elle reste telle quelle.")));
  if (plan.peutRetirer && plan.lignes > 0 && (montrerArgent || l.modeTaxi)) {
    // Taxi : la course sort du prix interne sans question ; ailleurs, la personne choisit de retirer ou de garder les lignes de la facture.
    corps.push(
      l.modeTaxi
        ? h("p", { class: "aide" }, tr("Le prix interne du dossier suit : les courses annulées en sortent."))
        : h("label", { class: "case annulation-facture" }, h("input", { id: id("retirer"), type: "checkbox", checked: choix.retirer, onchange: poser("retirer") }), h("span", null, choix.retirer ? pluriel(plan.lignes, N_("Retirer {n} ligne de la facture"), N_("Retirer {n} lignes de la facture")) : tr("Garder la facture telle quelle")))
    );
  }
  if (montrerArgent && plan.facture) {
    corps.push(
      h("dl", { class: "argent-etat" },
        ligne(tr("Facture"), plan.facture.avant !== plan.facture.apres ? [h("del", null, montant(plan.facture.avant)), " ", icone("fleche", 16), " ", h("ins", null, montant(plan.facture.apres))] : montant(plan.facture.apres)),
        plan.recu ? ligne(tr("Reçu"), montant(plan.recu)) : null,
        plan.aRembourser > 0 ? ligne(tr("À rembourser"), h("strong", null, montant(plan.aRembourser))) : plan.reste > 0 ? ligne(tr("Reste à payer"), montant(plan.reste)) : ligne(tr("Reste à payer"), montant(0)))
    );
    if (plan.aRembourser > 0) corps.push(h("p", { class: "aide" }, tr("Le remboursement s'enregistre ensuite dans les paiements du dossier : rien n'est rendu au client par cette carte.")));
    if (plan.partagees > 0 && plan.retirer) corps.push(h("p", { class: "argent-alerte", role: "note" }, pluriel(plan.partagees, N_("{n} ligne retirée est aussi celle d'un autre service encore actif : vérifiez la facture."), N_("{n} lignes retirées sont aussi celles d'un autre service encore actif : vérifiez la facture."))));
    if (plan.gardee) corps.push(h("p", { class: "aide" }, tr("La facture garde ses lignes : le client reste redevable de son total tant qu'elle n'est pas corrigée.")));
    if (plan.factureEnvoyee.length) corps.push(h("p", { class: "argent-alerte", role: "note" }, tr("La facture a été envoyée au client le {date} : il faudra lui renvoyer la nouvelle version.", { date: formatDate(plan.factureEnvoyee[0].envoye_le) })));
  }
  corps.push(
    h("p", { class: "aide" }, plan.finDossier ? tr("Plus aucun service actif : le dossier est annulé aussi. Il reste consultable.") : pluriel(plan.restants, N_("Il reste {n} service actif : le dossier reste ouvert."), N_("Il reste {n} services actifs : le dossier reste ouvert.")))
  );
  // Le message au client : relu avant, ouvert après la validation (suite).
  const brouillon = (saisies.get(c.id) || {}).message;
  const texte = brouillon !== undefined ? brouillon : messagePropose(c, l, plan);
  corps.push(
    h("details", { class: "annulation-message" },
      h("summary", null, tr("Message au client")),
      h("textarea", { id: id("message"), rows: 7, "aria-label": tr("Message au client"), onchange: (e) => saisies.set(c.id, { ...(saisies.get(c.id) || { decoches: new Set() }), message: e.target.value }) }, texte),
      h("p", { class: "aide" }, tr("Il se prépare après la validation : rien n'est envoyé au client ni au prestataire par cette carte."))
    )
  );
  const n = plan.services.length;
  return {
    corps,
    action: {
      libelle: pluriel(n, N_("Annuler {n} service"), N_("Annuler {n} services")),
      faire: valider,
      bloque: n === 0 || !cx.peut("dossiers.ecrire"),
    },
  };
}

// ---- Écrire ----------------------------------------------------------------------------------------------------------------------------
// Rend { ok, carte, resultat } ou { ok: false, motif }.
export async function ecrireAnnulation(c) {
  if (perimees.has(c.id)) return { ok: false, motif: CHANGE() };
  try {
    await relire(c);
  } catch (err) {
    return { ok: false, motif: tr("Le dossier n'a pas pu être relu : rien n'a été enregistré, réessayez.") };
  }
  const l = lire(c);
  const plan = l.dossier ? planAnnulation(choixDe(c), l) : null;
  if (!plan || plan.erreur) return perimee(c);
  // Les fiches relues disent-elles encore ce que la carte montrait ? Sinon rien n'est écrit : la carte se redessine avec ce qu'elles disent maintenant.
  if (montre.has(c.id) && montre.get(c.id) !== signature(plan)) return { ok: false, redessiner: true, motif: tr("Le dossier a changé depuis l'affichage de cette carte : vérifiez ce qu'elle montre maintenant, puis validez de nouveau. Rien n'a été enregistré.") };
  const r = await appeler(() => etat.store.agentAnnulation(c.id, plan.geste));
  // Le brouillon du message au client reste : il s'ouvre après la validation, avec les services réellement annulés.
  if (r.ok) {
    await rafraichir(c, r);
    await suivreDates(c);
  }
  return r.perime ? perimee(c) : r;
}
// En mode excursions, les dates du dossier sont celles de ses services : première et dernière date. Comme pour l'annulation de la fiche (synchroniserDatesDossier), après l'écriture ;
// si cela échoue, les dates se remettent à la prochaine ouverture du dossier.
async function suivreDates(c) {
  try {
    const d = (etat.brut.dossiers || []).find((x) => x.id === c.donnees.dossier_id);
    if (!d || !contexteEntreprise(d.entite_id).modeExcursions()) return;
    const dates = datesDepuisReservations((etat.brut.reservations || []).filter((r) => r.dossier_id === d.id));
    if (dates.date_depart !== (d.date_depart || null) || dates.date_retour !== (d.date_retour || null)) await modifier("dossiers", d.id, dates);
  } catch (err) {
    console.error("agent : dates du dossier", err);
  }
}
const perimee = (c) => (perimees.add(c.id), { ok: false, motif: CHANGE() });

// `defaire` : les refus ne sont pas ceux de l'écriture. Une interruption entre deux transactions (« deadlock detected ») se rejoue une fois : la base n'a rien écrit.
async function appeler(envoi, { defaire = false } = {}) {
  for (let essai = 0; ; essai++) {
    try {
      const r = await envoi();
      if (r && r.ok) return r;
      // Les refus de la fiche (services_annuler) : ce que la carte montrait n'est plus vrai (service, facture, dossier touchés, déjà annulés), ou le droit manque. Rien n'est écrit.
      if (!defaire && r && ["change", "change_document", "deja", "dossier_change", "dossier_annule", "introuvable"].includes(r.raison)) return { ok: false, perime: true, raison: r.raison, motif: CHANGE() };
      if (!defaire && r && r.raison === "droit") return { ok: false, raison: "droit", motif: tr("Votre rôle ne permet pas cette annulation : rien n'a été enregistré.") };
      return { ok: false, raison: r && r.raison, refus: r || { raison: "introuvable" } };
    } catch (err) {
      const m = err.message || String(err);
      if (essai < 1 && /deadlock|40P01/i.test(m)) continue;
      if (/Droit « ([\w.]+) » manquant/.test(m)) return { ok: false, motif: tr("Votre rôle ne permet pas cette annulation : rien n'a été enregistré.") };
      if (/Failed to fetch|NetworkError|fetch failed|timeout/i.test(m)) return { ok: false, perdue: true, motif: tr("La connexion a coupé : c'est peut-être enregistré. Touchez de nouveau le bouton quand le réseau revient, rien ne sera annulé deux fois.") };
      return { ok: false, motif: tr("Rien n'a été enregistré : {raison}", { raison: m }) };
    }
  }
}
// L'écran suit la base : les lignes que la fiche rend (services, documents, dossier), à défaut les services tels que la base les rend (statut et version), puis le dossier, ses documents et son résumé relus.
async function rafraichir(c, r) {
  await appliquerLignes(async () => ({ lignes: r.lignes || { reservations: r.reservations || [] } })).catch(() => {});
  await chargerDossier(c.donnees.dossier_id).catch(() => {});
}

// ---- Défaire --------------------------------------------------------------------------------------------------------------------------
// Dans l'heure, tant que le message n'est pas ouvert : la base le vérifie aussi. `resultat` : ce que la base a gardé en validant.
export const peutDefaire = (c, maintenant = Date.now()) => {
  const r = c.resultat;
  return !!r && !!r.defaire && !r.defait_le && !r.message_ouvert_le && maintenant - Date.parse(r.fait_le) <= DELAI_DEFAIRE_MIN * 60000;
};
export async function defaireAnnulation(c) {
  if (!(await confirmer(tr("Annuler cette annulation ? Les services, la facture et le dossier redeviennent comme avant."), tr("Défaire l'annulation"), true, tr("Garder")))) return null;
  const r = await appeler(() => etat.store.agentAnnulation(c.id), { defaire: true });
  if (r.ok) {
    await rafraichir(c, r);
    await suivreDates(c);
  }
  return r;
}
const MOTIFS_DEFAIRE = () => ({
  message: tr("Le message au client est déjà ouvert : l'annulation se corrige depuis le dossier."),
  delai: tr("Plus d'une heure s'est écoulée : l'annulation se corrige depuis le dossier."),
  paiement: tr("Un paiement a été noté depuis : l'annulation se corrige depuis le dossier."),
  change: tr("La fiche a été retouchée depuis : l'annulation se corrige depuis le dossier."),
  droit: tr("Votre rôle ne permet pas ce retour en arrière : l'annulation se corrige depuis le dossier."),
  introuvable: tr("Le dossier n'est plus là ou n'est pas accessible : l'annulation se corrige depuis le dossier."),
  ecran: tr("Pour revenir en arrière, passez par le dossier."),
});
export async function defaireCarte(c, { enValidation, finir }) {
  if (enValidation.has(c.id)) return;
  enValidation.add(c.id);
  let r = null;
  try {
    r = await defaireAnnulation(c);
    if (r) toast(r.ok ? tr("Annulation défaite.") : r.motif || MOTIFS_DEFAIRE()[r.raison] || tr("Rien n'a été défait."), !r.ok);
  } finally {
    enValidation.delete(c.id);
    finir({ ...c, resultat: r && (r.ok || r.resultat) ? r.resultat : c.resultat });
  }
}

// ---- Après -------------------------------------------------------------------------------------------------------------------------------
// Sous une carte validée : « Préparer le message au client » (qui verrouille le défaire AVANT que le message puisse partir), puis le message, ses deux boutons ;
// Annuler (dans l'heure, tant que le message n'est pas préparé) ; « Défaite » une fois remise.
export function suiteAnnulation(c, { defaire, redessiner }) {
  const r = c.resultat;
  const lien = h("a", { href: `#/dossier/${c.donnees.dossier_id}${c.donnees.entite_id && c.donnees.entite_id !== etat.entiteId ? `?entite=${c.donnees.entite_id}` : ""}` }, tr("Ouvrir le dossier {ref}", { ref: c.donnees.dossier_ref || "" }));
  if (!r) return h("div", { class: "agent-suite" }, h("p", { class: "agent-suite-liens" }, lien));
  if (r.defait_le) return h("div", { class: "agent-suite" }, h("p", { class: "argent-defait" }, tr("Annulation défaite le {date} : le dossier est revenu comme avant.", { date: formatDate(String(r.defait_le).slice(0, 10)) })), h("p", { class: "agent-suite-liens" }, lien));
  const l = lire(c);
  // Le message dit les services réellement annulés (la personne a pu en décocher), pas tous ceux que la carte proposait.
  const annules = Array.isArray(r.services) ? r.services : ((r.defaire || {}).reservations || []).map((x) => x.id);
  const services = (annules.length ? annules : c.donnees.reservation_ids).map((id) => l.reservations.find((x) => x.id === id)).filter(Boolean);
  const tel = ((client(c, l) || {}).telephone) || "";
  const brouillon = (saisies.get(c.id) || {}).message;
  const texteParDefaut = () => (brouillon !== undefined ? brouillon : messagePropose(c, l, { services }));
  if (!r.message_ouvert_le) {
    const marquer = async (e) => {
      const bouton = e.currentTarget;
      bouton.disabled = true;
      try {
        const x = await etat.store.agentAnnulationMessage(c.id);
        if (x && x.ok && x.resultat) redessiner(Object.assign(c, { resultat: x.resultat }));
        else toast(tr("Le message n'a pas pu être préparé : réessayez, rien n'est parti."), true);
      } catch (err) {
        console.error("agent : message", err);
        toast(tr("Le message n'a pas pu être préparé : réessayez, rien n'est parti."), true);
      } finally {
        if (bouton.isConnected) bouton.disabled = false;
      }
    };
    return h(
      "div",
      { class: "actions gauche agent-suite" },
      h("button", { class: "principal", type: "button", onclick: marquer }, icone("whatsapp", 18), tr("Préparer le message au client")),
      peutDefaire(c) ? h("button", { class: "secondaire", type: "button", onclick: (e) => defaire(e.currentTarget) }, tr("Annuler l'annulation")) : null,
      peutDefaire(c) ? h("p", { class: "aide pleine-largeur" }, tr("Une fois le message préparé, l'annulation ne se défait plus d'ici : le client peut le recevoir.")) : null,
      h("p", { class: "agent-suite-liens" }, lien)
    );
  }
  // Le message est préparé : la base l'a noté AVANT de montrer le texte et les boutons.
  const zone = h("textarea", { id: `annulation-envoi-${c.id}`, rows: 7, "aria-label": tr("Message au client"), onchange: (e) => saisies.set(c.id, { ...(saisies.get(c.id) || { decoches: new Set() }), message: e.target.value }) }, texteParDefaut());
  const ouvrir = (e) => {
    e.preventDefault();
    const lienWa = lienMessage(tel, zone.value);
    if (lienWa) window.open(lienWa, "_blank", "noopener");
  };
  return h(
    "div",
    { class: "agent-suite" },
    h("p", { class: "aide" }, tr("Message préparé : l'annulation ne se défait plus d'ici, le client peut le recevoir.")),
    zone,
    h(
      "div",
      { class: "actions gauche" },
      numeroWhatsApp(tel) ? h("button", { class: "principal", type: "button", onclick: ouvrir }, icone("whatsapp", 18), tr("Ouvrir dans WhatsApp")) : h("p", { class: "aide" }, tr("Sans numéro avec indicatif : copiez le message.")),
      h("button", { class: numeroWhatsApp(tel) ? "secondaire" : "principal", type: "button", onclick: async () => { try { await navigator.clipboard.writeText(zone.value); toast(tr("Message copié.")); } catch { toast(tr("Copie impossible dans ce navigateur : sélectionnez le texte à la main."), true); } } }, icone("copier", 18), tr("Copier"))
    ),
    h("p", { class: "agent-suite-liens" }, lien)
  );
}
