// Le formulaire d'un message type, et les usages créés par l'agence (14.12.2026). Chargé à l'ouverture depuis l'écran Messages (messages.mjs) :
// l'usage se choisit ou se crée, les variables s'insèrent par des boutons (champs de l'agence compris) et le message se lit rempli avec un
// dossier d'exemple, avant d'enregistrer.
import { reglages, enregistrerReglages, thaiPresent, naviguer } from "../etat.mjs";
import { h, champ, modal, confirmer, toast, icone } from "../ui.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { uid } from "../defauts.mjs";
import { destinataireMessage } from "../operations-calc.mjs";
import { boutonsDeLUsage, variablesNonRemplies, usagesPerso, nouvelleCleUsage, erreurUsage, LONGUEUR_USAGE, PLAFOND_USAGES } from "../variables-agence-calc.mjs";
import { apercuMessage } from "../messages-exemple-calc.mjs";
import { chargerChamps } from "./champs.mjs";
import { USAGES, LANGUES, usagesProposes, libelleUsage, messagesTypes, defautsEntreprise, modeEntreprise } from "./messages.mjs";

const NOUVEL_USAGE = "__nouveau";

export function chargerFeuilleAtelier() {
  if (document.querySelector('link[data-feuille="atelier"]')) return;
  document.head.append(h("link", { rel: "stylesheet", "data-feuille": "atelier", href: new URL("css/atelier.css", document.baseURI || "http://localhost/gestion/").href }));
}

