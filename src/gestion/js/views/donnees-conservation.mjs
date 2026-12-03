// Données et conservation (migrations 248 et 249) : une section d'Administration, pour l'administration générale seule.
//   * ouvrirEffacement : effacer une personne, depuis sa fiche ou sa conversation WhatsApp. Aperçu exact d'abord (la base fait tout puis l'annule), ensuite
//     l'effacement, puis les fichiers du stockage ;
//   * durées de conservation : la purge est éteinte tant que personne ne l'allume ici ;
//   * export complet préparé dans le navigateur (aucun serveur entre l'agence et ses données) ;
//   * fermeture de l'agence : demande datée, annulable ; l'éditeur efface après la rétractation.
import { etat, estSuperAdmin, naviguer, recharger } from "../etat.mjs";
import { h, vider, modal, toast, confirmer, champ } from "../ui.mjs";
import { formatDate, formatHeure } from "../contexte-org.mjs";
import { formatMontant } from "../calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { parFamille, texteGarde, REFUS, RAISONS_FICHE, CONSERVATION, dureesSaisies, aPurger, dejaEffacee, personneSaisie, ARGENT } from "../effacement-calc.mjs";
import { entreesTables, morceauxZip, nomArchive, LOT_OCTETS, LOT_FICHIERS } from "../export-organisation-calc.mjs";

const jour = (iso) => formatDate(String(iso || "").slice(0, 10));
const charger = () => h("p", { class: "aide", role: "status" }, tr("Chargement…"));
const erreur = (message, ressayer = null) => h("div", { class: "erreur-form", role: "alert" }, h("p", null, message), ressayer ? h("button", { class: "secondaire", type: "button", onclick: ressayer }, tr("Réessayer")) : null);
const disponible = () => estSuperAdmin() && !!etat.store.effacerPersonne;
// Une liste « ce que c'est, combien », alignée à droite, sans tableau : elle tient sur un téléphone.
const compte = (lignes) =>
  h("ul", { class: "dc-liste" }, lignes.map((l) => h("li", null, h("span", null, tr(l.famille || l.quoi), l.raison ? h("span", { class: "sous-ligne" }, tr(l.raison)) : null), h("strong", null, String(l.n)))));

let feuille = false;
function chargerFeuille() {
  if (feuille || typeof document === "undefined") return;
  feuille = true;
  document.head.append(h("link", { rel: "stylesheet", href: new URL("css/donnees-conservation.css", document.baseURI).href }));
}

// ---- Effacer une personne ------------------------------------------------------------------------------------------------------------------------------------
// La ligne de la fiche client. Rien pour qui n'administre pas l'agence, ni pour une fiche déjà réduite.
export function zoneEffacer(client) {
  if (!disponible() || !client || dejaEffacee(client)) return null;
  return h(
    "section",
    { class: "zone-danger" },
    h("h2", null, tr("Effacer cette personne")),
    h("p", { class: "aide" }, tr("Sa fiche, ses conversations, ses fichiers et toutes les copies, dans toutes les entreprises de l'agence. Ce que la comptabilité oblige à garder reste. Vous voyez le détail avant.")),
    // Un aperçu n'est pas encore un geste dangereux : le bouton rouge est dans la fenêtre.
    h("div", { class: "actions gauche" }, h("button", { class: "secondaire", type: "button", onclick: () => ouvrirEffacement({ client }) }, tr("Voir ce qui serait effacé")))
  );
}

