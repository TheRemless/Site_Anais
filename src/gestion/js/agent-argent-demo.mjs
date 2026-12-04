// Démonstration des cartes d'argent (04.12.2026). Rien ne part chez Anthropic : quelques phrases sont reconnues, puis les VRAIS outils
// (agent-argent.mjs) tournent sur les données de la démo, avec ses droits. La carte, son clic et son annulation sont ceux de l'outil.
import { executerCompta, outilsEcriture } from "./agent-compta-lecture.mjs";
import { montantsDits } from "./agent-argent-calc.mjs";
import { langueActive, localeActive, tr } from "./i18n.mjs";

const plat = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’‘]/g, "'");
const L = (fr, an) => (langueActive() === "en" ? an : fr);
const m = (n, devise = "") => `${new Intl.NumberFormat(localeActive(), { maximumFractionDigits: 2 }).format(Number(n) || 0)} ${devise}`.replace(/[  ]/g, " ").trim();
const jj = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");
const decale = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const VIDE = { sorte: "commission", action: "noter", qui: "", dossier: "", service_du: "", fiches: [], montant: "", part: "", devise: "", montant_origine: "", devise_origine: "", date: "", moyen: "", suite: "", motif: "", sortie: "", entreprise: "" };
const COMMUNS = new Set("tour tours boat lanta travel demo client transfer".split(" "));
const MOIS = ["janvier|january", "fevrier|february", "mars|march", "avril|april", "mai|may", "juin|june", "juillet|july", "aout|august", "septembre|september", "octobre|october", "novembre|november", "decembre|december"];

// « du 21 », « le 21 novembre » : le dernier jour passé qui y répond.
function jourDit(t, mot, ajd) {
  const x = new RegExp(`\\b(?:${mot}) (\\d{1,2})(?:er|st|nd|rd|th)?(?: (${MOIS.join("|")}))?\\b(?! ?\\d{3})`).exec(t);
  if (!x || Number(x[1]) > 31) return "";
  const mois = x[2] ? MOIS.findIndex((y) => y.split("|").includes(x[2])) + 1 : 0;
  for (let i = 0; i < 400; i++) {
    const d = decale(ajd, -i);
    if (Number(d.slice(8)) === Number(x[1]) && (!mois || Number(d.slice(5, 7)) === mois)) return d;
  }
  return "";
}

