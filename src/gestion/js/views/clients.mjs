import { etat, inserer, modifier, modifierProtege, supprimer, nomClient, naviguer, resumeDossier, resumes, reglages, reglagesDe, peut, corbeilleDossiers, modeExcursions, modeTaxi, recharger, clientParId, clientEtranger, etiquetteClient, clientsPartages, partageClientsPermis, nomEntreprise, sigleDe, entiteActive, poserGarde } from "../etat.mjs";
import { zoneEffacer } from "./effacer-fiche.mjs";
import { h, champ, modal, confirmer, toast, icone, erreurChamp } from "../ui.mjs";
import { formatMontant, formatDate } from "../calc.mjs";
import { pastille, vide, introuvable, voyageTexte } from "./commun.mjs";
import { chargerListesCss } from "./listes-css.mjs";
import { triColonnes } from "./tri-colonnes.mjs";
import { TRANCHE, boutonPlus } from "./plus.mjs";
import { teteSection, champCherche, filtresBoutons, jourRelatif, menuGestes } from "./listes-commun.mjs";
import { poserOrigine } from "../fiche-origine.mjs";
import { aRendre, infosLigne } from "../dossiers-liste-calc.mjs";
import { demanderArbitrage } from "./conflit.mjs";
import { clientCorrespond } from "../dossiers-recherche-calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { clientsProches } from "../demande-base.mjs";
import { verifierTelephoneClient, numerosClient, telephoneLisible, chambreDeLAdresse, adresseAvecChambre, peutFusionnerClients, messageTelephone } from "../client-calc.mjs";
import { servicesSuivantAdresse, fusionClients } from "../dossier-gestes-calc.mjs";
import { aujourdhui } from "../calc.mjs";
import { selecteurClient } from "./selecteur-client.mjs";
import { dossiersAilleurs } from "../partage-clients-calc.mjs";
import { civiliteImprimee } from "../documents-reglages-calc.mjs";
import { blocChampsPropres, texteChampsPropres } from "./champs.mjs";
import { boutonCopier } from "./copier.mjs";
import { appliquerFormulaire } from "./ecrans-formulaires.mjs";
import { colonnesDe, colonnesChoisies, triDeDepart } from "../ecrans-listes-calc.mjs";
import { contexteListes, cleListe, barreVues, quandChampsPrets, texteCourt } from "./ecrans-listes.mjs";

// Fiche partagée par une autre entreprise (migration 46) : le sigle de son entreprise à côté du nom.
const etiquette = (c) => {
  const s = etiquetteClient(c);
  return s ? h("span", { class: "etiquette-partage", title: tr("Fiche de {entreprise}, partagée : un changement se voit des deux côtés.", { entreprise: nomEntreprise(c.entite_id) }) }, s) : null;
};

function formulaireClient(client, apres, { ouvrirExistant = null } = {}) {
  // Une entreprise qui n'imprime pas de civilité (réglage `documents.civilite`, lot L7) : le champ n'apparaît pas et la valeur déjà
  // enregistrée reste telle quelle (rien n'est imposé). Sinon, la civilité garde sa liste et sa première valeur par défaut.
  // Une fiche partagée par une autre entreprise (ZTP ouverte dans Secret) garde la forme de son entreprise : civilité, adresse postale.
  const etrangere = clientEtranger(client);
  const reglagesFiche = etrangere ? reglagesDe(client.entite_id) : reglages();
  const sansCivilite = !civiliteImprimee(reglagesFiche);
  const civilites = [...reglagesFiche.listes.civilites];
  if (client.civilite && !civilites.includes(client.civilite)) civilites.push(client.civilite);
  const civ = h("select", { id: "c-civ" }, sansCivilite ? [h("option", { value: client.civilite || "" }, client.civilite || "")] : civilites.map((x) => h("option", { value: x }, tr(x))));
  civ.value = sansCivilite ? client.civilite || "" : client.civilite || civilites[0] || "";
  const prenom = h("input", { id: "c-prenom", value: client.prenom || "" });
  const nom = h("input", { id: "c-nom", value: client.nom || "", required: true });
  const tel = h("input", { id: "c-tel", type: "tel", value: client.telephone || "" });
  const email = h("input", { id: "c-email", type: "email", value: client.email || "" });
  // Secret : l'hôtel et la chambre, que les vouchers impriment. La chambre reste rangée dans l'adresse (« Baiyok Hotel, Room 6 »).
  const avecChambre = !etrangere && modeExcursions() && !modeTaxi();
  const lu = avecChambre ? chambreDeLAdresse(client.adresse) : { adresse: client.adresse || "", chambre: "" };
  const adresse = h("textarea", { id: "c-adr", rows: avecChambre ? 2 : 3 });
  adresse.value = lu.adresse;
  const chambre = h("input", { id: "c-chambre", value: lu.chambre, autocomplete: "off", placeholder: "12" });
  const notes = h("textarea", { id: "c-notes", rows: 2 });
  notes.value = client.notes || "";
  // Champs de l'agence (migration 187) : placés avant les notes, seulement si l'organisation en a.
  const modifiable = etrangere ? partageClientsPermis(client.entite_id) : peut("clients.ecrire");
  const propres = blocChampsPropres("client", client, { ancre: notes, lectureSeule: !modifiable });
  // Nouveau client : une fiche au même numéro ou au même nom est annoncée avant d'enregistrer. Rien n'est bloqué (une famille partage un numéro).
  const dejaLa = ouvrirExistant && !client.id ? h("div", { class: "cf-deja", role: "status" }) : null;
  const chercherDouble = () => {
    const connus = [...etat.db.clients, ...clientsPartages()].filter((c, i, t) => !c.nom_seul && t.findIndex((x) => x.id === c.id) === i);
    const trouves = clientsProches({ telephone: tel.value, nom: `${prenom.value} ${nom.value}`.trim() }, connus).slice(0, 3);
    dejaLa.replaceChildren(...trouves.map(({ client: c, raison }) => h("p", null,
      raison === "telephone" ? tr("{nom} a déjà ce numéro.", { nom: nomClient(c) }) : tr("Une fiche existe déjà au nom de {nom}.", { nom: nomClient(c) }),
      " ",
      h("button", { type: "button", class: "lien", onclick: () => ouvrirExistant(c.id) }, tr("Ouvrir sa fiche"))
    )));
  };
  if (dejaLa) for (const x of [prenom, nom, tel]) x.addEventListener("input", chercherDouble);
  const formulaire = h(
    "form",
    {
      class: "formulaire",
      onsubmit: async (e) => {
        e.preventDefault();
        // Un numéro saisi ou modifié doit avoir son indicatif (+41, +33, +66…) : il sert à appeler et à écrire sur WhatsApp, l'indicatif n'est jamais deviné.
        const verif = verifierTelephoneClient(tel.value, client.telephone);
        erreurChamp(tel, "");
        if (!verif.ok) {
          erreurChamp(tel, messageTelephone(verif.raison, verif.proposition));
          return tel.focus();
        }
        if (!propres.verifier()) return;
        const valeurs = { civilite: civ.value, prenom: prenom.value.trim(), nom: nom.value.trim(), telephone: verif.valeur, email: email.value.trim(), adresse: avecChambre ? adresseAvecChambre(adresse.value, chambre.value) : adresse.value.trim(), notes: notes.value.trim(), ...propres.valeurs() };
        // Seuls les champs changés partent : un autre champ modifié entre-temps par quelqu'un d'autre n'est pas écrasé.
        const changes = client.id ? Object.fromEntries(Object.entries(valeurs).filter(([k, v]) => (client[k] || "") !== v)) : valeurs;
        let c;
        try {
          c = client.id ? (Object.keys(changes).length ? await modifierProtege("clients", client.id, changes, { base: client, arbitrer: arbitrerClient(client) }) : client) : await inserer("clients", valeurs);
        } catch (err) {
          if (err.annule) return toast(err.message, true);
          throw err;
        }
        toast(tr("Client enregistré."));
        // Hôtel ou chambre changés : les services à venir copiés de l'ancien hôtel sont proposés à la mise à jour (vouchers, feuille du jour).
        // Une fiche partagée (ZTP) a une adresse postale : elle ne donne pas le lieu de pickup des services d'ici.
        if (client.id && "adresse" in changes && !etrangere) await suivreAdresse(client, changes.adresse);
        apres(c);
      },
    },
    h("div", { class: "grille-form" }, sansCivilite ? null : champ(tr("Civilité"), civ), champ(tr("Prénom"), prenom), champ(tr("Nom"), nom), champ(tr("Téléphone"), tel), champ("E-mail", email, tr("Pour votre usage, il n'apparaît pas sur les documents."))),
    // Tout près du nom et du numéro : au téléphone, il se voit pendant la saisie.
    dejaLa,
    avecChambre
      ? h("div", { class: "grille-form" }, champ(tr("Hôtel ou adresse"), adresse), champ(tr("Numéro de chambre"), chambre, tr("Imprimé sur les vouchers quand le pickup est à cet hôtel.")))
      : champ(etrangere ? tr("Adresse (fiche {sigle})", { sigle: sigleDe(client.entite_id) }) : modeExcursions() ? tr("Adresse") : tr("Adresse, telle qu'elle doit apparaître sur le devis"), adresse, etrangere ? tr("L'adresse de la fiche {sigle}. Le lieu de pickup se note sur chaque service.", { sigle: sigleDe(client.entite_id) }) : null),
    champ(tr("Notes"), notes),
    modifiable ? h("div", { class: "actions" }, h("button", { class: "principal", type: "submit" }, tr("Enregistrer le client"))) : null
  );
  if (!modifiable) {
    for (const x of formulaire.querySelectorAll("input, textarea")) x.type === "checkbox" ? (x.disabled = true) : (x.readOnly = true);
    for (const x of formulaire.querySelectorAll("select")) x.disabled = true;
    formulaire.classList.add("lecture-seule");
    formulaire.prepend(h("p", { class: "aide" }, tr("Lecture seule : votre rôle ne permet pas de modifier les clients.")));
  }
  // Les réglages de l'agence sur ce formulaire (« Personnaliser »), avant de noter l'état de départ. Jamais sur la fiche partagée d'une autre
  // entreprise : ses champs masqués et obligatoires ne sont pas ceux d'ici.
  if (!etrangere) appliquerFormulaire("client", formulaire, { nouveau: !client.id, lien: modifiable });
  // Quelque chose a-t-il changé depuis l'ouverture ? Les champs de la fiche d'un côté, ceux de l'agence (posés ensuite) de l'autre.
  const saisie = () => JSON.stringify([civ, prenom, nom, tel, email, adresse, chambre, notes].map((x) => x.value));
  const depart = saisie();
  formulaire.modifie = () => saisie() !== depart || propres.modifie();
  return formulaire;
}