// `saisi` : { prenom, nom, telephone, email } quand la fiche n'existe plus.
export function ouvrirEffacement({ client = null, conversation = null, saisi = null }) {
  if (!disponible()) return;
  chargerFeuille();
  const choix = { clients: new Set(client ? [client.id] : conversation && conversation.client_id ? [conversation.client_id] : []), conversations: new Set(conversation ? [conversation.id] : []), distincts: new Set(), noms: new Map(), retirer: new Set(), garder: new Set(), vus: new Set(), argent: false };
  const corps = h("div", { class: "modal-corps dc-effacer", "aria-live": "polite" });
  let vivant = true;
  const fermer = modal(tr("Effacer cette personne"), corps, { feuille: true, protege: false, ferme: () => (vivant = false) });
  const demande = (plus) => etat.store.effacerPersonne({ clients: [...choix.clients], conversations: [...choix.conversations], distincts: [...choix.distincts], noms: [...choix.noms.keys()], saisi, choix: { argent: choix.argent, retirer: [...choix.retirer], garder: [...choix.garder] }, ...plus });

  async function apercu(message = "") {
    vider(corps).append(charger());
    try {
      const b = await demande({ essai: true });
      if (!vivant) return;
      if (b === null) return void vider(corps).append(h("p", { class: "aide" }, tr("L'effacement d'une personne s'installe avec la mise à jour 248 de la base.")));
      if (b.refus === "autres_fiches") return trancher(b.fiches);
      if (b.refus) return refuser(b);
      montrer(b, message);
    } catch (err) {
      vider(corps).append(erreur(tr("Aperçu impossible : {message}", { message: err.message }), () => apercu()));
    }
  }

  const argent = (liste) => h("ul", { class: "dc-liste" }, liste.map((x) => h("li", null, h("span", null, x.ref, h("span", { class: "sous-ligne" }, tr(ARGENT[x.quoi] || ""))), h("strong", null, formatMontant(Number(x.montant), x.devise)))));

  function refuser(b) {
    // Un nœud absent ne s'écrit pas : append(null) écrirait « null ».
    vider(corps).append(...[
      h("p", { role: "alert" }, tr(REFUS[b.refus] || N_("Cette personne ne peut pas être effacée pour l'instant."))),
      b.argent && b.argent.length ? argent(b.argent) : null,
      b.dossiers && b.dossiers.length && !b.argent
        ? h("ul", { class: "dc-liste" }, b.dossiers.map((d) => (typeof d === "string" ? h("li", null, h("span", null, d)) : h("li", null, h("span", null, d.ref, d.fin ? h("span", { class: "sous-ligne" }, tr("jusqu'au {date}", { date: jour(d.fin) })) : null)))))
        : null,
      b.noms && b.noms.length ? h("p", { class: "aide" }, b.noms.join(", ")) : null,
      // De l'argent encore ouvert n'interdit pas l'effacement : les montants restent au dossier. Il faut seulement l'avoir lu.
      b.refus === "argent" ? h("p", { class: "aide" }, tr("Les montants restent au dossier et dans vos comptes. Mais sans son nom ni son numéro, vous ne pourrez plus la joindre.")) : null,
      h("div", { class: "actions" }, b.refus === "argent" ? h("button", { class: "secondaire", type: "button", onclick: () => ((choix.argent = true), apercu()) }, tr("Continuer en le sachant")) : null, h("button", { class: "principal", type: "button", onclick: () => fermer() }, tr("Fermer"))),
    ].filter(Boolean));
  }

  // D'autres fiches ressemblent : la personne qui connaît le client tranche, une fiche après l'autre.
  function trancher(fiches) {
    const groupes = fiches.map((f, i) => {
      const radio = (valeur, libelle) => h("label", { class: "case" }, h("input", { type: "radio", name: `dc-fiche-${i}`, value: valeur }), " ", libelle);
      const bloc = h(
        "fieldset",
        null,
        h("legend", null, f.nom || tr("Sans nom")),
        h("p", { class: "aide" }, [f.genre === "conversation" ? tr("conversation WhatsApp") : f.genre === "supprimee" ? tr("fiche déjà supprimée, des traces restent") : null, f.genre === "conversation" ? null : f.entreprise, f.genre === "conversation" && f.entreprise !== f.nom ? f.entreprise : null, f.telephone || null, f.supprimee_le ? tr("supprimée le {date}", { date: jour(f.supprimee_le) }) : null, f.raisons.map((r) => tr(RAISONS_FICHE[r] || r)).join(", ")].filter(Boolean).join(" · ")),
        radio("meme", tr("C'est la même personne, l'effacer aussi")),
        radio("autre", tr("C'est quelqu'un d'autre, la garder"))
      );
      return { f, bloc, valeur: () => (bloc.querySelector("input:checked") || {}).value };
    });
    const alerte = h("p", { class: "erreur-form", role: "alert", hidden: true }, tr("Répondez pour chaque fiche."));
    vider(corps).append(
      h("p", null, fiches.length > 1 ? tr("Ces fiches ressemblent à celle que vous effacez.") : tr("Cette fiche ressemble à celle que vous effacez.")),
      fiches.some((f) => f.raisons.some((r) => /telephone|reliee/.test(r))) ? h("p", { class: "aide" }, tr("Un numéro se corrige ou change de propriétaire : sans votre réponse, rien n'est effacé.")) : "",
      ...groupes.map((g) => g.bloc),
      alerte,
      h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), h("button", {
        class: "principal",
        type: "button",
        onclick: () => {
          if (groupes.some((g) => !g.valeur())) return void ((alerte.hidden = false), (groupes.find((g) => !g.valeur()).bloc.querySelector("input")).focus());
          for (const g of groupes) (g.valeur() === "autre" ? choix.distincts : g.f.genre === "conversation" ? choix.conversations : choix.clients).add(g.f.id);
          apercu();
        },
      }, tr("Continuer")))
    );
  }

  // Quelques phrases, avec la référence du dossier quand il y en a une. Les fils de l'assistant et les brouillons des collègues n'en donnent jamais : la base les compte.
  const phrase = (x) => [x.ref ? h("strong", null, x.ref) : null, x.ref ? " " : "", x.extrait || tr("{famille} : texte d'un collègue, non montré", { famille: tr((parFamille({ [x.table]: 1 })[0] || {}).famille || "") })];
  const phrases = (liste, total) => h("ul", { class: "dc-phrases" }, liste.map((x) => h("li", null, phrase(x))), total > liste.length ? h("li", { class: "aide" }, pluriel(total - liste.length, N_("et {n} autre texte"), N_("et {n} autres textes"))) : null);
  // Une ligne d'un autre client : cochée, son nom en part ; décochée, elle reste. « sur » se retire sauf si on la décoche, le reste ne bouge que coché.
  const defaut = (avis) => avis === "sur" || avis === "proche";
  const retenu = (m) => (choix.vus.has(m.cle) ? choix.retirer.has(m.cle) : defaut(m.avis));
  const decider = (m, oui) => { choix.vus.add(m.cle); choix.retirer[oui ? "add" : "delete"](m.cle); choix.garder[oui ? "delete" : "add"](m.cle); };
  const GROUPES = [
    ["sur", N_("C'est elle"), N_("Retiré si la ligne reste cochée.")],
    ["proche", N_("C'est sans doute elle"), N_("Son nom collé, coupé ou écrit autrement.")],
    ["numero", N_("Son numéro, un autre nom"), N_("Ces demandes du site portent son numéro et le nom de quelqu'un d'autre. Cochez pour supprimer la demande.")],
    ["voyage", N_("Dans le voyage en cours d'un autre client"), N_("Son nom y sert encore. Cochez pour le retirer maintenant, ou revenez après le voyage : Données et conservation, « Effacer une personne sans fiche ».")],
    ["fichier", N_("Fichiers à son nom, dans un dossier supprimé"), N_("On ne sait plus à qui était le dossier. Cochez les fichiers qui sont à elle.")],
    ["nom_seul", N_("Peut-être un proche"), N_("Ces textes portent son nom de famille, ou un nom composé qui contient le sien. Cochez ceux qui parlent d'elle.")],
  ];
  function mentions(b) {
    const n = b.mentions_n || {}, liste = b.mentions || [];
    if (!liste.length) return [];
    // Ce qui est proposé coché est envoyé comme un choix : la base ne retire rien de douteux toute seule.
    for (const m of liste) if (m.avis === "proche" && retenu(m)) choix.retirer.add(m.cle);
    return [h("h3", null, tr("Chez d'autres clients, à vous de dire")), ...GROUPES.flatMap(([avis, titre, aide]) => {
      const g = liste.filter((m) => m.avis === avis);
      if (!g.length) return [];
      return [h("fieldset", { class: "dc-mentions" }, h("legend", null, tr(titre)), h("p", { class: "aide" }, tr(aide)),
        g.map((m, i) => h("label", { class: "case", for: `dc-m-${avis}-${i}` }, h("input", { type: "checkbox", id: `dc-m-${avis}-${i}`, checked: retenu(m), onchange: (e) => decider(m, e.target.checked) }), " ", h("span", null, phrase(m)))),
        n[avis] > g.length ? h("p", { class: "aide" }, avis === "sur" ? pluriel(n[avis] - g.length, N_("et {n} autre, retiré aussi"), N_("et {n} autres, retirés aussi")) : pluriel(n[avis] - g.length, N_("et {n} autre, gardé : effacez d'abord celle-ci, puis recommencez avec son nom"), N_("et {n} autres, gardés : effacez d'abord ceux-ci, puis recommencez avec son nom"))) : null)];
    })];
  }
  // Un nom de profil WhatsApp, une demande du site ou un nom d'un seul tenant : « Bonne Journée » ne doit pas disparaître des dossiers des autres. On lit, puis on coche.
  function aConfirmer(b) {
    const liste = [...[...choix.noms].map(([nom, ancien]) => ({ nom, ancien, coche: true })), ...(b.candidats || []).filter((c) => c.n && !choix.noms.has(c.nom))];
    if (!liste.length) return [];
    return [
      h("h3", null, liste.every((c) => c.ancien) ? tr("Un ancien numéro ou une ancienne adresse à confirmer") : tr("Un autre nom à confirmer")),
      ...liste.map((c, i) => h("div", { class: "dc-candidat" },
        h("label", { class: "case", for: `dc-nom-${i}` }, h("input", { type: "checkbox", id: `dc-nom-${i}`, checked: !!c.coche, onchange: (e) => { if (e.target.checked) choix.noms.set(c.nom, !!c.ancien); else choix.noms.delete(c.nom); apercu(); } }), " ", c.ancien ? tr("{nom} a bien été à elle, pas à quelqu'un d'autre : le retirer aussi des textes des autres", { nom: c.nom }) : tr("« {nom} » est bien son nom : le retirer aussi des textes des autres", { nom: c.nom })),
        c.extraits && c.extraits.length ? phrases(c.extraits, c.n) : c.n ? h("p", { class: "aide" }, pluriel(c.n, N_("{n} texte le porte."), N_("{n} textes le portent."))) : null)),
    ];
  }

  function montrer(b, message) {
    const efface = parFamille(b.efface);
    const remplace = parFamille(b.remplace);
    const garde = (b.garde || []).map(texteGarde);
    const laisses = parFamille((b.decisions || {}).laisses);
    const ecartes = (raison) => (b.ecartes || []).filter((x) => x.raison === raison).map((x) => x.nom).join(", ");
    const compris = h("input", { type: "checkbox", id: "dc-compris" });
    const bouton = h("button", { class: "danger", type: "button", disabled: true, onclick: () => executer(b.jeton) }, tr("Effacer définitivement"));
    compris.addEventListener("change", () => (bouton.disabled = !compris.checked));
    vider(corps).append(
      ...[
        message ? h("p", { class: "erreur-form", role: "alert" }, message) : null,
        h("p", { class: "dc-nom" }, h("strong", null, b.nom || tr("Sans nom")), b.entreprises && b.entreprises.length ? h("span", { class: "sous-ligne" }, b.entreprises.join(", ")) : null),
        h("h3", null, tr("Sera effacé")),
        compte([...efface, ...(b.fichiers ? [{ famille: N_("Photos et fichiers"), n: b.fichiers }] : [])]),
        b.conversations && b.conversations.length ? h("p", { class: "aide" }, tr("Conversations WhatsApp effacées : {liste}. Un nom qui n'est pas le sien ? Annulez et corrigez le client de la conversation.", { liste: b.conversations.map((c) => [c.nom, c.telephone].filter(Boolean).join(" ")).join(", ") })) : null,
        b.dossiers_supprimes && b.dossiers_supprimes.length ? h("p", { class: "aide" }, tr("Dossiers déjà supprimés, effacés pour de bon : {liste}.", { liste: b.dossiers_supprimes.map((x) => (Number(x.recu) || x.factures ? tr("{ref} ({montant} encaissés, {factures})", { ref: x.ref, montant: formatMontant(Number(x.recu), x.devise), factures: pluriel(x.factures, N_("{n} facture"), N_("{n} factures")) }) : x.ref)).join(", ") })) : null,
        b.dossiers_effaces && b.dossiers_effaces.length ? h("p", { class: "aide" }, tr("Dossiers effacés : {refs}", { refs: b.dossiers_effaces.join(", ") })) : null,
        remplace.length ? h("h3", null, tr("Son nom et ses coordonnées seront retirés de")) : null,
        remplace.length ? compte(remplace) : null,
        // Décocher une phrase la garde : l'aperçu se refait, car elle était déjà comptée plus haut.
        b.extraits && b.extraits.length ? h("details", { class: "dc-details", open: !!choix.ouvert, ontoggle: (e) => (choix.ouvert = e.target.open) }, h("summary", null, tr("Lire les phrases où son nom part")), h("div", { class: "dc-mentions" }, b.extraits.map((m, i) => h("label", { class: "case", for: `dc-e-${i}` }, h("input", { type: "checkbox", id: `dc-e-${i}`, checked: true, onchange: () => { decider(m, false); apercu(); } }), " ", h("span", null, phrase(m)))))) : null,
        ...aConfirmer(b),
        ...mentions(b),
        garde.length ? h("h3", null, tr("Restera, et pourquoi")) : null,
        garde.length ? compte(garde) : null,
        b.dossiers_gardes && b.dossiers_gardes.length ? h("p", { class: "aide" }, tr("Dossiers gardés : {refs}", { refs: b.dossiers_gardes.join(", ") })) : null,
        b.argent && b.argent.length ? h("p", { class: "aide" }, tr("Argent encore ouvert, qui reste au dossier :")) : null,
        b.argent && b.argent.length ? argent(b.argent) : null,
        b.conversations_gardees ? h("p", { class: "aide" }, tr("Son numéro sert aussi à un client que vous gardez : la conversation WhatsApp reste à ce client.")) : null,
        b.cherches && b.cherches.length ? h("p", { class: "aide" }, tr("Recherché dans tous les textes : {liste}.", { liste: b.cherches.join(", ") })) : null,
        ecartes("lieu") ? h("p", { class: "aide" }, tr("Aussi le nom d'un lieu, d'un service ou d'un partenaire, gardé dans les textes des autres : {liste}.", { liste: ecartes("lieu") })) : null,
        ecartes("equipe") ? h("p", { class: "aide" }, tr("Aussi le nom, le numéro ou l'adresse d'une personne de l'équipe ou de l'agence, gardé dans les textes des autres : {liste}.", { liste: ecartes("equipe") })) : null,
        b.anciennes ? h("p", { class: "aide" }, pluriel(b.anciennes, N_("{n} fiche à son nom avait déjà été supprimée : ce qu'il en reste au journal et à la corbeille part aussi."), N_("{n} fiches à son nom avaient déjà été supprimées : ce qu'il en reste au journal et à la corbeille part aussi."))) : null,
        b.homonymes ? h("p", { class: "aide" }, tr("Un autre client porte le même nom : les textes qui ne citent que ce nom ne changent pas.")) : null,
        laisses.length ? h("h3", null, tr("Ne sera pas nettoyé")) : null,
        laisses.length ? h("p", { class: "aide" }, tr("L'outil a vu son nom ici et ne sait pas l'en retirer. Dites-le à la personne, et à l'éditeur du logiciel.")) : null,
        laisses.length ? compte(laisses) : null,
        h("p", { class: "aide" }, tr("Ce qui est déjà sorti de Gestion ne s'efface pas d'ici : l'application WhatsApp de l'agence, les e-mails, les fichiers téléchargés. Les sauvegardes déjà faites gardent une copie jusqu'à leur suppression : après toute restauration, l'effacement est refait.")),
        h("label", { class: "case", for: "dc-compris" }, compris, " ", tr("J'ai compris que c'est définitif.")),
        h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), bouton),
      ].filter(Boolean)
    );
  }

  async function executer(jeton) {
    vider(corps).append(h("p", { class: "aide", role: "status" }, tr("Effacement en cours. Gardez cette fenêtre ouverte.")));
    let b;
    try {
      b = await demande({ essai: false, jeton });
    } catch (err) {
      return void vider(corps).append(erreur(tr("Rien n'a été effacé : {message}", { message: err.message }), () => apercu()));
    }
    if (b.refus === "perime") return apercu(tr(REFUS.perime));
    if (b.refus) return refuser(b);
    const f = b.fichiers || (b.decisions || {}).fichiers_choisis ? await etat.store.viderFichiers().catch(() => ({ restent: -1 })) : { restent: 0 };
    const gardees = (b.decisions || {}).gardees || 0;
    toast(f.restent ? tr("Personne effacée. Des fichiers restent à supprimer : Administration, Données et conservation.") : gardees ? pluriel(gardees, N_("Personne effacée. {n} texte d'un autre client garde son nom, comme choisi."), N_("Personne effacée. {n} textes d'autres clients gardent son nom, comme choisi.")) : tr("Personne effacée."), !!f.restent);
    fermer();
    await recharger();
    if (!saisi) naviguer(conversation ? "#/whatsapp" : "#/clients");
  }
  apercu();
}

