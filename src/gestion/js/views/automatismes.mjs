// « Mes automatismes » (14.12.2026) : l'agence écrit ses rappels en phrases, les met en pause, les copie ou les supprime. Avant d'enregistrer,
// l'écran montre ce que la phrase donnerait aujourd'hui sur les vraies réservations. Rien n'est écrit d'avance et rien ne part tout seul.
import { etat, reglages, enregistrerReglages, peut, moduleActif, modeTaxi, modeExcursions, thaiPresent, nomClient, estAdmin } from "../etat.mjs";
import { h, champ, modal, toast, confirmer, icone } from "../ui.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { heuresRappels } from "../rappels-etat.mjs";
import * as A from "../automatismes-calc.mjs";
import { cibles, clientDe, modeles, modele, noms, modeRegles, lireFaits, garde, texteTache, message, texteMessage, resumeChose, jourCourt } from "../automatismes-donnees.mjs";
import { chargerChamps } from "./champs.mjs";
import { genresService, genresProposes } from "../genres-service-calc.mjs";
import { variablesNonRemplies } from "../variables-agence-calc.mjs";
import { typesPartenaires, nomType } from "../types-partenaires-calc.mjs";

const CSS = `
.auto-ecran { max-width: 760px; }
.auto-intro { color: var(--texte-2); margin: 0 0 16px; }
.auto-liste, .auto-integres, .auto-exemples, .auto-ex-liste { list-style: none; margin: 0; padding: 0; }
.auto-regle { padding: 12px 16px; margin: 0 0 12px; background: var(--surface); border: 1px solid var(--bord); border-radius: var(--rayon-carte); }
.auto-regle > p { margin: 0; overflow-wrap: anywhere; }
.auto-regle .auto-phr { font-weight: 600; line-height: 1.4; }
.auto-regle.pause .auto-phr { color: var(--texte-2); }
.auto-etat { font-size: var(--texte-s); color: var(--texte-2); margin-top: 4px !important; }
.auto-etat.alerte { color: var(--danger); font-weight: 600; }
.auto-actions { display: flex; flex-wrap: wrap; gap: 0 20px; margin-top: 4px; }
.auto-actions button { min-height: 44px; min-width: 44px; padding: 0; background: none; border: 0; color: var(--teal-700); font-weight: 600; }
.auto-actions button.danger-texte { color: var(--danger); }
.auto-exemples li + li { margin-top: 8px; }
.auto-exemples button { width: 100%; min-height: 48px; text-align: left; justify-content: flex-start; white-space: normal; line-height: 1.35; padding: 8px 16px; }
.auto-section { margin-top: 32px; }
.auto-section h2 { font-size: var(--texte-l); margin: 0 0 8px; }
.auto-integres li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 16px; min-height: 48px; padding: 8px 0; border-top: 1px solid var(--bord); }
.auto-integres li > span { flex: 1; min-width: 200px; }
.auto-integres a, .auto-integres button, .auto-integres label { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; }
.auto-form fieldset { margin: 0 0 16px; padding: 0; border: 0; min-width: 0; }
.auto-form legend { font-weight: 700; padding: 0; margin-bottom: 8px; font-size: var(--texte-l); }
.auto-form .champ { margin-bottom: 12px; min-width: 0; }
.auto-form select, .auto-form textarea, .auto-form input[type="text"] { width: 100%; }
.auto-jours input { max-width: 120px; }
.auto-si { margin: 0 0 16px; }
.auto-si > summary { list-style: none; min-height: 44px; display: flex; align-items: center; gap: 8px; cursor: pointer; font-weight: 700; font-size: var(--texte-l); }
.auto-si > summary::after { content: "+"; margin-left: auto; color: var(--teal-700); }
.auto-si[open] > summary::after { content: "−"; }
.auto-phrase { margin: 0 0 16px; padding: 12px 16px; background: var(--fond); border-radius: var(--rayon-controle); font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
.auto-apercu { border-top: 1px solid var(--bord); padding-top: 12px; margin-bottom: 8px; }
.auto-apercu h3 { font-size: var(--texte-m); margin: 0 0 4px; }
.auto-apercu p { margin: 0 0 8px; }
.auto-ex-liste li { padding: 6px 0; border-top: 1px solid var(--bord); overflow-wrap: anywhere; line-height: 1.35; }
.auto-ex-liste small { display: block; color: var(--texte-2); font-size: var(--texte-xs); }
.auto-modele { white-space: pre-wrap; margin: 0 0 8px; padding: 8px 12px; background: var(--fond); border-radius: var(--rayon-controle); font: inherit; font-size: var(--texte-s); max-height: 200px; overflow: auto; overflow-wrap: anywhere; }
.auto-form .lien { min-height: 44px; }`;
const poserStyles = () => document.getElementById("auto-ecran-css") || document.head.append(h("style", { id: "auto-ecran-css" }, CSS));

