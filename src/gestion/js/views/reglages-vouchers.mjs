// Réglages > Vouchers (Secret) ou Booking confirmation (Taxi) : un onglet à part (lot B du 17.11.2026), pour que les autres réglages évoluent
// sans toucher aux vouchers. On y trouve l'en-tête et les textes de fin d'avant, les intitulés imprimés (une clé par ligne, le texte d'aujourd'hui
// en défaut), et pour Taxi la photo du bandeau, le chauffeur des courses et la fenêtre des commissions à demander.
import { h, champ } from "../ui.mjs";
import { etat } from "../etat.mjs";
import { tr, N_, langueActive } from "../i18n.mjs";
import { libelleLicence, responsableDe, voyelle } from "../noms-calc.mjs";
import { GROUPES_VOUCHER, GROUPES_BOOKING, GROUPES_BOOKING_SECRET, GROUPE_FIN, LANGUES_VOUCHER, TABLES, cleReglageTextes, textesAEnregistrer, textesVoucher, textesSeulementEn } from "../textes-voucher.mjs";
import { definirLangueApercu } from "./voucher.mjs";

// Secret (18.11.2026) : sa Booking confirmation des transferts payés au chauffeur reprend le titre et les rubriques de celle de Taxi (sans
// « (all fees included) », que son modèle n'imprime pas) et a ses propres textes.
const groupesBookingSecret = () => [
  { titre: N_("Confirmation de réservation : titre et rubriques"), cles: GROUPES_BOOKING[0].cles.filter(([k]) => k !== "b_tous_frais") },
  // La phrase de paiement du message qui accompagne la Booking confirmation de Secret (le message français livré l'utilise aussi).
  { titre: N_("Message sous la confirmation de réservation"), cles: GROUPES_BOOKING[1].cles.filter(([k]) => k === "m_paiement") },
  ...GROUPES_BOOKING_SECRET,
];
import { chauffeurAChoisir, partenaireDeTaxi } from "../voucher-rapide-calc.mjs";
import { prestataires } from "../apporteurs-calc.mjs";
import { whatsappResponsable as numeroResponsable } from "../documents-reglages-calc.mjs";
import { contexteOrg } from "../contexte-org.mjs";

// Le champ du WhatsApp qui reçoit les vouchers de l'assistante, au nom de la personne responsable : clé `voucher.whatsapp_responsable`
// (lot L7). Tant que l'ancien écran peut tourner (onglet ouvert, service worker), la saisie écrit aussi l'ancienne clé `whatsapp_anais`,
// la seule qu'il lit (relecture R394-04) ; elle se retire au lot de nettoyage.
// L'exemple du champ commence par l'indicatif de l'organisation.
function whatsappResponsable(r, texte, prenom) {
  const nom = prenom || tr("la personne responsable");
  const libelle = voyelle(nom) ? tr("WhatsApp d'{responsable} (reçoit les vouchers saisis)", { responsable: nom }) : tr("WhatsApp de {responsable} (reçoit les vouchers saisis)", { responsable: nom });
  const indicatif = contexteOrg().indicatif;
  const champ_ = texte(libelle, "voucher.whatsapp_responsable", { type: "tel", placeholder: indicatif ? `${indicatif} …` : "", aide: tr("Avec l'indicatif. Sur ordinateur, l'image est copiée et cette conversation s'ouvre ; sur téléphone, un bouton ouvre la conversation après l'envoi de l'image. Vide : la personne à la saisie choisit {responsable} dans WhatsApp.", { responsable: nom }) });
  const el = champ_.querySelector("input");
  if (el) {
    el.value = numeroResponsable(r);
    el.addEventListener("input", () => r.voucher && (r.voucher.whatsapp_anais = el.value));
  }
  return champ_;
}

// « Numéro de licence TAT » : le libellé de licence de l'entreprise (migration 44), « Numéro de licence » sans libellé.
export function numeroLicenceDe(r) {
  const en = langueActive() === "en";
  const l = libelleLicence((r && r.emetteur) || {}, en);
  return tr("Numéro de {licence}", { licence: en ? l : l.charAt(0).toLowerCase() + l.slice(1) });
}
// Le prénom de la personne responsable dans un libellé : « WhatsApp d'Anaïs », « WhatsApp de Mook ».
const responsableReglages = (r) => responsableDe(r, { profils: etat.brut.profils || [], membres: etat.brut.membres || [], roles: etat.brut.roles || [], entiteId: etat.entiteId }).prenom;