// La fiche a été supprimée par le bouton habituel, mais le journal, la corbeille ou un texte la nomment encore.
function effacerSansFiche() {
  const prenom = h("input", { autocomplete: "off", "data-autofocus": "" }), nom = h("input", { autocomplete: "off" }), telephone = h("input", { type: "tel", autocomplete: "off" }), email = h("input", { type: "email", autocomplete: "off" });
  const alerte = h("p", { class: "erreur-form", role: "alert", hidden: true });
  const fermer = modal(tr("Effacer une personne sans fiche"), h("form", { class: "modal-corps", novalidate: true, onsubmit: (e) => {
    e.preventDefault();
    const saisi = personneSaisie({ prenom: prenom.value, nom: nom.value, telephone: telephone.value, email: email.value });
    if (!saisi) return void ((alerte.hidden = false), prenom.focus());
    fermer();
    ouvrirEffacement({ saisi });
  } },
    h("p", { class: "aide" }, tr("Pour une personne dont la fiche a déjà été supprimée : son nom peut rester au journal, dans la corbeille ou dans un texte. Vous voyez le détail avant.")),
    champ(tr("Prénom"), prenom), champ(tr("Nom"), nom), champ(tr("Téléphone"), telephone), champ(tr("E-mail"), email), alerte,
    h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), h("button", { class: "principal", type: "submit" }, tr("Voir ce qui serait effacé")))
  ), { protege: false });
  alerte.textContent = tr(REFUS.saisie);
}