const rafraichir = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
const peutRegler = () => peut("reglages.ecrire");
const maj = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const bruts = () => (Array.isArray(reglages().automatismes) ? reglages().automatismes : []);

// Les mots entre accolades qu'une règle laisserait tels quels, dans sa tâche, son texte ou son message type.
const nonRemplies = (alors, defs = null) => {
  const texte = alors.type === "tache" ? alors.texte : alors.modele ? (modele(alors.modele, alors.pour) || {}).corps : alors.texte;
  return variablesNonRemplies(texte || "", "automatisme", defs).map((k) => `{${k}}`).join(" ");
};

async function ecrireRegles(liste, versionLue) {
  await enregistrerReglages({ ...reglages(), automatismes: liste }, versionLue);
}

// ---- Exemples d'où partir -------------------------------------------------------------------------------------------------------------------
// Un exemple remplit la fenêtre : rien n'est enregistré sans « Enregistrer ». Un message ne s'offre que si son modèle existe.
function exemples(mode) {
  const parUsage = (cle) => {
    const langue = modeExcursions() ? "en" : "fr";
    const l = modeles("client").filter((m) => m.cle === cle);
    return l.find((m) => m.langue === langue) || l[0] || null;
  };
  const tache = (quand, texte) => ({ quand, si: {}, alors: { type: "tache", texte } });
  const envoi = (quand, cle) => {
    const m = parUsage(cle);
    return m ? { quand, si: {}, alors: { type: "message", pour: "client", modele: m.id } } : null;
  };
  return (mode === "voyages"
    ? [
        tache({ type: "avant", jours: 30 }, tr("Vérifier les passeports de {client}")),
        tache({ type: "avant", jours: 7 }, tr("Envoyer les derniers documents à {client}")),
        tache({ type: "paiement", jours: 45 }, tr("Relancer le paiement de {client}")),
        envoi({ type: "apres", jours: 3 }, "avis"),
      ]
    : [
        envoi({ type: "avant", jours: 1 }, "rappel"),
        tache({ type: "manque", jours: 3, info: "heure" }, tr("Demander l'heure de pickup à {client} ({prestation})")),
        tache({ type: "creation" }, tr("Vérifier la réservation de {client} ({prestation}, {date})")),
        envoi({ type: "apres", jours: 1 }, "avis"),
      ]
  ).filter(Boolean);
}