// « Nouveau client » : le bouton de la liste, la palette « / » et la touche « n » (coque-actions.mjs).
export function ouvrirNouveauClient() {
  if (!peut("clients.ecrire") || document.querySelector(".modal-fond")) return;
  chargerListesCss();
  const aller = (id) => (fermer(), naviguer(`#/client/${id}`));
  const fermer = modal(tr("Nouveau client"), h("div", { class: "modal-corps" }, formulaireClient({}, (c) => aller(c.id), { ouvrirExistant: aller })));
}

// Peut-on corriger cette fiche ? Mêmes droits que la fiche client : « clients.ecrire » ; une fiche partagée par une autre entreprise (ZTP),
// seulement l'administration qui l'utilise ici. Jamais un client dont on ne voit que le nom (l'assistante).
export const peutModifierFiche = (c) => !!c && !c.nom_seul && (clientEtranger(c) ? partageClientsPermis(c.entite_id) : peut("clients.ecrire"));

// « Modifier la fiche client » depuis un autre écran (Modifier le dossier, 18.11.2026) : la fiche dans une fenêtre par-dessus, l'écran
// d'en dessous et sa saisie restent. Une fiche ZTP ouverte dans Secret ou Taxi est la fiche unique de ZTP. `apres(client)` après l'enregistrement.
export function ouvrirFicheClientModal(client, apres = () => {}) {
  if (!peutModifierFiche(client)) return;
  const sigle = etiquetteClient(client);
  const fermer = modal(
    sigle ? tr("Fiche client ({sigle})", { sigle }) : tr("Fiche client"),
    h(
      "div",
      { class: "modal-corps" },
      sigle ? h("p", { class: "bandeau-partage", role: "note" }, tr("Fiche de {source} : la modifier ici la modifie aussi dans {source}.", { source: nomEntreprise(client.entite_id) })) : null,
      formulaireClient(client, (c) => {
        fermer();
        apres(c);
      })
    )
  );
}

// Le lieu de pickup est copié de la fiche client à la création du service : un hôtel ou une chambre changés après coup n'y arrivaient pas.
async function suivreAdresse(client, adresse) {
  if (!peut("dossiers.ecrire")) return;
  const dossiers = new Set(etat.db.dossiers.filter((d) => d.client_id === client.id && !d.annule).map((d) => d.id));
  const aSuivre = servicesSuivantAdresse({ avant: client.adresse, apres: adresse, reservations: etat.db.reservations.filter((r) => dossiers.has(r.dossier_id)), aujourdhui: aujourdhui() });
  if (!aSuivre.length) return;
  const noms = aSuivre.slice(0, 3).map((x) => x.reservation.libelle).join(", ") + (aSuivre.length > 3 ? "…" : "");
  const nouveau = String(adresse || "").split("\n")[0].trim();
  const question = pluriel(aSuivre.length, N_("{n} service à venir part encore de l'ancien hôtel ({noms}). Mettre son lieu de pickup à « {nouveau} » ? Le voucher et la feuille du jour suivront."), N_("{n} services à venir partent encore de l'ancien hôtel ({noms}). Mettre leur lieu de pickup à « {nouveau} » ? Les vouchers et la feuille du jour suivront."), { noms, nouveau });
  if (!(await confirmer(question, tr("Mettre à jour les services"), false, tr("Garder l'ancien lieu")))) return;
  try {
    for (const { reservation, champs } of aSuivre) await modifier("reservations", reservation.id, champs);
    toast(pluriel(aSuivre.length, N_("{n} service mis à jour."), N_("{n} services mis à jour.")));
  } catch (err) {
    toast(tr("Un service n'a pas pu être mis à jour : {message}", { message: err.message }), true);
  }
}