function lirePhrase(texte, ajd, { partenaires, clients, cartes, memoire, devises }) {
  const t = plat(texte);
  const [montant] = montantsDits([texte]);
  const commun = {
    montant: montant ? String(montant) : "",
    devise: (devises.find((d) => new RegExp(`\\b${plat(d)}\\b`).test(t)) || "").toUpperCase(),
    date: /\bhier\b|\byesterday\b/.test(t) ? decale(ajd, -1) : jourDit(t, "le|on|on the", ajd),
    moyen: /liquide|especes|cash/.test(t) ? "espèces" : /vire|virement|transfer/.test(t) ? "virement" : "",
    dossier: (/\b(?:[a-z]{2,6}-)?20\d{2}-\d{3,5}\b/.exec(t) || [""])[0].toUpperCase(),
  };
  // La réponse à une question posée juste avant.
  if (memoire.choix) {
    const rang = /\b(premier|premiere|first)\b/.test(t) ? 0 : /\b(deuxieme|second|seconde)\b/.test(t) ? 1 : /\b(dernier|derniere|last)\b/.test(t) ? memoire.choix.length - 1 : /^\d$/.test(t.trim()) ? Number(t) - 1 : -1;
    const nommes = rang >= 0 ? [memoire.choix[rang]].filter(Boolean) : memoire.choix.filter((c) => [c.dossier, c.client].some((x) => x && plat(x).split(/\s+/).some((w) => w.length >= 4 && t.includes(w))));
    const tous = /\b(tous|toutes|tout|les deux|all|both)\b/.test(t);
    if (tous || nommes.length === 1) return { ...memoire.entree, fiches: (tous ? memoire.choix : nommes).map((c) => c.fiche), ...(tous ? { montant: "" } : {}) };
  }
  const derniere = cartes[0] && cartes[0].donnees.choix;
  if (derniere && /^non\b|^no\b|c'etait|trompe|mistake|it was|pas paye|did ?n'?o?t pay|annule/.test(t)) {
    const faux = /trompe.*pas paye|pas paye|n'a rien|annule|did ?n'?o?t pay|cancel/.test(t);
    if (cartes[0].statut === "proposee" && !faux && montant) return { ...memoire.entree, montant: String(montant) };
    return { ...VIDE, sorte: derniere.sorte, action: faux ? "annuler" : "corriger", montant: faux ? "" : commun.montant, date: commun.date, moyen: commun.moyen };
  }
  const nomDans = (liste) => liste.filter((n) => plat(n).split(/[^a-z0-9]+/).some((w) => w.length >= 4 && new RegExp(`\\b${w}\\b`).test(t) && !COMMUNS.has(w)));
  const dit = (liste) => { const entier = liste.find((x) => t.includes(plat(x))); if (entier) return entier; const n = nomDans(liste); return !n.length ? "" : n.length === 1 ? n[0] : plat(n[0]).split(/[^a-z0-9]+/).find((w) => w.length >= 4 && t.includes(w)) || ""; };
  const partenaire = dit(partenaires);
  const client = dit(clients);
  if (/\?\s*$/.test(texte)) return null;
  if (/\b(j'?ai|on a|nous avons|i|we|i've|we've) (?:paye|regle|vire|paid|sent)\b/.test(t) && !/client/.test(t)) return { ...VIDE, ...commun, sorte: "net", qui: partenaire || client, service_du: jourDit(t, "du", ajd) };
  if (/commission/.test(t) && /vire|verse|paye|recu|donne|paid|received|sent/.test(t)) return { ...VIDE, ...commun, sorte: "commission", qui: partenaire || client, service_du: jourDit(t, "du|of the|from the", ajd), suite: /c'est tout|that's all/.test(t) ? "solder" : "" };
  if (partenaire && /(m'a|nous a|m'ont|nous ont) (?:vire|verse|paye)|paid (me|us)|sent (me|us)/.test(t)) return { ...VIDE, ...commun, sorte: "commission", qui: partenaire, service_du: jourDit(t, "du", ajd) };
  if ((client || /\bclient/.test(t)) && /paye|verse|vire|regle|paid/.test(t)) return { ...VIDE, ...commun, sorte: "paiement", qui: client, part: montant ? "" : /acompte|deposit/.test(t) ? "acompte" : /solde|balance|tout/.test(t) ? "solde" : "" };
  return null;
}
function lireReponse(texte, constat) {
  if (!constat || !constat.ref) return null;
  const t = plat(texte);
  const rang = (titre) => (constat.solutions.find((s) => titre(s.proposition)) || {}).rang;
  const r = /pas encore|not yet/.test(t) ? rang((x) => x === tr("Pas encore")) || rang((x) => /^(pas encore|not .* yet)/.test(plat(x))) : /\bnormal\b|en ordre|ne plus demander|it'?s fine/.test(t) ? rang((x) => [tr("Ne plus demander"), tr("Ce sont deux paiements")].includes(x)) : /c'est (bien )?(lui|ce virement)|that'?s (it|the one)/.test(t) ? (constat.solutions.find((s) => s.lien && s.lien.includes("#/banque")) || {}).rang : null;
  return r ? { question: constat.ref, rang: r, motif: texte.replace(/^.*?(normal|en ordre|it'?s fine)[ ,:]*/i, "").trim() } : null;
}

function phrase(nom, r) {
  if (r.etat === "carte_affichee") return nom === "compta_repondre" ? L("La carte est prête : vérifiez la réponse, puis validez. Rien n'est encore enregistré.", "The card is ready: check the answer, then confirm. Nothing is saved yet.") : [L("La carte est prête : vérifiez-la, puis validez. Rien n'est encore noté.", "The card is ready: check it, then confirm. Nothing is recorded yet."), r.rattachee_au_mouvement ? L(`La somme est déjà en banque le ${jj(r.rattachee_au_mouvement.date)} : la carte la rattache.`, `The money is already in the bank on ${jj(r.rattachee_au_mouvement.date)}: the card links it.`) : "", r.deja_en_banque_peut_etre ? L("Un mouvement du même montant attend déjà en banque : regardez-le d'abord.", "A bank transaction of the same amount is already waiting: have a look at it first.") : ""].filter(Boolean).join(" ");
  if (r.etat === "plusieurs") return [L("Laquelle ?", "Which one?"), ...r.choix.map((c, i) => `- ${i + 1}. ${[c.partenaire, c.client, c.dossier, c.service, c.service_du ? jj(c.service_du) : ""].filter(Boolean).join(", ")} : ${c.reste_du_client === 0 ? L("déjà réglé", "already paid") : c.commission_reste === 0 ? L("sans commission prévue", "no commission expected") : m(c.commission_reste ?? c.commission_recue ?? c.net_reste ?? c.net_paye ?? c.reste_du_client ?? c.paye_par_le_client, c.devise)}`)].join("\n");
  const lien = r.lien ? ` ${r.lien}` : "";
  const D = r.dernier;
  const dits = {
    montant: L("Combien ?", "How much?"),
    montant_pas_tape: L("Écrivez-moi le montant.", "Please type the amount."),
    devise: L(`Cette fiche est en ${r.devise_de_la_fiche}. Combien cela fait-il dans cette devise ?`, `This record is in ${r.devise_de_la_fiche}. How much is it in that currency?`),
    date_future: L("Une date à venir ne se note pas. Quel jour l'argent est-il passé ?", "A future date cannot be recorded. On what day did the money move?"),
    trop: L(`C'est plus que ce qui reste à payer (${m(r.net_reste)}). Le net prévu se corrige d'abord dans le dossier.${lien}`, `This is more than what is left to pay (${m(r.net_reste)}). Correct the net price in the booking first.${lien}`),
    montant_groupe: L("Plusieurs services se notent seulement pour leur total exact. Lequel ce montant règle-t-il ?", "Several services can only be recorded for their exact total. Which one does this amount settle?"),
    deja_note: D ? L(`C'est déjà noté : ${m(D.commission_recue ?? D.net_paye, D.devise)} le ${jj(D.le)}, dossier ${D.dossier}.${lien}`, `Already recorded: ${m(D.commission_recue ?? D.net_paye, D.devise)} on ${jj(D.le)}, booking ${D.dossier}.${lien}`) : L(`C'est déjà noté.${lien}`, `Already recorded.${lien}`),
    rien_de_note: L("Rien n'est noté sur cette fiche.", "Nothing is recorded on this one."),
    carte_en_attente: L("La carte n'est pas validée, rien n'est noté : appuyez sur « Écarter ».", "The card is not confirmed, nothing is recorded: tap “Dismiss”."),
    taxi_sans_paiement: L("Chez Taxi, le client paie le chauffeur : aucun paiement de client ne se note.", "For Taxi, the client pays the driver: no client payment is recorded."),
    droit_manquant: L("Votre accès ne permet pas de noter cela.", "Your access does not allow recording this."),
    prouve_en_banque: L(`Ce paiement est prouvé par la banque : rouvrez d'abord le mouvement.${lien}`, `The bank proves this payment: reopen the transaction first.${lien}`),
    question_changee: L("Cette question a changé ou a déjà sa réponse.", "This question changed or was already answered."),
    motif: L("Pourquoi est-ce en ordre ?", "Why is it in order?"),
    a_la_main: L(`Cette réponse se donne dans l'écran.${lien}`, `This answer is given in the screen.${lien}`),
    precise: L("De quel partenaire, de quel client ou de quel dossier ?", "Which partner, client or booking?"),
  };
  return dits[r.erreur] || L(`Je ne trouve pas de fiche qui corresponde. Donnez-moi le nom exact, le jour du service ou la référence du dossier.${lien}`, `I cannot find a matching record. Give me the exact name, the day of the service or the booking reference.${lien}`);
}

// Un tour simulé : { appel, resultat, phrase, carte? }, ou null quand la phrase ne demande pas de noter de l'argent.
export async function repondreArgentDemo(texte, source, aujourdhui, { textes, cartes, memoire }) {
  const entreprises = await source.entreprises();
  const permis = outilsEcriture(entreprises, await source.options()).map((o) => o.name);
  if (!permis.length) return null;
  const partenaires = [];
  const devises = [...new Set(entreprises.flatMap((e) => [e.reglages.devise, ...((e.reglages.listes || {}).devises || [])]).filter(Boolean))];
  const clients = new Set();
  for (const e of entreprises) {
    partenaires.push(...(await source.partenaires(e.id)).map((p) => p.nom));
    const ids = (await source.dossiers(e.id)).map((d) => d.client_id);
    for (const c of await source.clients(e.id, ids)) clients.add([c.prenom, c.nom].filter(Boolean).join(" "));
  }
  const reponse = permis.includes("compta_repondre") ? lireReponse(texte, memoire.constat) : null;
  const entree = reponse || (permis.includes("compta_noter") ? lirePhrase(texte, aujourdhui, { partenaires, clients: [...clients], cartes, memoire, devises }) : null);
  if (!entree) return null;
  const nom = reponse ? "compta_repondre" : "compta_noter";
  const { resultat, carte } = await executerCompta(nom, entree, { compta: source, aujourdhui, textes, cartes });
  memoire.choix = resultat.etat === "plusieurs" ? resultat.choix : null;
  if (nom === "compta_noter" && entree.action === "noter") memoire.entree = entree;
  if (carte && reponse) memoire.constat = null;
  return { appel: { type: "tool_use", id: `toolu_demo_${Math.random().toString(36).slice(2, 10)}`, name: nom, input: entree }, resultat, carte, phrase: phrase(nom, resultat) };
}
