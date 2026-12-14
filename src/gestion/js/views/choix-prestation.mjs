// Sélecteur de prestations et de trajets de partenaires pour l'éditeur de devis.
// La fenêtre reste ouverte pour enchaîner plusieurs ajouts ; chaque ajout renvoie des lignes prêtes pour le document.
import { etat, nomPartenaire, partenaireDe, netPrestation, netTrajet, modeTaxi, modeExcursions, peut } from "../etat.mjs";
import { lignesSurPlace } from "../taxi-calc.mjs";
import { h, champ, modal, toast } from "../ui.mjs";
import { confirmation } from "../confirmation.mjs";
import { entreeMontant, montrerCompris, montantDuChamp, refuserMontant, refusMontant, refusSaisie } from "./champ-montant.mjs";
import { lireMontant } from "../montant-calc.mjs";
import { formatMontant, SUR_PLACE, arrondi } from "../calc.mjs";
import { FAMILLES, nomFamille, libelleUnite, correspond, filtrerTrajets, ligneDepuisPrestation, lignesDepuisTrajet, ligneLibre, quantiteParDefaut, uniteManquante, periodeSpecifique, proposable, estPrestationOption, optionsDe, ligneOption } from "../partenaires-calc.mjs";
import { prestataires } from "../apporteurs-calc.mjs";
import { prestationEnfant } from "../demande-base.mjs";
import { appliquerModeParDefaut, modeParDefaut, MODELES_VOUCHER, SANS_VOUCHER, TITRES_VOUCHER, typeVoucherDeduit } from "../operations-calc.mjs";
import { tr, pluriel, N_ } from "../i18n.mjs";
import { boutonsUnite } from "./unite-tarif.mjs";
import { tarifAu, saisonsDe } from "../prix-calc.mjs";
import { agesDuTarif, texteAges, mentionDuJour } from "../tarif-infos-calc.mjs";