// La langue des textes en cours de modification : gardée d'un dessin à l'autre de l'écran des réglages.
let langueChoisieEdition = "en";
// La langue par défaut de l'entreprise (`voucher.langue`) : anglaise tant que personne ne la change.
function langueParDefaut(r, marque) {
  const el = h("select", { id: "vt-langue-defaut" }, LANGUES_VOUCHER.map((l) => h("option", { value: l.code }, l.nom)));
  el.value = LANGUES_VOUCHER.some((l) => l.code === (r.voucher || {}).langue) ? r.voucher.langue : "en";
  el.addEventListener("change", () => {
    r.voucher = r.voucher || {};
    if (el.value === "en") delete r.voucher.langue;
    else r.voucher.langue = el.value;
    marque();
  });
  return el;
}

// `r` : les réglages en cours de modification. `texte`, `image` : les champs liés à un chemin des réglages (reglages.mjs).
// `marque()` : signale une modification. `choixApercuVoucher` : le menu du modèle montré dans l'aperçu.
export function sectionVouchers({ r, taxi, texte, image, marque, choixApercuVoucher }) {
  r.voucher = r.voucher || {};
  r.voucher.textes = r.voucher.textes || {};
  // Le menu de l'aperçu montre le modèle que l'aperçu montre (reglages.mjs) : changer de langue ne le fait pas sauter à un autre.
  if (choixApercuVoucher && "value" in choixApercuVoucher) choixApercuVoucher.value = taxi ? "transfert" : "bateau";

  // La langue dont on modifie les textes (V3) : l'anglais, ou le français livré. Chaque langue a ses textes (`voucher.textes`, `voucher.textes_fr`) et son
  // retour au texte livré ; un texte écrit dans une seule langue ne change pas l'autre.
  let langueEdition = LANGUES_VOUCHER.some((l) => l.code === langueChoisieEdition) ? langueChoisieEdition : "en";
  const textesDe = (langue) => (r.voucher[cleReglageTextes(langue)] = r.voucher[cleReglageTextes(langue)] || {});

  // Une clé par ligne : l'intitulé d'aujourd'hui sert d'étiquette et de texte grisé ; un champ vide garde ce texte.
  const ligneTexte = ([cle, defautEn], { multi = false } = {}) => {
    const id = `vt-${cle}`;
    const defaut = TABLES[langueEdition][cle] ?? defautEn;
    const el = h(multi ? "textarea" : "input", { id, placeholder: defaut, autocomplete: "off", ...(multi ? { rows: 2 } : {}) });
    el.value = textesDe(langueEdition)[cle] || "";
    const retour = h("button", { type: "button", class: "lien retour-texte", hidden: !el.value, title: tr("Revenir au texte livré") }, tr("Texte livré"));
    // Seul ce qui diffère du texte d'origine se garde : un texte identique continue de suivre le défaut.
    el.addEventListener("input", () => {
      r.voucher[cleReglageTextes(langueEdition)] = textesAEnregistrer({ ...textesDe(langueEdition), [cle]: el.value }, langueEdition);
      retour.hidden = !(r.voucher[cleReglageTextes(langueEdition)] || {})[cle];
      majAlerteEn();
      marque();
    });
    retour.addEventListener("click", () => {
      el.value = "";
      el.dispatchEvent(new Event("input"));
    });
    return h("div", { class: "champ" }, h("label", { for: id }, defaut), el, retour);
  };
  // Les textes personnalisés en anglais sans français : dits ici, avec le choix de les saisir en français ou de les reprendre tels quels.
  const alerteEn = h("div", { class: "bandeau-info", role: "status", id: "vt-seulement-en" });
  const majAlerteEn = () => {
    const liste = textesSeulementEn(r, langueEdition, taxi ? true : null);
    alerteEn.hidden = !liste.length;
    alerteEn.replaceChildren(
      ...(liste.length ? [h("p", null, tr("Ces textes sont personnalisés en anglais et n'existent pas en français : le voucher français imprime à leur place le texte livré, qui peut dire autre chose."))] : []),
      ...liste.map(({ cle, texte }) =>
        h(
          "p",
          { class: "ligne-seulement-en" },
          h("strong", null, `${TABLES[langueEdition][cle] || cle}`),
          h("span", null, ` ${tr("Anglais :")} « ${texte} » `),
          h("button", { type: "button", class: "lien", onclick: () => ((document.getElementById(`vt-${cle}`) || {}).value = texte, document.getElementById(`vt-${cle}`) && document.getElementById(`vt-${cle}`).dispatchEvent(new Event("input"))) }, tr("Reprendre tel quel")),
          h("button", { type: "button", class: "lien", onclick: () => { const el = document.getElementById(`vt-${cle}`); if (el) { const d = el.closest("details"); if (d) d.open = true; el.scrollIntoView({ block: "center" }); el.focus(); } } }, tr("Saisir le français"))
        )
      )
    );
  };
  const groupesDe = (groupes) => (langueEdition === "en" ? groupes : [...groupes, ...(taxi ? [] : [GROUPE_FIN])]);
  const blocGroupes = h("div", null);
  const dessinerGroupes = (groupes) => {
    blocGroupes.replaceChildren(...groupesDe(groupes).map((g) => h("details", { class: "aide-repli" }, h("summary", null, tr(g.titre)), h("div", { class: "grille-form" }, g.cles.map((c) => ligneTexte(c, { multi: g === GROUPE_FIN }))))));
  };
  const blocTextes = (groupes) => {
    const choix = h("select", { id: "vt-langue-edition" }, LANGUES_VOUCHER.map((l) => h("option", { value: l.code }, l.nom)));
    choix.value = langueEdition;
    const aide = h("p", { class: "aide" });
    const majAide = () => {
      aide.textContent = tr("Chaque ligne montre le texte livré dans cette langue. Tapez le vôtre pour le remplacer ; un champ vide reprend le texte livré. Chaque voucher sort dans la langue du client : les textes de l'anglais et du français se règlent à part.");
    };
    choix.addEventListener("change", () => {
      langueEdition = choix.value;
      langueChoisieEdition = choix.value;
      definirLangueApercu(choix.value);
      dessinerGroupes(groupes);
      majAide();
      majAlerteEn();
      // L'aperçu à droite se redessine dans cette langue sans compter comme une modification des réglages.
      if (choixApercuVoucher && choixApercuVoucher.dispatchEvent) choixApercuVoucher.dispatchEvent(new Event("change", { bubbles: true }));
    });
    definirLangueApercu(langueEdition);
    dessinerGroupes(groupes);
    majAide();
    majAlerteEn();
    return h("fieldset", null, h("legend", null, taxi ? tr("Textes de la confirmation de réservation") : tr("Textes du voucher")), champ(tr("Langue des textes"), choix), aide, alerteEn, blocGroupes);
  };

  const entete = h(
    "fieldset",
    null,
    h("legend", null, taxi ? tr("Confirmation de réservation") : tr("Vouchers")),
    h("p", { class: "aide" }, tr("Un champ vide reprend la valeur de l'onglet Entreprise (nom, sous-titre, adresse, téléphone) ; le logo est celui de l'onglet Apparence. L'aperçu à droite suit vos modifications. Le nom, le sous-titre et l'adresse s'impriment tels que vous les écrivez, dans toutes les langues.")),
    champ(tr("Langue par défaut des vouchers"), langueParDefaut(r, marque), tr("Celle des vouchers dont le client ou le dossier n'a pas de langue. Un voucher déjà parti garde la sienne.")),
    h("div", { class: "grille-form" }, texte(N_("Nom affiché"), "voucher.nom", { placeholder: r.emetteur.nom }), texte(N_("Sous-titre"), "voucher.sous_titre", { placeholder: r.emetteur.sous_titre || "" }), taxi ? null : texte(numeroLicenceDe(r), "voucher.licence", { aide: tr("Son intitulé (« {intitule} ») se change dans « Textes du voucher ».", { intitule: textesVoucher(r)("licence") }) }), texte(N_("WhatsApp affiché"), "voucher.whatsapp", { placeholder: r.emetteur.telephone }), texte(N_("E-mail affiché"), "voucher.email", { type: "email" })),
    texte(N_("Adresse sur une ligne"), "voucher.adresse", { placeholder: (r.emetteur.adresse || "").split("\n").join(", ") }),
    // Taxi : l'assistante envoie les vouchers de l'écran « Nouveau voucher » à Anaïs, qui les transmet au client.
    taxi ? whatsappResponsable(r, texte, responsableReglages(r)) : null,
    // La Booking confirmation de Taxi a un seul modèle : ni choix de modèle, ni textes de fin (ses textes sont dans le bloc des textes).
    taxi ? null : champ(tr("Modèle de l'aperçu"), choixApercuVoucher),
    taxi ? null : texte(N_("Texte de fin"), "voucher.merci", { multi: true, rows: 2, aide: tr("{entreprise} est remplacé par le nom affiché.") }),
    taxi ? null : texte(N_("Texte de fin des vouchers de transfert"), "voucher.merci_transfert", { multi: true, rows: 2 }),
    taxi ? null : texte(N_("Note des vouchers de transfert"), "voucher.note_transfert", { multi: true, rows: 2 }),
    taxi ? image(N_("Photo du bandeau"), "voucher.bandeau", { maxPx: 1400, aide: tr("En haut de la confirmation de réservation. Sans photo, celle du modèle par défaut.") }) : null
  );

  // L'atelier : les lignes de chaque modèle (afficher, déplacer, renommer), ses propres textes, par genre de service ou partenaire.
  const atelier = h("fieldset", null, h("legend", null, tr("Lignes et textes à vous")), h("p", { class: "aide" }, taxi ? tr("Affichez, déplacez ou renommez chaque ligne de la confirmation de réservation, ajoutez vos phrases.") : tr("Affichez, déplacez ou renommez chaque ligne de chaque modèle, ajoutez vos phrases, pour toute l'entreprise ou pour un genre de service ou un partenaire.")), h("p", null, h("a", { class: "bouton secondaire", href: "#/atelier" }, taxi ? tr("Composer la confirmation") : tr("Composer les vouchers"))));
  return h("div", null, atelier, entete, taxi ? blocCourses({ r, marque }) : null, blocTextes(taxi ? GROUPES_BOOKING : [...GROUPES_VOUCHER, ...groupesBookingSecret()]));
}