// ---- La section d'Administration -------------------------------------------------------------------------------------------------------------------------------
// `suspendue` : l'écran d'une agence suspendue (views/abonnement.mjs) montre les personnes effacées, l'export et la fermeture. Les durées répondent par l'organisation ouverte, vide là-bas.
export function sectionDonnees({ suspendue = false } = {}) {
  if (!estSuperAdmin() || !etat.store.conservationLire) return null;
  chargerFeuille();
  const bloc = (titre, aide = null) => {
    const corps = h("div", { class: "dc-corps" }, charger());
    return { corps, noeud: h("div", { class: "dc-bloc" }, h("h3", null, titre), aide ? h("p", { class: "aide" }, aide) : null, corps) };
  };
  const enAttente = h("div");
  const durees = bloc(tr("Durées de conservation"));
  const registre = bloc(tr("Personnes effacées"), tr("Le registre garde la date et les comptes, sans nom ni coordonnées. Pour effacer une personne : sa fiche client, ou le menu de sa conversation WhatsApp."));
  const exporter = bloc(tr("Exporter toutes les données"), tr("Une archive à garder chez vous : chaque table en CSV pour un tableur et en JSON pour un autre logiciel, avec les fichiers joints. Elle se prépare dans votre navigateur."));
  const depart = bloc(tr("Fermer l'agence"));
  const racine = h("section", { class: "dc" }, h("h2", null, tr("Données et conservation")), enAttente, suspendue ? null : durees.noeud, registre.noeud, exporter.noeud, depart.noeud);

  const lire = (b, faire) => async () => {
    vider(b.corps).append(charger());
    try { await faire(b.corps); } catch (err) { vider(b.corps).append(erreur(tr("Lecture impossible : {message}", { message: err.message }), lire(b, faire))); }
  };
  const absente = (corps) => vider(corps).append(h("p", { class: "aide" }, tr("Cette partie s'installe avec les mises à jour 248 et 249 de la base.")));

  // ---- Durées
  const dessinerDurees = (corps, c) => {
    if (c === null) return void absente(corps);
    const total = aPurger(c.familles);
    const champs = {};
    const alerte = h("p", { class: "erreur-form", role: "alert", hidden: true });
    const envoyer = async (x, message) => { try { const n = await etat.store.conservationRegler(x); toast(message); dessinerDurees(corps, n); } catch (err) { toast(tr("Réglage impossible : {message}", { message: err.message }), true); } };
    const enregistrer = (e) => {
      e.preventDefault();
      const r = dureesSaisies(c.familles, Object.fromEntries(Object.entries(champs).map(([k, i]) => [k, i.value])));
      if (r.erreur) {
        const f = c.familles.find((x) => x.famille === r.erreur);
        alerte.textContent = tr("{nom} : un nombre de jours entre {mini} et {maxi}.", { nom: tr(CONSERVATION[f.famille][0]), mini: f.mini, maxi: f.maxi });
        alerte.hidden = false;
        return champs[r.erreur].focus();
      }
      if (!Object.keys(r.durees).length) return toast(tr("Aucune durée n'a changé."));
      envoyer({ durees: r.durees }, tr("Durées enregistrées."));
    };
    const basculer = async () => {
      if (!c.active && !(await confirmer(total ? pluriel(total, N_("La purge tournera chaque nuit. Aujourd'hui, elle supprimerait {n} ligne, sans retour possible. Allumer ?"), N_("La purge tournera chaque nuit. Aujourd'hui, elle supprimerait {n} lignes, sans retour possible. Allumer ?")) : tr("La purge tournera chaque nuit. Aujourd'hui, elle ne supprimerait rien. Allumer ?"), tr("Allumer la purge"), true))) return;
      envoyer({ active: !c.active }, c.active ? tr("Purge éteinte.") : tr("Purge allumée."));
    };
    vider(corps).append(
      h("p", { class: "dc-etat" }, h("span", { class: "tag" }, c.active ? tr("Allumée") : tr("Éteinte")), " ", c.active ? (c.dernier_passage ? tr("Dernier passage le {date} à {heure}.", { date: jour(c.dernier_passage), heure: formatHeure(c.dernier_passage) }) : tr("Elle n'est pas encore passée.")) : tr("Rien n'est supprimé par ces durées tant que la purge est éteinte.")),
      h(
        "form",
        { class: "dc-durees", onsubmit: enregistrer, novalidate: true },
        c.familles.map((f) => {
          const [nom, aide] = CONSERVATION[f.famille] || [f.famille, ""];
          const id = `dc-${f.famille}`;
          champs[f.famille] = h("input", { id, type: "text", inputmode: "numeric", autocomplete: "off", value: f.propre ? String(f.jours) : "", placeholder: String(f.defaut), "aria-describedby": `${id}-aide` });
          return h(
            "div",
            { class: "dc-duree" },
            h("div", null, h("label", { for: id }, tr(nom)), h("p", { class: "aide", id: `${id}-aide` }, tr(aide), " ", tr("De {mini} à {maxi} jours.", { mini: f.mini, maxi: f.maxi }))),
            h("div", { class: "dc-saisie" }, champs[f.famille], h("span", null, tr("jours"))),
            h("p", { class: "dc-compte" }, f.a_purger ? pluriel(f.a_purger, N_("{n} à supprimer aujourd'hui"), N_("{n} à supprimer aujourd'hui")) : tr("rien à supprimer aujourd'hui"))
          );
        }),
        alerte,
        h("p", { class: "aide" }, tr("Un champ vide suit la durée proposée. Ces durées sont prudentes et restent à valider par un juriste : certaines pièces ont une durée légale propre à chaque pays.")),
        h("div", { class: "actions gauche" }, h("button", { class: "principal", type: "submit" }, tr("Enregistrer les durées")), h("button", { class: "secondaire", type: "button", onclick: basculer }, c.active ? tr("Éteindre la purge") : tr("Allumer la purge")))
      )
    );
  };
  if (!suspendue) lire(durees, async (corps) => dessinerDurees(corps, await etat.store.conservationLire()))();

  // ---- Registre et fichiers en attente
  const lireRegistre = lire(registre, async (corps) => {
    const r = await etat.store.effacementsFaits();
    vider(enAttente);
    if (r === null) return void absente(corps);
    if (r.fichiers_en_attente) {
      const finir = h("button", { class: "principal", type: "button", onclick: async () => {
        finir.disabled = true;
        try { const f = await etat.store.viderFichiers(); toast(f.restent ? tr("Des fichiers résistent encore. Réessayez dans quelques minutes.") : tr("Fichiers supprimés."), !!f.restent); } catch (err) { toast(tr("Suppression impossible : {message}", { message: err.message }), true); }
        lireRegistre();
      } }, tr("Finir la suppression"));
      enAttente.append(h("div", { class: "dc-attente", role: "status" }, h("p", null, pluriel(r.fichiers_en_attente, N_("{n} fichier d'une personne effacée est encore au stockage. Plus personne ne peut l'ouvrir."), N_("{n} fichiers de personnes effacées sont encore au stockage. Plus personne ne peut les ouvrir."))), finir));
    }
    vider(corps).append(
      r.effacements.length
        ? h("ul", { class: "dc-liste" }, r.effacements.slice(0, 20).map((e) => {
            const n = Object.values(e.perimetre.efface || {}).reduce((s, x) => s + Number(x || 0), 0);
            return h("li", null, h("span", null, tr("Effacement du {date} à {heure}", { date: jour(e.fait_le), heure: formatHeure(e.fait_le) }), e.rejoue_le ? h("span", { class: "sous-ligne" }, tr("refait après une restauration le {date}", { date: jour(e.rejoue_le) })) : null), h("strong", null, pluriel(n, N_("{n} ligne"), N_("{n} lignes"))));
          }))
        : h("p", { class: "aide" }, tr("Aucune pour l'instant.")),
      h("div", { class: "actions gauche" }, h("button", { class: "secondaire", type: "button", onclick: effacerSansFiche }, tr("Effacer une personne sans fiche")))
    );
  });
  // Suspendue, l'agence répond encore à qui demande son effacement : le registre et la saisie restent.
  lireRegistre();

  // ---- Export
  const dessinerExport = () => {
    const suivi = h("p", { class: "aide", role: "status" });
    const bouton = h("button", { class: "secondaire", type: "button", onclick: async () => {
      bouton.disabled = true;
      try { const r = await exporterAgence((t) => (suivi.textContent = t)); if (await etat.store.noterExport(r.manquants).catch(() => false)) lireDepart(); suivi.textContent = r.manquants ? pluriel(r.manquants, N_("Export téléchargé. {n} fichier n'a pas pu être lu : il est nommé dans FICHIERS-MANQUANTS.txt."), N_("Export téléchargé. {n} fichiers n'ont pas pu être lus : ils sont nommés dans FICHIERS-MANQUANTS.txt.")) : tr("Export téléchargé."); }
      catch (err) { suivi.textContent = tr("Export impossible : {message}", { message: err.message }); }
      bouton.disabled = false;
    } }, tr("Préparer l'export"));
    vider(exporter.corps).append(h("p", { class: "aide" }, tr("L'archive contient toutes les données personnelles de l'agence : rangez-la dans un endroit protégé. Elle ne contient ni les mots de passe ni les clés.")), h("div", { class: "actions gauche" }, bouton), suivi);
  };
  dessinerExport();

  // ---- Fermeture
  const dessinerDepart = (corps, f) => {
    if (f === null) return void absente(corps);
    vider(corps).append(...[
      f.demande
        ? h("div", { class: "dc-attente" }, h("p", null, tr("Fermeture demandée le {date}. Vous pouvez l'annuler jusqu'au {fin}. Après cette date, l'éditeur efface l'agence et ses données.", { date: jour(f.demande.demandee_le), fin: jour(f.demande.effacable_le) })), h("p", { class: "aide" }, f.demande.exporte_le ? tr("Export téléchargé le {date}. Refaites-le juste avant de partir si vous avez travaillé depuis.", { date: jour(f.demande.exporte_le) }) : tr("Téléchargez l'export : après l'effacement, vous serez seuls à garder vos factures, vos relevés et vos fiches de salaire.")), h("button", { class: "principal", type: "button", onclick: async () => { try { dessinerDepart(corps, await etat.store.annulerFermeture()); toast(tr("Demande de fermeture annulée.")); } catch (err) { toast(tr("Annulation impossible : {message}", { message: err.message }), true); } } }, tr("Annuler la fermeture")))
        : f.editrice
        ? h("p", { class: "aide" }, tr("Cette organisation édite le logiciel : elle ne se ferme pas d'ici."))
        : h("div", null, h("p", { class: "aide" }, tr("Vous gardez l'outil {n} jours après la demande et pouvez l'annuler pendant ce temps. Ensuite, l'éditeur efface l'agence et ses données de l'outil. Les sauvegardes déjà faites en gardent une copie jusqu'à leur suppression.", { n: f.delai })), h("div", { class: "actions gauche" }, h("button", { class: "secondaire", type: "button", onclick: () => demander(corps, f) }, tr("Demander la fermeture")))),
    ].filter(Boolean));
  };
  const lireDepart = lire(depart, async (corps) => dessinerDepart(corps, await etat.store.fermetureEtat()));
  const demander = (corps, f) => {
    const nom = h("input", { id: "dc-nom-agence", autocomplete: "off", "data-autofocus": "" });
    const alerte = h("p", { class: "erreur-form", role: "alert", hidden: true });
    const fermer = modal(tr("Demander la fermeture"), h("form", { class: "modal-corps", novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      try { const r = await etat.store.demanderFermeture(nom.value); fermer(); dessinerDepart(corps, r); toast(tr("Fermeture demandée.")); }
      catch (err) { alerte.textContent = err.code === "42501" ? tr("Ce n'est pas le nom de votre agence.") : err.message; alerte.hidden = false; nom.focus(); }
    } },
      h("p", null, tr("Les autres administrateurs et l'éditeur seront prévenus. Rien n'est effacé avant {n} jours.", { n: f.delai })),
      champ(tr("Tapez le nom de l'agence : {nom}", { nom: f.organisation }), nom), alerte,
      h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), h("button", { class: "danger", type: "submit" }, tr("Demander la fermeture")))
    ), { protege: false });
  };
  lireDepart();
  return racine;
}