// ---- La fenêtre d'une règle -------------------------------------------------------------------------------------------------------------------
// `regle` : la règle à modifier, ou un modèle d'où partir (sans id). `copie` : une règle existante dupliquée.
async function ouvrirRegle(regle = null) {
  poserStyles();
  const versionLue = (etat.brut.reglages_maj || {})[etat.entiteId];
  const mode = modeRegles();
  const ajd = jourLocal();
  const existante = regle && regle.id ? A.reglesDe(reglages()).find((r) => r.id === regle.id) || null : null;
  const depart = regle || { quand: { type: "avant", jours: 1 }, si: {}, alors: { type: "tache", texte: "" } };
  const id = existante ? existante.id : A.nouvelleCleRegle(A.reglesDe(reglages()));
  const touslescibles = cibles();
  const f = {
    type: depart.quand.type,
    jours: String(A.AVEC_JOURS.has(depart.quand.type) ? depart.quand.jours ?? A.JOURS_DEPART[depart.quand.type] : 1),
    info: depart.quand.info || "heure",
    genre: depart.si.genre || "",
    typePartenaire: depart.si.typePartenaire || "",
    partenaire: depart.si.partenaire || "",
    reglement: depart.si.reglement || "",
    alors: depart.alors.type,
    tache: depart.alors.type === "tache" ? depart.alors.texte || "" : "",
    pour: depart.alors.pour || "client",
    modele: depart.alors.type === "message" ? depart.alors.modele || "" : "",
    texte: depart.alors.type === "message" ? depart.alors.texte || "" : "",
    langue: depart.alors.langue || (modeExcursions() ? "en" : "fr"),
  };
  const chauffeur = modeTaxi();
  const pours = mode === "voyages" || !peut("partenaires.lire") || !moduleActif("partenaires") ? ["client"] : ["client", chauffeur ? "chauffeur" : "partenaire"];
  if (!pours.includes(f.pour)) pours.push(f.pour);
  const choisirModele = () => {
    const l = modeles(f.pour);
    // Le rappel dit « demain » : seulement la veille. Avant cela, la confirmation ; pour un paiement ou un manque, rien n'est deviné.
    const usage = f.type === "apres" ? "avis" : f.type === "avant" && f.jours === "1" ? "rappel" : ["avant", "jour", "creation"].includes(f.type) ? "confirmation" : "";
    const langue = modeExcursions() ? "en" : "fr";
    const m = (usage && (l.find((x) => x.cle === usage && x.langue === langue) || l.find((x) => x.cle === usage))) || null;
    f.modele = m ? m.id : "";
  };

  const option = (v, l, sel) => h("option", { value: v, selected: v === sel }, l);
  const liste = (options, valeur, onchange) => {
    const s = h("select", { onchange: () => (onchange(s.value), rafraichirApercu()) }, options);
    s.value = valeur;
    return s;
  };

  const phrase = h("p", { class: "auto-phrase", role: "status" });
  const zoneQuand = h("div");
  const zoneSi = h("div");
  const zoneAlors = h("div");
  const zoneApercu = h("div", { class: "auto-apercu" });
  const erreur = h("p", { class: "erreur-form", role: "alert" });

  const saisie = () => ({
    id,
    actif: existante ? existante.actif : true,
    quand: { type: f.type, jours: f.jours, info: f.info },
    si: mode === "voyages" ? {} : { genre: f.genre, typePartenaire: f.typePartenaire, partenaire: f.partenaire, reglement: f.reglement },
    alors: f.alors === "tache" ? { type: "tache", texte: f.tache } : f.modele ? { type: "message", pour: f.pour, modele: f.modele } : { type: "message", pour: f.pour, texte: f.texte, langue: f.langue },
  });
  const neuve = () => {
    const x = A.normaliserRegle(saisie());
    return x && { ...x, depuis: A.depuisApres(existante, x, ajd) };
  };

  // Ce qui est déjà fait sous cette règle ne doit pas reparaître dans l'aperçu.
  let faits = new Set();
  if (existante) {
    const { aujourdhui, aVenir } = A.apercu({ regle: existante, cibles: touslescibles, ajd, mode });
    faits = await lireFaits([...aujourdhui, ...aVenir]);
  }

  function dessinerQuand() {
    const voyage = mode === "voyages";
    const types = [
      ["avant", voyage ? tr("Quelques jours avant le départ") : tr("Quelques jours avant le service")],
      ["jour", voyage ? tr("Le jour du départ") : tr("Le jour du service")],
      ["apres", voyage ? tr("Quelques jours après le retour") : tr("Quelques jours après le service")],
      ["creation", voyage ? tr("Un dossier est créé") : tr("Une réservation est créée")],
      ["paiement", tr("Un paiement est attendu")],
      ["manque", tr("Une information manque")],
    ];
    const jours = h("input", { type: "text", inputmode: "numeric", maxlength: 3, autocomplete: "off", value: f.jours, oninput: () => ((f.jours = jours.value.trim()), rafraichirApercu()) });
    const infos = A.INFOS(mode);
    if (!infos.some(([k]) => k === f.info)) f.info = infos[0][0];
    const libelleJours = f.type === "avant" ? tr("Combien de jours avant") : f.type === "apres" ? tr("Combien de jours après") : voyage ? tr("À partir de combien de jours avant le départ") : tr("À partir de combien de jours avant le service");
    zoneQuand.replaceChildren(...[
      champ(tr("À quel moment"), liste(types.map(([v, l]) => option(v, l, f.type)), f.type, (v) => {
        f.type = v;
        if (A.AVEC_JOURS.has(v)) f.jours = String(A.JOURS_DEPART[v]);
        dessinerQuand();
      })),
      f.type === "manque" ? champ(tr("Quelle information"), liste(infos.map(([v, l]) => option(v, maj(tr(l)), f.info)), f.info, (v) => { f.info = v; dessinerQuand(); })) : null,
      A.AVEC_JOURS.has(f.type) && !(f.type === "manque" && f.info === "date") ? h("div", { class: "auto-jours" }, champ(libelleJours, jours)) : null,
    ].filter(Boolean));
  }

  function dessinerSi() {
    if (mode === "voyages") return zoneSi.replaceChildren();
    const genres = genresProposes(genresService(reglages()));
    const types = typesPartenaires(etat.db.reglages);
    const partenaires = peut("partenaires.lire") ? [...etat.db.partenaires].filter((p) => p.actif !== false || p.id === f.partenaire).sort((a, b) => String(a.nom).localeCompare(String(b.nom))) : [];
    const perdu = (v, connus) => (v && !connus.includes(v) ? [option(v, tr("(supprimé)"), v)] : []);
    const genreSel = liste([
      option("", tr("Tous les services"), f.genre),
      genres.length ? h("optgroup", { label: tr("Vos genres") }, genres.map((g) => option(`g:${g.cle}`, g.nom, f.genre))) : null,
      h("optgroup", { label: tr("Familles") }, A.FAMILLES_CIBLES.map(([v, l]) => option(`f:${v}`, maj(tr(l)), f.genre))),
      ...perdu(f.genre, [...genres.map((g) => `g:${g.cle}`), ...A.FAMILLES_CIBLES.map(([v]) => `f:${v}`)]),
    ].filter(Boolean), f.genre, (v) => (f.genre = v));
    const choisi = !!(f.genre || f.typePartenaire || f.partenaire || f.reglement);
    zoneSi.replaceChildren(h("details", { class: "auto-si", open: choisi || undefined }, h("summary", null, tr("Seulement pour certains services")),
      champ(tr("Sorte de service"), genreSel),
      partenaires.length || f.partenaire || f.typePartenaire ? champ(tr("Type de partenaire"), liste([option("", tr("Tous les types"), f.typePartenaire), ...types.map((t) => option(t.cle, nomType(t), f.typePartenaire)), ...perdu(f.typePartenaire, types.map((t) => t.cle))], f.typePartenaire, (v) => (f.typePartenaire = v))) : null,
      partenaires.length || f.partenaire ? champ(tr("Partenaire"), liste([option("", tr("Tous les partenaires"), f.partenaire), ...partenaires.map((p) => option(p.id, p.nom, f.partenaire)), ...perdu(f.partenaire, partenaires.map((p) => p.id))], f.partenaire, (v) => (f.partenaire = v))) : null,
      chauffeur && !f.reglement ? null : champ(tr("Règlement"), liste([option("", tr("Peu importe"), f.reglement), ...A.REGLEMENTS.map(([v, l]) => option(v, maj(tr(l)), f.reglement))], f.reglement, (v) => (f.reglement = v)))));
  }

  function dessinerAlors() {
    const corps = [champ(tr("Que faut-il faire"), liste([option("tache", tr("Ajouter une tâche à faire"), f.alors), option("message", tr("Préparer un message"), f.alors)], f.alors, (v) => {
      f.alors = v;
      if (v === "message" && !f.modele && !f.texte) choisirModele();
      dessinerAlors();
    }))];
    if (f.alors === "tache") {
      const t = h("input", { type: "text", maxlength: A.LONGUEUR_TACHE, autocomplete: "off", value: f.tache, placeholder: tr("Appeler {client} pour {prestation}"), oninput: () => ((f.tache = t.value), rafraichirApercu()) });
      corps.push(champ(tr("La tâche"), t, tr("Vous pouvez écrire {client}, {prestation}, {date}, {heure}, {hotel}, {personnes}, {partenaire} : ils se remplissent tout seuls.")));
    } else {
      const NOMS_POUR = { client: N_("Au client"), partenaire: N_("Au partenaire"), chauffeur: N_("Au chauffeur") };
      if (pours.length > 1) corps.push(champ(tr("Pour qui"), liste(pours.map((p) => option(p, tr(NOMS_POUR[p]), f.pour)), f.pour, (v) => { f.pour = v; f.modele = ""; choisirModele(); dessinerAlors(); })));
      const dispo = modeles(f.pour);
      const courant = f.modele ? modele(f.modele, f.pour) : null;
      if (courant) f.modele = courant.id;
      const LANGUES = { fr: "Français", en: "English", th: "ไทย" };
      // Le modèle déjà choisi reste nommé, même s'il n'est plus offert (un mot que la règle ne remplit pas y a été ajouté).
      const offerts = courant && !dispo.some((m) => m.id === courant.id) ? [courant, ...dispo] : dispo;
      const sel = liste([
        option("", tr("Écrire mon propre texte"), f.modele),
        offerts.length ? h("optgroup", { label: tr("Vos messages types") }, offerts.map((m) => option(m.id, `${m.titre} (${LANGUES[m.langue] || m.langue})`, f.modele))) : null,
        f.modele && !courant ? option(f.modele, tr("(supprimé)"), f.modele) : null,
      ].filter(Boolean), f.modele, (v) => { f.modele = v; dessinerAlors(); });
      corps.push(champ(tr("Texte du message"), sel));
      if (courant) {
        corps.push(h("pre", { class: "auto-modele" }, courant.corps), h("button", { class: "lien", type: "button", onclick: () => { f.texte = courant.corps; f.langue = courant.langue; f.modele = ""; dessinerAlors(); rafraichirApercu(); } }, tr("Modifier ce texte pour cet automatisme seulement")));
      } else if (!f.modele) {
        const t = h("textarea", { rows: 7, maxlength: A.LONGUEUR_MESSAGE, oninput: () => ((f.texte = t.value), rafraichirApercu()) });
        t.value = f.texte;
        const langues = Object.entries(LANGUES).filter(([c]) => c !== "th" || thaiPresent() || f.langue === "th");
        corps.push(champ(tr("Votre message"), t, tr("Vous pouvez écrire {prenom}, {prestation}, {date}, {heure}, {hotel}, {personnes}, {entreprise}, {reste} : ils se remplissent tout seuls.")),
          champ(tr("Langue des dates et des mots remplis"), liste(langues.map(([v, l]) => option(v, l, f.langue)), f.langue, (v) => (f.langue = v))));
      }
    }
    zoneAlors.replaceChildren(h("fieldset", null, h("legend", null, tr("Alors")), ...corps));
  }

  const exemple = (chose) => {
    const nom = nomClient(clientDe(chose));
    const titre = chose.regle.alors.type === "tache" ? texteTache(chose) : tr("Message à {nom}", { nom: chose.regle.alors.pour === "client" ? nom : (message(chose) || {}).qui || tr("Sans nom") });
    return h("li", null, titre, h("small", null, [chose.regle.alors.type === "message" && chose.regle.alors.pour === "client" ? null : nom, resumeChose(chose)].filter(Boolean).join(" · ")));
  };
  const listeExemples = (l) => h("ul", { class: "auto-ex-liste" }, l.slice(0, 3).map(exemple), l.length > 3 ? h("li", null, pluriel(l.length - 3, N_("et {n} autre"), N_("et {n} autres"))) : null);

  function rafraichirApercu() {
    const x = neuve();
    erreur.textContent = "";
    if (!x) return;
    const complete = !A.erreurRegle(saisie(), { modeles: idsModeles() });
    const restes = nonRemplies(saisie().alors);
    erreur.textContent = restes ? tr("La règle ne sait pas remplir {liste} : ces mots partiraient tels quels. Changez de message ou de texte.", { liste: restes }) : "";
    phrase.textContent = A.phraseRegle({ ...x, quand: { ...x.quand, jours: Number(f.jours) || 0 } }, noms(f.pour), mode);
    if (!complete) return zoneApercu.replaceChildren(h("h3", null, tr("Aperçu")), h("p", { class: "aide" }, tr("Complétez la phrase pour voir ce qu'elle donnerait.")));
    const { aujourdhui, aVenir } = A.apercu({ regle: x, cibles: touslescibles, ajd, mode, faits });
    const n = aujourdhui.length;
    const corps = [h("h3", null, n ? pluriel(n, N_("Aujourd'hui : {n} chose à faire"), N_("Aujourd'hui : {n} choses à faire")) : tr("Aujourd'hui : rien"))];
    if (n) corps.push(listeExemples(aujourdhui));
    if (x.quand.type === "creation") corps.push(h("p", { class: "aide" }, mode === "voyages" ? tr("Elle vaut pour les dossiers créés à partir d'aujourd'hui.") : tr("Elle vaut pour les réservations créées à partir d'aujourd'hui.")));
    else if (aVenir.length) corps.push(h("p", { class: "aide" }, pluriel(aVenir.length, N_("Dans les sept prochains jours : {n} de plus, à partir du {date}."), N_("Dans les sept prochains jours : {n} de plus, à partir du {date}."), { date: jourCourt(aVenir[0].echeance).replace(/\.$/, "") })), listeExemples(aVenir));
    else if (!n) corps.push(h("p", { class: "aide" }, tr("Rien non plus dans les sept prochains jours. Elle se déclenchera quand une réservation correspondra.")));
    const premier = aujourdhui[0] || aVenir[0];
    if (premier && x.alors.type === "message") {
      const m = message(premier);
      if (m) corps.push(h("p", { class: "aide" }, tr("Le message pour {nom} :", { nom: m.qui || tr("Sans nom") })), h("pre", { class: "auto-modele" }, texteMessage(m)), ...(m.telephone ? [] : [h("p", { class: "aide" }, tr("Pas de numéro WhatsApp : le message se copiera."))]));
    }
    // Ce qui ferait double emploi avec un écran qui le fait déjà.
    if (x.alors.type === "message" && x.alors.pour === "client" && x.quand.type === "avant" && x.quand.jours === 1 && mode === "services") corps.push(h("p", { class: "aide" }, tr("Le Point du soir prépare aussi les rappels de la veille. Un rappel déjà parti par lui n'est pas redemandé ici.")));
    if (x.quand.type === "paiement" && mode === "voyages") corps.push(h("p", { class: "aide" }, tr("Les soldes en retard paraissent déjà dans « À faire ».")));
    if (x.quand.type === "paiement" && !peut("finances.voir")) corps.push(h("p", { class: "aide" }, tr("Vous n'avez pas le droit de voir les montants : cette règle ne vous montrera rien.")));
    zoneApercu.replaceChildren(...corps);
  }
  function idsModeles() {
    return [...modeles(f.pour).map((m) => m.id), ...(f.modele && modele(f.modele, f.pour) ? [f.modele] : [])];
  }
  const enregistrer = async (e) => {
    e.preventDefault();
    const refus = A.erreurRegle(saisie(), { modeles: idsModeles() });
    if (refus) return (erreur.textContent = tr(refus));
    // Les champs de l'agence non lus (hors ligne) : leurs variables ne sont pas jugées.
    const restes = nonRemplies(saisie().alors, await chargerChamps().then((d) => d || [], () => null));
    if (restes) return (erreur.textContent = tr("La règle ne sait pas remplir {liste} : ces mots partiraient tels quels. Changez de message ou de texte.", { liste: restes }));
    const x = neuve();
    const liste_ = bruts();
    const i = liste_.findIndex((r) => r && r.id === id);
    if (i < 0 && A.reglesDe(reglages()).length >= A.PLAFOND_REGLES) return (erreur.textContent = tr("Soixante automatismes au plus. Supprimez-en un d'abord."));
    bouton.disabled = true;
    try {
      await ecrireRegles(i < 0 ? [...liste_, x] : liste_.map((r, k) => (k === i ? x : r)), versionLue);
    } catch (err) {
      bouton.disabled = false;
      return (erreur.textContent = tr("Enregistrement impossible : {message}", { message: err.message }));
    }
    fermer(true);
    toast(tr("Automatisme enregistré."));
    rafraichir();
  };

  dessinerQuand();
  dessinerSi();
  dessinerAlors();
  const bouton = h("button", { class: "principal", type: "submit" }, tr("Enregistrer"));
  const fermer = modal(existante ? tr("Modifier l'automatisme") : tr("Nouvel automatisme"), h("form", { class: "modal-corps auto-form", novalidate: true, onsubmit: enregistrer },
    phrase, h("fieldset", null, h("legend", null, tr("Quand")), zoneQuand), zoneSi, zoneAlors, zoneApercu, erreur,
    h("div", { class: "actions" }, bouton)), { large: true });
  rafraichirApercu();
}