// Fusionner une autre fiche dans celle-ci : ses dossiers passent ici, les champs vides d'ici prennent les siens, puis elle disparaît.
// On garde la fiche ouverte ; pour garder l'autre, on ouvre l'autre fiche.
// Une fiche partagée par une autre entreprise (ZTP) choisie ici : c'est elle qui est gardée, cette fiche-ci y est rattachée (doublon d'avant le partage).
function ouvrirFusion(client, propose = null) {
  const sel = selecteurClient({ id: "fusion-client", libelle: tr("Fiche à fusionner dans celle-ci"), valeur: propose || "", surChangement: () => majResume() });
  // `autre` : la fiche choisie. `garde` : celle qui reste (cette fiche, ou la fiche partagée choisie).
  const choisie = () => (sel.valeur && sel.valeur !== client.id ? clientParId(sel.valeur) : null);
  const sens = (autre) => (clientEtranger(autre) ? { garde: autre, absorbe: client } : { garde: client, absorbe: autre });
  const resume = h("div", { class: "fusion-resume", "aria-live": "polite" });
  const bouton = h("button", { type: "button", class: "danger", disabled: true }, tr("Fusionner"));
  const majResume = () => {
    const autre = choisie();
    bouton.disabled = !autre;
    if (!autre) return resume.replaceChildren(sel.valeur === client.id ? h("p", { class: "erreur-form" }, tr("Choisissez une autre fiche que celle-ci.")) : null);
    const { garde, absorbe } = sens(autre);
    const n = etat.db.dossiers.filter((d) => d.client_id === absorbe.id).length;
    const repris = Object.keys(fusionClients(garde, absorbe)).filter((k) => k !== "notes").map((k) => tr(ETIQUETTES_CLIENT[k]).toLowerCase());
    resume.replaceChildren(
      h("ul", null,
        clientEtranger(garde) ? h("li", null, tr("Cette fiche est rattachée à la fiche {sigle} de {garde} : une seule fiche pour les deux entreprises.", { sigle: sigleDe(garde.entite_id), garde: nomClient(garde) })) : null,
        h("li", null, pluriel(n, N_("{n} dossier de {autre} passe sur {garde}."), N_("{n} dossiers de {autre} passent sur {garde}."), { autre: nomClient(absorbe), garde: nomClient(garde) })),
        repris.length ? h("li", null, tr("Champs vides repris de l'autre fiche : {champs}.", { champs: repris.join(", ") })) : h("li", null, tr("Les coordonnées de cette fiche restent telles quelles.")),
        absorbe.notes ? h("li", null, tr("Ses notes s'ajoutent à celles de cette fiche.")) : null,
        h("li", null, tr("La fiche de {autre} est ensuite supprimée.", { autre: nomClient(absorbe) }))
      )
    );
  };
  bouton.addEventListener("click", async () => {
    const autre = choisie();
    if (!autre) return;
    const { garde, absorbe } = sens(autre);
    bouton.disabled = true;
    try {
      // Un dossier de l'autre fiche dans la corbeille ne pourrait plus être restauré sans elle (même garde-fou que la suppression).
      const enCorbeille = (await corbeilleDossiers().catch(() => [])).filter((x) => x.ligne && x.ligne.client_id === absorbe.id);
      if (enCorbeille.length) {
        bouton.disabled = false;
        return toast(tr("L'autre fiche a un dossier dans la corbeille ({refs}) : restaurez-le (Réglages, corbeille) avant la fusion.", { refs: enCorbeille.map((x) => x.ligne.ref).join(", ") }), true);
      }
      await etat.store.fusionnerClients({ garder: garde.id, absorbe: absorbe.id, patch: fusionClients(garde, absorbe) });
      await recharger();
      fermer();
      toast(tr("Fiches fusionnées : {nom} garde tous les dossiers.", { nom: nomClient(garde) }));
      naviguer(`#/client/${garde.id}`);
    } catch (err) {
      bouton.disabled = false;
      toast(/fusionner_clients|function .* does not exist|PGRST202/i.test(err.message) ? tr("La base n'a pas encore la fusion des clients : la migration de fusion doit d'abord être appliquée.") : tr("Fusion impossible : {message}", { message: err.message }), true);
    }
  });
  const fermer = modal(
    tr("Fusionner avec une autre fiche"),
    h("div", { class: "modal-corps" },
      h("p", { class: "aide" }, tr("Pour un client saisi deux fois. Cette fiche-ci est gardée ; ouvrez l'autre fiche si c'est elle que vous voulez garder.")),
      sel.noeud,
      resume,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), bouton)
    ),
    { protege: false }
  );
  majResume();
}

// Deux personnes sur la même fiche client : un champ changé des deux côtés est soumis au choix, le reste se garde.
const ETIQUETTES_CLIENT = { civilite: N_("Civilité"), prenom: N_("Prénom"), nom: N_("Nom"), telephone: N_("Téléphone"), email: N_("E-mail"), adresse: N_("Adresse"), notes: N_("Notes"), champs: N_("Champs de l'agence") };
const arbitrerClient = (client) => ({ conflits, par }) => demanderArbitrage({ conflits, par, titreFiche: tr("La fiche de {nom}", { nom: nomClient(client) }), etiquettes: Object.fromEntries(Object.entries(ETIQUETTES_CLIENT).map(([k, v]) => [k, tr(v)])) });

// Liste des clients, dessinée comme la maquette D (refonte fidèle, 07.12.2026) : titre moyen, recherche « Nom, téléphone, hôtel » et
// « Nouveau client » sur la ligne du titre, filtres avec leur compte (Tous, Doivent encore, Doublons), ligne des totaux, puis une ligne dense
// par client (nom, téléphone et hôtel, dossiers, prochaine date, reste à payer). Au bureau un tableau dans sa boîte, avec son pied.
const memoClients = new Map();
const TELEPHONE = "not all and (min-width: 900px), (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse)";