// Les demandes de fermeture, pour le compte éditeur : montées sous « Options des organisations », la seule page d'un éditeur sans entreprise. Rien sans demande.
export function blocFermeturesEditeur() {
  if (!(etat.moi && etat.moi.plateforme) || !etat.store.fermetureEtat) return null;
  chargerFeuille();
  const corps = h("div", { class: "dc-editeur" });
  const lire = async () => {
    const f = await etat.store.fermetureEtat().catch(() => null);
    vider(corps);
    if (!f || !f.demandes.length) return;
    corps.append(h("h3", null, tr("Fermetures demandées par vos clients")), h("ul", { class: "dc-liste" }, f.demandes.map((d) => h("li", null, h("span", null, h("strong", null, d.nom), h("span", { class: "sous-ligne" }, tr("demandée le {date}, effaçable le {fin}", { date: jour(d.demandee_le), fin: jour(d.effacable_le) }))), h("button", { class: "secondaire petit", type: "button", onclick: () => effacerAgence(d, lire) }, tr("Voir ce qui serait effacé"))))));
  };
  lire();
  return corps;
}

// ---- L'éditeur efface une agence partie -------------------------------------------------------------------------------------------------------------------------
function effacerAgence(d, apres) {
  const corps = h("div", { class: "modal-corps dc-effacer", "aria-live": "polite" });
  const fermer = modal(tr("Effacer {nom}", { nom: d.nom }), corps, { feuille: true, protege: false });
  const refuser = (b) => vider(corps).append(h("p", { role: "alert" }, tr(REFUS[b.refus] || N_("Cette agence ne peut pas être effacée."))), h("div", { class: "actions" }, h("button", { class: "principal", type: "button", onclick: () => fermer() }, tr("Fermer"))));
  const apercu = async (message = "") => {
    vider(corps).append(charger());
    try {
      const b = await etat.store.effacerOrganisation({ organisation: d.organisation_id });
      if (b.refus) return refuser(b);
      const nom = h("input", { id: "dc-nom-effacer", autocomplete: "off" });
      const bouton = h("button", { class: "danger", type: "button", disabled: true, onclick: () => executer(nom.value, b.jeton, !!renonce) }, tr("Effacer l'agence"));
      // Sans export téléchargé par l'agence, l'éditeur prend la responsabilité de l'écrire.
      const renonce = b.exporte_le && !b.travail_depuis ? null : h("input", { type: "checkbox", id: "dc-renonce" });
      const juger = () => (bouton.disabled = nom.value.trim().toLowerCase() !== b.nom.trim().toLowerCase() || !!(renonce && !renonce.checked));
      nom.addEventListener("input", juger);
      if (renonce) renonce.addEventListener("change", juger);
      vider(corps).append(...[
        message ? h("p", { class: "erreur-form", role: "alert" }, message) : null,
        h("h3", null, tr("Sera effacé")), compte([...parFamille(b.efface), ...(b.fichiers ? [{ famille: N_("Photos et fichiers"), n: b.fichiers }] : [])]),
        h("p", { class: "aide" }, tr("Avec les comptes de connexion, les réglages et les entreprises de cette agence. Aucune autre agence n'est touchée.")),
        h("p", { class: "aide" }, tr("Les sauvegardes déjà faites gardent une copie de l'agence jusqu'à leur suppression.")),
        b.archives_gardees ? h("p", { class: "aide" }, pluriel(b.archives_gardees, N_("{n} ligne d'archive du journal (options et coût de l'IA) reste, sans le nom de son auteur."), N_("{n} lignes d'archive du journal (options et coût de l'IA) restent, sans le nom de leur auteur."))) : null,
        b.encaissements_gardes ? h("p", { class: "aide" }, pluriel(b.encaissements_gardes, N_("{n} paiement de cette agence pour son abonnement reste dans votre comptabilité."), N_("{n} paiements de cette agence pour son abonnement restent dans votre comptabilité."))) : null,
        h("p", { role: "status" }, b.exporte_le ? (b.exporte_manquants ? pluriel(b.exporte_manquants, N_("L'agence a téléchargé son export le {date}, sans {n} fichier illisible."), N_("L'agence a téléchargé son export le {date}, sans {n} fichiers illisibles."), { date: jour(b.exporte_le) }) : tr("L'agence a téléchargé son export complet le {date}.", { date: jour(b.exporte_le) })) : tr("L'agence n'a pas téléchargé l'export complet depuis sa demande.")),
        b.travail_depuis ? h("p", { class: "erreur-form", role: "alert" }, pluriel(b.travail_depuis, N_("{n} saisie ou message est arrivé depuis cet export. Demandez à l'agence d'exporter de nouveau."), N_("{n} saisies ou messages sont arrivés depuis cet export. Demandez à l'agence d'exporter de nouveau."))) : null,
        b.possible && renonce ? h("label", { class: "case", for: "dc-renonce" }, renonce, " ", tr("Elle a reçu ses données autrement, ou y a renoncé par écrit.")) : null,
        b.possible ? champ(tr("Tapez le nom de l'agence : {nom}", { nom: b.nom }), nom) : h("p", { role: "status" }, tr("Effaçable à partir du {date}. Rien n'a été effacé.", { date: jour(b.effacable_le) })),
        h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, b.possible ? tr("Annuler") : tr("Fermer")), b.possible ? bouton : null),
      ].filter(Boolean));
    } catch (err) { vider(corps).append(erreur(tr("Aperçu impossible : {message}", { message: err.message }), () => apercu())); }
  };
  const executer = async (nom, jeton, sansExport) => {
    vider(corps).append(h("p", { class: "aide", role: "status" }, tr("Effacement en cours. Gardez cette fenêtre ouverte.")));
    try {
      const b = await etat.store.effacerOrganisation({ organisation: d.organisation_id, nom, essai: false, jeton, sansExport });
      if (b.refus === "perime") return apercu(tr(REFUS.perime));
      if (b.refus) return refuser(b);
      const f = b.fichiers ? await etat.store.viderFichiers(d.organisation_id).catch(() => ({ restent: -1 })) : { restent: 0 };
      if (f.restent) return void vider(corps).append(h("p", { role: "alert" }, tr("Les données sont effacées. Des fichiers restent au stockage, plus personne ne peut les ouvrir.")), h("div", { class: "actions" }, h("button", { class: "principal", type: "button", onclick: async () => { const g = await etat.store.viderFichiers(d.organisation_id).catch(() => ({ restent: -1 })); if (!g.restent) (fermer(), toast(tr("Agence effacée.")), apres()); else toast(tr("Des fichiers résistent encore. Réessayez dans quelques minutes."), true); } }, tr("Finir la suppression"))));
      toast(tr("Agence effacée."));
      fermer();
      await recharger();
      apres();
    } catch (err) { vider(corps).append(erreur(tr("Rien n'a été effacé : {message}", { message: err.message }), () => apercu())); }
  };
  apercu();
}

