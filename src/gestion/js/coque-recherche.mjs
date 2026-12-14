// Palette « / » de la coque : dossiers, clients, partenaires, tarifs, trajets, demandes du site, messages WhatsApp et écrans. Sortie de app.mjs
// le 07.12.2026 (refonte fidèle à la maquette D) pour alléger le premier écran ; la coque lui passe ses écrans et ses règles de visibilité.
import { etat, resumes, nomClient, nomPartenaire, peut, moduleActif, modeExcursions, modeTaxi, estAdmin, estSuperAdmin, naviguer, clientsProposes, clientEtranger, etiquetteClient } from "./etat.mjs";
import { h, vider, icone, saisie } from "./ui.mjs";
import { formatMontant } from "./calc.mjs";
import { nomStatutDossier, statutRenomme } from "./ecrans-calc.mjs";
import { sousTitreDossier } from "./views/commun.mjs";
import { tr, N_, pluriel, langueActive } from "./i18n.mjs";
import { quand } from "./agent-calc.mjs";
import { lignesTrouvees, clientCorrespond, ficheCorrespond, recherchePartenaire, codeTrouve } from "./dossiers-recherche-calc.mjs";
import { telephoneLisible } from "./client-calc.mjs";
import { chiffres } from "./partenaires-calc.mjs";
import { actionsPossibles } from "./coque-actions.mjs";
import { rubriquesTrouvees, debutsDeMots } from "./reglages-recherche-calc.mjs";

// ---- Recherche globale ----------------------------------------------------------------------------------------
const sansAccents = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const resultatDossier = (r) => ({ groupe: tr("Dossiers"), icone: "dossiers", titre: nomClient(r.client), detail: sousTitreDossier(r.dossier), droite: nomStatutDossier(r.statut), href: `#/dossier/${r.dossier.id}` });
const resultatEcran = (e) => ({ groupe: tr("Écrans"), icone: e.icone, titre: e.libelle, href: e.href });
const resultatAction = (a) => ({ groupe: tr("Actions"), icone: a.icone, titre: a.titre, faire: a.faire });
// Les rubriques des Réglages et de l'Administration, selon ce que la personne peut y ouvrir dans cette entreprise.
const rubriques = (q) =>
  rubriquesTrouvees(q, { admin: estAdmin(), superAdmin: estSuperAdmin(), enTaxi: modeTaxi(), surMesure: !modeExcursions(), exports: peut("exports.faire"), corbeille: peut("dossiers.supprimer") }, tr).map((r) => ({ groupe: r.groupe === "administration" ? tr("Administration") : tr("Réglages"), icone: "reglages", titre: r.titre, href: r.href }));