// Taxi : à qui vont les courses saisies (et leur commission), et jusqu'où remontent les commissions à demander.
function blocCourses({ r, marque }) {
  r.taxi = r.taxi || {};
  // Une fiche apporteur (migration 68) n'est jamais le chauffeur.
  const actifs = prestataires(etat.db.partenaires).filter((p) => p.actif !== false).sort((a, b) => a.nom.localeCompare(b.nom));
  const deduit = partenaireDeTaxi(etat.db.partenaires, null);
  const alerte = h("p", { class: "ecart-facture", role: "status" });
  const chauffeur = h("select", { id: "taxi-chauffeur" }, h("option", { value: "" }, deduit ? tr("Automatique : {nom}", { nom: deduit.nom }) : tr("Automatique")), actifs.map((p) => h("option", { value: p.id }, p.nom)));
  chauffeur.value = actifs.some((p) => p.id === r.taxi.chauffeur_id) ? r.taxi.chauffeur_id : "";
  const majAlerte = () => {
    alerte.textContent = chauffeurAChoisir(etat.db.partenaires, chauffeur.value || null) ? tr("Plusieurs partenaires actifs : choisissez le chauffeur, sinon les courses vont à « {nom} », deviné d'après son nom.", { nom: deduit ? deduit.nom : "" }) : "";
    alerte.hidden = !alerte.textContent;
  };
  chauffeur.addEventListener("change", () => {
    if (chauffeur.value) r.taxi.chauffeur_id = chauffeur.value;
    else delete r.taxi.chauffeur_id;
    majAlerte();
    marque();
  });
  majAlerte();
  const jours = h("input", { id: "taxi-jours-commission", inputmode: "numeric", autocomplete: "off", placeholder: tr("Toutes"), value: r.taxi.jours_commission ? String(r.taxi.jours_commission) : "" });
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  jours.addEventListener("input", () => {
    const t = jours.value.trim();
    const n = Number(t);
    erreur.textContent = t && !(Number.isInteger(n) && n > 0) ? tr("Un nombre de jours entier, ou vide pour toutes. Tant que ce n'est pas corrigé, la valeur d'avant reste enregistrée.") : "";
    if (!t) delete r.taxi.jours_commission;
    else if (Number.isInteger(n) && n > 0) r.taxi.jours_commission = n;
    marque();
  });
  return h(
    "fieldset",
    null,
    h("legend", null, tr("Courses et commissions")),
    champ(tr("Chauffeur des courses"), chauffeur, tr("Le partenaire qui reçoit les courses saisies sur l'écran de saisie, les courses hors catalogue et les demandes collées. Sa commission est demandée chaque jour.")),
    alerte,
    champ(tr("Commissions à demander : jusqu'à combien de jours en arrière"), jours, tr("Vide : toutes les courses passées sans commission saisie restent dans la liste, même anciennes.")),
    erreur
  );
}