// ---- Ce qui est déjà automatique -------------------------------------------------------------------------------------------------------------
function dejaAutomatique(mode) {
  const r = reglages();
  const heures = heuresRappels(r.rappels);
  const integres = r.automatismes_integres || {};
  const lien = (href, texte) => h("a", { href }, texte);
  const bascule = (cle, libelle) => {
    const c = h("input", { type: "checkbox", checked: integres[cle] !== false, disabled: !peutRegler() });
    c.addEventListener("change", async () => {
      c.disabled = true;
      try {
        await enregistrerReglages({ ...reglages(), automatismes_integres: { ...(reglages().automatismes_integres || {}), [cle]: c.checked } });
        toast(c.checked ? tr("Rappel remis.") : tr("Rappel coupé."));
      } catch (err) {
        c.checked = !c.checked;
        toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
      }
      c.disabled = false;
    });
    return h("li", null, h("span", null, libelle), h("label", null, c, tr("Dans « À faire »")));
  };
  // Les réglages sont réservés à l'administratrice de l'entreprise, comme leur écran.
  const reglage = (cible) => (estAdmin() ? lien(`#/reglages?r=${cible}`, tr("Régler")) : null);
  const heuresTelephone = estAdmin() ? h("button", { class: "lien", type: "button", onclick: async () => (await import("./rappels.mjs")).ouvrirRappels() }, tr("Régler")) : null;
  const lignes = [
    h("li", null, h("span", null, tr("Notifications sur téléphone : la veille à {veille}, le lendemain à {lendemain}", { veille: heures.veille === null ? tr("jamais") : `${heures.veille} h`, lendemain: heures.lendemain === null ? tr("jamais") : `${heures.lendemain} h` })), heuresTelephone),
  ];
  if (!modeExcursions()) {
    lignes.push(h("li", null, h("span", null, tr("Devis sans réponse, acomptes en retard et soldes avant le départ")), reglage("fonctionnement&c=Conditions")));
  } else if (!modeTaxi()) {
    lignes.push(h("li", null, h("span", null, tr("Vouchers modifiés après leur envoi, remboursements, encaissements et commissions")), h("small", null, tr("Toujours montrés : c'est de l'argent ou une heure que le client a sous les yeux."))));
  }
  if (moduleActif("partenaires") && !modeTaxi()) lignes.push(bascule("contrats", tr("Contrats de partenaires à renouveler")));
  if (!modeTaxi()) lignes.push(bascule("factures", tr("Factures modifiées après leur envoi, à renvoyer")));
  if (moduleActif("commissions")) lignes.push(h("li", null, h("span", null, tr("Commissions de la veille à demander au chauffeur")), reglage("ecrans")));
  return h("section", { class: "auto-section" }, h("h2", null, tr("Déjà automatique")), h("ul", { class: "auto-integres" }, lignes));
}