// Les cinq derniers résultats ouverts, gardés dans ce navigateur : au téléphone, rouvrir le dossier de la veille se fait sans taper.
// Une liste par compte et par entreprise : le nom d'un client ouvert dans une entreprise ne se montre ni dans une autre ni à un collègue.
const CLE_RECENTS = "gestion-recherches-recentes";
const cleRecents = () => `${CLE_RECENTS}:${etat.session.id}:${etat.entiteId}`;
function lireRecents() {
  try {
    // L'ancienne liste commune à tout le navigateur n'est plus lue : on l'efface.
    localStorage.removeItem(CLE_RECENTS);
    const v = JSON.parse(localStorage.getItem(cleRecents()) || "[]");
    return Array.isArray(v) ? v.filter((r) => r && typeof r.href === "string" && typeof r.titre === "string") : [];
  } catch {
    return [];
  }
}
function noterRecent(r) {
  if (!r.href || !r.href.startsWith("#/dossier/") && !r.href.startsWith("#/client/") && !r.href.startsWith("#/partenaire/")) return;
  const garde = { groupe: r.groupe, icone: r.icone, titre: r.titre, detail: r.detail || "", href: r.href };
  try {
    localStorage.setItem(cleRecents(), JSON.stringify([garde, ...lireRecents().filter((x) => x.href !== r.href)].slice(0, 5)));
  } catch {
    // stockage refusé : pas de récents
  }
}
// Tous les mots saisis doivent apparaître. Sans saisie : les récents, les derniers dossiers et la liste des écrans.
// D16 (lot Listes, PR 489) : les demandes du site dans la palette. Le tri et le titre d'une demande (demandes-site-calc.mjs, avec le catalogue
// du site) se chargent à la première ouverture de la palette, jamais au premier écran ; d'ici là, la palette cherche sans elles.
let paletteSite = null;
const ONGLET_DEMANDE = { nouvelle: "a_traiter", confirmee: "traitees", refusee: "traitees" };
function chercher(q, { tousEcrans, siteVisible }) {
  const mots = sansAccents(q).split(/\s+/).filter(Boolean);
  const correspond = (texte) => mots.every((m) => texte.includes(m));
  if (!mots.length) {
    const recents = lireRecents().map((r) => ({ ...r, groupe: tr("Récents") }));
    const dejaVus = new Set(recents.map((r) => r.href));
    const derniers = resumes().sort((a, b) => b.dossier.created_at.localeCompare(a.dossier.created_at)).slice(0, 5).map(resultatDossier).filter((r) => !dejaVus.has(r.href));
    return [...recents, ...actionsPossibles().map(resultatAction), ...derniers, ...tousEcrans().map(resultatEcran)];
  }
  const out = [];
  // Les actions passent en tête : sur le début des mots seulement, sinon « art » proposerait « Nouveau partenaire » avant le client cherché.
  out.push(...actionsPossibles().filter((a) => debutsDeMots(q, `${a.titre} ${a.mots}`)).map(resultatAction));
  // Dossiers : comme la liste (nom, référence, numéro écrit de toute façon, hôtel, vol, référence du prestataire). Sans les noms de services :
  // un nom d'excursion doit continuer de mener d'abord à son tarif.
  const services = (etat.db.reservations || []).map((r) => ({ dossier_id: r.dossier_id, lieu_pickup: r.lieu_pickup, details: r.details, reference_partenaire: r.reference_partenaire, libelle: "" }));
  lignesTrouvees(resumes(), q, { reservations: services, avecLieux: modeExcursions(), entiteId: etat.entiteId, nomClient })
    .sort((a, b) => b.dossier.created_at.localeCompare(a.dossier.created_at))
    .slice(0, 6)
    .forEach((r) => {
      // Trouvé par son vol ou sa référence : la ligne le dit, sinon on ne sait pas pourquoi ce nom est là.
      const code = codeTrouve(services.filter((x) => x.dossier_id === r.dossier.id), q, `${nomClient(r.client)} ${r.dossier.ref}`);
      const ligne = resultatDossier(r);
      if (code) ligne.detail = [code.type === "vol" ? tr("Vol {vol}", { vol: code.valeur }) : tr("Réf. {reference}", { reference: code.valeur }), ligne.detail].filter(Boolean).join(" · ");
      out.push(ligne);
    });
  // Les fiches d'ici, puis celles qu'une autre entreprise partage (ZTP dans Secret et Taxi), avec le sigle de leur entreprise.
  clientsProposes()
    .filter((c) => clientCorrespond({ nom: nomClient(c), telephone: c.telephone, autres: [c.email, c.adresse] }, q))
    .sort((a, b) => Number(clientEtranger(a)) - Number(clientEtranger(b)))
    .slice(0, 6)
    .forEach((c) => out.push({ groupe: tr("Clients"), icone: "clients", titre: nomClient(c), detail: [telephoneLisible(c.telephone), (c.adresse || "").split("\n").filter(Boolean).pop()].filter(Boolean).join(" · "), droite: etiquetteClient(c), href: `#/client/${c.id}` }));
  if (paletteSite && siteVisible()) {
    const { demandesPourPalette, titreDemande, STATUTS_DEMANDE } = paletteSite;
    demandesPourPalette(etat.db.demandes_site || [], mots, { titre: titreDemande, limite: 5 }).forEach((d) =>
      out.push({ groupe: tr("Demandes du site"), icone: "messages", titre: d.nom || d.telephone || "—", detail: titreDemande(d), droite: statutRenomme("demande", d.statut) || (STATUTS_DEMANDE[d.statut] ? tr(STATUTS_DEMANDE[d.statut]) : ""), href: `#/demandes?onglet=${ONGLET_DEMANDE[d.statut] || "toutes"}` })
    );
  }
  if (peut("partenaires.lire") && moduleActif("partenaires")) {
    etat.db.partenaires
      .filter((p) => p.actif !== false && ficheCorrespond(recherchePartenaire(p, (n) => chiffres(n, { thaiLocal: true })), q))
      .slice(0, 5)
      .forEach((p) => out.push({ groupe: tr("Partenaires"), icone: "partenaires", titre: p.nom, detail: [p.role || p.categorie, (p.contact || {}).zone].filter(Boolean).join(" · "), href: `#/partenaire/${p.id}` }));
    etat.db.prestations
      .filter((x) => x.actif !== false && correspond(sansAccents(`${x.libelle} ${x.groupe} ${nomPartenaire(x.partenaire_id)} ${Object.values((x.details || {}).champs || {}).filter((v) => typeof v !== "boolean").join(" ")}`)))
      .slice(0, 6)
      .forEach((x) => out.push({ groupe: tr("Tarifs"), icone: "tarifs", titre: x.libelle, detail: [nomPartenaire(x.partenaire_id), x.groupe].filter(Boolean).join(" · "), droite: x.prix_vente != null ? formatMontant(x.prix_vente) : "", href: `#/tarifs?famille=${x.famille}&q=${encodeURIComponent(x.libelle)}` }));
    const paires = new Map();
    if (moduleActif("trajets")) for (const t of etat.db.trajets) if (correspond(sansAccents(`${t.de} ${t.vers} ${nomPartenaire(t.partenaire_id)}`))) paires.set(`${t.de}|${t.vers}`, (paires.get(`${t.de}|${t.vers}`) || 0) + 1);
    [...paires].slice(0, 5).forEach(([k, n]) => {
      const [de, vers] = k.split("|");
      out.push({ groupe: tr("Trajets"), icone: "bateau", titre: `${de} → ${vers}`, detail: pluriel(n, N_("départ"), N_("départs")), href: `#/trajets?de=${encodeURIComponent(de)}&vers=${encodeURIComponent(vers)}` });
    });
  }
  tousEcrans().filter((e) => correspond(sansAccents(e.libelle))).forEach((e) => out.push(resultatEcran(e)));
  out.push(...rubriques(q).slice(0, 8));
  return out;
}