export function formulaireMessage(m, apres) {
  chargerFeuilleAtelier();
  // null tant que les champs de l'agence ne sont pas lus : leurs variables ne sont alors pas jugées.
  let defs = null;
  const titre = h("input", { id: "m-titre", value: m.titre || "", required: true });
  // L'usage se choisit dans une liste : il décide quand le message est proposé, et donc son destinataire. Elle peut créer les siens. Un ancien
  // usage tapé à la main reste choisi.
  const usages = usagesProposes(modeEntreprise());
  const perso = usagesPerso(reglages());
  const ancien = m.cle && !usages.some((u) => u.cle === m.cle) && !perso.some((u) => u.cle === m.cle) ? m.cle : null;
  const cle = h("select", { id: "m-cle" },
    ...usages.map((u) => h("option", { value: u.cle }, tr(u.libelle))),
    perso.length ? h("optgroup", { label: tr("Vos usages") }, perso.map((u) => h("option", { value: u.cle }, u.libelle))) : null,
    ancien ? h("option", { value: ancien }, libelleUsage(ancien)) : null,
    h("option", { value: "" }, libelleUsage("")),
    h("option", { value: NOUVEL_USAGE }, tr("Nouvel usage…")));
  cle.value = m.id ? m.cle || "" : (usages[0] || { cle: "" }).cle;
  const nomUsage = h("input", { id: "m-usage-nom", maxlength: LONGUEUR_USAGE, autocomplete: "off", placeholder: tr("Arrivée à l'aéroport, Pourboire, Visa…") });
  const zoneNomUsage = champ(tr("Nom du nouvel usage"), nomUsage);
  zoneNomUsage.hidden = true;
  const actif = h("input", { id: "m-actif", type: "checkbox", checked: m.actif !== false });
  const langue = h("select", { id: "m-langue" }, LANGUES.filter(([c]) => c !== "th" || m.langue === "th" || thaiPresent()).map(([c, l]) => h("option", { value: c }, l)));
  langue.value = m.langue || "fr";
  const corps = h("textarea", { id: "m-corps", rows: 10, required: true });
  corps.value = m.corps || "";
  const usageCourant = () => (cle.value === NOUVEL_USAGE ? "u_nouveau" : cle.value);

  const boutons = h("div", { class: "at-variables-zone" });
  const apercu = h("pre");
  const alerte = h("p", { class: "bandeau-info", role: "status" });
  const inserer = (variable) => {
    const debut = corps.selectionStart ?? corps.value.length;
    const fin = corps.selectionEnd ?? debut;
    corps.value = `${corps.value.slice(0, debut)}{${variable}}${corps.value.slice(fin)}`;
    corps.focus();
    corps.setSelectionRange(debut + variable.length + 2, debut + variable.length + 2);
    majApercu();
  };
  const noteVoucher = h("p", { class: "aide" }, tr("Seul {pickup} donne l'heure « around » d'un ramassage partagé.", { pickup: "{pickup}" }));
  const majBoutons = () => (noteVoucher.hidden = usageCourant() !== "voucher", boutons.replaceChildren(h("details", { class: "at-variables", open: true }, h("summary", null, tr("Insérer une variable")), boutonsDeLUsage(usageCourant(), defs || []).map((g) => h("div", { class: "at-variables-groupe" }, h("span", { class: "aide" }, tr(g.nom)), g.variables.map((v) => h("button", { type: "button", class: "at-variable", onclick: () => inserer(v.cle) }, v.libre ? v.nom : tr(v.nom))))))));
  const majApercu = () => {
    apercu.textContent = corps.value.trim() ? apercuMessage(corps.value, { usage: usageCourant(), langue: langue.value, reglages: reglages(), defs: defs || [], devise: reglages().devise || "" }) : tr("Écrivez le texte : il se lira ici, rempli avec un dossier d'exemple.");
    // Seules les variables que cet usage remplit vraiment sont admises : les autres partiraient telles quelles.
    const inconnues = variablesNonRemplies(corps.value, usageCourant(), defs);
    alerte.hidden = !inconnues.length;
    alerte.textContent = inconnues.length ? tr("Variables inconnues pour cet usage : {liste}. Corrigez-les avant d'enregistrer.", { liste: inconnues.map((k) => `{${k}}`).join(" ") }) : "";
  };
  cle.addEventListener("change", () => {
    zoneNomUsage.hidden = cle.value !== NOUVEL_USAGE;
    if (!zoneNomUsage.hidden) nomUsage.focus();
    majBoutons();
    majApercu();
  });
  langue.addEventListener("change", majApercu);
  corps.addEventListener("input", majApercu);
  majBoutons();
  majApercu();
  const champsLus = chargerChamps().then((d) => ((defs = d || []), majBoutons(), majApercu()), () => {});

  return h(
    "form",
    {
      class: "modal-corps",
      onsubmit: async (e) => {
        e.preventDefault();
        await champsLus;
        const inconnues = variablesNonRemplies(corps.value, usageCourant(), defs);
        if (inconnues.length) return toast(tr("Rien n'est enregistré. Variables inconnues pour cet usage : {liste}.", { liste: inconnues.map((k) => `{${k}}`).join(" ") }), true), corps.focus();
        // Les listes sont relues maintenant : un usage ou un message créé depuis l'ouverture de la fenêtre reste.
        const liste = messagesTypes().map((x) => ({ ...x }));
        const perso = usagesPerso(reglages());
        let usage = cle.value;
        let usagesMessages = null;
        if (usage === NOUVEL_USAGE) {
          const refus = erreurUsage(nomUsage.value, [...USAGES.map((u) => tr(u.libelle)), ...perso.map((u) => u.libelle)]) || (perso.length >= PLAFOND_USAGES ? N_("Trente usages au plus.") : null);
          if (refus) return toast(tr(refus), true), nomUsage.focus();
          usage = nouvelleCleUsage(perso);
          usagesMessages = [...perso, { cle: usage, libelle: nomUsage.value.trim() }];
        }
        const u = USAGES.find((x) => x.cle === usage);
        const pour = u ? u.pour : usage === ancien ? destinataireMessage(m) : "client";
        const valeurs = { id: m.id || uid(), pour, titre: titre.value.trim(), cle: usage, langue: langue.value, corps: corps.value.trim(), ...(actif.checked ? {} : { actif: false }) };
        const i = liste.findIndex((x) => x.id === valeurs.id);
        if (i >= 0) liste[i] = valeurs;
        else liste.push(valeurs);
        try {
          await enregistrerReglages({ ...reglages(), messages: liste, ...(usagesMessages ? { usages_messages: usagesMessages } : {}) });
          toast(tr("Message enregistré."));
          apres();
        } catch (err) {
          toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
        }
      },
    },
    h("div", { class: "grille-form" }, champ(tr("Titre"), titre), champ(tr("Usage"), cle, tr("Quand l'outil propose ce message. Le même usage dans plusieurs langues : le bon est proposé selon la langue. Un usage à vous se choisit à la main.")), champ(tr("Langue"), langue)),
    zoneNomUsage,
    h("label", { class: "case", for: "m-actif" }, actif, tr("Proposer ce message")),
    h("p", { class: "aide" }, tr("Décoché, ni ce message ni le modèle de départ du même usage ne sont proposés : l'usage est désactivé dans cette langue.")),
    champ(tr("Texte"), corps, tr("Les mots entre accolades se remplissent d'après le dossier. Une variable sans valeur disparaît du message.")),
    boutons,
    noteVoucher,
    alerte,
    h("div", { class: "at-message-apercu" }, h("h3", null, tr("Aperçu avec un dossier d'exemple")), apercu),
    h("div", { class: "actions" }, m.id ? h("button", { class: "danger", type: "button", onclick: async () => {
      // Supprimer le seul message d'un usage fait revenir le modèle de départ : on le dit, et on renvoie vers « Proposer ce message ».
      const defautRevient = defautsEntreprise().some((d) => d.cle === m.cle && d.langue === m.langue && !messagesTypes().some((x) => x.id !== m.id && x.cle === m.cle && x.langue === m.langue));
      const texte = defautRevient ? tr("Supprimer « {titre} » ? Le modèle de départ de cet usage sera de nouveau proposé à sa place. Pour ne plus rien proposer, décochez plutôt « Proposer ce message ».", { titre: m.titre }) : tr("Supprimer « {titre} » ?", { titre: m.titre });
      if (await confirmer(texte, tr("Supprimer"), true)) {
        const rang = messagesTypes().findIndex((x) => x.id === m.id);
        const avant = messagesTypes()[rang];
        await enregistrerReglages({ ...reglages(), messages: messagesTypes().filter((x) => x.id !== m.id) });
        apres();
        if (avant) (await import("./annuler-suppression.mjs")).messageSupprime(avant, rang, () => naviguer(location.hash));
      }
    } }, tr("Supprimer")) : null, h("button", { class: "principal", type: "submit" }, tr("Enregistrer")))
  );
}

