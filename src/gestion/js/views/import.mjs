// Importer un tableur (constat AU-02, migrations 188 et 189) : clients, partenaires ou tarifs, en quatre temps.
//   1. dépôt du fichier (CSV ou XLSX), modèle à télécharger, derniers imports et leur annulation ;
//   2. correspondance des colonnes, devinée par les en-têtes, modifiable, retenue pour l'organisation ;
//   3. aperçu : chaque ligne classée nouvelle, doublon ou erreur par la base (essai, rien n'est écrit), avec sa raison ;
//   4. import par lots de 500 dans la base, progression affichée, reprise après une coupure du réseau.
// Aucune valeur du fichier ne devient du HTML : tout est posé en texte (h(), textContent).
import { etat, peut, recharger, nomEntreprise, moduleActif } from "../etat.mjs";
import { h, champ, confirmer, toast, squelette, puces } from "../ui.mjs";
import { tr, N_, pluriel, langueActive } from "../i18n.mjs";
import { formatDate } from "../calc.mjs";
import { vide, telecharger } from "./commun.mjs";
import { chargerChamps, chargerFeuilleImport } from "./champs.mjs";
import { contexteOrg } from "../contexte-org.mjs";
import { libelleUnite } from "../partenaires-calc.mjs";
import { PLAFONDS, OBJETS_IMPORT, droitImport, lireFichier, ciblesImport, devinerCorrespondance, correspondanceARetenir, obligatoiresManquants, preparerLignes, UNITES_IMPORT, UNE_FOIS, uniteDeLEntete, doublonsDansLeFichier, raisonLisible, versCsv, modeleImport, compteRendu, empreinteFichier, lots, estCoupureReseau, ordreDates } from "../import-calc.mjs";
import { chargerFeuillePilotage } from "./pilotage-tete.mjs";

const pause = () => new Promise((r) => setTimeout(r, 0));
const nombre = (n) => Number(n).toLocaleString(langueActive() === "en" ? "en-GB" : "fr-CH");
const libelleObjet = (o) => tr((OBJETS_IMPORT.find(([c]) => c === o) || [, o])[1]);
const STATUTS = { nouvelle: N_("Nouvelle"), cree: N_("Créée"), doublon: N_("Doublon"), erreur: N_("Erreur"), non_envoyee: N_("Pas envoyée"), retiree: N_("Retirée") };
const libelleStatut = (s) => tr(STATUTS[s] || s);
export const texteRaison = (r) => {
  if (!r) return "";
  const l = raisonLisible(r);
  // « Léa Exemple (ligne 4) » : la mention de la ligne vient de la base, en français ; elle suit la langue de l'écran.
  const ligne = (v) => String(v).replace(/ \(ligne (\d+)\)$/, (_, n) => ` ${tr("(ligne {n})", { n })}`);
  return l.cle ? tr(l.cle, Object.fromEntries(Object.entries(l.vars || {}).map(([k, v]) => [k, k === "raison" ? tr(v) : ligne(v)]))) : l.texte;
};
// Le libellé qui suit un nombre affiché à part : singulier ou pluriel selon la langue (0 est singulier en français).
const forme = (n, un, plusieurs) => tr((langueActive() === "fr" ? n > 1 : n !== 1) ? plusieurs : un);
const enDemo = () => typeof etat.store.utilisateursDemo === "function";
const sepCsv = () => (langueActive() === "en" ? "," : ";");