// ---- Préparer l'archive dans le navigateur ----------------------------------------------------------------------------------------------------------------------
const PAGE = 500;
const telecharger = (nom, morceaux) => {
  const url = URL.createObjectURL(new Blob(morceaux, { type: "application/zip" }));
  const a = h("a", { href: url, download: nom, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
export async function exporterAgence(dire, store = etat.store, livrer = telecharger) {
  const date = new Date();
  const liste = await store.exportTables();
  const remplies = liste.tables.filter((t) => Number(t.lignes));
  const tables = {};
  for (const [i, t] of remplies.entries()) {
    dire(tr("Données : table {n} sur {total}", { n: i + 1, total: remplies.length }));
    const lignes = [];
    for (;;) {
      const page = await store.exportPage(t.table, lignes.length, PAGE);
      lignes.push(...page);
      if (page.length < PAGE) break;
    }
    tables[t.table] = lignes;
  }
  const lisezMoi = [
    tr("Export de {nom}, préparé le {date}.", { nom: liste.organisation.nom, date: formatDate(date.toISOString().slice(0, 10)) }), "",
    tr("tables : une table par fichier CSV, à ouvrir avec un tableur (séparateur point-virgule, UTF-8)."),
    tr("json : les mêmes données en JSON, sans rien perdre, pour un autre logiciel."),
    tr("fichiers : les pièces jointes, photos et images, rangées comme dans l'outil."),
    tr("Les lignes se relient par leurs identifiants : dossiers.client_id désigne clients.id, documents.dossier_id désigne dossiers.id."), "",
    tr("Ce fichier contient des données personnelles."), "",
    ...remplies.map((t) => `${t.table} : ${tables[t.table].length}`),
  ].join("\r\n");
  const manquants = [];
  let lot = [], octets = 0, partie = 0;
  const premier = [{ chemin: "LISEZ-MOI.txt", octets: "﻿" + lisezMoi }, ...entreesTables(tables)];
  const livrerLot = () => { if (lot.length) livrer(nomArchive(liste.organisation.nom, date, ++partie), morceauxZip(lot, date)); (lot = []), (octets = 0); };
  // Les données partent d'abord : un fichier illisible ou un onglet fermé ne les fait pas perdre.
  livrer(nomArchive(liste.organisation.nom, date), morceauxZip(premier, date));
  for (const [i, f] of liste.fichiers.entries()) {
    dire(tr("Fichiers : {n} sur {total}", { n: i + 1, total: liste.fichiers.length }));
    try {
      const contenu = new Uint8Array(await (await store.exportFichier(f.seau, f.chemin)).arrayBuffer());
      if (lot.length && (octets + contenu.length > LOT_OCTETS || lot.length >= LOT_FICHIERS)) livrerLot();
      lot.push({ chemin: `fichiers/${f.seau}/${f.chemin}`, octets: contenu });
      octets += contenu.length;
    } catch { manquants.push(`${f.seau}/${f.chemin}`); }
  }
  if (manquants.length) lot.push({ chemin: "FICHIERS-MANQUANTS.txt", octets: "﻿" + manquants.join("\r\n") });
  livrerLot();
  return { tables: remplies.length, fichiers: liste.fichiers.length - manquants.length, manquants: manquants.length };
}