export function ouvrirRechercheGlobale({ tousEcrans, siteVisible, whatsappVisible, precedent = null }) {
  if (document.querySelector(".palette-fond")) return;
  const champ = saisie(h("input", { id: "palette-champ", type: "search", placeholder: tr("Client, référence, écran…"), "aria-label": tr("Rechercher"), role: "combobox", "aria-expanded": "true", "aria-controls": "palette-liste", "aria-autocomplete": "list" }), "recherche");
  const liste = h("ul", { id: "palette-liste", class: "palette-liste", role: "listbox" });
  let resultats = [];
  let actif = 0;
  // Messages WhatsApp (PR B, whatsapp_rechercher) : seulement pour qui lit la boîte ici, 300 ms après la dernière frappe, deux caractères au
  // moins. Sans IA. Une réponse arrivée après une autre frappe est ignorée.
  const wa = { q: "", resultats: [], attente: false, minuterie: null, tour: 0 };
  const chercherWhatsApp = () => {
    clearTimeout(wa.minuterie);
    const q = champ.value.trim();
    const tour = ++wa.tour;
    if (!whatsappVisible() || !etat.store.whatsappRechercher || q.length < 2) return void Object.assign(wa, { q: "", resultats: [], attente: false });
    wa.attente = true;
    wa.minuterie = setTimeout(async () => {
      try {
        const [{ resultatsRechercheWhatsApp, morceauxSurlignes }, trouves] = await Promise.all([import("./whatsapp-relie-calc.mjs"), etat.store.whatsappRechercher(q, { lim: 20 })]);
        if (tour !== wa.tour || !fond.isConnected) return;
        const lignes = resultatsRechercheWhatsApp(trouves, { conversations: etat.brut.whatsapp_conversations || [], clients: etat.brut.clients || [], q });
        Object.assign(wa, { q, attente: false, resultats: lignes.map((r) => ({ groupe: tr("WhatsApp"), icone: "whatsapp", titre: r.nom, detail: r.extrait, morceaux: morceauxSurlignes(r.extrait, q), droite: r.le ? quand(r.le, { langue: langueActive() }) : "", href: r.lien })) });
      } catch {
        if (tour === wa.tour) Object.assign(wa, { q, attente: false, resultats: [] });
      }
      if (tour === wa.tour && fond.isConnected) dessiner({ garder: true });
    }, 300);
  };
  const fermer = () => {
    clearTimeout(wa.minuterie);
    fond.remove();
    document.removeEventListener("keydown", touche);
    if (precedent && precedent.focus) precedent.focus();
  };
  const ouvrir = (r) => {
    if (!r) return;
    fermer();
    if (r.faire) return void r.faire();
    noterRecent(r);
    naviguer(r.href);
  };
  const touche = (e) => {
    if (e.key === "Escape") (e.preventDefault(), fermer());
  };
  const marquer = () => {
    [...liste.querySelectorAll("[role=option]")].forEach((li, i) => {
      li.setAttribute("aria-selected", i === actif ? "true" : "false");
      if (i === actif) {
        champ.setAttribute("aria-activedescendant", li.id);
        li.scrollIntoView({ block: "nearest" });
      }
    });
  };
  function dessiner({ garder = false } = {}) {
    resultats = [...chercher(champ.value, { tousEcrans, siteVisible }), ...(wa.q && wa.q === champ.value.trim() ? wa.resultats : [])];
    if (!garder || actif >= resultats.length) actif = 0;
    vider(liste);
    if (!resultats.length) {
      liste.append(h("li", { class: "palette-vide" }, wa.attente ? tr("Recherche dans WhatsApp…") : tr("Rien pour « {trim} ». Essayez un nom, une référence de dossier ou le nom d'un écran.", { trim: champ.value.trim() })));
      return;
    }
    let groupe = null;
    resultats.forEach((r, i) => {
      if (r.groupe !== groupe) {
        groupe = r.groupe;
        liste.append(h("li", { class: "palette-groupe", role: "presentation" }, groupe));
      }
      liste.append(
        h(
          "li",
          { role: "option", id: `palette-${i}`, "aria-selected": i === actif ? "true" : "false", onmousedown: (e) => e.preventDefault(), onclick: () => ouvrir(r), onmousemove: () => actif !== i && ((actif = i), marquer()) },
          icone(r.icone, 18),
          h("span", { class: "palette-texte" }, h("strong", null, r.titre), r.detail ? h("span", null, r.morceaux ? r.morceaux.map((m) => (m.trouve ? h("mark", null, m.texte) : m.texte)) : r.detail) : null),
          r.droite ? h("span", { class: "palette-droite" }, r.droite) : null
        )
      );
    });
    marquer();
  }
  champ.addEventListener("input", () => (chercherWhatsApp(), dessiner()));
  if (!paletteSite && siteVisible())
    Promise.all([import("./palette-demandes-calc.mjs"), import("./demandes-site-calc.mjs")])
      .then(([p, d]) => {
        paletteSite = { demandesPourPalette: p.demandesPourPalette, titreDemande: d.titreDemande, STATUTS_DEMANDE: d.STATUTS_DEMANDE };
        if (fond.isConnected && champ.value.trim()) dessiner({ garder: true });
      })
      .catch(() => {});
  champ.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!resultats.length) return;
      actif = (actif + (e.key === "ArrowDown" ? 1 : resultats.length - 1)) % resultats.length;
      marquer();
    } else if (e.key === "Enter") (e.preventDefault(), ouvrir(resultats[actif]));
  });
  const fond = h(
    "div",
    { class: "modal-fond palette-fond", onmousedown: (e) => e.target === fond && fermer() },
    h(
      "div",
      { class: "palette", role: "dialog", "aria-modal": "true", "aria-label": tr("Recherche") },
      h("div", { class: "palette-champ" }, icone("recherche", 20), champ, h("button", { class: "bouton-icone lien", type: "button", onclick: fermer, "aria-label": tr("Fermer") }, icone("fermer", 20))),
      liste,
      // Aide du bas, entièrement traduite (FI-09 : « choisir », « ouvrir », « fermer » restaient en français).
      h("p", { class: "palette-aide" }, h("span", null, h("kbd", null, "↑"), h("kbd", null, "↓"), " ", tr("choisir")), h("span", null, h("kbd", null, tr("Entrée")), " ", tr("ouvrir")), h("span", null, h("kbd", null, tr("Échap")), " ", tr("fermer")))
    )
  );
  document.body.append(fond);
  document.addEventListener("keydown", touche);
  dessiner();
  champ.focus();
}