// Renommer ou supprimer ses usages. Supprimer garde les messages : ils se choisissent à la main.
export function ouvrirUsages(apres) {
  chargerFeuilleAtelier();
  const usages = usagesPerso(reglages()).map((u) => ({ ...u }));
  const depart = new Map(usages.map((u) => [u.cle, u.libelle]));
  const retires = new Set();
  const liste = h("ul", { class: "at-usages" });
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const dessiner = () => {
    liste.replaceChildren(...usages.filter((u) => !retires.has(u.cle)).map((u) => {
      const nom = h("input", { "aria-label": tr("Nom de l'usage"), value: u.libelle, maxlength: LONGUEUR_USAGE, oninput: () => (u.libelle = nom.value) });
      const n = messagesTypes().filter((x) => x.cle === u.cle).length;
      return h("li", null, nom, h("span", { class: "aide" }, pluriel(n, N_("{n} message"), N_("{n} messages"))), h("button", { type: "button", class: "at-icone", "aria-label": tr("Supprimer « {nom} »", { nom: u.libelle }), title: tr("Supprimer"), onclick: () => (retires.add(u.cle), dessiner()) }, icone("fermer", 18)));
    }));
    if (!liste.firstChild) liste.append(h("li", null, h("span", { class: "vide-court" }, tr("Aucun usage à vous : « Nouvel usage… » dans un message en crée un."))));
  };
  const enregistrer = async (e) => {
    e.preventDefault();
    erreur.textContent = "";
    // La liste d'aujourd'hui, avec mes renommages et mes retraits : un usage créé depuis l'ouverture de la fenêtre reste.
    const gardes = usagesPerso(reglages()).filter((u) => !retires.has(u.cle)).map((u) => {
      const mien = usages.find((m) => m.cle === u.cle);
      return mien && mien.libelle !== depart.get(u.cle) ? { ...u, libelle: mien.libelle } : u;
    });
    for (const [i, u] of gardes.entries()) {
      const refus = erreurUsage(u.libelle, [...USAGES.map((x) => tr(x.libelle)), ...gardes.slice(0, i).map((x) => x.libelle)]);
      if (refus) return (erreur.textContent = tr(refus));
    }
    const orphelins = messagesTypes().filter((x) => retires.has(x.cle));
    if (orphelins.length && !(await confirmer(pluriel(orphelins.length, N_("{n} message reste, sans usage : il se choisira à la main."), N_("{n} messages restent, sans usage : ils se choisiront à la main.")), tr("Supprimer l'usage")))) return;
    try {
      await enregistrerReglages({ ...reglages(), usages_messages: gardes.map((u) => ({ cle: u.cle, libelle: u.libelle.trim() })), messages: messagesTypes().map((x) => (retires.has(x.cle) ? { ...x, cle: "" } : x)) });
      fermer();
      toast(tr("Usages enregistrés."));
      apres();
    } catch (err) {
      erreur.textContent = tr("Enregistrement impossible : {message}", { message: err.message });
    }
  };
  dessiner();
  const fermer = modal(tr("Vos usages"), h("form", { class: "modal-corps", onsubmit: enregistrer }, h("p", { class: "aide" }, tr("Un usage à vous range vos messages. Ils se choisissent dans la liste au moment d'écrire au client.")), liste, erreur, h("div", { class: "actions" }, h("button", { type: "submit", class: "principal" }, tr("Enregistrer")))));
}