export async function vueImport() {
  chargerFeuillePilotage();
  chargerFeuilleImport();
  const permis = OBJETS_IMPORT.map(([o]) => o).filter((o) => peut(droitImport(o)) && (o === "clients" || moduleActif("partenaires")));
  if (!permis.length) return vide(tr("Import réservé"), tr("Votre rôle ne permet de créer ni clients, ni partenaires, ni tarifs dans cette entreprise."));
  const demande = new URLSearchParams((location.hash.split("?")[1] || "")).get("objet");
  const s = {
    etape: 1,
    objet: permis.includes(demande) ? demande : permis[0],
    fichier: null,
    lu: null,
    entetes: [],
    donnees: [],
    choix: [],
    // Proposé à l'étape des colonnes selon ce que le fichier contient, tant que personne ne l'a saisi.
    indicatif: "",
    indicatifSaisi: false,
    uniteDefaut: "", // vide : celle que dit l'en-tête du prix, sinon par personne
    uniteGroupe: "",
    uniteAutres: "",
    ordres: {},
    defs: [],
    prepares: [],
    resultats: new Map(),
    importId: null,
    lotSuivant: 0,
    fin: null,
    arret: false,
  };
  const racine = h("div", { class: "import pil-ecran", "data-titre": tr("Importer un tableur") });
  const etapes = h("ol", { class: "import-etapes", "aria-label": tr("Étapes de l'import") });
  const corps = h("div", { class: "import-corps" });
  const annonce = h("p", { class: "visuellement-cache", role: "status", "aria-live": "polite" });
  const horsLigne = h("p", { class: "import-hors-ligne", role: "status", hidden: navigator.onLine !== false }, tr("Hors connexion : le fichier se lit, mais l'aperçu et l'import attendent le retour du réseau."));
  racine.append(h("div", { class: "entete" }, h("h1", null, tr("Importer un tableur"))), h("p", { class: "aide import-sous-titre" }, tr("Dans {entreprise}.", { entreprise: nomEntreprise(etat.entiteId) })), etapes, horsLigne, corps, annonce);
  const dire = (t) => {
    annonce.textContent = "";
    setTimeout(() => (annonce.textContent = t), 30);
  };
  const reseau = () => {
    if (!racine.isConnected) return (removeEventListener("online", reseau), removeEventListener("offline", reseau));
    horsLigne.hidden = navigator.onLine !== false;
    if (navigator.onLine !== false && s.reprendre) s.reprendre();
  };
  addEventListener("online", reseau);
  addEventListener("offline", reseau);

  const TITRES = [N_("Fichier"), N_("Colonnes"), N_("Aperçu"), N_("Import")];
  function aller(n) {
    s.etape = n;
    etapes.replaceChildren(...TITRES.map((t, i) => h("li", { class: i + 1 === n ? "en-cours" : i + 1 < n ? "faite" : "", "aria-current": i + 1 === n ? "step" : null }, h("span", { class: "import-etape-num", "aria-hidden": "true" }, String(i + 1)), h("span", { class: "import-etape-texte" }, tr(t)))));
    const vue = [null, etapeDepot, etapeColonnes, etapeApercu, etapeImport][n]();
    corps.replaceChildren(vue);
    const titre = corps.querySelector("h2");
    if (titre && s.dejaVu) titre.focus({ preventScroll: false });
    s.dejaVu = true;
  }

  // ---- 1. Dépôt ---------------------------------------------------------------------------------------------------------------
  function etapeDepot() {
    const erreur = h("p", { class: "erreur-form", role: "alert" });
    const choixObjet = h(
      "fieldset",
      { class: "import-objets" },
      h("legend", null, tr("Le fichier contient")),
      permis.map((o) => h("label", { class: "case import-objet" }, h("input", { type: "radio", name: "import-objet", value: o, checked: o === s.objet, onchange: () => (s.objet = o) }), libelleObjet(o)))
    );
    const entree = h("input", { id: "import-fichier", type: "file", accept: ".csv,.tsv,.txt,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", class: "import-entree" });
    const zone = h(
      "div",
      { class: "import-depot" },
      h("label", { for: "import-fichier", class: "import-depot-libelle" }, h("strong", null, tr("Choisir le fichier")), h("span", null, tr("ou le déposer ici"))),
      entree,
      h("p", { class: "aide" }, tr("CSV ou Excel (.xlsx). {mo} Mo et {lignes} lignes au plus. La première ligne porte les noms des colonnes.", { mo: PLAFONDS.octets / 1024 / 1024, lignes: nombre(PLAFONDS.lignes) }))
    );
    const lireLeFichier = async (f) => {
      erreur.textContent = "";
      if (!f) return;
      if (f.size > PLAFONDS.octets) return void (erreur.textContent = tr("Fichier de plus de {mo} Mo : coupez-le en plusieurs fichiers.", { mo: PLAFONDS.octets / 1024 / 1024 }));
      zone.setAttribute("aria-busy", "true");
      dire(tr("Lecture du fichier…"));
      try {
        const octets = new Uint8Array(await f.arrayBuffer());
        const lu = await lireFichier(octets, f.name);
        if (lu.erreur) {
          erreur.textContent = { trop_gros: tr("Fichier trop gros : {mo} Mo et {lignes} lignes au plus.", { mo: PLAFONDS.octets / 1024 / 1024, lignes: nombre(PLAFONDS.lignes) }), vide: tr("Le fichier est vide."), format: tr("Format non lu : enregistrez le fichier en CSV ou en Excel (.xlsx)."), illisible: tr("Le fichier n'a pas pu être lu : enregistrez-le de nouveau en CSV ou en Excel (.xlsx).") }[lu.erreur];
          return;
        }
        if (lu.lignes.length < 2) return void (erreur.textContent = tr("Aucune ligne sous l'en-tête : la première ligne porte les noms des colonnes, les suivantes les données."));
        if (lu.lignes.length - 1 > PLAFONDS.lignes) return void (erreur.textContent = tr("{n} lignes : {lignes} au plus par import. Coupez le fichier en plusieurs.", { n: nombre(lu.lignes.length - 1), lignes: nombre(PLAFONDS.lignes) }));
        const [entetes, ...donnees] = lu.lignes;
        const largeur = Math.min(PLAFONDS.colonnes, Math.max(...lu.lignes.slice(0, 50).map((l) => l.length)));
        s.fichier = { nom: f.name, taille: f.size, empreinte: await empreinteFichier(octets) };
        s.lu = lu;
        s.entetes = Array.from({ length: largeur }, (_, i) => String(entetes[i] ?? "").trim() || tr("Colonne {n}", { n: i + 1 }));
        s.donnees = donnees;
        s.defs = await chargerChamps().catch(() => []);
        const retenue = await etat.store.importCorrespondance(s.objet).catch(() => ({}));
        s.choix = devinerCorrespondance(s.entetes, s.objet, { retenue, defs: s.defs });
        s.resultats = new Map();
        s.importId = null;
        s.fin = null;
        // Les réponses sur l'unité des prix valent pour le fichier qu'on avait sous les yeux : un autre fichier les repose.
        s.uniteDefaut = s.uniteGroupe = s.uniteAutres = "";
        aller(2);
      } catch (e) {
        erreur.textContent = tr("Le fichier n'a pas pu être lu : enregistrez-le de nouveau en CSV ou en Excel (.xlsx).");
        console.warn(e);
      } finally {
        zone.removeAttribute("aria-busy");
      }
    };
    entree.addEventListener("change", () => lireLeFichier(entree.files[0]));
    zone.addEventListener("dragover", (e) => (e.preventDefault(), zone.classList.add("survol")));
    zone.addEventListener("dragleave", () => zone.classList.remove("survol"));
    zone.addEventListener("drop", (e) => {
      e.preventDefault();
      zone.classList.remove("survol");
      lireLeFichier(e.dataTransfer.files[0]);
    });
    const modele = () => telecharger(`modele-${s.objet}.csv`, versCsv(modeleImport(s.objet, { libelle: (x) => tr(x), defs: s.defs }), { sep: sepCsv() }), "text/csv;charset=utf-8");
    chargerChamps().then((d) => (s.defs = d)).catch(() => {});
    return h(
      "section",
      { class: "import-etape", "aria-labelledby": "import-t1" },
      h("h2", { id: "import-t1", tabindex: "-1" }, tr("1. Le fichier")),
      choixObjet,
      zone,
      erreur,
      h(
        "div",
        { class: "actions gauche" },
        h("button", { type: "button", class: "secondaire", onclick: modele }, tr("Télécharger le modèle")),
        enDemo() ? h("button", { type: "button", class: "secondaire", onclick: () => telecharger(`exemple-${s.objet}.csv`, versCsv(exempleDemo(s.objet), { sep: sepCsv() }), "text/csv;charset=utf-8") }, tr("Télécharger un fichier d'exemple")) : null
      ),
      historique()
    );
  }

  // Derniers imports de l'entreprise, avec « Annuler cet import ».
  function historique() {
    const zone = h("div", { class: "import-historique", "aria-live": "polite" }, squelette(2, { cartes: false }));
    const section = h("section", { "aria-labelledby": "import-hist" }, h("h2", { id: "import-hist" }, tr("Derniers imports")), zone);
    (async () => {
      let liste;
      try {
        liste = await etat.store.imports(etat.entiteId);
      } catch {
        zone.replaceChildren(h("p", { class: "erreur-form", role: "alert" }, tr("Les derniers imports n'ont pas pu être lus. Vérifiez la connexion.")));
        return;
      }
      if (liste === null) return zone.replaceChildren(h("p", { class: "aide" }, tr("L'import attend la mise à jour de la base (migrations 187 à 189).")));
      if (!liste.length) return zone.replaceChildren(h("p", { class: "vide-court" }, tr("Aucun import pour l'instant.")));
      zone.replaceChildren(h("ul", { class: "import-hist-liste" }, liste.map((i) => ligneHistorique(i, () => section.replaceWith(historique())))));
    })();
    return section;
  }

  function ligneHistorique(i, rafraichir) {
    const statut = i.statut === "annule" ? tr("annulé le {date}", { date: formatDate(String(i.annule_le).slice(0, 10)) }) : i.statut === "en_cours" ? tr("pas terminé") : null;
    const peutAnnuler = i.statut !== "annule" && peut(droitImport(i.objet, "supprimer"));
    return h(
      "li",
      { class: "import-hist" },
      h("div", null, h("strong", null, `${libelleObjet(i.objet)} · ${i.fichier || "—"}`), h("span", { class: "aide" }, [formatDate(String(i.created_at).slice(0, 10)), pluriel(i.crees, N_("{n} créée"), N_("{n} créées")), pluriel(i.doublons, N_("{n} doublon"), N_("{n} doublons")), pluriel(i.erreurs, N_("{n} erreur"), N_("{n} erreurs")), statut].filter(Boolean).join(" · "))),
      peutAnnuler ? h("button", { type: "button", class: "secondaire", onclick: () => annuler(i.id, rafraichir) }, tr("Annuler cet import")) : null
    );
  }

  async function annuler(id, apres) {
    // Un essai d'abord (rien n'est supprimé) : la confirmation dit combien de fiches partent et pourquoi les autres restent (R388-09).
    let prevu;
    try {
      prevu = await etat.store.importAnnuler(id, { essai: true });
    } catch (err) {
      return toast(tr("Annulation impossible : {message}", { message: err.message }), true);
    }
    const parRaison = new Map();
    for (const g of prevu.gardes || []) parRaison.set(texteRaison(g.raison), (parRaison.get(texteRaison(g.raison)) || 0) + 1);
    const message = [
      pluriel(prevu.retires, N_("{n} fiche créée par cet import sera supprimée."), N_("{n} fiches créées par cet import seront supprimées.")),
      parRaison.size ? pluriel(prevu.gardes.length, N_("{n} fiche reste : {raisons}"), N_("{n} fiches restent : {raisons}"), { raisons: [...parRaison].map(([r, n]) => `${n} × ${r}`).join(" ") }) : null,
      tr("La suppression ne se rattrape pas."),
    ].filter(Boolean).join(" ");
    if (!(await confirmer(message, prevu.retires ? tr("Supprimer et annuler l'import") : tr("Annuler l'import"), true, tr("Garder")))) return;
    try {
      const r = await etat.store.importAnnuler(id);
      await recharger().catch(() => {});
      toast(pluriel(r.retires, N_("{n} fiche retirée."), N_("{n} fiches retirées.")));
      apres();
      if (r.gardes && r.gardes.length) montrerGardes(r.gardes);
    } catch (err) {
      toast(tr("Annulation impossible : {message}", { message: err.message }), true);
    }
  }
  function montrerGardes(gardes) {
    const zone = corps.querySelector(".import-gardes") || h("section", { class: "import-gardes", "aria-labelledby": "import-gardes-t" });
    zone.replaceChildren(h("h2", { id: "import-gardes-t", tabindex: "-1" }, pluriel(gardes.length, N_("{n} fiche gardée"), N_("{n} fiches gardées"))), h("ul", null, gardes.map((g) => h("li", null, tr("Ligne {n} : {raison}", { n: g.numero, raison: texteRaison(g.raison) })))));
    if (!zone.isConnected) corps.prepend(zone);
    zone.querySelector("h2").focus();
  }

  // ---- 2. Correspondance ------------------------------------------------------------------------------------------------------
  function etapeColonnes() {
    const cibles = ciblesImport(s.objet, s.defs);
    const erreur = h("p", { class: "erreur-form", role: "alert" });
    const exemples = (i) => s.donnees.map((l) => String(l[i] ?? "").trim().replace(/^'(?=[=+\-@])/, "")).filter(Boolean).slice(0, 3);
    const selects = s.entetes.map((e, i) =>
      h(
        "select",
        {
          id: `import-col-${i}`,
          value: s.choix[i] || "",
          onchange: (ev) => {
            const v = ev.target.value;
            if (v) s.choix.forEach((c, j) => { if (j !== i && c === v) { s.choix[j] = ""; selects[j].value = ""; dire(tr("« {colonne} » n'est plus importée : un champ ne reçoit qu'une colonne.", { colonne: s.entetes[j] })); } });
            s.choix[i] = v;
            majIndicatif();
          },
        },
        h("option", { value: "" }, tr("Ne pas importer")),
        cibles.map((c) => h("option", { value: c.cle }, c.propre ? tr("{libelle} (champ de l'agence)", { libelle: c.libelle }) : c.obligatoire ? tr("{libelle} (obligatoire)", { libelle: tr(c.libelle) }) : tr(c.libelle)))
      )
    );
    const avecTel = ["clients", "partenaires"].includes(s.objet);
    // Partenaires : des numéros locaux du pays de l'organisation (lot L4, migration 157). Clients : l'indicatif n'est jamais deviné (un 079
    // suisse n'est pas un +66), le champ part vide. Ce que la personne a saisi reste.
    if (!s.indicatifSaisi) s.indicatif = s.objet === "partenaires" ? contexteOrg().indicatif || "" : "";
    const indicatif = h("input", { id: "import-indicatif", value: s.indicatif, inputmode: "tel", autocomplete: "off", maxlength: 5, placeholder: tr("ex. +41"), oninput: (e) => ((s.indicatif = e.target.value.trim()), (s.indicatifSaisi = true), majIndicatif()) });
    const infoIndicatif = h("p", { class: "aide", "aria-live": "polite" });
    function majIndicatif() {
      if (!avecTel) return;
      const col = s.choix.indexOf(s.objet === "clients" ? "telephone" : "telephones");
      const locaux = col < 0 ? 0 : s.donnees.filter((l) => /^\s*0[1-9]/.test(String(l[col] ?? ""))).length;
      infoIndicatif.textContent = locaux ? (s.indicatif ? pluriel(locaux, N_("{n} numéro sans indicatif prendra {indicatif}."), N_("{n} numéros sans indicatif prendront {indicatif}."), { indicatif: `+${s.indicatif.replace(/\D/g, "")}` }) : pluriel(locaux, N_("{n} numéro écrit sans indicatif : sans indicatif choisi ici, sa ligne sera en erreur."), N_("{n} numéros écrits sans indicatif : sans indicatif choisi ici, leurs lignes seront en erreur."))) : tr("Tous les numéros ont leur indicatif, ou aucune colonne de téléphone n'est choisie.");
    }
    majIndicatif();
    const dates = cibles.filter((c) => c.propre && c.def.type === "date");
    const blocDates = dates.length
      ? h("div", { class: "grille-form" }, dates.map((c) => {
          const col = () => s.choix.indexOf(c.cle);
          if (!s.ordres[c.cle]) s.ordres[c.cle] = col() >= 0 ? ordreDates(s.donnees.map((l) => l[col()])) : "jma";
          return champ(tr("Dates de « {libelle} »", { libelle: c.libelle }), h("select", { id: `import-ordre-${c.cle}`, value: s.ordres[c.cle], onchange: (e) => (s.ordres[c.cle] = e.target.value) }, h("option", { value: "jma" }, tr("jour, mois, année (31/12/2026)")), h("option", { value: "mja" }, tr("mois, jour, année (12/31/2026)"))));
        }))
      : null;
    const suite = async () => {
      erreur.textContent = "";
      const manque = obligatoiresManquants(s.objet, s.choix, s.defs);
      if (manque.length) return void (erreur.textContent = tr("Choisissez une colonne pour : {champs}.", { champs: manque.map((c) => (c.propre ? c.libelle : tr(c.libelle))).join(", ") }));
      if (avecTel && s.indicatif && !/^\+?\d{1,4}$/.test(s.indicatif)) return void (erreur.textContent = tr("Indicatif illisible : écrivez par exemple +41 ou +33."));
      aller(3);
    };
    return h(
      "section",
      { class: "import-etape", "aria-labelledby": "import-t2" },
      h("h2", { id: "import-t2", tabindex: "-1" }, tr("2. Les colonnes")),
      h("p", { class: "aide" }, tr("{fichier} : {lignes}, {format}. Chaque colonne va dans un champ de l'outil, ou n'est pas importée. Vos choix sont retenus pour le prochain fichier.", { fichier: s.fichier.nom, lignes: pluriel(s.donnees.length, N_("{n} ligne"), N_("{n} lignes")), format: [s.lu.format, s.lu.encodage].filter(Boolean).join(" ") }), s.lu.feuille ? ` ${tr("Feuille lue : {feuille}.", { feuille: s.lu.feuille })}` : null),
      h("ul", { class: "import-colonnes" }, s.entetes.map((e, i) => h("li", { class: "import-colonne" }, h("div", { class: "import-colonne-texte" }, h("label", { for: `import-col-${i}` }, e), h("span", { class: "aide" }, exemples(i).map((x) => (x.length > 40 ? `${x.slice(0, 40)}…` : x)).join(" · ") || tr("colonne vide"))), selects[i]))),
      avecTel ? champ(tr("Indicatif des numéros locaux"), indicatif, tr("Pour les numéros écrits sans indicatif (079…, 06…). Rien n'est deviné : laissé vide, ces lignes sont en erreur.")) : null,
      avecTel ? infoIndicatif : null,
      blocDates,
      erreur,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => aller(1) }, tr("Autre fichier")), h("button", { type: "button", class: "principal", onclick: suite }, tr("Voir l'aperçu")))
    );
  }

  // ---- 3. Aperçu : contrôle par la base, sans rien écrire ---------------------------------------------------------------------
  function barre(libelle) {
    const p = h("progress", { max: 100, value: 0, "aria-label": libelle });
    const t = h("p", { class: "aide import-progres-texte" });
    return { noeud: h("div", { class: "import-progres" }, p, t), poser: (fait, total, texte) => ((p.max = total || 1), (p.value = fait), (t.textContent = texte)) };
  }

  function etapeApercu() {
    const zone = h("div", { "aria-live": "polite" });
    const section = h("section", { class: "import-etape", "aria-labelledby": "import-t3" }, h("h2", { id: "import-t3", tabindex: "-1" }, tr("3. L'aperçu")), zone);
    const b = barre(tr("Contrôle des lignes"));
    zone.replaceChildren(b.noeud);
    (async () => {
      // Préparation par tranches : l'écran reste réactif sur 10 000 lignes.
      const prepares = [];
      for (let i = 0; i < s.donnees.length; i += 1000) {
        prepares.push(...preparerLignes(s.donnees.slice(i, i + 1000), s.choix, s.objet, { indicatif: s.indicatif, defs: s.defs, ordres: s.ordres, decalage: i, ...unitesDuFichier() }));
        b.poser(i, s.donnees.length * 2, tr("Lecture des lignes : {fait} sur {total}", { fait: nombre(Math.min(i + 1000, s.donnees.length)), total: nombre(s.donnees.length) }));
        await pause();
        if (!section.isConnected) return;
      }
      const dansFichier = doublonsDansLeFichier(prepares, s.objet);
      for (const p of prepares) if (!p.erreurs.length && dansFichier.has(p.n)) p.local = { statut: "doublon", raison: ["doublon_fichier", { n: dansFichier.get(p.n) }] };
      s.prepares = prepares;
      s.resultats = new Map(prepares.filter((p) => p.erreurs.length).map((p) => [p.n, { n: p.n, statut: "erreur", raison: p.erreurs[0], local: true }]));
      for (const p of prepares) if (p.local) s.resultats.set(p.n, { n: p.n, ...p.local, local: true });
      const aEnvoyer = prepares.filter((p) => !s.resultats.has(p.n)).map((p) => p.valeurs);
      const parties = lots(aEnvoyer);
      let fait = 0;
      for (let k = 0; k < parties.length; k++) {
        if (!section.isConnected) return;
        if (navigator.onLine === false) {
          zone.replaceChildren(h("p", { class: "erreur-form", role: "alert" }, tr("Hors connexion : l'aperçu reprendra au retour du réseau.")));
          await new Promise((r) => (s.reprendre = () => ((s.reprendre = null), r())));
          zone.replaceChildren(b.noeud);
        }
        try {
          const r = await etat.store.importLot({ objet: s.objet, entiteId: etat.entiteId, importId: null, lignes: parties[k] });
          for (const x of r) s.resultats.set(x.n, x);
        } catch (err) {
          if (estCoupureReseau(err)) {
            k--;
            await new Promise((r) => setTimeout(r, 2000));
            continue;
          }
          zone.replaceChildren(h("div", { class: "vide", role: "alert" }, h("h2", null, tr("Aperçu impossible")), h("p", null, err.code === "42501" ? tr("Votre rôle ne permet pas cet import dans cette entreprise.") : tr("La base a refusé le contrôle : {message}", { message: err.message })), h("button", { type: "button", class: "secondaire", onclick: () => aller(2) }, tr("Retour aux colonnes"))));
          return;
        }
        fait += parties[k].length;
        b.poser(s.donnees.length + fait, s.donnees.length * 2, tr("Contrôle par la base : {fait} sur {total} lignes", { fait: nombre(fait), total: nombre(aEnvoyer.length) }));
        await pause();
      }
      zone.replaceChildren(resultatApercu());
      dire(resume());
    })();
    return section;
  }

  const compter = () => {
    const c = { nouvelle: 0, doublon: 0, erreur: 0, cree: 0 };
    for (const r of s.resultats.values()) c[r.statut] = (c[r.statut] || 0) + 1;
    return c;
  };
  const resume = () => {
    const c = compter();
    return [pluriel(c.nouvelle, N_("{n} ligne nouvelle"), N_("{n} lignes nouvelles")), pluriel(c.doublon, N_("{n} doublon"), N_("{n} doublons")), pluriel(c.erreur, N_("{n} erreur"), N_("{n} erreurs"))].join(", ");
  };

  // Tableau des lignes, filtré par statut, 100 à la fois.
  function tableauLignes(statuts) {
    let filtre = "tout";
    let montrees = 100;
    const corpsT = h("tbody");
    const plus = h("button", { type: "button", class: "secondaire", onclick: () => ((montrees += 100), dessiner()) }, tr("Afficher 100 lignes de plus"));
    const prep = new Map(s.prepares.map((p) => [p.n, p]));
    const c = compter();
    const options = [{ valeur: "tout", libelle: tr("Toutes"), nombre: s.resultats.size }, ...statuts.filter((x) => c[x]).map((x) => ({ valeur: x, libelle: libelleStatut(x), nombre: c[x] }))];
    const filtres = puces({ options, valeur: "tout", libelle: tr("Filtrer les lignes"), onchange: (v) => ((filtre = v), (montrees = 100), dessiner()) });
    function dessiner() {
      const liste = [...s.resultats.values()].filter((r) => filtre === "tout" || r.statut === filtre).sort((a, b) => a.n - b.n);
      corpsT.replaceChildren(...liste.slice(0, montrees).map((r) => h("tr", { class: `import-ligne s-${r.statut}` }, h("td", { "data-label": tr("Ligne") }, String(r.n)), h("td", { "data-label": tr("Statut") }, h("span", { class: `import-statut s-${r.statut}` }, libelleStatut(r.statut))), h("td", { "data-label": tr("Contenu") }, (prep.get(r.n) || {}).resume || "—"), h("td", { "data-label": tr("Raison"), class: r.raison ? null : "sans-raison" }, texteRaison(r.raison) || "—"))));
      plus.hidden = liste.length <= montrees;
    }
    dessiner();
    return h("div", { class: "import-tableau" }, filtres.noeud, h("div", { class: "import-defile", tabindex: "0", role: "region", "aria-label": tr("Lignes du fichier") }, h("table", { class: "import-table" }, h("caption", { class: "visuellement-cache" }, tr("Lignes du fichier et leur sort")), h("thead", null, h("tr", null, h("th", { scope: "col" }, tr("Ligne")), h("th", { scope: "col" }, tr("Statut")), h("th", { scope: "col" }, tr("Contenu")), h("th", { scope: "col" }, tr("Raison")))), corpsT)), plus);
  }

  const telechargerCompteRendu = () =>
    telecharger(`compte-rendu-${s.objet}-${(s.fichier.nom || "import").replace(/\.[^.]+$/, "")}.csv`, versCsv(compteRendu(s.entetes, s.donnees, [...s.resultats.values()], { libelleStatut, raison: (r) => texteRaison(r.raison), colonnes: [tr("Ligne"), tr("Statut"), tr("Raison")] }), { sep: sepCsv() }), "text/csv;charset=utf-8");

  // V-12 : un prix sans unité n'est jamais compté une seule fois en silence. Les lignes sans unité sont dites, avec la réponse prise.
  // Une à trois questions, selon le fichier : un tarif dont le nom annonce un groupe (« Private boat, 1 to 8 people ») ne prend pas l'unité des autres.
  // Ce que dit l'en-tête du prix vaut pour les excursions. Un « Adult price » ne dit rien d'une location ni d'un transfert du même fichier (R445-12).
  function unitesDuFichier() {
    const dite = s.objet === "tarifs" ? uniteDeLEntete(s.entetes[s.choix.indexOf("prix_vente")]) : "";
    return { uniteDefaut: s.uniteDefaut || dite, uniteGroupe: s.uniteGroupe, uniteAutres: s.uniteAutres || (dite === "pp" ? "" : dite) };
  }
  function uniteDesPrix() {
    const question = (genre, id, reponse, aide) => {
      const lignes = s.prepares.filter((p) => p.uniteSupposee === genre && !p.erreurs.length);
      if (!lignes.length) return null;
      const choix = h("select", { id, onchange: (e) => ((s[reponse] = e.target.value), aller(3)) }, lignes[0].uniteADemander ? h("option", { value: "" }, tr("Choisir")) : null, genre === UNE_FOIS ? h("option", { value: UNE_FOIS }, tr("compté une fois")) : null, UNITES_IMPORT.map((u) => h("option", { value: u }, libelleUnite(u))));
      choix.value = lignes[0].uniteADemander ? "" : lignes[0].valeurs.unite || UNE_FOIS;
      if (lignes[0].uniteADemander) choix.setAttribute("aria-required", "true");
      const n = lignes.length;
      if (genre === UNE_FOIS) return champ(pluriel(n, N_("{n} location, transfert ou frais n'a pas d'unité ({exemple}). Son prix est"), N_("{n} locations, transferts ou frais n'ont pas d'unité ({exemple}…). Leur prix est"), { exemple: lignes[0].valeurs.libelle }), choix, aide);
      return champ(genre === "groupe" ? pluriel(n, N_("{n} tarif sans unité porte le nom d'un groupe ou d'un privé ({exemple}). Son prix est"), N_("{n} tarifs sans unité portent le nom d'un groupe ou d'un privé ({exemple}…). Leur prix est"), { exemple: lignes[0].valeurs.libelle }) : pluriel(n, N_("{n} tarif du fichier n'a pas d'unité. Son prix est"), N_("{n} tarifs du fichier n'ont pas d'unité. Leur prix est")), choix, aide);
    };
    return [
      question("personne", "import-unite", "uniteDefaut", tr("Par personne, deux adultes paient deux fois. Pour mélanger les unités, ajoutez une colonne « Unité » au fichier.")),
      question(UNE_FOIS, "import-unite-autres", "uniteAutres", tr("Compté une fois : le même prix pour une ou quatre personnes, comme une caméra louée ou un trajet privé.")),
      question("groupe", "import-unite-groupe", "uniteGroupe", tr("Par groupe, le prix compte une seule fois. Regardez ces lignes dans le tableau avant d'importer.")),
    ];
  }

  function resultatApercu() {
    const c = compter();
    const aDemander = s.prepares.some((p) => p.uniteADemander && !p.erreurs.length);
    return h(
      "div",
      null,
      h("ul", { class: "import-compteurs" }, h("li", { class: "s-nouvelle" }, h("strong", null, nombre(c.nouvelle)), forme(c.nouvelle, N_("nouvelle"), N_("nouvelles"))), h("li", { class: "s-doublon" }, h("strong", null, nombre(c.doublon)), forme(c.doublon, N_("doublon, laissé de côté"), N_("doublons, laissés de côté"))), h("li", { class: "s-erreur" }, h("strong", null, nombre(c.erreur)), forme(c.erreur, N_("erreur, à corriger dans le fichier"), N_("erreurs, à corriger dans le fichier")))),
      c.nouvelle ? null : h("p", { class: "aide", role: "note" }, tr("Rien de nouveau à importer. Corrigez les erreurs dans le fichier, puis déposez-le de nouveau.")),
      uniteDesPrix(),
      tableauLignes(["nouvelle", "doublon", "erreur"]),
      aDemander ? h("p", { class: "erreur-form", id: "import-unite-manque", role: "status" }, tr("Répondez d'abord aux questions sur l'unité des prix : rien n'est supposé.")) : null,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => aller(2) }, tr("Revoir les colonnes")), h("button", { type: "button", class: "secondaire", onclick: telechargerCompteRendu }, tr("Télécharger le compte rendu")), h("button", { type: "button", class: "principal", disabled: !c.nouvelle || aDemander, "aria-describedby": aDemander ? "import-unite-manque" : null, onclick: () => aller(4) }, pluriel(c.nouvelle, N_("Importer {n} ligne"), N_("Importer {n} lignes"))))
    );
  }

  // ---- 4. Import ------------------------------------------------------------------------------------------------------------------
  function etapeImport() {
    const zone = h("div", { "aria-live": "polite" });
    const section = h("section", { class: "import-etape", "aria-labelledby": "import-t4" }, h("h2", { id: "import-t4", tabindex: "-1" }, tr("4. L'import")), zone);
    const b = barre(tr("Import des lignes"));
    const etat4 = h("p", { class: "aide" });
    zone.replaceChildren(b.noeud, etat4);
    (async () => {
      // Toutes les lignes partent : celles que le navigateur n'a pas su lire avec leur refus, pour que la base les compte en erreur.
      const toutes = s.prepares.map((p) => (p.erreurs.length ? { n: p.n, refus: p.erreurs[0][0] } : p.valeurs));
      const parties = lots(toutes);
      try {
        if (!s.importId) {
          await etat.store.importMemoriser(etat.entiteId, s.objet, correspondanceARetenir(s.entetes, s.choix)).catch(() => {});
          // L'empreinte couvre le fichier ET ses réglages : le même fichier remis avec d'autres colonnes ou un autre indicatif est un nouvel import,
          // pas la reprise de l'ancien (dont les lignes déjà reçues garderaient leur premier résultat).
          const reglages = new TextEncoder().encode(JSON.stringify([s.fichier.empreinte, s.objet, s.choix, s.indicatif, s.ordres, ...(s.objet === "tarifs" ? [s.uniteDefaut, s.uniteGroupe, s.uniteAutres] : [])]));
          s.importId = await etat.store.importCommencer({ entiteId: etat.entiteId, objet: s.objet, fichier: s.fichier.nom, empreinte: await empreinteFichier(reglages), lignes: s.donnees.length });
          s.lotSuivant = 0;
        }
      } catch (err) {
        zone.replaceChildren(h("div", { class: "vide", role: "alert" }, h("h2", null, tr("Import impossible")), h("p", null, estCoupureReseau(err) ? tr("Pas de réseau : rien n'a été importé. Réessayez au retour de la connexion.") : tr("La base a refusé l'import : {message}", { message: err.message })), h("button", { type: "button", class: "secondaire", onclick: () => aller(3) }, tr("Retour à l'aperçu"))));
        return;
      }
      const t0 = performance.now();
      while (s.lotSuivant < parties.length) {
        if (!section.isConnected) return;
        const k = s.lotSuivant;
        b.poser(k, parties.length, tr("Lot {k} sur {total} : {fait} lignes sur {lignes}", { k: k + 1, total: parties.length, fait: nombre(Math.min(k * PLAFONDS.lot, toutes.length)), lignes: nombre(toutes.length) }));
        try {
          if (navigator.onLine === false) throw Object.assign(new Error("offline"), { reseau: true });
          const r = await etat.store.importLot({ objet: s.objet, entiteId: etat.entiteId, importId: s.importId, lignes: parties[k] });
          // Une ligne refusée à la lecture garde sa raison précise (la base la note seulement « illisible dans le fichier »).
          for (const x of r) {
            const avant = s.resultats.get(x.n);
            s.resultats.set(x.n, avant && avant.local && avant.statut === "erreur" && x.statut === "erreur" ? avant : x);
          }
          s.lotSuivant++;
          if (s.lotSuivant % 4 === 0 || s.lotSuivant === parties.length) dire(tr("{fait} lignes sur {lignes} envoyées.", { fait: nombre(Math.min(s.lotSuivant * PLAFONDS.lot, toutes.length)), lignes: nombre(toutes.length) }));
        } catch (err) {
          if (!estCoupureReseau(err)) {
            zone.replaceChildren(h("div", { class: "vide", role: "alert" }, h("h2", null, tr("Import arrêté")), h("p", null, tr("La base a refusé le lot {k} : {message}. Les lots précédents sont importés.", { k: k + 1, message: err.message })), h("div", { class: "actions gauche" }, h("button", { type: "button", class: "secondaire", onclick: () => aller(4) }, tr("Réessayer")), h("button", { type: "button", class: "secondaire", onclick: telechargerCompteRendu }, tr("Télécharger le compte rendu")))));
            return;
          }
          // Coupure : on attend le réseau (ou le bouton), puis le même lot repart. La base rend le même résultat sans rien recréer.
          const bouton = h("button", { type: "button", class: "principal" }, tr("Reprendre"));
          etat4.replaceChildren(h("span", { role: "alert" }, tr("Connexion perdue au lot {k}. Rien n'est perdu : l'import reprend au retour du réseau.", { k: k + 1 })), " ", bouton);
          await new Promise((r) => {
            s.reprendre = () => ((s.reprendre = null), r());
            bouton.addEventListener("click", () => s.reprendre && s.reprendre());
          });
          etat4.replaceChildren();
          continue;
        }
        await pause();
      }
      b.poser(parties.length, parties.length, tr("Toutes les lignes sont envoyées."));
      try {
        s.fin = await etat.store.importTerminer(s.importId);
      } catch (err) {
        s.fin = null;
      }
      s.duree = (performance.now() - t0) / 1000;
      await recharger().catch(() => {});
      zone.replaceChildren(resultatImport());
      dire(resultatTexte());
      zone.querySelector("h3") && zone.querySelector("h3").focus();
    })();
    return section;
  }

  const resultatTexte = () => {
    const c = compter();
    const crees = s.fin ? s.fin.crees : c.cree;
    return [pluriel(crees, N_("{n} fiche créée"), N_("{n} fiches créées")), pluriel(s.fin ? s.fin.doublons : c.doublon, N_("{n} doublon laissé de côté"), N_("{n} doublons laissés de côté")), pluriel(s.fin ? s.fin.erreurs : c.erreur, N_("{n} erreur"), N_("{n} erreurs"))].join(", ");
  };

  function resultatImport() {
    const ecran = { clients: "#/clients", partenaires: "#/partenaires", tarifs: "#/tarifs" }[s.objet];
    return h(
      "div",
      { class: "import-fini" },
      h("h3", { tabindex: "-1" }, tr("Import terminé")),
      h("p", null, `${resultatTexte()}.`),
      h("p", { class: "aide" }, tr("Durée : {s} s. Un doublon n'a rien changé à la fiche existante.", { s: (s.duree || 0).toLocaleString(langueActive() === "en" ? "en-GB" : "fr-CH", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })),
      tableauLignes(["cree", "doublon", "erreur"]),
      h(
        "div",
        { class: "actions gauche" },
        h("a", { class: "bouton principal", href: ecran }, tr("Voir les {objet}", { objet: libelleObjet(s.objet).toLowerCase() })),
        h("button", { type: "button", class: "secondaire", onclick: telechargerCompteRendu }, tr("Télécharger le compte rendu")),
        peut(droitImport(s.objet, "supprimer")) ? h("button", { type: "button", class: "secondaire danger-texte", onclick: () => annuler(s.importId, () => aller(1)) }, tr("Annuler cet import")) : null,
        h("button", { type: "button", class: "secondaire", onclick: () => ((s.importId = null), (s.fichier = null), aller(1)) }, tr("Importer un autre fichier"))
      )
    );
  }

  // Un écran remplacé par un autre : les écouteurs du réseau tombent au prochain événement (voir reseau()).
  aller(1);
  return racine;
}

