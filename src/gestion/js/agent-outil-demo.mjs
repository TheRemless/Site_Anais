// La démonstration de « régler l'outil » (14.12.2026) : sans modèle, quelques phrases reconnues deviennent le même appel d'outil que ferait
// l'Assistant, puis passent par les vrais contrôles (agent-outil-regler.mjs). La carte, son application et « Annuler » sont ceux de la vraie
// version. Une phrase non reconnue : null, la démonstration continue comme avant. Logique pure.
import { proposerOutil, refP } from "./agent-outil-regler.mjs";
import { tr } from "./i18n.mjs";

const norm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, " ").trim();
const nu = (t) => String(t || "").trim().replace(/^[«"'“]+|[»"'”.!?]+$/g, "").trim();
const maj = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const DOCUMENTS = [["billet", /billet|ticket/], ["transfert", /transfert|transfer/], ["activite", /activite|activity/], ["location", /location|rental/], ["confirmation", /confirmation|booking/], ["bateau", /bateau|sortie|tour|boat/]];
const UN = "(?:la |le |les |l'|une |un |des )?";

// Les dates « 15.12 » ou « 15.12.2026 » → « 12-15 » ou « 2026-12-15 ».
const jour = (t) => {
  const m = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?$/.exec(t);
  return m ? `${m[3] ? `${m[3]}-` : ""}${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
};

// La phrase → { outil, entree } | { question } | null. `monde` sert à retrouver un tarif ou un automatisme par son nom.
export function lirePhrase(texte, monde) {
  const t = String(texte || "").replace(/[’]/g, "'").replace(/\s+/g, " ").trim();
  if (t.length > 300) return null;
  const n = norm(t);
  let m;
  if ((m = new RegExp("^(?:ajoute|cree)(?:r|z)? (?:un )?(?:nouveau )?type de partenaire ?(.*)$").exec(n))) {
    const nom = nu(t.slice(t.length - m[1].length));
    return nom ? { outil: "proposer_type_partenaire", entree: { titre: tr("Nouveau type de partenaire"), action: "ajouter", type: "", nom, route: "", raison: "" } } : { question: tr("Quel nom pour ce type de partenaire ?") };
  }
  if ((m = /^ajoute(?:r|z)? (?:le texte|la phrase) [«"“](.+?)[»"”] (?:aux|sur les|sur le|au) (vouchers?|confirmations?(?: de reservation)?)(.*?)[.!]?$/i.exec(t))) {
    const quoi = norm(`${/confirmation/i.test(m[2]) ? "confirmation" : ""} ${m[3]}`);
    const doc = (DOCUMENTS.find(([, re]) => re.test(quoi)) || [])[0];
    if (!doc) return { question: tr("Quel document : billet de bateau, sortie en mer, transfert, activité, location ou confirmation de réservation ?") };
    return { outil: "proposer_voucher", entree: { titre: tr("Texte du voucher"), modele: doc, portee: "entreprise", pour: "", gestes: [{ geste: "ajouter_texte", ligne: "", libelle: "", texte: m[1].trim(), langue: "", section: "", environ: "" }], raison: "" } };
  }
  if ((m = new RegExp(`^(retire|masque|enleve|remets|affiche|reaffiche)(?:r|z)? (?:la )?ligne (.+?) (?:des|du|de la|sur les|sur le|sur la) (vouchers?|confirmations?(?: de reservation)?)(.*)$`, "i").exec(t))) {
    const geste = /^(remets|affiche|reaffiche)/i.test(m[1]) ? "afficher" : "masquer";
    const quoi = norm(`${/confirmation/i.test(m[3]) ? "confirmation" : ""} ${m[4]}`);
    const doc = (DOCUMENTS.find(([, re]) => re.test(quoi)) || [])[0];
    if (!doc) return { question: tr("Quel document : billet de bateau, sortie en mer, transfert, activité, location ou confirmation de réservation ?") };
    return { outil: "proposer_voucher", entree: { titre: tr("Ligne du voucher"), modele: doc, portee: "entreprise", pour: "", gestes: [{ geste, ligne: nu(m[2]), libelle: "", texte: "", langue: "", section: "", environ: "" }], raison: "" } };
  }
  if (/(la veille|le jour d'avant|j-1)\b/.test(n) && /(rappel|message)/.test(n)) {
    const quoi = (m = /(?:chaque|toutes les|des|les) (sorties?(?: en (?:bateau|mer))?|excursion[s]?|activites?|transferts?|locations?|services?|reservations?)/.exec(n)) ? m[1] : "";
    let sorte = "";
    if (/bateau|mer|excursion|sortie/.test(quoi)) sorte = /bateau|mer/.test(quoi) && (monde.reglages.genres_service || []).some((g) => !g.supprime && /bateau|mer|boat/.test(norm(g.nom))) ? monde.reglages.genres_service.find((g) => !g.supprime && /bateau|mer|boat/.test(norm(g.nom))).nom : "f:excursion";
    else if (/activite/.test(quoi)) sorte = "f:activite";
    else if (/transfert/.test(quoi)) sorte = "f:transfert";
    else if (/location/.test(quoi)) sorte = "f:location";
    return { outil: "proposer_automatisme", entree: { titre: tr("Rappel la veille"), action: "creer", regle: "", quand: "avant", jours: "1", info: "", sorte, type_partenaire: "", partenaire: "", reglement: "", alors: "message", texte: "", pour: "client", modele: "rappel", langue: "", raison: "" }, ...(sorte === "f:excursion" && /bateau|mer/.test(quoi) ? { precision: tr("Il n'y a pas de sorte « bateau » ici : la règle vise toutes les excursions. Créez un genre pour les sorties en mer si vous voulez seulement celles-là.") } : {}) };
  }
  if ((m = new RegExp(`^(?:ajoute|cree)(?:r|z)? (?:(?:un|le) champ )(.+?) (?:sur|à|a|dans) ${UN}(?:fiche )?(client|dossier|reservation|partenaire|tarif)s?[.!]?$`, "i").exec(t.replace(/réservation/gi, "reservation")))) {
    return { outil: "proposer_champ", entree: { titre: tr("Nouveau champ"), fiche: m[2].toLowerCase(), champ: "", libelle: maj(nu(m[1])), type: "", choix: [], obligatoire: "", imprime: "", visibilite: "", raison: "" } };
  }
  if ((m = new RegExp(`^(masque|retire|remets)(?:r|z)? (?:le champ )(.+?) (?:de|sur) ${UN}(?:fiche )?(client|dossier|reservation|partenaire|tarif)s?[.!]?$`, "i").exec(t.replace(/réservation/gi, "reservation")))) {
    return { outil: "proposer_champ", entree: { titre: tr("Champ"), fiche: m[3].toLowerCase(), champ: nu(m[2]), libelle: "", type: "", choix: [], obligatoire: "", imprime: "", visibilite: /^remets/i.test(m[1]) ? "remettre" : "masquer", raison: "" } };
  }
  // Deux articles exigés (« la taille… pour la plongée ») : « Demande un taxi pour demain » n'est pas un réglage.
  if ((m = /^demande(?:r|z)? (?:la |le |les |l'|une |un )(.+?) pour (?:la |le |les |l')(.+?)( et imprime[- ]?(?:la|le|les)?(?: sur le voucher)?)?[.!]?$/i.exec(t))) {
    const champ = maj(nu(m[1]));
    const genre = maj(nu(m[2]));
    return { outil: "proposer_genre_service", entree: { titre: genre, genre, nouveau_nom: "", comporte: "", unite: "", champs: [{ libelle: champ, type: "", choix: [], obligatoire: "", imprime: m[3] ? "oui" : "", retirer: false }], tarifs: [], raison: "" } };
  }
  if ((m = /^ajoute(?:r|z)? (?:une )?(?:periode )?(.*?) ?du (\d{1,2}[./]\d{1,2}(?:[./]\d{4})?) au (\d{1,2}[./]\d{1,2}(?:[./]\d{4})?) (?:a|à) ([\d' .]+?) ?(?:[a-z]{3}|฿)? (?:sur|pour) (.+?)[.!]?$/i.exec(t.replace(/période/gi, "periode")))) {
    const cible = norm(nu(m[5]));
    const trouves = (monde.prestations || []).filter((p) => p.actif !== false && (!p.entite_id || p.entite_id === monde.entiteId) && (norm(p.libelle).includes(cible) || norm(p.libelle_en).includes(cible)));
    if (trouves.length !== 1) return { question: trouves.length ? tr("Plusieurs tarifs portent ce nom : lequel ? {liste}", { liste: trouves.slice(0, 5).map((p) => p.libelle).join(", ") }) : tr("Je ne trouve pas ce tarif : quel est son nom exact dans Tarifs ?") };
    return { outil: "proposer_saison", entree: { titre: tr("Période de prix"), tarif: refP(trouves[0].id), action: "ajouter", periode: "", nom: maj(nu(m[1])), du: jour(m[2]), au: jour(m[3]), chaque_annee: /\d{4}$/.test(m[2]) ? "non" : "oui", prix: m[4].trim(), enfant: "", net: "", net_enfant: "", raison: "" } };
  }
  return null;
}

const REFUS = {
  reserve_admin: () => tr("Seule une administratrice peut régler cela : demandez-le-lui."),
  reserve_super_admin: () => tr("Les champs des fiches sont réservés à l'administratrice de l'organisation."),
  reserve_prix: () => tr("Changer un prix demande le droit « Modifier les prix de vente »."),
  reserve_nets: () => tr("Changer un net demande le droit sur les nets."),
  pas_dans_cette_entreprise: () => tr("Ce réglage n'existe pas dans cette entreprise."),
  rien_ne_change: () => tr("C'est déjà réglé ainsi."),
  existe_deja: () => tr("Cela existe déjà."),
  prix_non_tape: () => tr("Écrivez le montant dans votre message."),
  prix_de_groupe: () => tr("Ce tarif a des prix de groupe qui passent devant : changez-les sur la fiche du tarif, avec la période."),
};

// { evenement } : ce que la démonstration montre. null : ce n'est pas une demande de réglage.
export function repondreOutilDemo(texte, monde) {
  const lu = lirePhrase(texte, monde);
  if (!lu) return null;
  if (lu.question) return { phrase: lu.question };
  const montants = new Set((String(texte).match(/\d+(?:[ '.]\d{3})*/g) || []).map((x) => Number(x.replace(/[ '.]/g, ""))));
  const r = proposerOutil(lu.outil, lu.entree, monde, { tapes: montants, paroles: [texte] });
  if (r.erreur) return { outil: lu.outil, phrase: r.question || (REFUS[r.erreur] ? REFUS[r.erreur]() : tr("Je ne peux pas préparer ce réglage : {raison}", { raison: tr(r.conseil || r.erreur) })) };
  const { retour, ...carte } = r;
  return { outil: lu.outil, carte, phrase: `${tr("Voici le réglage proposé : vérifiez l'avant et l'après, puis appliquez.")}${lu.precision ? ` ${lu.precision}` : ""}` };
}