// Les chiffres de chaque client d'ici : ses dossiers, ce qui reste à payer et à rendre (par devise), sa prochaine date de service.
function chiffresClients() {
  const ajd = aujourdhui();
  const parClient = new Map();
  const prochaine = new Map();
  const dossierClient = new Map(etat.db.dossiers.map((d) => [d.id, d.client_id]));
  for (const r of resumes()) {
    const x = parClient.get(r.dossier.client_id) || { n: 0, reste: new Map(), rendre: new Map() };
    x.n += 1;
    const dev = r.devise || "";
    // Seul un dossier accepté doit quelque chose : un devis envoyé ne compte pas.
    if ((r.statut === "accepte" || r.statut === "acompte") && r.reste > 0) x.reste.set(dev, (x.reste.get(dev) || 0) + r.reste);
    const rendre = aRendre(r.dossier);
    if (rendre > 0) x.rendre.set(dev, (x.rendre.get(dev) || 0) + rendre);
    if (!r.dossier.annule && r.dossier.date_depart && r.dossier.date_depart >= ajd) {
      const avant = prochaine.get(r.dossier.client_id);
      if (!avant || r.dossier.date_depart < avant) prochaine.set(r.dossier.client_id, r.dossier.date_depart);
    }
    parClient.set(r.dossier.client_id, x);
  }
  for (const s of etat.db.reservations || []) {
    if (s.statut === "annule" || !s.date_service || s.date_service < ajd) continue;
    const c = dossierClient.get(s.dossier_id);
    if (!c) continue;
    const avant = prochaine.get(c);
    if (!avant || s.date_service < avant) prochaine.set(c, s.date_service);
  }
  return { parClient, prochaine, ajd };
}
const sommeTexte = (m) => [...m].map(([dev, v]) => formatMontant(v, dev)).join(" · ");
// Combien de fiches sont dessinées, gardé d'une visite à l'autre : au retour d'une fiche, la liste est aussi longue qu'avant.
const limiteClients = new Map();