// ---- L'écran -------------------------------------------------------------------------------------------------------------------------------
export async function vueAutomatismes() {
  if (!peutRegler()) return h("div", { class: "vide", "data-titre": tr("Mes automatismes") }, h("h1", null, tr("Mes automatismes")), h("p", null, tr("Seules les personnes qui règlent l'entreprise voient cet écran.")));
  poserStyles();
  const mode = modeRegles();
  const ajd = jourLocal();
  const regles = A.reglesDe(reglages());
  const toutes = cibles();
  // Ce que chaque règle demande aujourd'hui, moins ce qui est déjà fait.
  const parRegle = new Map(regles.map((r) => [r.id, A.produire({ regles: [{ ...r, actif: true }], cibles: toutes, ajd, mode })]));
  const faits = await lireFaits([...parRegle.values()].flat());
  if (faits.size) for (const r of regles) parRegle.set(r.id, A.produire({ regles: [{ ...r, actif: true }], cibles: toutes, ajd, mode, faits }));

  const etatDe = (r) => {
    if (!r.actif) return [tr("En pause : elle ne demande rien."), ""];
    if (r.alors.type === "message" && r.alors.modele && !modele(r.alors.modele, r.alors.pour)) return [tr("Son message type a été supprimé : choisissez-en un autre."), "alerte"];
    if (r.si.partenaire && !etat.db.partenaires.some((p) => p.id === r.si.partenaire)) return [tr("Son partenaire n'existe plus : elle ne demande rien."), "alerte"];
    const restes = nonRemplies(r.alors);
    if (restes) return [tr("Son texte contient {liste}, que la règle ne sait pas remplir : modifiez-la.", { liste: restes }), "alerte"];
    const n = parRegle.get(r.id).length;
    return [n ? pluriel(n, N_("Aujourd'hui : {n} chose à faire"), N_("Aujourd'hui : {n} choses à faire")) : tr("Aujourd'hui : rien"), ""];
  };

  const changer = async (liste_, message_) => {
    try {
      await ecrireRegles(liste_);
      toast(message_);
      rafraichir();
    } catch (err) {
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    }
  };
  const basculer = (r) => changer(bruts().map((x) => (x && x.id === r.id ? { ...x, actif: !r.actif, depuis: r.actif ? r.depuis : ajd } : x)), r.actif ? tr("Mis en pause.") : tr("Repris."));
  const supprimer = async (r, texte) => {
    if (!(await confirmer(tr("Supprimer « {phrase} » ? Vos réservations et vos messages ne changent pas.", { phrase: texte }), tr("Supprimer"), true))) return;
    const avant = bruts().find((x) => x && x.id === r.id);
    try {
      await ecrireRegles(bruts().filter((x) => !x || x.id !== r.id));
    } catch (err) {
      return toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    }
    toast(tr("Automatisme supprimé."), false, { action: tr("Annuler"), faire: () => changer([...bruts(), avant], tr("Automatisme remis.")) });
    rafraichir();
  };

  const carte = (r) => {
    const texte = A.phraseRegle(r, noms(r.alors.pour), mode);
    const [etatTexte, classe] = etatDe(r);
    const bouton = (libelle, faire, cl = "") => h("button", { type: "button", class: cl, "aria-label": `${libelle} : ${texte}`, onclick: faire }, libelle);
    return h("li", { class: `auto-regle${r.actif ? "" : " pause"}`, "data-regle": r.id },
      h("p", { class: "auto-phr" }, texte),
      h("p", { class: `auto-etat ${classe}` }, etatTexte),
      h("div", { class: "auto-actions" },
        bouton(tr("Modifier"), () => ouvrirRegle(r)),
        bouton(r.actif ? tr("Mettre en pause") : tr("Reprendre"), () => basculer(r)),
        bouton(tr("Dupliquer"), () => ouvrirRegle({ ...r, id: null })),
        bouton(tr("Supprimer"), () => supprimer(r, texte), "danger-texte")));
  };

  const partir = exemples(mode);
  const liste_ = regles.length
    ? h("ul", { class: "auto-liste" }, regles.map(carte))
    : h("div", null,
        h("p", null, tr("Aucun automatisme. Partez d'un exemple, ou écrivez le vôtre.")),
        h("ul", { class: "auto-exemples" }, partir.map((x) => h("li", null, h("button", { class: "secondaire", type: "button", onclick: () => ouvrirRegle(x) }, A.phraseRegle(A.normaliserRegle({ ...x, id: "a_exemple" }), noms("client"), mode))))));

  const racine = h("div", { class: "auto-ecran", "data-titre": tr("Mes automatismes") },
    h("div", { class: "entete" }, h("h1", null, tr("Mes automatismes")), h("div", { class: "entete-actions" }, h("button", { class: "principal", type: "button", onclick: () => ouvrirRegle() }, icone("ajouter", 18), tr("Nouvel automatisme")))),
    h("p", { class: "auto-intro" }, tr("Écrivez vos rappels en phrases. Ce qu'ils demandent paraît dans Aujourd'hui, sous « À faire ». Rien ne part tout seul.")),
    garde.partage ? null : h("p", { class: "bandeau-info", role: "status" }, tr("Pour l'instant, « Fait » et « Écarter » ne valent que sur cet appareil. Ils suivront partout après la prochaine mise à jour.")),
    liste_,
    dejaAutomatique(mode));

  // « Régler cet automatisme » depuis Aujourd'hui (#/automatismes?regle=…).
  const voulue = new URLSearchParams(location.hash.split("?")[1] || "").get("regle");
  if (voulue) {
    history.replaceState(history.state, "", "#/automatismes");
    const r = regles.find((x) => x.id === voulue);
    if (r) setTimeout(() => ouvrirRegle(r), 0);
  }
  return racine;
}