// Fichier d'exemple de la démonstration : des lignes inventées, avec un doublon, un numéro local, une erreur, une note sur deux lignes.
export function exempleDemo(objet) {
  if (objet === "partenaires")
    return [
      ["Nom", "Catégorie", "Contact", "Téléphone", "E-mail", "Notes"],
      ["Voiliers du Port", "Bateau", "Marin Exemple", "+33 6 00 00 01 01", "voiliers@example.com", "Départ 9 h, quai 2"],
      ["Vélos Modèle", "Location", "", "+41 79 000 01 02", "", ""],
      ["Guides Fictifs", "Guide", "Ana", "06 00 00 01 03", "guides@example.com", "Numéro local : indicatif à choisir"],
      ["Voiliers du port", "Bateau", "", "", "", "Doublon de la ligne 2"],
      ["", "Sans nom", "", "", "", ""],
    ];
  if (objet === "tarifs")
    return [
      ["Partenaire", "Prestation", "Famille", "Prix", "Prix enfant", "Unité", "Net"],
      ["Voiliers du Port", "Sortie en voilier", "excursion", "120", "60", "par personne", "90"],
      ["Voiliers du Port", "Coucher de soleil", "excursion", "1 200,50", "", "par bateau", ""],
      ["Vélos Modèle", "Vélo électrique", "location", "35.5", "", "par jour", "20"],
      ["Inconnu Exemple", "Tour", "excursion", "10", "", "", ""],
      ["Voiliers du Port", "Prix faux", "excursion", "douze", "", "", ""],
    ];
  return [
    ["Prénom", "Nom", "Téléphone", "E-mail", "Hôtel", "Remarques"],
    ["Lea", "Exemple", "+41 79 000 02 01", "lea.exemple@example.com", "Hôtel du Lac, chambre 12", "Végétarienne"],
    ["Tom", "Modèle", "0033 6 00 00 02 02", "", "", "Arrive tard,\nappeler la veille"],
    ["Ana", "Fictive", "079 000 02 03", "ana@example.com", "", "Numéro local : indicatif à choisir"],
    ["Lea", "Exemple", "+41 79 000 02 01", "", "", "Doublon de la ligne 2"],
    ["", "", "+41 79 000 02 05", "", "", "Sans nom : erreur"],
    ["Zoé", "Essai", "+41 79 000 02 06", "pas-un-mail", "", "E-mail illisible"],
    ["Max", "Guillemets", "+44 7700 900 207", "max@example.com", 'Hôtel "Belle Vue"', "=1+1 reste un texte"],
  ];
}