export function listeClients() {
  chargerListesCss();
  const filtre = memoClients.get(etat.entiteId) || memoClients.set(etat.entiteId, { q: "", vue: "tous" }).get(etat.entiteId);
  const voir = peut("finances.voir");
  const mobile = () => matchMedia(TELEPHONE).matches;
  const { parClient, prochaine, ajd } = chiffresClients();
  const hotel = (c) => (c.adresse || "").split("\n").filter(Boolean)[0] || "";
  const ligne = (c) => {
    const x = parClient.get(c.id) || { n: 0, reste: new Map(), rendre: new Map() };
    return { c, nom: nomClient(c), n: x.n, reste: x.reste, rendre: x.rendre, doit: [...x.reste.values()].some((v) => v > 0), prochaine: prochaine.get(c.id) || "", hotel: hotel(c) };
  };
  // Les fiches d'ici, et les fiches partagées (ZTP) que des dossiers d'ici utilisent, étiquetées. Jamais un client dont on ne voit que le nom.
  const tous = etat.db.clients.filter((c) => !c.nom_seul).map(ligne).sort((a, b) => a.nom.localeCompare(b.nom));
  // Doublons : même numéro ou même nom qu'une autre fiche (la fusion se fait dans la fiche, jamais seule).
  // Un index par numéro (ses 8 derniers chiffres) et par nom simplifié : un seul passage, même avec des milliers de fiches.
  const enDouble = new Set();
  const cles = new Map();
  const simple = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  for (const x of tous) {
    const tel = String(x.c.telephone || "").replace(/\D/g, "").slice(-8);
    const nom = simple(`${x.c.prenom || ""} ${x.c.nom || ""}`);
    for (const k of [tel.length >= 8 ? `t:${tel}` : "", nom.length > 3 ? `n:${nom}` : ""].filter(Boolean)) cles.set(k, [...(cles.get(k) || []), x.c.id]);
  }
  for (const ids of cles.values()) if (ids.length > 1) ids.forEach((id) => enDouble.add(id));
  const VUES = [["tous", tr("Tous"), () => true], ...(voir ? [["doit", tr("Doivent encore"), (x) => x.doit]] : []), ["doublons", tr("Doublons"), (x) => enDouble.has(x.c.id)]];
  if (!VUES.some(([k]) => k === filtre.vue)) filtre.vue = "tous";
  const corps = h("div", { class: "lst-corps" });
  const outils = h("div", { class: "lst-outils" });
  const filtresB = h("div", { class: "lst-filtres-zone" });
  const nouveau = !peut("clients.ecrire") ? null : () => h("button", { class: "secondaire petit lst-nouveau", type: "button", onclick: ouvrirNouveauClient }, mobile() ? tr("Nouveau") : tr("Nouveau client"));
  const surSaisie = (v) => ((filtre.q = v), limiteClients.delete(etat.entiteId), dessiner());
  const cherche = (id) => champCherche({ id, valeur: filtre.q, placeholder: modeExcursions() || modeTaxi() ? tr("Nom, téléphone, hôtel") : tr("Nom, téléphone, ville"), libelle: tr("Rechercher un client"), surSaisie });
  // Créé une fois : redessiner la liste à chaque lettre ne doit pas faire perdre le champ (et le clavier) au téléphone.
  const chercheTel = cherche("cli-recherche-tel");

  function totaux(lignes) {
    const nb = h("span", { class: "lst-nb" }, pluriel(lignes.length, N_("{n} client"), N_("{n} clients")));
    if (!voir) return [nb];
    const rendre = new Map(), reste = new Map();
    for (const x of lignes) {
      for (const [d, v] of x.rendre) rendre.set(d, (rendre.get(d) || 0) + v);
      for (const [d, v] of x.reste) reste.set(d, (reste.get(d) || 0) + v);
    }
    const doivent = lignes.filter((x) => x.doit).length;
    return [nb, rendre.size ? h("span", { class: "alerte" }, tr("À rembourser"), " ", h("strong", null, sommeTexte(rendre))) : null, doivent ? h("span", { class: "du" }, pluriel(doivent, N_("{n} doit encore"), N_("{n} doivent encore")), " ", h("strong", null, sommeTexte(reste))) : null].filter(Boolean);
  }
  const quand = (x) => (x.prochaine ? jourRelatif(x.prochaine, ajd) : tr("Aucune"));
  // Tri par en-tête (07.12.2026), au téléphone par « Trier par ». Le reste à payer se range par devise puis par montant, jamais des devises additionnées ;
  // sans le droit de voir les finances, ni colonne ni tri sur l'argent.
  const montantTri = (x) => {
    const [d, v] = [...(x.rendre.size ? x.rendre : x.reste).entries()].filter(([, m]) => m > 0).sort((a, b) => a[0].localeCompare(b[0]))[0] || [];
    return d ? `${d} ${v.toFixed(2).padStart(14, "0")}` : null;
  };
  const spec = colonnesDe("clients", contexteListes());
  const colonnes = () => colonnesChoisies(cleListe(), "clients", contexteListes());
  const triReglage = () => {
    const t = triDeDepart(cleListe(), "clients", contexteListes());
    return t ? { cle: t.cle, decroissant: t.sens < 0 } : null;
  };
  const tri = triColonnes({
    id: `clients|${etat.entiteId}`,
    depart: triReglage(),
    colonnes: [
      { cle: "nom", titre: tr("Client"), valeur: (x) => x.nom },
      { cle: "tel", titre: tr("Téléphone"), valeur: (x) => x.c.telephone || null },
      { cle: "n", titre: tr("Dossiers"), valeur: (x) => x.n },
      { cle: "prochaine", titre: tr("Prochaine date"), valeur: (x) => x.prochaine || null },
      ...(voir ? [{ cle: "reste", titre: tr("Reste à payer"), valeur: montantTri }] : []),
      ...spec.filter((c) => c.extra).map((c) => ({ cle: c.cle, titre: c.titre, valeur: c.valeur })),
    ],
    surChangement: () => dessiner(),
  });

  function dessiner() {
    const garde = (VUES.find(([k]) => k === filtre.vue) || VUES[0])[2];
    const lignes = tri.trier(tous.filter((x) => garde(x) && clientCorrespond({ nom: x.nom, telephone: x.c.telephone, autres: [x.c.email, x.c.adresse, texteChampsPropres("client", x.c)] }, filtre.q)));
    const compte = (g) => tous.filter(g).length;
    const options = VUES.map(([k, l, g]) => ({ valeur: k, libelle: l, n: compte(g) }));
    const choisir = (v) => ((filtre.vue = v), limiteClients.delete(etat.entiteId), dessiner());
    outils.replaceChildren(...[h("div", { class: "lst-rangee seul" }, chercheTel, nouveau ? nouveau() : h("span")), h("div", { class: "lst-boutons-tel" }, filtresBoutons({ libelle: tr("Filtrer"), principaux: options, valeur: filtre.vue, onchange: choisir })), h("div", { class: "lst-somme" }, ...totaux(lignes))]);
    filtresB.replaceChildren(filtresBoutons({ libelle: tr("Filtrer"), principaux: options, valeur: filtre.vue, onchange: choisir }));
    ordreClients = lignes.map((x) => x.c.id);
    if (!lignes.length) return corps.replaceChildren(h("div", { class: "lst-vide" }, h("p", null, etat.db.clients.length ? tr("Aucun client ne correspond") : tr("Aucun client")), h("p", { class: "aide" }, etat.db.clients.length ? tr("Essayez une autre recherche.") : tr("Les clients se créent avec leur premier dossier, ou avec le bouton ci-dessus."))));
    // La première tranche seulement ; les totaux, l'ordre et la recherche portent toujours sur toutes les fiches.
    const limite = limiteClients.get(etat.entiteId) || TRANCHE;
    const vus = lignes.slice(0, limite);
    const suite = () => boutonPlus(lignes.length - vus.length, () => (limiteClients.set(etat.entiteId, limite + TRANCHE), dessiner()));
    const reste = (x) => (voir && x.rendre.size ? h("strong", { class: "alerte" }, sommeTexte(x.rendre)) : voir && x.doit ? h("strong", { class: "du" }, sommeTexte(x.reste)) : null);
    const dossiersTexte = (x) => (x.n ? pluriel(x.n, N_("{n} dossier"), N_("{n} dossiers")) : tr("Aucun dossier"));
    const ajouts = (x) => {
      const textes = colonnes().filter((c) => c.extra).map((c) => texteCourt(c, x)).filter(Boolean);
      return textes.length ? h("span", { class: "l2 doux" }, textes.join(" · ")) : null;
    };
    if (mobile()) {
      corps.replaceChildren(tri.selecteur({ partout: true }), h("ul", { class: "lst-liste" }, vus.map((x) => h("li", null, h("a", { href: `#/client/${x.c.id}`, onclick: () => noterDepuisListe(x.c.id) },
        h("span", { class: "l1" }, h("strong", null, x.nom, etiquette(x.c)), reste(x)),
        x.c.telephone || x.hotel ? h("span", { class: "l2" }, [telephoneLisible(x.c.telephone), x.hotel].filter(Boolean).join(" · ")) : null,
        ajouts(x),
        h("span", { class: "l3" }, h("span", null, dossiersTexte(x)), x.prochaine ? h("span", null, tr("Prochaine date · {date}", { date: quand(x) })) : null)
      )))), ...[suite()].filter(Boolean));
      return;
    }
    const dispo = {
      nom: [tri.entete("nom", tr("Client")), (x) => h("td", null, h("a", { class: "fort", href: `#/client/${x.c.id}`, onclick: () => noterDepuisListe(x.c.id) }, x.nom), etiquette(x.c), x.hotel ? h("small", null, x.hotel) : null)],
      tel: [tri.entete("tel", tr("Téléphone"), "col-tel"), (x) => h("td", { class: "col-tel num" }, telephoneLisible(x.c.telephone) || h("span", { class: "doux" }, tr("Sans numéro")))],
      n: [tri.entete("n", tr("Dossiers"), "montant col-n"), (x) => h("td", { class: "montant col-n" }, x.n ? String(x.n) : h("span", { class: "doux" }, tr("Aucun")))],
      prochaine: [tri.entete("prochaine", tr("Prochaine date"), "col-date"), (x) => h("td", { class: `col-date${x.prochaine ? "" : " doux"}` }, quand(x))],
      reste: voir ? [tri.entete("reste", tr("Reste à payer"), "montant col-reste"), (x) => h("td", { class: "montant col-reste" }, reste(x))] : null,
    };
    // Les colonnes choisies, dans leur ordre.
    const cols = colonnes().map((c) => (c.extra ? [tri.entete(c.cle, c.titre, "col-extra"), (x) => h("td", { class: "col-extra" }, c.texte(x))] : dispo[c.cle])).filter(Boolean);
    corps.replaceChildren(
      h("div", { class: "lst-boite avec-pied" }, h("table", { class: "lst-table lst-clients" },
        h("thead", null, h("tr", null, cols.map(([th]) => th))),
        h("tbody", null, vus.map((x) => h("tr", { class: "ligne", onclick: (e) => !e.target.closest("a, button") && (noterDepuisListe(x.c.id), naviguer(`#/client/${x.c.id}`)) }, cols.map(([, td]) => td(x)))))
      )),
      h("div", { class: "lst-pied", role: "status" }, ...totaux(lignes)),
      ...[suite()].filter(Boolean)
    );
  }
  const barreV = barreVues({
    liste: "clients",
    filtres: () => ({ vue: filtre.vue, q: filtre.q, tri: { cle: tri.ordre().cle, sens: tri.ordre().decroissant ? -1 : 1 } }),
    appliquer: (v) => {
      filtre.vue = (v && v.filtres && v.filtres.vue) || "tous";
      if (!VUES.some(([k]) => k === filtre.vue)) filtre.vue = "tous";
      filtre.q = (v && v.filtres && v.filtres.q) || "";
      for (const c of racine.querySelectorAll("input[type=search]")) c.value = filtre.q;
      tri.poser(triReglage());
      limiteClients.delete(etat.entiteId);
      dessiner();
    },
    apres: () => (tri.poser(triReglage()), naviguer(location.hash)),
  });
  const racine = h(
    "div",
    { class: "lst lst-clients-ecran", "data-titre": tr("Clients"), "data-large": "1" },
    teteSection({ titre: tr("Clients"), droite: h("div", { class: "lst-droite-bureau" }, cherche("cli-recherche"), nouveau ? nouveau() : null) }),
    outils,
    filtresB,
    barreV.noeud,
    corps
  );
  dessiner();
  quandChampsPrets("clients", () => racine.isConnected && naviguer(location.hash));
  return racine;
}

// L'ordre des clients de la dernière liste affichée : les flèches de la fiche le suivent.
let ordreClients = [];