// `sansCompagnie` : le nom de la compagnie n'est pas répété dans le libellé des trajets (facture de Secret).
// `dossierId` : le dossier auquel on ajoute ; la date et les personnes de son dernier service sont reprises, et le choix des personnes suit.
// `defauts` : { date, adultes, enfants } donnés par l'appelant (une demande collée), qui l'emportent sur le dossier.
export function choisirPrestation({ langue = "", devise = "THB", onAjout, sansCompagnie = false, dossierId = null, defauts = {} }) {
  // Taxi : pas d'horaires de bateaux, l'onglet Trajets n'a rien à montrer.
  const ongletsDispo = [["tarifs", tr("Tarifs")], ...(modeTaxi() ? [] : [["trajets", tr("Trajets")]]), ["libre", tr("Autre prestation")]];
  // Un tarif ou un trajet masqué, ou d'un partenaire masqué, ne se propose pas (audit n° 16).
  // Une option (26.11.2026) ne se vend pas seule : elle se choisit sous son service.
  const proposables = () => etat.db.prestations.filter((x) => proposable(x, etat.db.partenaires) && !estPrestationOption(x));
  const optionsDu = (x) => optionsDe(x.id, etat.db.prestations, etat.db.partenaires);
  let onglet = proposables().length || modeTaxi() ? "tarifs" : "trajets";
  const dernier = dossierId ? etat.db.reservations.filter((r) => r.dossier_id === dossierId).sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""))[0] : null;
  const ctx = { date: defauts.date || (dernier && dernier.date_service) || "", adultes: defauts.adultes ?? (dernier && dernier.personnes ? dernier.personnes.adultes : 0) ?? 0, enfants: defauts.enfants ?? (dernier && dernier.personnes ? dernier.personnes.enfants : 0) ?? 0 };
  // Quantité proposée selon l'unité du tarif : par personne, par adulte, par enfant, sinon une seule.
  const qteDefaut = (x) => quantiteParDefaut(x.unite, ctx);
  // Les services les plus récemment demandés se retrouvent en tête de liste tant qu'on ne cherche rien.
  const cache = {};
  const recents = (cle) => (cache[cle] ||= [...new Set(etat.db.reservations.filter((r) => r[cle]).sort((a, b) => (b.created_at || "").localeCompare(a.created_at || "")).map((r) => r[cle]))].slice(0, 5));
  let ajoutes = 0;
  const date = h("input", { id: "cp-date", type: "date", value: ctx.date, onchange: () => dessiner() });
  // Le prix affiché et ajouté est celui de la date du service et du groupe (périodes et paliers du tarif).
  const groupe = () => (Math.max(0, Number(ctx.adultes) || 0) + Math.max(0, Number(ctx.enfants) || 0)) || null;
  const quand = () => ({ date: date.value, personnes: groupe() });
  const q = h("input", { id: "cp-q", type: "search", placeholder: modeTaxi() ? tr("Aéroport, quai, plage…") : tr("Île, excursion, transfert, compagnie…"), autocomplete: "off", oninput: () => dessiner() });
  const liste = h("ul", { class: "choix-liste" });
  const compte = h("p", { class: "aide" });
  const onglets = h("div", { class: "onglets sous-onglets" }, ongletsDispo.map(([code, libelle]) => h("button", { type: "button", "aria-pressed": code === onglet ? "true" : "false", onclick: (e) => { onglet = code; for (const b of onglets.children) b.setAttribute("aria-pressed", b === e.currentTarget ? "true" : "false"); dessiner(); } }, libelle)));
  const sansPrix = (n) => n === null || n === undefined || n === "";
  // Sans prix de vente : la ligne entre au document sans montant ; elle est marquée pour qu'on pense à le saisir (audit n° 21).
  const prix = (n) => (sansPrix(n) ? h("span", { class: "tag attention" }, tr("prix à saisir")) : formatMontant(n, devise));
  const termine = h("button", { class: "principal", type: "button", onclick: () => void terminer() }, tr("Terminé"));
  // Un tarif par personne avec des enfants au dossier : les adultes au tarif adulte, les enfants au tarif enfant de la base (une ligne chacun, comme
  // « Coller une demande »). Quantité changée à la main : une seule ligne, comme saisie. Sans tarif enfant, les enfants restent au tarif adulte.
  // Les participants du dossier suivent les lignes d'un tarif (18.11.2026) : le libellé dit « 2 adults, 2 children » plutôt que la quantité facturée.
  // Pas quand la quantité d'un tarif par personne a été changée à la main (on ne sait plus qui elle compte), ni pour une location ou un supplément.
  const avecParticipants = (lignes, x, quantite) => {
    const p = { adultes: Math.max(0, Number(ctx.adultes) || 0), enfants: Math.max(0, Number(ctx.enfants) || 0) };
    // Seulement les unités connues : un tarif sans unité garde la lecture d'avant (sa quantité ne dit pas qui elle compte).
    if (!(p.adultes + p.enfants) || x.sur_place || !["pp", "ad", "ch", "grp", "boat", "veh", "ses"].includes(x.unite)) return lignes;
    if (["pp", "ad", "ch"].includes(x.unite) && quantite !== qteDefaut(x)) return lignes;
    return lignes.map((l) => (l.kind === "ligne" ? { ...l, personnes: p } : l));
  };
  const lignesPrestation = (x, quantite) => avecParticipants(lignesTarif(x, quantite), x, quantite);
  const lignesTarif = (x, quantite) => {
    // Une quantité par personne changée à la main dit le groupe.
    const personnes = x.unite === "pp" && (quantite !== qteDefaut(x) || !groupe()) ? quantite : groupe();
    const adulte = ligneDepuisPrestation(x, netPrestation(x), { langue, date: date.value, qte: quantite, devise, personnes });
    const e = ["pp", "ad"].includes(x.unite) && ctx.enfants > 0 && quantite === qteDefaut(x) ? prestationEnfant(x, etat.db.prestations, quand()) : null;
    // Tarif par adulte sans prix enfant : les enfants ne sont pas facturés. On le dit, sans bloquer (offert ou gratuit chez le partenaire, c'est possible).
    if (x.unite === "ad" && ctx.enfants > 0 && quantite === qteDefaut(x) && (!e || sansPrix(e.prix_vente)) && !x.sur_place) toast(tr("Tarif par adulte sans prix enfant : les enfants ne sont pas facturés. Ajoutez le prix enfant dans la fiche de la prestation si besoin."), true);
    if (!e || sansPrix(e.prix_vente)) return [adulte];
    const adultes = ligneDepuisPrestation(x, netPrestation(x), { langue, date: date.value, qte: Math.max(1, ctx.adultes), devise, personnes });
    const enfant = ligneDepuisPrestation(e, netPrestation(e), { langue, date: date.value, qte: ctx.enfants, devise, personnes });
    return [adultes, { ...enfant, libelle: `${adultes.libelle}, ${langue === "en" ? "child" : "enfant"}`, intro: `(${langue === "en" ? "per child" : "par enfant"})` }];
  };
  // Le mode de règlement de l'option : exactement celui de son service (absent s'il est absent).
  const avecModeDe = (l, parent) => {
    const { paye_sur_place: _ancien, ...reste } = l;
    return parent.paye_sur_place === undefined ? reste : { ...reste, paye_sur_place: parent.paye_sur_place };
  };
  const ajoute = (lignes, nom) => {
    // Chaque service prend le mode de règlement habituel de son partenaire (chez nous ou sur place). Une option suit le mode de son service.
    const reglees = modeTaxi() ? lignesSurPlace(lignes) : appliquerModeParDefaut(lignes, partenaireDe);
    const parId = new Map(reglees.map((l) => [l.id, l]));
    onAjout(reglees.map((l) => (l.option_de && parId.has(l.option_de) ? avecModeDe(l, parId.get(l.option_de)) : l)));
    ajoutes++;
    termine.textContent = pluriel(ajoutes, N_("Terminé · {n} ajouté"), N_("Terminé · {n} ajoutés"));
    toast(tr("{nom} ajouté au document.", { nom }));
  };
  const noteBas = h("p", { class: "aide" }, langue === "en" ? tr("Document en anglais : le libellé anglais de la prestation est utilisé quand il existe.") : tr("Le libellé, le prix de vente et l'unité viennent de la base partenaires. Le net reste attaché à la ligne pour calculer la marge."));

  // Onglet « Autre prestation » : un service qui n'est pas dans la base, saisi à la main mais avec sa réservation et son voucher.
  const libelleLibre = h("input", { id: "cp-l-nom", autocomplete: "off" });
  const prixLibre = entreeMontant({ id: "cp-l-prix" });
  const qteLibre = h("input", { id: "cp-l-qte", type: "number", min: "1", step: "1", value: 1, inputmode: "numeric", oninput: () => (qteLibreTouchee = true) });
  // Prix par groupe ou par personne (Jérémy, 18.11.2026 : un tuk-tuk à 1 200 pour le groupe devenait 4 800 avec la quantité 4).
  // Par groupe, le choix sûr par défaut : quantité 1, le prix saisi est le total. Par personne : la quantité suit les participants, modifiable.
  // Les participants (adultes, enfants) sont gardés sur la ligne : ce sont eux que le libellé, le voucher et la Booking confirmation montrent.
  let qteLibreTouchee = false;
  const choixMode = (valeur, texte, coche) => h("label", { class: "case" }, h("input", { type: "radio", name: "cp-l-mode", value: valeur, checked: coche, onchange: () => majModePrix() }), texte);
  const choixGroupe = choixMode("grp", tr("Prix par groupe"), true);
  const choixPersonne = choixMode("pp", tr("Prix par personne"), false);
  const parPersonne = choixPersonne.querySelector("input");
  const nbLibre = (x) => Math.max(0, Math.floor(Number(x) || 0));
  const majQteLibre = () => {
    if (!qteLibreTouchee) qteLibre.value = Math.max(1, nbLibre(adultesLibre.value) + nbLibre(enfantsLibre.value));
  };
  const adultesLibre = h("input", { id: "cp-l-adultes", type: "number", min: "0", step: "1", inputmode: "numeric", value: ctx.adultes || "", oninput: majQteLibre });
  const enfantsLibre = h("input", { id: "cp-l-enfants", type: "number", min: "0", step: "1", inputmode: "numeric", value: ctx.enfants || "", oninput: majQteLibre });
  const aidePrixLibre = h("p", { class: "aide" });
  const aideNetLibre = h("p", { class: "aide" });
  const champQteLibre = champ(tr("Quantité"), qteLibre, tr("Le nombre de personnes facturées."));
  const majModePrix = () => {
    const pp = parPersonne.checked;
    champQteLibre.hidden = !pp;
    aidePrixLibre.textContent = pp ? tr("Par personne.") : tr("Le prix total pour le groupe.");
    aideNetLibre.textContent = pp ? tr("Par personne, ce que le partenaire facture à l'agence. Vide s'il n'est pas connu.") : tr("Pour le groupe, ce que le partenaire facture à l'agence. Vide s'il n'est pas connu.");
    majQteLibre();
  };
  const partenaireLibre = h("select", { id: "cp-l-part" }, h("option", { value: "" }, tr("Aucun partenaire")), prestataires(etat.db.partenaires).filter((p) => p.actif !== false).sort((a, b) => a.nom.localeCompare(b.nom)).map((p) => h("option", { value: p.id }, p.nom)));
  // Lot B (17.11.2026, audit n° 23) : le net, pour que la marge ne compte pas toute la vente, et le modèle de voucher, choisi plutôt que deviné
  // d'après les mots du libellé (« van », « speedboat »). Le net ne part jamais sur la facture : il rejoint la table protégée des nets.
  const avecNetLibre = peut("partenaires.nets");
  const netLibre = entreeMontant({ id: "cp-l-net" });
  const avecModeleLibre = modeExcursions() && !modeTaxi();
  const modeleLibre = h("select", { id: "cp-l-modele" });
  const majModeleLibre = () => {
    const auto = typeVoucherDeduit({ libelle: libelleLibre.value }, null, partenaireDe(partenaireLibre.value || null));
    const garde = modeleLibre.value;
    modeleLibre.replaceChildren(h("option", { value: "" }, auto ? tr("Automatique : {modele}", { modele: TITRES_VOUCHER[auto] }) : tr("Automatique : pas de voucher")), ...MODELES_VOUCHER.map((m) => h("option", { value: m }, TITRES_VOUCHER[m])), h("option", { value: SANS_VOUCHER }, tr("Pas de voucher")));
    modeleLibre.value = garde;
  };
  majModeleLibre();
  libelleLibre.addEventListener("change", majModeleLibre);
  partenaireLibre.addEventListener("change", majModeleLibre);
  // Payé sur place (INV-2026-035, 18.11.2026 : le voucher disait « Payment Pending » alors que les clients payaient le tuk-tuk en espèces) :
  // la case suit le mode habituel du partenaire choisi et se change à la main. Cochée, le voucher dit « Pay on Arrival ».
  const surPlaceLibre = h("input", { type: "checkbox", id: "cp-l-surplace" });
  const surPlaceDuPartenaire = () => modeParDefaut(partenaireDe(partenaireLibre.value || null)) === SUR_PLACE;
  partenaireLibre.addEventListener("change", () => (surPlaceLibre.checked = surPlaceDuPartenaire()));
  const erreurLibre = h("p", { class: "erreur-form", role: "alert" });
  let refusLibre = ""; // raison du dernier montant refusé, dite par la question « Pas encore ajouté »
  // Rend vrai quand la prestation est partie au document ; sinon le message est sous le formulaire et le focus sur le champ en cause.
  const ajouterLibre = () => {
    erreurLibre.textContent = "";
    refusLibre = "";
    const refus = (message, champEnCause) => ((erreurLibre.textContent = message), champEnCause.focus(), false);
    // Montant illisible : la raison est sous le champ (montantDuChamp) ; elle est gardée pour la question « Pas encore ajouté ».
    const refusLu = (champEnCause) => ((refusLibre = refusSaisie(champEnCause.value, lireMontant(champEnCause.value).erreur)), false);
    if (!libelleLibre.value.trim()) return refus(tr("Indiquez le nom de la prestation."), libelleLibre);
    const prixLu = montantDuChamp(prixLibre, lireMontant);
    if (prixLu === null) return refus(tr("Indiquez le prix de vente, 0 si la prestation est offerte."), prixLibre);
    if (prixLu === undefined) return refusLu(prixLibre);
    const netLu = !avecNetLibre ? null : montantDuChamp(netLibre, lireMontant);
    if (netLu === undefined) return refusLu(netLibre);
    if (parPersonne.checked && !(Number(qteLibre.value) >= 1)) return refus(tr("Indiquez la quantité, au moins 1."), qteLibre);
    const personnes = { adultes: nbLibre(adultesLibre.value), enfants: nbLibre(enfantsLibre.value) };
    const l = ligneLibre({ libelle: libelleLibre.value, prix: prixLu, qte: qteLibre.value, partenaire_id: partenaireLibre.value, date: date.value, par: parPersonne.checked ? "pp" : "grp", personnes });
    if (netLu !== null) l.net = netLu;
    if (avecModeleLibre && modeleLibre.value) l.modele_voucher = modeleLibre.value;
    // Taxi : tout est payé au chauffeur (lignesSurPlace). Ailleurs, la case l'emporte sur le mode du partenaire.
    if (!modeTaxi()) {
      if (surPlaceLibre.checked) l.paye_sur_place = true;
      else if (surPlaceDuPartenaire()) l.paye_sur_place = false;
    }
    ajoute([l], l.libelle);
    libelleLibre.value = "";
    prixLibre.value = "";
    prixLibre.dispatchEvent(new Event("valeur-posee"));
    qteLibreTouchee = false;
    majQteLibre();
    netLibre.value = "";
    netLibre.dispatchEvent(new Event("valeur-posee"));
    surPlaceLibre.checked = surPlaceDuPartenaire();
    modeleLibre.value = "";
    majModeleLibre();
    libelleLibre.focus();
    return true;
  };
  const formulaireLibre = h(
    "form",
    {
      class: "choix-libre",
      novalidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        ajouterLibre();
      },
    },
    h("p", { class: "aide" }, tr("Pour une prestation qui n'est pas dans la base. Elle va sur la facture avec sa réservation et son voucher. Pour la retrouver à chaque fois, créez-la plutôt dans la fiche du partenaire.")),
    champ(tr("Prestation"), libelleLibre, tr("Le nom tel que le client le lira sur la facture.")),
    h("div", { class: "choix-mode-prix", role: "radiogroup", "aria-label": tr("Prix") }, choixGroupe, choixPersonne),
    h("div", { class: "grille-form compacte" }, champ(tr("Adultes"), adultesLibre), champ(tr("Enfants"), enfantsLibre)),
    h("div", { class: "grille-form compacte" }, h("div", { class: "champ" }, h("label", { for: "cp-l-prix" }, tr("Prix de vente ({devise})", { devise })), prixLibre, aidePrixLibre), champQteLibre),
    champ(tr("Partenaire (facultatif)"), partenaireLibre, tr("Celui qui réalise la prestation, s'il y en a un.")),
    modeTaxi() ? null : h("label", { class: "case" }, surPlaceLibre, tr("Payé sur place par le client, au prestataire ou au chauffeur")),
    avecNetLibre ? h("div", { class: "champ" }, h("label", { for: "cp-l-net" }, tr("Net ({devise})", { devise })), netLibre, aideNetLibre) : null,
    avecModeleLibre ? champ(tr("Modèle de voucher"), modeleLibre, tr("Automatique : deviné d'après le nom. Choisissez-le si la déduction se trompe.")) : null,
    erreurLibre,
    h("div", { class: "actions" }, h("button", { class: "principal", type: "submit" }, tr("Ajouter")))
  );
  majModePrix();
  montrerCompris(prixLibre, devise, lireMontant);
  if (avecNetLibre) montrerCompris(netLibre, devise, lireMontant);
  const qte = (id, valeur, libelle, noter) => h("label", { class: "choix-qte" }, h("span", null, libelle), h("input", { id, type: "number", min: "0", step: "1", value: valeur, inputmode: "numeric", oninput: (e) => noter(e.target.value) }));
  // Ce qui est choisi et pas encore ajouté (05.12.2026 : « Terminé » le jetait sans prévenir). Les quantités tapées vivent ici, pas dans
  // les champs : la liste se redessine à chaque recherche, date ou onglet.
  const qteTarif = new Map(); // prestation → quantité tapée
  const touches = new Set(); // prestations modifiées (quantité, option) et pas encore ajoutées
  const qteTrajet = new Map(); // trajet → { adultes, enfants } tapés ; gardés après l'ajout, les champs les montrent encore
  const trajetsTouches = new Set(); // trajets modifiés et pas encore ajoutés
  const quantiteTarif = (x) => (x.sur_place ? 1 : Number(qteTarif.get(x.id) ?? qteDefaut(x)));
  const personnesTrajet = (t) => qteTrajet.get(t.id) || { adultes: ctx.adultes || 1, enfants: ctx.enfants };

  // Une rangée de tarif : touchée, elle se déplie (quantité, options, « Ajouter ») ; une seule à la fois, l'état gardé en redessinant.
  let deplie = null;
  const choixOptions = new Map(); // prestation → Map(option → { coche, prix })
  const etatOption = (x, o) => {
    if (!choixOptions.has(x.id)) choixOptions.set(x.id, new Map());
    const m = choixOptions.get(x.id);
    if (!m.has(o.id)) m.set(o.id, { coche: false, prix: "", tape: false });
    const st = m.get(o.id);
    // Tant qu'on n'a pas tapé son prix, l'option suit le prix de la date.
    if (!st.tape) {
      const v = tarifAu(o, quand()).prix_vente;
      st.prix = v === null || v === undefined ? "" : String(arrondi(Number(v)));
    }
    return st;
  };
  const ajouterTarif = (x) => {
    const quantite = quantiteTarif(x);
    if (x.unite === "sup" && !x.sur_place && !(quantite > 0)) return toast(tr("Aucune personne supplémentaire : rien à ajouter. Indiquez combien de personnes dépassent les deux premières."), true), false;
    const lignes = lignesPrestation(x, quantite);
    const parent = lignes.find((l) => l.kind === "ligne") || null;
    const choisies = optionsDu(x).filter((o) => etatOption(x, o).coche);
    for (const o of choisies) {
      const lu = lireMontant(etatOption(x, o).prix);
      if (lu.erreur === undefined) continue;
      const champO = document.getElementById(`cp-o-${x.id}-${o.id}`);
      if (champO && lu.erreur !== "vide") refuserMontant(champO, refusMontant(lu.erreur));
      return toast(tr("Indiquez le prix de l'option « {nom} », 0 si elle est offerte.", { nom: o.libelle }), true), false;
    }
    const lignesOptions = parent ? choisies.map((o) => ligneOption(o, parent, netPrestation(o), { langue, unitaire: lireMontant(etatOption(x, o).prix).valeur, personnes: { adultes: ctx.adultes, enfants: ctx.enfants } })) : [];
    ajoute([...lignes, ...lignesOptions], x.sur_place ? tr("Note sur les frais de parc") : choisies.length ? `${x.libelle} + ${choisies.map((o) => o.libelle).join(" + ")}` : x.libelle);
    choixOptions.delete(x.id);
    qteTarif.delete(x.id);
    touches.delete(x.id);
    if (deplie === x.id) deplie = null;
    dessiner();
    return true;
  };
  const ajouterTrajet = (t) => {
    const p = personnesTrajet(t);
    const adultes = Number(p.adultes) || 0;
    const enfants = Number(p.enfants) || 0;
    if (enfants > 0 && (t.prix_enfant === null || t.prix_enfant === undefined)) return toast(tr("Ce trajet n'a pas de tarif enfant : les enfants ne seraient pas facturés. Ajoutez le tarif enfant au partenaire ou mettez-les en adultes."), true), false;
    const l = lignesDepuisTrajet(t, netTrajet(t), { langue, date: date.value, adultes, enfants, compagnie: sansCompagnie ? "" : nomPartenaire(t.partenaire_id) });
    if (!l.length) return toast(tr("Indiquez au moins un adulte ou un enfant."), true), false;
    ajoute(l.map((x) => ({ ...x, personnes: { adultes, enfants } })), `${t.de} → ${t.vers}`);
    trajetsTouches.delete(t.id);
    return true;
  };
  function rangeeTarif(x) {
    const d = x.details || {};
    const options = optionsDu(x);
    const ouvert = deplie === x.id;
    const mention = mentionDuJour(x, quand());
    const tete = h(
      "button",
      {
        class: "choix-tete",
        type: "button",
        "aria-expanded": ouvert ? "true" : "false",
        onclick: () => {
          deplie = ouvert ? null : x.id;
          // Refermer une rangée, c'est y renoncer.
          if (ouvert) (touches.delete(x.id), qteTarif.delete(x.id));
          dessiner();
          if (!ouvert) montrerRangee();
        },
      },
      h("span", { class: "choix-texte" }, h("strong", null, x.libelle), h("span", null, [nomPartenaire(x.partenaire_id), x.groupe, d.horaires || d.capacite || d.duree].filter(Boolean).join(" · ")), texteAges(agesDuTarif(x, partenaireDe(x.partenaire_id))) ? h("span", null, texteAges(agesDuTarif(x, partenaireDe(x.partenaire_id)))) : null, mention ? h("span", { class: "choix-options-nb" }, mention) : saisonsDe(x).length && !date.value ? h("span", { class: "choix-options-nb" }, tr("Le prix change avec la saison : choisissez la date")) : null, options.length ? h("span", { class: "choix-options-nb" }, pluriel(options.length, N_("{n} option"), N_("{n} options"))) : null),
      h("span", { class: "choix-prix" }, h("strong", null, prix(tarifAu(x, quand()).prix_vente)), h("span", null, x.sur_place ? tr("à payer sur place") : libelleUnite(x.unite)))
    );
    if (!ouvert) return h("li", { class: "choix" }, tete);
    const nb = (Number(ctx.adultes) || 0) + (Number(ctx.enfants) || 0);
    const sansUnite = uniteManquante(x) ? h("div", { class: "choix-sans-unite", role: "note" }, h("p", { class: "aide" }, nb > 1 ? tr("Ce tarif n'a pas d'unité : son prix compte une seule fois pour {n} personnes. Choisissez son unité.", { n: nb }) : tr("Ce tarif n'a pas d'unité : son prix compte une seule fois. Choisissez son unité.")), boutonsUnite(x, dessiner)) : null;
    const champQte = x.sur_place ? null : qte(`cp-q-${x.id}`, qteTarif.get(x.id) ?? qteDefaut(x), tr("Quantité"), (v) => (qteTarif.set(x.id, v), touches.add(x.id)));
    const blocOptions = options.length
      ? h(
          "fieldset",
          { class: "cp-options" },
          h("legend", null, tr("Options")),
          options.map((o) => {
            const st = etatOption(x, o);
            const coche = h("input", { type: "checkbox", id: `cp-oc-${x.id}-${o.id}`, checked: st.coche, "aria-label": tr("Option {nom}", { nom: o.libelle }), onchange: (e) => ((st.coche = e.target.checked), touches.add(x.id)) });
            // Un prix changé à la main coche l'option : on ne tape pas un prix pour une option qu'on ne prend pas.
            const prixO = entreeMontant({ class: "cp-option-prix", id: `cp-o-${x.id}-${o.id}`, value: st.prix, "aria-label": tr("Prix de l'option {nom}", { nom: o.libelle }), oninput: (e) => ((st.prix = e.target.value), (st.tape = true), (st.coche = true), (coche.checked = true), touches.add(x.id)) });
            const blocPrix = h("span", { class: "montant-bloc" }, prixO);
            montrerCompris(prixO, devise, lireMontant);
            return h("label", { class: "cp-option", for: `cp-oc-${x.id}-${o.id}` }, coche, h("span", { class: "cp-option-nom" }, h("strong", null, o.libelle)), h("span", { class: "cp-option-prix-bloc" }, "+", blocPrix, h("span", null, libelleUnite(o.unite))));
          })
        )
      : null;
    return h(
      "li",
      { class: "choix deplie" },
      tete,
      // Safari ne tient pas compte du bouton collé quand il passe au champ suivant : le champ est ramené au-dessus (marge dans app.css).
      h("div", { class: "choix-detail", onfocusin: (e) => e.target.tagName === "INPUT" && e.target.scrollIntoView({ block: "nearest" }) }, sansUnite, champQte, blocOptions, h("button", { class: "principal", type: "button", onclick: () => void ajouterTarif(x) }, x.sur_place ? tr("Ajouter la note") : tr("Ajouter")))
    );
  }

  function dessiner() {
    liste.replaceChildren();
    const libre = onglet === "libre";
    formulaireLibre.hidden = !libre;
    for (const x of [liste, compte, q.parentNode, noteBas]) if (x) x.hidden = libre;
    if (libre) return;
    if (onglet === "tarifs") {
      // Un service se trouve aussi par le nom de l'une de ses options (« Kradan » trouve le 4 Islands privé).
      const lignes = proposables()
        .filter((x) => correspond(`${x.libelle} ${x.libelle_en} ${x.groupe} ${nomFamille(x.famille)} ${nomPartenaire(x.partenaire_id)} ${optionsDu(x).map((o) => `${o.libelle} ${o.libelle_en}`).join(" ")}`, q.value))
        .sort((a, b) => FAMILLES.findIndex(([c]) => c === a.famille) - FAMILLES.findIndex(([c]) => c === b.famille) || nomPartenaire(a.partenaire_id).localeCompare(nomPartenaire(b.partenaire_id)) || (a.ordre || 0) - (b.ordre || 0));
      compte.textContent = pluriel(lignes.length, N_("{n} tarif."), N_("{n} tarifs."));
      const frequents = q.value.trim() ? [] : recents("prestation_id").map((id) => lignes.find((x) => x.id === id)).filter(Boolean);
      const ordre = frequents.length ? [...frequents, ...lignes.filter((x) => !frequents.includes(x))] : lignes;
      let famille = null;
      for (const x of ordre) {
        const groupe = frequents.includes(x) ? "recent" : x.famille;
        if (groupe !== famille) {
          famille = groupe;
          liste.append(h("li", { class: "choix-groupe" }, groupe === "recent" ? tr("Récemment demandés") : nomFamille(groupe)));
        }
        liste.append(rangeeTarif(x));
      }
    } else {
      const lignes = filtrerTrajets(etat.db.trajets, { date: date.value, q: q.value, nomPartenaire, partenaires: etat.db.partenaires });
      compte.textContent = date.value ? pluriel(lignes.length, N_("{n} départ à cette date."), N_("{n} départs à cette date.")) : pluriel(lignes.length, N_("{n} départ."), N_("{n} départs."));
      const frequentsT = q.value.trim() ? [] : recents("trajet_id").map((id) => lignes.find((t) => t.id === id)).filter(Boolean);
      const ordreT = frequentsT.length ? [...frequentsT, ...lignes.filter((t) => !frequentsT.includes(t))] : lignes;
      if (frequentsT.length) liste.append(h("li", { class: "choix-groupe" }, tr("Récemment demandés")));
      for (const t of ordreT) {
        const p = personnesTrajet(t);
        const noter = (cle) => (v) => (qteTrajet.set(t.id, { ...personnesTrajet(t), [cle]: v }), trajetsTouches.add(t.id));
        liste.append(
          h(
            "li",
            { class: "choix", "data-trajet": t.id },
            h("div", { class: "choix-texte" }, h("strong", null, `${t.de} → ${t.vers}, ${t.depart}`), h("span", null, [nomPartenaire(t.partenaire_id), t.mode, t.duree, periodeSpecifique(t.periode)].filter(Boolean).join(" · "))),
            h("div", { class: "choix-prix" }, h("strong", null, prix(t.prix_adulte)), h("span", null, t.prix_enfant !== null && t.prix_enfant !== undefined ? tr("enfant {prix}", { prix: prix(t.prix_enfant) }) : tr("par adulte"))),
            h("div", { class: "choix-actions" }, qte(`cp-a-${t.id}`, p.adultes, tr("Adultes"), noter("adultes")), qte(`cp-c-${t.id}`, p.enfants, tr("Enfants"), noter("enfants")), h("button", { class: "principal petit", type: "button", onclick: () => void ajouterTrajet(t) }, tr("Ajouter")))
          )
        );
      }
    }
    if (!liste.children.length) liste.append(h("li", { class: "choix-vide" }, tr("Rien ne correspond. Essayez un autre mot, une autre date ou l'autre onglet.")));
  }
  // La rangée dépliée vient dans la zone qui défile ; plus haute qu'elle, son début se cale en haut et « Ajouter » reste collé en bas (app.css).
  // Zone très basse : le titre de la rangée la remplit presque seul, on avance encore jusqu'au bouton.
  const montrerRangee = (li = liste.querySelector("li.deplie")) => {
    if (!li) return;
    li.scrollIntoView({ block: "nearest" });
    const bouton = li.querySelector(".choix-detail > .principal");
    if (bouton) bouton.scrollIntoView({ block: "nearest" });
  };
  const choisirOnglet = (code) => {
    onglet = code;
    ongletsDispo.forEach(([c], i) => onglets.children[i].setAttribute("aria-pressed", c === code ? "true" : "false"));
    dessiner();
  };
  // Un élément en attente : son nom, comment le ramener sous les yeux, comment l'ajouter (faux : refusé, le message est à l'écran). Celui du
  // formulaire est sous ses derniers champs, souvent hors de vue : il part aussi en bandeau.
  const enAttente = () => {
    const tarifs = proposables()
      .filter((x) => (x.id === deplie || touches.has(x.id)) && !(x.unite === "sup" && !x.sur_place && !(quantiteTarif(x) > 0)))
      .map((x) => ({
        nom: x.libelle,
        montrer: () => {
          deplie = x.id;
          choisirOnglet("tarifs");
          if (!liste.querySelector("li.deplie")) (q.value = ""), dessiner();
          montrerRangee();
        },
        ajouter: () => ajouterTarif(x),
      }));
    const departs = filtrerTrajets(etat.db.trajets, { date: date.value, q: "", nomPartenaire, partenaires: etat.db.partenaires })
      .filter((t) => trajetsTouches.has(t.id) && Number(personnesTrajet(t).adultes) + Number(personnesTrajet(t).enfants) > 0)
      .map((t) => ({
        nom: `${t.de} → ${t.vers}, ${t.depart}`,
        montrer: () => {
          choisirOnglet("trajets");
          const li = () => liste.querySelector(`li[data-trajet="${t.id}"]`);
          if (!li()) (q.value = ""), dessiner();
          montrerRangee(li());
        },
        ajouter: () => ajouterTrajet(t),
      }));
    const libre = libelleLibre.value.trim() || prixLibre.value !== "" || netLibre.value !== "" ? [{ nom: libelleLibre.value.trim() || tr("Autre prestation"), montrer: () => choisirOnglet("libre"), ajouter: () => ajouterLibre() || (toast(erreurLibre.textContent || refusLibre, true), false) }] : [];
    return [...tarifs, ...departs, ...libre];
  };
  // Pose la question et fait ce qui est répondu. Vrai : la fenêtre peut se fermer.
  const reglerAttente = async () => {
    const attente = enAttente();
    const un = attente.length === 1;
    const reponse = await confirmation(({ fin, annuler }) =>
      modal(
        tr("Pas encore ajouté"),
        h(
          "div",
          { class: "modal-corps cp-question" },
          h("p", null, un ? tr("« {nom} » n'est pas encore ajouté.", { nom: attente[0].nom }) : tr("Pas encore ajoutés : {noms}.", { noms: attente.map((a) => a.nom).join(" · ") })),
          h(
            "div",
            { class: "actions" },
            h("button", { type: "button", class: "secondaire", onclick: () => fin("sans") }, tr("Fermer sans ajouter")),
            h("button", { type: "button", class: "principal", onclick: () => fin("ajouter") }, un ? tr("Ajouter et fermer") : tr("Tout ajouter et fermer"))
          )
        ),
        { protege: false, ferme: annuler }
      )
    );
    if (reponse !== "ajouter") return reponse === "sans";
    // Au premier refus on s'arrête : la fenêtre reste, sur l'élément à corriger. La rangée seulement ouverte est notée d'abord : montrer un
    // autre tarif la refermerait, et un refus l'abandonnerait.
    if (deplie) touches.add(deplie);
    return attente.every((a) => (a.montrer(), a.ajouter()));
  };
  const terminer = async () => {
    if (!enAttente().length || (await reglerAttente())) fermer();
  };
  dessiner();
  const fermer = modal(
    tr("Prestation d'un partenaire"),
    h(
      "div",
      { class: "modal-corps choix-prestation" },
      // En haut, fixes : la recherche, la date et les onglets. Seule la liste (ou le formulaire « Autre prestation ») défile.
      h("div", { class: "cp-haut" }, h("div", { class: "grille-form" }, h("div", { class: "champ cp-recherche" }, h("label", { for: "cp-q" }, tr("Rechercher")), q), h("div", { class: "champ" }, h("label", { for: "cp-date" }, tr("Date du service (facultatif)")), date)), onglets),
      h("div", { class: "cp-corps" }, formulaireLibre, compte, liste, noteBas),
      h("div", { class: "barre-modal" }, termine)
    ),
    // La croix, Échap, le fond et le retour arrière posent la même question que « Terminé ».
    { large: true, plein: true, protege: false, retenue: { attend: () => enAttente().length > 0, demander: reglerAttente } }
  );
  // Au doigt, le clavier ne s'ouvre pas tout seul : la liste se parcourt d'abord, la recherche se touche quand on veut.
  if (!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches)) setTimeout(() => q.focus(), 50);
  return fermer;
}