// D'où vient la fiche client. Avec l'API Navigation du navigateur, l'entrée d'avant le dit : la liste des clients (flèches), une fiche dossier
// (sa référence), un autre écran (« Retour »). Sans elle, la liste le note à l'ouverture d'un client ; sinon l'entrée d'avant de l'outil, sinon la liste.
const CLE_DEPUIS_LISTE = "gestion-client-depuis-liste";
const noterDepuisListe = (id) => {
  try {
    sessionStorage.setItem(CLE_DEPUIS_LISTE, id);
  } catch {
    /* stockage refusé : la fiche se fie à l'historique */
  }
};
// Lu une fois (puis effacé) : arrivé plus tard sur la fiche par un autre chemin, le client ne passe pas pour ouvert depuis la liste. Le verdict
// reste attaché à l'entrée de l'historique, le temps qu'un enregistrement redessine la fiche.
let verdictListe = null;
const lireDepuisListe = () => {
  const entree = (history.state || {}).gestionEntree || 0;
  if (verdictListe && verdictListe.entree === entree) return verdictListe.id;
  let id = null;
  try {
    id = sessionStorage.getItem(CLE_DEPUIS_LISTE);
    sessionStorage.removeItem(CLE_DEPUIS_LISTE);
  } catch {
    /* stockage refusé */
  }
  verdictListe = { entree, id };
  return id;
};
function origineFicheClient(id) {
  const nav = typeof window !== "undefined" ? window.navigation : null;
  let avant = null;
  if (nav && nav.currentEntry && typeof nav.entries === "function") {
    const e = nav.entries()[nav.currentEntry.index - 1];
    avant = e && e.url ? new URL(e.url).hash || "#/" : "";
  }
  if (avant === null) {
    if (lireDepuisListe() === id) return { libelle: tr("Clients"), href: "#/clients", liste: true, precedent: ((history.state || {}).gestionEntree || 0) > 1 };
    return ((history.state || {}).gestionEntree || 0) > 1 ? { libelle: tr("Retour"), href: null, liste: false } : { libelle: tr("Clients"), href: "#/clients", liste: true };
  }
  if (!avant || /^#\/clients(\?|$)/.test(avant)) return { libelle: tr("Clients"), href: avant || "#/clients", liste: true, precedent: !!avant };
  const m = avant.match(/^#\/dossier\/([\w-]+)/);
  if (m) {
    const d = etat.db.dossiers.find((x) => x.id === m[1]);
    return { libelle: d ? d.ref : tr("Dossier"), href: avant, liste: false, precedent: true };
  }
  return { libelle: tr("Retour"), href: avant, liste: false, precedent: true };
}
// Revenir : l'entrée d'avant quand c'est l'origine (l'écran retrouve son état), sinon son adresse.
function revenir(o) {
  if (!o.href || o.precedent) return history.back();
  location.hash = o.href;
}

// L'onglet ouvert de chaque fiche client (Dossiers ou Coordonnées), gardé pendant la visite : le retour depuis un dossier le retrouve.
const ongletFiche = new Map();

export function ficheClient(id) {
  const client = clientParId(id);
  if (!client) return introuvable(tr("Client introuvable"), tr("Il a peut-être été supprimé."), h("a", { class: "bouton secondaire", href: "#/clients" }, tr("Retour aux clients")));
  // Client d'une autre entreprise dont la personne ne voit que le nom (sur un dossier d'ici) : sa fiche n'est pas ouverte ici.
  if (client.nom_seul) return vide(nomClient(client), tr("Ce client a sa fiche dans une autre entreprise. Son nom figure sur vos dossiers et vos vouchers ; ses coordonnées sont réservées à l'administration."), h("a", { class: "bouton secondaire", href: "#/clients" }, tr("Retour aux clients")));
  chargerListesCss();
  const etrangere = clientEtranger(client);
  const voir = peut("finances.voir");
  const ajd = aujourdhui();
  const dossiers = etat.db.dossiers.filter((d) => d.client_id === id).map((d) => resumeDossier(d.id)).sort((a, b) => (b.dossier.date_depart || b.dossier.created_at || "").localeCompare(a.dossier.date_depart || a.dossier.created_at || ""));
  // Numéro d'un client : l'indicatif du pays n'est jamais deviné (un 079 suisse n'est pas un +66). L'appel marche avec le numéro local tel quel, WhatsApp demande l'international.
  const { appel: tel, whatsapp: waNumero } = numerosClient(client.telephone);
  // Un autre client avec le même numéro ou le même nom : probablement la même personne saisie deux fois.
  // Une fiche d'ici peut aussi avoir son double dans une entreprise qui partage ses fiches (ZTP) : on l'y rattache. Une fiche partagée
  // ouverte ici ne se compare qu'avec sa propre entreprise, là-bas.
  const doublons = etrangere ? [] : clientsProches({ telephone: client.telephone, nom: `${client.prenom || ""} ${client.nom || ""}` }, [...etat.db.clients, ...clientsPartages()].filter((c, i, t) => c.id !== id && !c.nom_seul && t.findIndex((x) => x.id === c.id) === i));
  const fusion = !etrangere && peutFusionnerClients(peut);
  // Les dossiers de ce client dans les entreprises avec qui sa fiche est partagée : en lecture, sans aucun montant.
  const ailleurs = etrangere ? [] : dossiersAilleurs({ clientId: id, entiteId: etat.entiteId, dossiers: etat.brut.dossiers, reservations: etat.brut.reservations, entites: etat.brut.entites });
  // La fiche dossier ouverte d'ici revient sur cette fiche (« ‹ Fiche client »), ses flèches suivent les dossiers de la liste ci-dessous.
  poserOrigine({ libelle: N_("Fiche client"), href: `#/client/${id}`, ids: dossiers.map((r) => r.dossier.id) });
  // Totaux de la fiche, par devise (jamais d'addition entre devises) ; les dossiers annulés ou sans suite n'y comptent pas.
  const total = new Map(), reste = new Map();
  for (const r of dossiers) {
    if (r.statut === "annule" || r.statut === "sans_suite") continue;
    total.set(r.devise || "", (total.get(r.devise || "") || 0) + (r.total || 0));
    if ((r.statut === "accepte" || r.statut === "acompte") && r.reste > 0) reste.set(r.devise || "", (reste.get(r.devise || "") || 0) + r.reste);
  }
  const onglet = ongletFiche.get(id) || "dossiers";
  // L'onglet Coordonnées est construit une fois : changer d'onglet ne perd rien de ce qui est tapé.
  let vueCoord = null;
  let saisieModifiee = () => false;
  poserGarde(Object.assign(() => saisieModifiee(), { message: N_("La fiche client modifiée n'est pas enregistrée. Quitter sans enregistrer ?") }));
  const fusionner = (autreId = null) => (saisieModifiee() ? toast(tr("Enregistrez d'abord la fiche, puis fusionnez."), true) : ouvrirFusion(client, autreId));
  // Ce qu'on cherche en ouvrant une fiche (audit du 07.12.2026) : hôtel et chambre, e-mail, notes, visibles sans changer d'onglet. Au bureau
  // à droite des dossiers, au téléphone sous les boutons. Le détail et la correction restent dans « Coordonnées ».
  const aChambre = !etrangere && modeExcursions() && !modeTaxi();
  const lieu = aChambre ? chambreDeLAdresse(client.adresse) : { adresse: client.adresse || "", chambre: "" };
  const lignesInfos = [
    [aChambre ? tr("Hôtel") : tr("Adresse"), lieu.adresse],
    [tr("Chambre"), lieu.chambre],
    [tr("E-mail"), client.email, client.email ? boutonCopier(client.email, tr("E-mail")) : null],
    [tr("Notes"), client.notes],
  ].filter(([, valeur]) => valeur);
  const modifiable = peutModifierFiche(client);
  const infos = lignesInfos.length || modifiable
    ? h("aside", { class: "cf-infos", "aria-label": tr("Coordonnées") },
        lignesInfos.length ? h("dl", null, lignesInfos.map(([libelle, valeur, geste]) => h("div", null, h("dt", null, libelle), h("dd", null, valeur), geste || null))) : h("p", { class: "aide" }, tr("Ni adresse, ni e-mail, ni note.")),
        modifiable ? h("button", { class: "lien cf-modifier", type: "button", onclick: () => (choisir("coordonnees"), zone.scrollIntoView({ block: "start" })) }, lignesInfos.length ? tr("Modifier") : tr("Compléter")) : null)
    : null;
  const zone = h("div", { class: "cf-zone" });
  const ongletsNoeud = h("nav", { class: "lst-onglets cf-onglets", "aria-label": tr("Vues de la fiche") });
  const choisir = (o) => {
    ongletFiche.set(id, o);
    // Le formulaire montre déjà tout : le résumé s'efface pendant qu'on corrige.
    if (infos) infos.hidden = o === "coordonnees";
    ongletsNoeud.replaceChildren(
      h("a", { href: `#/client/${id}`, class: o === "dossiers" ? "actif" : null, "aria-current": o === "dossiers" ? "page" : null, onclick: (e) => (e.preventDefault(), choisir("dossiers")) }, h("span", null, tr("Dossiers")), h("span", { class: "n" }, String(dossiers.length))),
      h("a", { href: `#/client/${id}`, class: o === "coordonnees" ? "actif" : null, "aria-current": o === "coordonnees" ? "page" : null, onclick: (e) => (e.preventDefault(), choisir("coordonnees")) }, h("span", null, tr("Coordonnées")))
    );
    zone.replaceChildren(...(o === "dossiers" ? [listeDossiersClient(), ailleurs.length ? sectionAilleurs(ailleurs) : null] : [(vueCoord ||= coordonnees())]).filter(Boolean));
  };
  const listeDossiersClient = () =>
    dossiers.length
      ? h("ul", { class: "lst-liste cf-dossiers" }, dossiers.map((r) => {
          const services = (etat.db.reservations || []).filter((s) => s.dossier_id === r.dossier.id);
          const i = infosLigne(r, services, ajd, { agence: !modeExcursions() && !modeTaxi(), intitule: voyageTexte(r.dossier.bandeau, r.dossier.pays) });
          return h("li", null, h("a", { href: `#/dossier/${r.dossier.id}`, class: r.statut === "annule" ? "annulee" : null },
            h("span", { class: "l1" }, h("strong", null, i.date ? (i.date === ajd ? tr("Aujourd'hui") : formatDate(i.date)) : tr("Date à fixer")), h("span", { class: "doux num" }, r.dossier.ref)),
            h("span", { class: "l2" }, i.titre || "—", i.autres ? ` +${i.autres}` : ""),
            h("span", { class: "l3" }, pastille(r.statut), voir && r.total ? h("span", { class: "tot" }, formatMontant(r.total, r.devise), r.reste > 0 && r.statut !== "annule" ? h("small", { class: "du" }, " ", tr("reste {montant}", { montant: formatMontant(r.reste, r.devise) })) : null) : null)
          ));
        }))
      : h("p", { class: "vide-court" }, tr("Aucun dossier pour ce client."));
  const formulaireFiche = () => {
    const f = formulaireClient(client, () => naviguer(location.hash));
    saisieModifiee = f.modifie;
    return f;
  };
  const coordonnees = () => h("div", { class: "cf-coord" },
    doublons.length ? h("div", { class: "ecart-facture doublons-client", role: "status" }, h("p", null, h("strong", null, pluriel(doublons.length, N_("Doublon possible"), N_("Doublons possibles")))), h("ul", null, doublons.map(({ client: c, raison }) => h("li", null, h("a", { href: `#/client/${c.id}` }, nomClient(c)), ` · ${raison === "telephone" ? tr("même numéro de téléphone") : tr("même nom")}`, fusion ? [" ", h("button", { class: "lien", type: "button", onclick: () => fusionner(c.id) }, tr("Fusionner ici"))] : null))), h("p", { class: "aide" }, fusion ? tr("Rien n'est fusionné tout seul. « Fusionner ici » montre ce qui change avant de le faire.") : tr("Rien n'est fusionné tout seul : ouvrez l'autre fiche pour comparer. La fusion demande le droit « Fusionner deux fiches du même client »."))) : null,
    etrangere ? h("p", { class: "bandeau-partage", role: "note" }, tr("Fiche de {source}, partagée avec {ici}. Un changement fait ici se voit aussi dans {source}. Seuls les dossiers de {ici} apparaissent ici.", { source: nomEntreprise(client.entite_id), ici: (entiteActive() || {}).nom || "" })) : null,
    formulaireFiche(),
    fusion ? h("section", null, h("h2", null, tr("Fusionner avec une autre fiche")), h("p", { class: "aide" }, tr("Le même client saisi deux fois : ses dossiers passent sur cette fiche, puis l'autre fiche disparaît.")), h("div", { class: "actions gauche" }, h("button", { class: "secondaire", type: "button", onclick: () => fusionner() }, tr("Fusionner avec…")))) : null,
    etrangere || !peut("clients.supprimer") ? null : zoneSupprimer(client, id, dossiers),
    zoneEffacer(client)
  );
  choisir(onglet);
  // La barre propre de la fiche (maquette D) : le retour vers l'écran d'où vient la fiche, les flèches précédent / suivant seulement quand
  // elle vient de la liste des clients, « … ». Au téléphone elle remplace la barre du haut et la barre du bas de la coque (data-tete-propre) :
  // le retour mène toujours quelque part (l'écran d'avant, sinon la liste), même sans bouton retour du navigateur (appli installée).
  const origine = origineFicheClient(id);
  const ordre = origine.liste && ordreClients.includes(id) ? ordreClients : [];
  const rang = ordre.indexOf(id);
  // Les flèches remplacent l'entrée de l'historique : le retour mène toujours à la liste, pas au client d'avant.
  const voisin = (sens, libelle, nomIcone) => {
    const autre = rang >= 0 ? ordre[rang + sens] : null;
    return autre ? h("a", { class: "bouton-icone cf-voisin", href: `#/client/${autre}`, "aria-label": libelle, title: libelle, onclick: (e) => (e.preventDefault(), noterDepuisListe(autre), location.replace(`#/client/${autre}`)) }, icone(nomIcone, 20)) : null;
  };
  const gestes = [
    [tr("Coordonnées"), () => choisir("coordonnees")],
    ...(peut("dossiers.ecrire") ? [[tr("Nouveau dossier"), () => naviguer(`#/dossiers/nouveau?client=${id}`)]] : []),
    ...(fusion ? [[tr("Fusionner avec…"), () => fusionner()]] : []),
    [tr("Tous les clients"), () => naviguer("#/clients")],
  ];
  const menu = h("button", { class: "bouton-icone cf-menu", type: "button", "aria-haspopup": "menu", "aria-label": tr("Plus d'actions : {libelle}", { libelle: nomClient(client) }), title: tr("Plus d'actions"), onclick: (e) => menuGestes(e.currentTarget, nomClient(client), gestes) }, icone("ellipsis", 22));
  return h(
    "div",
    { class: `lst cf${infos ? " avec-infos" : ""}`, "data-titre": nomClient(client), "data-tete-propre": "" },
    h("div", { class: "cf-barre" }, h("a", { class: "retour cf-retour", href: origine.href || "#/clients", onclick: (e) => (e.preventDefault(), revenir(origine)) }, origine.libelle), h("span", { class: "cf-barre-droite" }, ordre.length ? [voisin(-1, tr("Client précédent"), "chevron-gauche"), voisin(1, tr("Client suivant"), "chevron-droite")] : null, menu)),
    h("div", { class: "cf-tete" }, h("h1", null, nomClient(client), etiquette(client)), client.telephone ? h("span", { class: "cf-tel num" }, telephoneLisible(client.telephone), boutonCopier(client.telephone, tr("Téléphone"))) : null),
    // Joindre le client en un tap : appel et WhatsApp (le numéro est nettoyé comme sur l'accueil), e-mail s'il en a un.
    waNumero || client.email
      ? h("div", { class: "cf-joindre" },
          waNumero ? h("a", { class: "bouton secondaire", href: `https://wa.me/${waNumero}`, target: "_blank", rel: "noopener", "aria-label": tr("WhatsApp à {nom}", { nom: nomClient(client) }) }, icone("whatsapp", 18), tr("WhatsApp")) : null,
          client.email ? h("a", { class: "bouton secondaire", href: `mailto:${client.email}`, "aria-label": tr("E-mail à {nom}", { nom: nomClient(client) }) }, icone("envoyer", 18), tr("E-mail")) : null)
      : null,
    infos,
    h("div", { class: "cf-principal" },
    // Taxi ne facture rien : un « Total THB 0 » n'apprend rien.
    voir && dossiers.length && !modeTaxi() ? h("dl", { class: "cf-argent" }, h("div", null, h("dt", null, tr("Total des dossiers")), h("dd", null, total.size ? sommeTexte(total) : "—")), h("div", { class: "cf-reste" }, h("dt", null, tr("Reste à payer")), h("dd", { class: reste.size ? "du" : "ok" }, reste.size ? sommeTexte(reste) : tr("Rien")))) : null,
    peut("dossiers.ecrire") ? h("a", { class: "bouton principal cf-nouveau", href: `#/dossiers/nouveau?client=${id}`, "aria-label": tr("Nouveau dossier pour ce client") }, tr("Nouveau dossier")) : null,
    doublons.length ? h("p", { class: "cf-doublons", role: "status" }, h("strong", null, pluriel(doublons.length, N_("Doublon possible"), N_("Doublons possibles"))), " ", h("button", { class: "lien", type: "button", onclick: () => choisir("coordonnees") }, tr("Voir"))) : null,
    ongletsNoeud,
    zone)
  );
}

// « Supprimer ce client » : seulement sans dossier, ni ici ni dans une entreprise qui partage la fiche, ni dans la corbeille.
function zoneSupprimer(client, id, dossiers) {
  return h(
    "section",
    { class: "zone-danger" },
    h("h2", null, tr("Supprimer ce client")),
    // Une fiche ZTP utilisée par un dossier de Secret ou de Taxi ne se supprime pas non plus.
    dossiers.length || etat.brut.dossiers.some((d) => d.client_id === id)
      ? h("p", { class: "aide" }, tr("Impossible tant que le client a des dossiers."))
      : h(
          "button",
          {
            class: "danger",
            type: "button",
            onclick: async () => {
              // Un dossier supprimé reste 90 jours dans la corbeille : sans son client, il ne pourrait plus être restauré.
              try {
                const enCorbeille = (await corbeilleDossiers()).filter((x) => x.ligne && x.ligne.client_id === id);
                if (enCorbeille.length) return toast(tr("Ce client a un dossier dans la corbeille ({refs}) : restaurez-le (Réglages, corbeille) avant de supprimer le client.", { refs: enCorbeille.map((x) => x.ligne.ref).join(", ") }), true);
              } catch {}
              if (await confirmer(tr("Supprimer définitivement {nomClient} ?", { nomClient: nomClient(client) }), tr("Supprimer"), true)) {
                try {
                  const avant = structuredClone(etat.brut.clients.find((c) => c.id === id));
                  await supprimer("clients", id);
                  etat.garde = null;
                  naviguer("#/clients");
                  (await import("./annuler-suppression.mjs")).clientSupprime(avant, id);
                } catch (err) {
                  toast(tr("Suppression impossible : {message}", { message: err.message }), true);
                }
              }
            },
          },
          tr("Supprimer le client")
        )
  );
}

// Dossiers du client dans une autre entreprise (fiche ZTP utilisée par Secret ou Taxi) : référence, entreprise, dates et services. Aucun montant.
// Un clic ouvre le dossier dans son entreprise, avec les droits qu'on y a.
function sectionAilleurs(ailleurs) {
  const dates = (x) => {
    const d = x.date_depart || (x.services[0] && x.services[0].date);
    const f = x.date_retour || (x.services.length > 1 && x.services[x.services.length - 1].date);
    return d ? (f && f !== d ? `${formatDate(d)} → ${formatDate(f)}` : formatDate(d)) : "—";
  };
  return h(
    "section",
    { class: "dossiers-ailleurs" },
    h("h2", null, tr("Dans les autres entreprises")),
    h("p", { class: "aide" }, tr("La même fiche sert dans ces dossiers. Lecture seule ici : ouvrez le dossier pour le modifier dans son entreprise.")),
    h(
      "ul",
      { class: "liste-ailleurs" },
      ailleurs.map((x) =>
        h(
          "li",
          null,
          h("a", { href: `#/dossier/${x.id}?entite=${x.entite_id}` }, h("strong", null, x.ref || tr("(sans réf.)")), " ", h("span", { class: "etiquette-partage" }, sigleDe(x.entite_id))),
          h("span", { class: "sous-ligne" }, [x.entreprise, dates(x), x.annule ? tr("annulé") : ""].filter(Boolean).join(" · ")),
          x.services.length ? h("span", { class: "sous-ligne" }, x.services.map((sv) => [sv.date ? formatDate(sv.date) : "", sv.libelle].filter(Boolean).join(" ")).join(" · ")) : null
        )
      )
    )
  );
}
