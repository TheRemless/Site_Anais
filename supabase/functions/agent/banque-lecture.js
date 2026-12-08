// Agent de Gestion : l'Assistant lit les relevés de la Banque, en lecture seule (décision de Jérémy du 02.12.2026 : « Oui, lecture seule »,
// après un incident où il ne pouvait ni régler ni discuter d'un mouvement bloqué). Cinq outils, sans aucun appel à l'IA :
//   - banque_mouvements : les lignes d'un relevé (mois, compte, statut, sens, montant, mots) ;
//   - banque_mouvement : un mouvement en détail (parts validées, propositions en attente avec leur raison et leur confiance, la fiche visée,
//     ce que la base refuserait probablement, questions de l'IA de la Banque) ;
//   - banque_fiches_possibles : les commissions, les nets et les paiements des clients d'un montant et d'une date proches, avec ce qui reste
//     à rapprocher (les paiements : paiementsCandidats de l'écran « Expliquer », fourni par la source) ;
//   - banque_nets_sortis : les nets sortis en banque et leur écart avec ce que le dossier note payé (migration 217) ;
//   - banque_preparer_classement : le lien vers l'écran Banque prérempli (08.12.2026) ; il n'écrit rien non plus.
// L'Assistant ne valide, ne refuse, n'ignore, n'explique et ne modifie rien dans la Banque : aucun outil d'écriture, aucun appel à
// banque_valider, banque_refuser, banque_classer, banque_ignorer ni banque_rouvrir, aucun insert ni update (un test lit ce fichier et
// index.ts pour le vérifier). Les gestes se font dans l'écran Banque : l'Assistant dit quel mouvement et quel geste.
//
// Règles tenues ici, en plus de la base (les lignes arrivent lues avec la session de la personne, sous les règles RLS) :
//   - le droit « banque.voir » sur l'entreprise du compte est relu à CHAQUE appel (ctx.banque.droits), pas seulement à l'ouverture de
//     l'onglet : un compte dont l'entreprise ne le donne plus n'est ni listé ni lu ; sans le droit nulle part, refus clair ;
//   - les lignes de salaire : lues par les fonctions de l'écran (banque_mouvements_import, banque_rapprochements_import, migration 213), qui
//     rendent le montant sans le détail pour qui n'a pas « salaires.voir » dans l'entreprise du compte. Ici, une ligne marquée masquée (ou qui
//     porte une part de salaire sans le droit) ne rend que sa date, son montant, son sens et son statut, avec « Détail réservé à qui voit les
//     salaires ». Jamais de repli sur une lecture directe des tables : une fonction en panne rend une panne, jamais une ligne non masquée ;
//   - numéros de compte, de carte, d'IBAN et de chèque : jamais en entier (masquerNumeros, même règle que l'écran et que le prompt de la
//     fonction « banque ») : on ne garde que la fin, « …5018 ». Valable pour tout texte libre (description, nom, note, libellé, raison) ;
//   - une ligne se désigne par sa référence « M-… » (huit premiers caractères) ; le seul lien rendu est celui de l'écran Banque de son compte
//     et de son mois (« #/banque?… », liste blanche à l'écran, agent-liens.mjs), jamais une adresse externe ; le geste se décrit aussi en mots ;
//   - les mouvements d'une autre organisation ne sont jamais lisibles (comptes filtrés sur ctx.banque.organisation, lignes revérifiées) ;
//   - bornes : 25 lignes, 12 parts, 8 fiches, 20 nets par appel, 14 000 caractères par résultat ; au-delà, « tronque » le dit ;
//   - les montants de net et de commission des fiches portent des clés « net_… » et « commission_… » : collecterInternes (outils.js) les
//     range parmi les montants internes, jamais admis dans une réponse au client.
//
// Ce fichier existe en deux exemplaires identiques : supabase/functions/agent/banque-lecture.js (fonction « agent ») et
// src/gestion/js/agent-banque-lecture.mjs (démonstration). Un test vérifie qu'ils sont identiques. Aucun import : il tourne tel quel dans
// Deno et dans le navigateur.

export const NOMS_OUTILS_BANQUE = ["banque_mouvements", "banque_mouvement", "banque_fiches_possibles", "banque_nets_sortis", "banque_preparer_classement"];
// Les outils comptables (compta-lecture.js, 03.12.2026). Ceux-là et ceux de la Banque parlent d'argent : leur résultat brut n'est jamais
// gardé en base, et la discussion n'est ensuite lisible que par qui tient les mêmes droits.
export const NOMS_OUTILS_COMPTA = ["compta_dus", "compta_mois", "compta_a_boucler", "compta_fiduciaire", "compta_detail"];
// Les cartes d'argent (agent-argent.mjs, 04.12.2026) : elles lisent comme les outils comptables et proposent, sans rien écrire.
export const NOMS_OUTILS_ECRITURE = ["compta_noter", "compta_repondre"];
export const NOMS_OUTILS_ARGENT = [...NOMS_OUTILS_BANQUE, ...NOMS_OUTILS_COMPTA, ...NOMS_OUTILS_ECRITURE];
export const DROIT_BANQUE = "banque.voir";
export const DROIT_SALAIRES = "salaires.voir";
export const DROIT_NETS = "partenaires.nets";
export const DROIT_PARTENAIRES = "partenaires.lire";
// Voir les nets et les commissions : comme l'agent (outils.js, voitNets), « partenaires.lire » ET « partenaires.nets ».
const voitNets = (droits, entiteId) => droitsDe(droits, entiteId).includes(DROIT_NETS) && droitsDe(droits, entiteId).includes(DROIT_PARTENAIRES);
export const MOUVEMENTS_MAX = 25;
export const PARTS_MAX = 12;
export const FICHES_MAX = 8;
export const NETS_MAX = 20;
export const IMPORTS_MAX = 6;
export const SORTIS_MAX = 300;
export const QUESTIONS_MAX = 5;
export const REPONSE_MAX = 14000;
export const TEXTE_MAX = 160;
// ---- La réservation d'une discussion, PAR OUTIL et AVANT la lecture (relecture droits du 03.12.2026, RD-01, 02 et 04) ------------------------
// Chaque outil d'argent déclare d'avance tous les droits dont dépend ce qu'il PEUT rendre. La réservation ne se déduit jamais du contenu d'un
// résultat : on note, pour chaque entreprise, ceux de la liste que la personne tient, et sa portée. Sans confirmation de la base, rien n'est lu.
// Un outil d'argent sans déclaration fait lever une erreur (et un essai échoue).
const FICHES = ["dossiers.lire", "clients.lire", "partenaires.lire", "partenaires.nets", "finances.voir"];
const BANQUE = [...FICHES, "banque.voir", "salaires.voir"];
const FIDUCIAIRE = ["fiduciaire.preparer", "fiduciaire.gerer"];
export const DROITS_PAR_OUTIL = Object.freeze({
  compta_dus: BANQUE,
  compta_mois: [...BANQUE, ...FIDUCIAIRE, "analytics.voir"],
  compta_a_boucler: [...BANQUE, ...FIDUCIAIRE],
  compta_fiduciaire: [...FICHES, ...FIDUCIAIRE],
  compta_detail: [...FICHES, ...FIDUCIAIRE, "journal.voir"],
  compta_noter: BANQUE,
  compta_repondre: [...BANQUE, ...FIDUCIAIRE],
  banque_mouvements: BANQUE,
  banque_mouvement: [...BANQUE, ...FIDUCIAIRE],
  banque_fiches_possibles: BANQUE,
  banque_nets_sortis: BANQUE,
  banque_preparer_classement: [...BANQUE, "banque.rapprocher"],
});
// `entreprises` : [{ id, permissions, voit_tout }] lus strictement (une panne lève avant d'arriver ici). Rend les éléments à tenir pour relire :
// « <entreprise>:<droit> », puis « :voit_tout » ou « :portee » (la propriétaire de la discussion, ou qui voit toute l'entreprise).
export function droitsAReserver(nom, entreprises) {
  const declares = Object.prototype.hasOwnProperty.call(DROITS_PAR_OUTIL, nom) ? DROITS_PAR_OUTIL[nom] : null;
  if (!declares) throw new Error(`outil d'argent sans déclaration de droits : ${nom}`);
  const out = [];
  for (const e of entreprises || []) {
    const tenus = declares.filter((c) => (e.permissions || []).includes(c));
    if (tenus.length) out.push(...tenus.map((c) => `${e.id}:${c}`), `${e.id}:${e.voit_tout === true ? "voit_tout" : "portee"}`);
  }
  return out.sort();
}

// Au-delà, la source ne rend pas tout (banque-source.js) : la coupure se dit. Combinaisons : bornées pour rester lisibles et rapides.
const FICHES_LUES_MAX = 300;
const COMBI_FICHES = 20;
const COMBI_TAILLE = 5;
const COMBI_MAX = 3;

export const DETAIL_RESERVE = "Détail réservé à qui voit les salaires";
// Le résultat d'une lecture de la Banque retiré de l'historique au message suivant (retirerLecturesBanque).
export const RESULTAT_RETIRE = JSON.stringify({ retire: true, raison: "relire avec l'outil" });

const S = (description) => ({ type: "string", description });
const B = (description) => ({ type: "boolean", description });
const obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const GESTES = " L'Assistant ne modifie rien dans la Banque : les gestes (valider, refuser, expliquer, ignorer, rouvrir) se font dans l'écran Banque, dont tu dis le compte, la date, le montant et le geste (champ « ecran »). Une ligne se désigne par sa référence « M-… » ; le champ « lien » ouvre l'écran Banque, recopie-le tel quel. Numéros de compte, de carte et d'IBAN masqués : jamais en entier.";
const CHAMPS_RECHERCHE = {
  compte: S("Le compte : mot de son libellé ou de sa banque, ou les derniers chiffres de son numéro (« 5018 »). \"\" pour tous les comptes que la personne voit."),
  mois: S("Le mois du relevé, AAAA-MM, ou \"\" pour le dernier relevé importé de chaque compte."),
  du: S("AAAA-MM-JJ, premier jour des lignes voulues, ou \"\"."),
  au: S("AAAA-MM-JJ, dernier jour des lignes voulues, ou \"\"."),
  montant: S("Montant exact de la ligne, sans signe (« 200 », « 1400.50 »), ou \"\"."),
  sens: { type: "string", enum: ["", "entree", "sortie"], description: "« entree » pour un virement reçu, « sortie » pour un paiement fait, \"\" pour les deux." },
  texte: S("Mots à retrouver dans la description, le nom de la contrepartie ou la note, ou \"\"."),
};
export const OUTILS_BANQUE = [
  {
    name: "banque_mouvements",
    description:
      "Liste les lignes d'un relevé de la Banque (lecture seule) : référence « M-… », compte, date, montant, sens, statut (a_expliquer, propose, rapproche, ignore), contrepartie, ce qui explique déjà la ligne et ce qui reste. Filtres : compte, mois (ou du et au), montant exact, sens, statut, mots. Rend 25 lignes au plus ; « total » dit combien correspondent. Pour comprendre une ligne, appelle ensuite banque_mouvement." + GESTES,
    input_schema: obj({
      ...CHAMPS_RECHERCHE,
      statut: { type: "string", enum: ["", "a_expliquer", "propose", "rapproche", "ignore", "non_rapproche"], description: "« non_rapproche » : à expliquer ou proposé. \"\" pour tous." },
    }),
  },
  {
    name: "banque_mouvement",
    description:
      "Explique un mouvement de la Banque (lecture seule) : la ligne, ses parts validées, ses propositions en attente (sorte, montant, origine, confiance, RAISON de l'IA de la Banque), la fiche visée (dossier, client, partenaire, ce qui est déjà rapproché, ce qui reste) et le « blocage_probable » (ce que la base refuserait d'après sa règle : fiche déjà pleine, montant trop grand, autre devise, mauvais sens ; c'est un calcul sur les fiches commission et net, pas un refus enregistré, et il ignore les autres propositions encore en attente sur la même fiche). Donne soit la référence « M-… » rendue par banque_mouvements, soit de quoi retrouver la ligne (montant, date, compte, sens, mots) : s'il y en a plusieurs, tu reçois les candidates. Une ligne de salaire n'a que son montant." + GESTES,
    input_schema: obj({ mouvement: S("Référence « M-… » d'une ligne, ou \"\" pour la chercher avec les champs suivants."), ...CHAMPS_RECHERCHE }),
  },
  {
    name: "banque_fiches_possibles",
    description:
      "Cherche les commissions (virement reçu d'un partenaire), les paiements des clients (dépôt reçu) et les nets (virement payé à un partenaire) qu'un montant pourrait régler, autour d'une date (lecture seule) : dossier, client, partenaire, service, montant attendu, déjà rapproché en banque, reste, fiche « pleine » (reste nul), devise. Donne la référence « M-… » d'une ligne (montant, date et sens en viennent), ou un montant et une date. Rend 8 fiches au plus de chaque sorte, les plus proches d'abord. Les commissions et les nets demandent le droit « partenaires.nets », les paiements « finances.voir »." + GESTES,
    input_schema: obj({
      mouvement: S("Référence « M-… » d'une ligne de la Banque, ou \"\"."),
      sorte: { type: "string", enum: ["", "commission", "paiement", "net"], description: "« commission » ou « paiement » d'un client (entrée d'argent) ou « net » (sortie) ; \"\" pour la déduire du sens de la ligne (une entrée cherche commissions et paiements)." },
      montant: S("Montant cherché (« 200 »), ou \"\" avec une ligne."),
      date: S("AAAA-MM-JJ autour de laquelle chercher, ou \"\"."),
      recherche: S("Mots du partenaire, du dossier (« 2026-0142 »), du client ou du service, ou \"\"."),
    }),
  },
  {
    name: "banque_nets_sortis",
    description:
      "Les nets payés à un partenaire qui figurent sur un relevé de la Banque (rapprochés), comparés à ce que le dossier note payé (lecture seule) : « net_sorti_banque », « net_paye » noté, écart, dernier virement. Par défaut seulement les écarts (virement rapproché mais net pas noté payé, ou noté payé en partie). Sert à « pourquoi ce net est-il noté non payé alors que le virement est sur le relevé ». Rend 20 nets au plus. Sans les droits « banque.voir » et « partenaires.nets » dans l'entreprise, rien." + GESTES,
    input_schema: obj({ tout: B("Vrai pour lister aussi les nets déjà notés payés pour tout leur montant."), recherche: S("Mots du partenaire, du dossier ou du service, ou \"\".") }),
  },
  {
    name: "banque_preparer_classement",
    description:
      "Prépare le classement d'un mouvement que la personne vient de t'expliquer, ou que tu connais avec certitude : rend le lien qui ouvre l'écran Banque sur cette ligne, la nature et la recherche déjà posées. N'écrit rien : elle vérifie et enregistre elle-même. En cas de doute sur la nature, demande-lui d'abord.",
    input_schema: obj({
      mouvement: S("Référence « M-… » de la ligne."),
      nature: { type: "string", enum: ["paiement", "commission", "rembourse_recu", "apport", "pret_recu", "net", "depense", "fiduciaire", "salaire", "rembourse_client", "retrait", "pret_rembourse", "transfert", "erreur", "autre"], description: "paiement : un client a payé. commission : un partenaire nous verse. rembourse_recu : un partenaire rend de l'argent à reverser au client. net : nous payons un partenaire. fiduciaire : facture du comptable. apport, retrait, pret_recu, pret_rembourse : l'associée." },
      recherche: S("Nom du partenaire ou du client, ou référence du dossier, pour trouver la fiche ; \"\" si la nature n'a pas de fiche."),
      categorie: S("Pour une dépense, la clé de sa catégorie : frais_bancaires, honoraires_fiduciaire, salaires, loyer, carburant_transport, telephone_internet, publicite, fournitures, impots_taxes, divers. \"\" si aucune ne convient : la personne choisira. \"\" pour toute autre nature."),
    }),
  },
];

// ---- Droits -------------------------------------------------------------------------------------------------------------------------
// La fonction pose ctx.banque quand la Banque est allumée pour l'organisation et que la personne a « banque.voir » dans l'entreprise active
// (banque_peut, vérifié avec sa session). Les outils sont proposés et exécutés seulement alors. Chaque appel relit les droits de chaque
// entreprise de l'organisation (ctx.banque.droits) : un droit retiré entre deux appels coupe l'accès au suivant.
export const peutLireBanque = (ctx) =>
  !!(ctx && ctx.banque && ctx.banque.permis === true && typeof ctx.banque.organisation === "string" && ctx.banque.organisation && ["droits", "comptes", "imports", "mouvements", "rapprochements", "questions", "trouver", "fiches", "netsSortis"].every((f) => typeof ctx.banque[f] === "function"));

// ---- Petits outils ------------------------------------------------------------------------------------------------------------------
export const sansAccents = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
const court = (t, n) => {
  const x = String(t || "").replace(/\s+/g, " ").trim();
  return x.length > n ? `${x.slice(0, n - 1)}…` : x;
};
const c2 = (x) => Math.round(Number(x) * 100);
const nombre = (x) => (x === null || x === undefined || x === "" || Number.isNaN(Number(x)) ? null : Number(x));
const arrondi = (x) => Math.round(Number(x) * 100) / 100;
export const refMouvement = (id) => `M-${String(id || "").replace(/-/g, "").slice(0, 8).toLowerCase()}`;
export const prefixeMouvement = (ref) => {
  const m = /^M-([0-9a-f]{8})$/i.exec(String(ref || "").trim());
  return m ? m[1].toLowerCase() : null;
};
const commence = (id, p) => String(id || "").replace(/-/g, "").toLowerCase().startsWith(p);
const dateValide = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
// « 20.11.2026 » ou « 2026-11-20 » ; \"\" si vide ; null si illisible.
export function dateTapee(valeur) {
  const v = String(valeur || "").trim();
  if (!v) return "";
  if (dateValide(v)) return v;
  const m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(v);
  if (!m) return null;
  const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return dateValide(iso) ? iso : null;
}
export const moisValide = (s) => typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const jourJJMM = (iso) => (dateValide(String(iso || "").slice(0, 10)) ? `${String(iso).slice(8, 10)}.${String(iso).slice(5, 7)}.${String(iso).slice(0, 4)}` : "");
// Un montant tapé : « 200 », « 1400.50 », « 1,400 », « 1 400 », « 1.400,50 ». \"\" : nul sans erreur ; illisible : null.
export function montantTape(valeur) {
  const v = String(valeur || "").replace(/[\s  ]/g, "").replace(/(?:[a-z]{3}|฿|€|\$)$/i, "");
  if (!v) return { vide: true, valeur: null };
  let t = v;
  const virgule = t.lastIndexOf(",");
  const point = t.lastIndexOf(".");
  if (virgule >= 0 && point >= 0) t = virgule > point ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (virgule >= 0) t = /^\d{1,3}(?:,\d{3})+$/.test(t) ? t.replace(/,/g, "") : t.replace(",", ".");
  else if (point >= 0 && /^\d{1,3}(?:\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t);
  return /^\d+(?:\.\d{1,2})?$/.test(t) && Number.isFinite(n) && n > 0 ? { vide: false, valeur: n } : { vide: false, valeur: null };
}

// ---- Numéros masqués ----------------------------------------------------------------------------------------------------------------
// Au moins aussi stricte que l'écran (src/gestion/js/banque-fiches.mjs, masquerNumeros) et que le prompt de la fonction « banque »
// (supabase/functions/banque/rapprocher.js) : suites de 7 chiffres ou plus, numéros à tirets de 6 chiffres ou plus, carte en quatre groupes
// de quatre, IBAN (majuscules ou minuscules) ; restent les 4 derniers chiffres d'un long numéro, les 2 derniers d'un court. Une date et un
// montant à groupes de trois chiffres restent, comme une référence de dossier « 2026-0142 ». En plus de l'écran (relecture indépendante) :
// chiffres pleine chasse, thaïs ou arabes ramenés à 0-9, caractères invisibles retirés, numéros coupés par des espaces, points ou barres
// (« 123 456 7890 », « 4111.1111.1111.1111 », « 1234/5678/9012 ») masqués dès 9 chiffres. Un test compare avec l'écran sur un même corpus
// (l'Assistant ne rend jamais plus de chiffres que l'écran) et couvre ces cas.
const chiffresDe = (x) => String(x).replace(/\D/g, "");
const finMasquee = (x) => {
  const c = chiffresDe(x);
  return `…${c.slice(c.length >= 10 ? -4 : -2)}`;
};
// Un chiffre d'un autre alphabet devient son chiffre 0-9 (le premier de sa série de dix vaut 0).
const enChiffresAscii = (t) =>
  t.replace(/\p{Nd}/gu, (c) => {
    if (c >= "0" && c <= "9") return c;
    let cp = c.codePointAt(0);
    let debut = cp;
    while (/\p{Nd}/u.test(String.fromCodePoint(debut - 1))) debut -= 1;
    return String((cp - debut) % 10);
  });
const DATE_SEULE = /^\d{1,4}[./-]\d{1,2}[./-]\d{1,4}$/;
const MONTANT_A_GROUPES = /^\d{1,3}(?:[ ,.]\d{3})+(?:[.,]\d{1,2})?$/;
export const masquerNumeros = (texte) =>
  enChiffresAscii(String(texte ?? "").normalize("NFKC").replace(/[\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\uFEFF]/g, ""))
    .replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/gi, finMasquee)
    .replace(/\b\d{4}(?: \d{4}){3}\b/g, finMasquee)
    .replace(/\d+(?:-\d+)*/g, (x) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(x) || /^\d{2}-\d{2}-\d{4}$/.test(x) || /^20\d{2}-\d{4}$/.test(x)) return x;
      const c = chiffresDe(x);
      return (x.includes("-") ? c.length >= 6 : c.length >= 7) ? finMasquee(x) : x;
    })
    // Un numéro coupé par des espaces, des points ou des barres : ce qui reste de chiffres collés par ces séparateurs (les fins déjà
    // masquées « …5018 » ne comptent pas).
    .replace(/(?<![\d…])\d+(?:[ ./]\d+)+(?!\d)/g, (x) => (chiffresDe(x).length >= 9 && !DATE_SEULE.test(x) && !MONTANT_A_GROUPES.test(x) ? finMasquee(x) : x));
// Un texte libre qui part chez Claude : numéros masqués, crochets et chevrons remplacés (le texte reste une donnée, jamais une consigne),
// une ligne, coupé. Les numéros longs sont masqués AVANT toute coupe.
export const propre = (t, n = TEXTE_MAX) => court(masquerNumeros(String(t ?? "").replace(/\u0000/g, "")).replace(/[\[\]<>]/g, (c) => ({ "[": "(", "]": ")", "<": "‹", ">": "›" })[c]), n);
// Un numéro de compte ou de chèque : seulement sa fin.
const finNumero = (x) => (chiffresDe(x) ? finMasquee(x) : "");
const etiquetteCompte = (c) => {
  const nom = propre(c.libelle || c.banque || "Compte", 40);
  return `${nom} ${finNumero(c.numero)}`.trim();
};

// ---- Vocabulaire --------------------------------------------------------------------------------------------------------------------
const ENTREES = ["paiement", "commission", "apport", "rembourse_recu", "pret_recu"];
const SORTIES = ["net", "depense", "salaire", "rembourse_client", "retrait", "pret_rembourse"];
export const SORTES = {
  paiement: "paiement d'un client",
  net: "net payé à un partenaire",
  commission: "commission reçue d'un partenaire",
  depense: "dépense",
  salaire: "salaire",
  transfert: "transfert entre comptes",
  apport: "apport de l'associée",
  autre: "autre",
  rembourse_recu: "remboursement reçu d'un partenaire",
  rembourse_client: "remboursement fait à un client",
  retrait: "retrait de l'associée",
  pret_recu: "prêt reçu de l'associée",
  pret_rembourse: "remboursement de prêt à l'associée",
  erreur: "virement reçu ou renvoyé par erreur",
};
const STATUTS = { a_expliquer: "à expliquer", propose: "proposé", rapproche: "rapproché", ignore: "ignoré" };
// Les refus de la base (banque_valider_ligne, migration 217), en mots de l'écran.
const REFUS = {
  sens: "Cette sorte de rapprochement ne va pas dans le sens du mouvement",
  trop_grand: "Ce montant dépasse celui de la fiche",
  pleine: "Cette fiche est déjà rapprochée pour tout son montant",
  devise: "Cette fiche est dans une autre devise que le compte",
};

// Jusqu'où une fiche se rapproche, comme banque_valider_ligne (migration 217) : un net réglé en partie ou au-dessus du prévu va jusqu'au
// plus grand des deux ; une commission soldée (commission_recue_le), jusqu'au reçu, sinon jusqu'au plus grand de la reçue et de la prévue.
// Nul si rien n'est noté (aucun plafond).
export function plafondFiche(cible, n) {
  if (!n) return null;
  const plus = (a, b) => (a === null ? b : b === null ? a : Math.max(a, b));
  if (cible === "net") return plus(nombre(n.net_paye), nombre(n.net_prevu));
  const recu = nombre(n.commission_recue);
  return n.commission_recue_le && recu !== null ? recu : plus(recu, nombre(n.commission_prevue));
}

// ---- Les fiches ---------------------------------------------------------------------------------------------------------------------
// `lot` : ce que ctx.banque.fiches a rendu { nets, reservations, dossiers, clients, partenaires, valides, devises }.
function indexLot(lot = {}) {
  const par = (l, k = "id") => new Map((l || []).map((x) => [x[k], x]));
  const valides = new Map();
  for (const r of lot.valides || []) {
    const cle = `${r.cible}:${r.cible_id}`;
    valides.set(cle, [...(valides.get(cle) || []), r]);
  }
  return { nets: par(lot.nets), reservations: par(lot.reservations), dossiers: par(lot.dossiers), clients: par(lot.clients), partenaires: par(lot.partenaires), valides, devises: lot.devises || {} };
}
const dejaSur = (ix, cible, id, sauf = null) => (ix.valides.get(`${cible}:${id}`) || []).filter((r) => r.id !== sauf).reduce((s, r) => s + c2(r.montant), 0) / 100;
const droitsDe = (d, entiteId) => (d && Array.isArray(d[entiteId]) ? d[entiteId] : []);

// La fiche (commission ou net) d'une ligne de service, telle qu'elle part chez Claude. null si la personne n'a pas « partenaires.nets » dans
// l'entreprise de la fiche. Les clés « net_… » et « commission_… » sont internes (collecterInternes).
function ficheDe(cible, n, ix, droits, { sauf = null, devise = "" } = {}) {
  if (!n || !voitNets(droits, n.entite_id)) return null;
  const r = ix.reservations.get(n.reservation_id) || {};
  const d = ix.dossiers.get(r.dossier_id) || {};
  const c = ix.clients.get(d.client_id);
  const p = ix.partenaires.get(r.partenaire_id);
  const plafond = plafondFiche(cible, n);
  const deja = dejaSur(ix, cible, n.id, sauf);
  const reste = plafond === null ? null : Math.max(0, c2(plafond) - c2(deja)) / 100;
  const dev = String((ix.devises && ix.devises[n.entite_id]) || "").toUpperCase();
  const montants = cible === "net" ? { net_prevu: nombre(n.net_prevu), net_paye: nombre(n.net_paye), net_deja_en_banque: arrondi(deja), net_reste: reste } : { commission_prevue: nombre(n.commission_prevue), commission_recue: nombre(n.commission_recue), commission_recue_le: n.commission_recue_le || null, commission_deja_en_banque: arrondi(deja), commission_reste: reste };
  return {
    dossier: d.ref || "",
    client: c ? propre([c.prenom, c.nom].filter(Boolean).join(" "), 60) : "",
    ...(p ? { partenaire: propre(p.nom, 60) } : {}),
    service: propre(r.libelle, 80),
    date_service: r.date_service || null,
    ...(r.statut === "annule" || d.annule ? { annule: true } : {}),
    ...(dev ? { devise: dev } : {}),
    ...(devise && dev && dev !== String(devise).toUpperCase() ? { autre_devise_que_le_compte: true } : {}),
    ...montants,
    ...(plafond !== null && reste === 0 ? { pleine: true } : {}),
  };
}

// Ce que la base refuserait probablement pour une proposition (mêmes règles que banque_valider_ligne, migration 217), ou "". Un calcul sur
// l'état des fiches à cet instant, jamais un refus enregistré : la base reste juge au clic.
function blocageProbable(part, mouvement, fiche, plafond, deja) {
  if ((ENTREES.includes(part.cible) && mouvement.montant < 0) || (SORTIES.includes(part.cible) && mouvement.montant > 0)) return REFUS.sens;
  if (fiche && fiche.autre_devise_que_le_compte) return REFUS.devise;
  if (plafond === null || plafond === undefined) return "";
  const m = c2(part.montant);
  if (deja === 0 && m > Math.abs(c2(plafond))) return REFUS.trop_grand;
  if (c2(deja) + m > Math.abs(c2(plafond))) return REFUS.pleine;
  return "";
}

// ---- Une ligne ----------------------------------------------------------------------------------------------------------------------
const sensDe = (m) => (Number(m.montant) >= 0 ? "entree" : "sortie");
const voitSalaires = (droits, entiteId) => droitsDe(droits, entiteId).includes(DROIT_SALAIRES);
// Une ligne de salaire sans le droit : date, montant, sens, statut. Jamais la description, la contrepartie, la note ni les parts.
function ligneMasquee(m, compte) {
  return { ref: refMouvement(m.id), compte: etiquetteCompte(compte), date: m.date, montant: arrondi(m.montant), devise: compte.devise || "", sens: sensDe(m), statut: m.statut, detail: DETAIL_RESERVE, lien: lienBanque(compte, m.date) };
}
function ligneDe(m, compte, parts = []) {
  const validees = parts.filter((p) => p.statut === "valide");
  const proposees = parts.filter((p) => p.statut === "propose");
  const explique = validees.reduce((s, p) => s + c2(p.montant), 0) / 100;
  const cp = m.contrepartie && typeof m.contrepartie === "object" ? m.contrepartie : {};
  return {
    ref: refMouvement(m.id),
    compte: etiquetteCompte(compte),
    date: m.date,
    ...(m.heure ? { heure: m.heure } : {}),
    montant: arrondi(m.montant),
    devise: compte.devise || "",
    sens: sensDe(m),
    statut: m.statut,
    ...(cp.nom ? { qui: propre(cp.nom, 80) } : {}),
    ...(cp.compte ? { compte_contrepartie: finNumero(cp.compte) } : {}),
    description: propre(m.description),
    ...(m.note ? { note: propre(m.note) } : {}),
    explique: arrondi(explique),
    ...(m.statut === "ignore" ? {} : { reste_a_expliquer: arrondi(Math.max(0, c2(Math.abs(Number(m.montant))) - c2(explique)) / 100) }),
    ...(proposees.length ? { propositions_en_attente: proposees.length } : {}),
    lien: lienBanque(compte, m.date),
  };
}
// Le seul lien d'un résultat : l'écran Banque du compte et du mois de la ligne, dans l'entreprise du compte.
export const lienBanque = (compte, periode, onglet = "mouvements") => `#/banque?compte=${compte.id}&mois=${String(periode).slice(0, 7)}&vue=${onglet}&entite=${compte.entite_id}`;
const ecranDe = (m, compte) => `Écran Banque, compte ${etiquetteCompte(compte)}, mois ${String(m.date).slice(0, 7)}, ligne du ${jourJJMM(m.date)} de ${arrondi(Math.abs(m.montant))} ${compte.devise || ""}`.replace(/\s+$/, "");

// ---- Lecture des comptes et des lignes -----------------------------------------------------------------------------------------------
// Les comptes de l'organisation que la personne voit (« banque.voir » relu dans CHAQUE entreprise, à chaque appel) : ni une autre
// organisation, ni un compte dont l'entreprise ne donne plus le droit.
async function comptesPermis(ctx) {
  const b = ctx.banque;
  const droits = (await b.droits()) || {};
  const lus = (await b.comptes()) || [];
  const comptes = lus.filter((c) => c && c.organisation_id === b.organisation && droitsDe(droits, c.entite_id).includes(DROIT_BANQUE));
  return { droits, comptes };
}
function choisirComptes(comptes, saisie) {
  const q = sansAccents(saisie).trim();
  if (!q) return comptes;
  const chiffres = q.replace(/\D/g, "");
  const mots = q.split(/\s+/).filter(Boolean);
  return comptes.filter((c) => {
    const texte = sansAccents(`${c.libelle} ${c.banque}`);
    return (chiffres.length >= 2 && String(c.numero).replace(/\D/g, "").endsWith(chiffres)) || (mots.length > 0 && mots.every((m) => texte.includes(m)));
  });
}
// La période demandée dépasse ce qui se lit d'un coup : le résultat doit le dire.
const periodesTronquees = (du, au) => {
  const rang = (x) => Number(x.slice(0, 4)) * 12 + Number(x.slice(5, 7));
  return rang(au) - rang(du) + 1 > IMPORTS_MAX;
};
const periodesEntre = (du, au) => {
  const out = [];
  let [a, m] = du.slice(0, 7).split("-").map(Number);
  const fin = au.slice(0, 7);
  while (`${a}-${String(m).padStart(2, "0")}` <= fin && out.length < IMPORTS_MAX) {
    out.push(`${a}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) ((m = 1), (a += 1));
  }
  return out;
};

// Les lignes d'un relevé importé, avec leurs parts : lues par les fonctions de l'écran (migration 213), qui masquent les salaires. Une ligne
// d'un autre compte ou d'une autre organisation que celle demandée n'est jamais rendue.
async function lignesDeImport(ctx, imp, compte) {
  const b = ctx.banque;
  const [lus, parts] = await Promise.all([b.mouvements(imp.id), b.rapprochements(imp.id)]);
  const out = [];
  for (const m of lus || []) {
    if (!m || m.compte_id !== compte.id || (m.organisation_id && m.organisation_id !== b.organisation)) continue;
    out.push({ m, compte, parts: (parts || []).filter((p) => p.mouvement_id === m.id) });
  }
  return out;
}
// Les relevés gardés des comptes voulus : ceux des périodes demandées, ou le dernier de chaque compte.
async function importsVoulus(ctx, voulus, periodes) {
  const imports = ((await ctx.banque.imports(voulus.map((c) => c.id))) || []).filter((i) => i && i.statut === "garde");
  const retenus = [];
  for (const c of voulus) {
    const siens = imports.filter((i) => i.compte_id === c.id).sort((x, y) => String(y.periode).localeCompare(String(x.periode)));
    retenus.push(...(periodes ? siens.filter((i) => periodes.includes(i.periode)) : siens.slice(0, 1)).map((imp) => ({ imp, compte: c })));
  }
  return retenus;
}
// Les lignes qui correspondent à la recherche, avec leurs parts. { lignes: [{ m, compte, parts }], tronque }.
async function chercherLignes(ctx, f, deja = null) {
  const { droits, comptes } = deja || (await comptesPermis(ctx));
  if (!comptes.length) return { droits, comptes, lignes: [], aucunCompte: true };
  const voulus = choisirComptes(comptes, f.compte);
  if (!voulus.length) return { droits, comptes, lignes: [], compteInconnu: true };
  const periodes = f.mois ? [f.mois] : f.du || f.au ? periodesEntre(f.du || f.au, f.au || f.du) : null;
  const retenus = await importsVoulus(ctx, voulus, periodes);
  const lignes = [];
  for (const { imp, compte } of retenus.slice(0, IMPORTS_MAX)) lignes.push(...(await lignesDeImport(ctx, imp, compte)));
  // Ce qui a été lu et ce qui manque : « aucune ligne » ne veut rien dire d'un mois pas importé.
  const lus = retenus.slice(0, IMPORTS_MAX);
  const releves_lus = lus.map(({ imp, compte }) => ({ compte: etiquetteCompte(compte), mois: imp.periode }));
  const releves_non_importes = periodes ? voulus.flatMap((c) => periodes.filter((m) => !retenus.some((x) => x.compte.id === c.id && x.imp.periode === m)).map((mois) => ({ compte: etiquetteCompte(c), mois }))) : voulus.filter((c) => !retenus.some((x) => x.compte.id === c.id)).map((c) => ({ compte: etiquetteCompte(c), mois: "aucun" }));
  const periodeCoupee = !!(f.du || f.au) && periodesTronquees(f.du || f.au, f.au || f.du);
  return { droits, comptes, lignes, releves_lus, releves_non_importes, tronque: retenus.length > IMPORTS_MAX || periodeCoupee, sans_mois: !periodes, partiel: lus.some(({ imp }) => (imp.controles || []).some((c) => c.code === "mois_complet" && c.etat !== "ok")), masquees: !!f.texte && lignes.some((l) => estMasquee(l.m, l.parts, l.compte, droits)) };
}
function correspond({ m, compte, parts }, f, droits) {
  const masque = estMasquee(m, parts, compte, droits);
  if (f.du && m.date < f.du) return false;
  if (f.au && m.date > f.au) return false;
  if (f.sens && sensDe(m) !== f.sens) return false;
  if (f.statut === "non_rapproche" ? !["a_expliquer", "propose"].includes(m.statut) : f.statut && m.statut !== f.statut) return false;
  if (f.montant !== null && Math.abs(c2(Math.abs(m.montant)) - c2(f.montant)) > 0) return false;
  if (f.texte && !masque) {
    const cp = m.contrepartie && typeof m.contrepartie === "object" ? m.contrepartie : {};
    const meule = sansAccents([m.description, cp.nom, cp.compte, m.note, ...parts.map((p) => p.libelle)].join(" "));
    if (!sansAccents(f.texte).split(/\s+/).filter(Boolean).every((mot) => meule.includes(mot))) return false;
  } else if (f.texte && masque) return false;
  return true;
}
// Une ligne est masquée quand la fonction de l'écran la marque ainsi, ou quand elle porte une part de salaire sans « salaires.voir » dans
// l'entreprise du compte (seconde barrière : la base décide, le code ne rend jamais plus).
const estMasquee = (m, parts, compte, droits) => m.masque === true || (!voitSalaires(droits, compte.entite_id) && parts.some((p) => p.cible === "salaire" || p.categorie === "salaires"));

// ---- Les bornes d'un résultat ---------------------------------------------------------------------------------------------------------
// Réduit la liste `cle` jusqu'à ce que le résultat tienne dans REPONSE_MAX caractères.
function borner(resultat, cle) {
  let tronque = false;
  while (JSON.stringify(resultat).length > REPONSE_MAX && Array.isArray(resultat[cle]) && resultat[cle].length > 1) {
    resultat[cle] = resultat[cle].slice(0, Math.max(1, Math.floor(resultat[cle].length * 0.8)));
    tronque = true;
  }
  if (tronque) resultat.tronque = true;
  return resultat;
}

// ---- Les filtres d'une recherche ------------------------------------------------------------------------------------------------------
function filtresDe(e) {
  const montant = montantTape(e.montant);
  const du = dateTapee(e.du);
  const au = dateTapee(e.au);
  if (du === null || au === null) return { erreur: "date_invalide", conseil: "Les dates s'écrivent AAAA-MM-JJ (« 2026-11-20 »)." };
  if (e.mois && !moisValide(e.mois)) return { erreur: "mois_invalide", conseil: "Le mois s'écrit AAAA-MM (« 2026-11 »)." };
  if (montant.valeur === null && !montant.vide) return { erreur: "montant_invalide", conseil: "Le montant s'écrit en chiffres, sans signe (« 200 », « 1400.50 »)." };
  if (e.mois && (du || au)) return { erreur: "mois_ou_dates", conseil: "Donne un mois, ou un début et une fin, pas les deux." };
  return { compte: String(e.compte || ""), mois: e.mois || "", du, au, montant: montant.valeur, sens: e.sens || "", texte: String(e.texte || "").slice(0, 100), statut: e.statut || "" };
}
const REFUS_DROIT = { erreur: "droit_banque_manquant", conseil: "Son accès ne montre pas la Banque (droit « banque.voir ») : dis-le simplement, sans rien deviner." };
const SANS_COMPTE = { erreur: "aucun_compte", conseil: "Aucun compte bancaire n'est ouvert pour son accès. Dis-le simplement." };
const rendreErreurs = (r) => (r.aucunCompte ? SANS_COMPTE : r.compteInconnu ? { erreur: "compte_inconnu", conseil: "Aucun compte ne correspond à ce mot ou à ces chiffres.", comptes: r.comptes.map((c) => ({ compte: etiquetteCompte(c), devise: c.devise || "" })) } : null);

// ---- banque_mouvements ----------------------------------------------------------------------------------------------------------------
async function mouvements(e, ctx) {
  const f = filtresDe(e);
  if (f.erreur) return f;
  const lus = await chercherLignes(ctx, f);
  const err = rendreErreurs(lus);
  if (err) return err;
  const trouvees = lus.lignes.filter((l) => correspond(l, f, lus.droits)).sort((a, b) => (a.m.date === b.m.date ? (a.m.rang || 0) - (b.m.rang || 0) : a.m.date < b.m.date ? -1 : 1));
  const rendues = trouvees.slice(0, MOUVEMENTS_MAX).map((l) => (estMasquee(l.m, l.parts, l.compte, lus.droits) ? ligneMasquee(l.m, l.compte) : ligneDe(l.m, l.compte, l.parts)));
  const sommes = new Map();
  for (const l of trouvees) {
    const devise = String(l.compte.devise || "").toUpperCase();
    const x = sommes.get(devise) || { devise, entrees: 0, sorties: 0 };
    if (Number(l.m.montant) > 0) x.entrees = arrondi(x.entrees + Number(l.m.montant));
    else x.sorties = arrondi(x.sorties - Number(l.m.montant));
    sommes.set(devise, x);
  }
  const coupe = lus.tronque || trouvees.length > rendues.length;
  const etat = trouvees.length ? "trouve" : lus.tronque || lus.releves_non_importes.length || lus.sans_mois || lus.partiel || lus.masquees || !lus.releves_lus.length ? "pas_verifiable" : "zero_verifie";
  return borner({ etat, nombre_de_lignes: trouvees.length, ...(trouvees.length ? { sommes_par_devise: [...sommes.values()] } : {}), releves_lus: lus.releves_lus.slice(0, 12), ...(lus.releves_non_importes.length ? { releves_non_importes: lus.releves_non_importes.slice(0, 12) } : {}), ...(lus.sans_mois ? { attention: "sans mois ni dates : seul le dernier relevé importé de chaque compte a été lu" } : {}), lignes: rendues, ...(coupe ? { tronque: true, conseil: "Précise le mois, le montant, le sens ou des mots pour réduire la liste." } : {}) }, "lignes");
}

// ---- banque_mouvement -----------------------------------------------------------------------------------------------------------------
// Les parts d'une ligne, avec la fiche visée.
async function partsDe(ctx, l, droits) {
  const { m, compte, parts } = l;
  const aFiche = parts.filter((p) => ["net", "commission"].includes(p.cible) && p.cible_id && !p.libelle_masque);
  const lot = aFiche.length ? await ctx.banque.fiches({ ids: aFiche.map((p) => p.cible_id) }) : {};
  const ix = indexLot(lot);
  return parts
    .filter((p) => ["valide", "propose"].includes(p.statut))
    .slice(0, PARTS_MAX)
    .map((p) => {
      const n = p.cible_id && ["net", "commission"].includes(p.cible) && !p.libelle_masque ? ix.nets.get(p.cible_id) : null;
      const fiche = n ? ficheDe(p.cible, n, ix, droits, { sauf: p.statut === "propose" ? p.id : null, devise: compte.devise }) : null;
      const plafond = n && fiche ? plafondFiche(p.cible, n) : null;
      const deja = n && fiche ? dejaSur(ix, p.cible, n.id, p.statut === "propose" ? p.id : null) : 0;
      const blocage = p.statut === "propose" ? blocageProbable(p, m, fiche, plafond, deja) : "";
      return {
        etat: p.statut === "valide" ? "validee" : "en_attente",
        sorte: SORTES[p.cible] || p.cible,
        ...(["net", "commission"].includes(p.cible) ? { [`${p.cible}_montant`]: arrondi(p.montant) } : { montant: arrondi(p.montant) }),
        ...(p.libelle_masque ? { libelle: "Détail réservé à qui voit la fiche" } : p.libelle ? { libelle: propre(p.libelle, 140) } : {}),
        ...(p.statut === "propose" ? { origine: p.origine, ...(p.confiance !== null && p.confiance !== undefined ? { confiance: p.confiance } : {}), ...(p.raison ? { raison: propre(p.raison, 300) } : {}) } : {}),
        ...(fiche ? { fiche } : {}),
        ...(p.statut === "propose" && !["net", "commission"].includes(p.cible) && ["paiement", "rembourse_client", "rembourse_recu", "depense"].includes(p.cible) && p.cible_id ? { blocage_non_calcule: "Pour cette sorte de fiche, la base contrôle aussi le plafond et la devise : un blocage éventuel n'est pas calculé ici, la base tranche au clic." } : {}),
        ...(blocage ? { blocage_probable: blocage, blocage_note: "Calcul d'après la règle de la base à cet instant, pas un refus enregistré : la base tranche au clic." } : {}),
      };
    });
}
async function questionsDe(ctx, l) {
  const lues = (await ctx.banque.questions(l.m.id)) || [];
  return lues
    .filter((q) => Array.isArray(q.mouvements) ? q.mouvements.includes(l.m.id) : true)
    .slice(0, QUESTIONS_MAX)
    .map((q) => ({ question: propre(q.question, 300), ...(Array.isArray(q.choix) && q.choix.length ? { choix: q.choix.slice(0, 6).map((c) => propre(typeof c === "string" ? c : c && (c.libelle || c.label || c.texte) || "", 80)) } : {}), statut: q.statut, ...(q.reponse ? { reponse: propre(q.reponse, 200) } : {}) }));
}
// La ligne visée : par référence (retrouvée sous les règles de la base, y compris une ligne masquée), ou par la recherche.
async function trouverLigne(e, ctx) {
  const ref = String(e.mouvement || "").trim();
  if (ref) {
    const p = prefixeMouvement(ref);
    if (!p) return { erreur: "reference_invalide", conseil: "Une référence de ligne s'écrit « M-1a2b3c4d » (champ « ref » de banque_mouvements)." };
    const acces = await comptesPermis(ctx);
    if (!acces.comptes.length) return SANS_COMPTE;
    // La ligne se retrouve sous les règles de la base : une ligne de salaire cachée ne se voit pas par là, et son relevé se cherche alors
    // parmi le dernier de chaque compte (la fonction de l'écran la rend masquée).
    const visee = await ctx.banque.trouver(p, acces.comptes.map((c) => c.id));
    const retenus = (await importsVoulus(ctx, acces.comptes, null)).concat(visee && visee.import_id ? (await importsVoulus(ctx, acces.comptes, visee.periode ? [visee.periode] : null)).filter((x) => x.imp.id === visee.import_id) : []);
    for (const { imp, compte } of retenus.slice(0, IMPORTS_MAX + 1)) {
      const l = (await lignesDeImport(ctx, imp, compte)).find((x) => commence(x.m.id, p));
      if (l) return { ligne: l, droits: acces.droits };
    }
    return { erreur: "mouvement_introuvable", conseil: "Aucune ligne de cette référence que son accès permette de lire (elle peut aussi être une ligne de salaire masquée d'un mois ancien). Relis avec banque_mouvements." };
  }
  const f = filtresDe(e);
  if (f.erreur) return f;
  if (!f.montant && !f.texte && !f.du && !f.au && !f.mois) return { erreur: "precise", conseil: "Donne la référence « M-… », ou au moins un montant, une date ou des mots." };
  const lus = await chercherLignes(ctx, f);
  const err = rendreErreurs(lus);
  if (err) return err;
  const trouvees = lus.lignes.filter((l) => correspond(l, f, lus.droits));
  if (!trouvees.length) return { erreur: "mouvement_introuvable", conseil: "Aucune ligne ne correspond dans le relevé lu : essaie un autre mois (champ « mois »), le sens ou un autre montant." };
  if (trouvees.length > 1) return { plusieurs: true, lignes: trouvees.slice(0, 5).map((l) => (estMasquee(l.m, l.parts, l.compte, lus.droits) ? ligneMasquee(l.m, l.compte) : ligneDe(l.m, l.compte, l.parts))), total: trouvees.length, conseil: "Plusieurs lignes correspondent : demande laquelle, ou relance avec sa référence « M-… »." };
  return { ligne: trouvees[0], droits: lus.droits };
}
async function mouvement(e, ctx) {
  const t = await trouverLigne(e, ctx);
  if (!t.ligne) return t;
  const { ligne, droits } = t;
  const { m, compte } = ligne;
  if (estMasquee(m, ligne.parts, compte, droits)) return { ...ligneMasquee(m, compte), masque: true, ecran: ecranDe(m, compte) };
  const [parts, questions] = await Promise.all([partsDe(ctx, ligne, droits), questionsDe(ctx, ligne)]);
  const base = ligneDe(m, compte, ligne.parts);
  return borner({ mouvement: base, parts, ...(questions.length ? { questions_de_la_banque: questions } : {}), ecran: ecranDe(m, compte) }, "parts");
}

// ---- banque_preparer_classement ---------------------------------------------------------------------------------------------------------
// N'écrit rien : rend l'adresse de l'écran Banque, ouvert sur la ligne avec la nature et la recherche déjà posées. La personne vérifie la fiche
// et enregistre elle-même, par le formulaire « Expliquer » (ses droits, ses contrôles, le compte appris). Les natures : celles de l'écran
// (banque-justif.mjs, un test les compare).
export const NATURES_PAR_SENS = {
  entree: ["paiement", "commission", "rembourse_recu", "apport", "pret_recu", "transfert", "erreur", "autre"],
  sortie: ["net", "depense", "fiduciaire", "salaire", "rembourse_client", "retrait", "pret_rembourse", "transfert", "erreur", "autre"],
};
// Les marques (\p{M}) restent : sans elles un nom thaï ou un accent décomposé se casse. Coupé par caractères, jamais au milieu d'un seul.
export const motsDeRecherche = (t) => [...String(t || "").normalize("NFC").replace(/[^\p{L}\p{M}\p{N} -]+/gu, " ").replace(/\s+/g, " ").trim()].slice(0, 40).join("");
async function preparerClassement(e, ctx) {
  if (!String(e.mouvement || "").trim()) return { erreur: "precise", conseil: "Donne la référence « M-… » de la ligne (banque_mouvements)." };
  const t = await trouverLigne({ mouvement: e.mouvement }, ctx);
  if (!t.ligne) return t;
  const { m, compte, parts } = t.ligne;
  if (estMasquee(m, parts, compte, t.droits)) return { erreur: "ligne_masquee", conseil: DETAIL_RESERVE };
  if (!droitsDe(t.droits, compte.entite_id).includes("banque.rapprocher")) return { erreur: "droit_manquant", conseil: "Son accès ne permet pas d'expliquer un mouvement (droit « banque.rapprocher »)." };
  if (m.statut === "rapproche" || m.statut === "ignore") return { erreur: "deja_classe", conseil: "Cette ligne est déjà classée. Pour la changer : l'ouvrir dans l'écran Banque et la rouvrir." };
  const sens = sensDe(m);
  const nature = String(e.nature || "");
  if (!NATURES_PAR_SENS[sens].includes(nature) || (nature === "salaire" && !voitSalaires(t.droits, compte.entite_id))) return { erreur: "nature_impossible", conseil: `Natures possibles pour cette ligne : ${NATURES_PAR_SENS[sens].join(", ")}.` };
  const q = motsDeRecherche(e.recherche);
  const categorie = nature === "depense" && /^[a-z0-9_]{2,40}$/.test(String(e.categorie || "")) ? e.categorie : "";
  const lien = `${lienBanque(compte, m.date)}&ligne=${String(m.id).replace(/-/g, "").slice(0, 8).toLowerCase()}&nature=${nature}${q ? `&q=${encodeURIComponent(q)}` : ""}${categorie ? `&categorie=${categorie}` : ""}`;
  return { lien, ecran: ecranDe(m, compte), conseil: "Recopie ce lien tel quel. Rien n'est enregistré : la personne vérifie dans l'écran puis touche « Enregistrer ». Ne dis jamais que c'est fait." };
}

// ---- banque_fiches_possibles ----------------------------------------------------------------------------------------------------------
const jourNum = (iso) => (iso ? Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`) / 86400000 : null);
// Les paiements des clients qu'un dépôt peut régler : le classement de l'écran « Expliquer » (paiementsCandidats, banque-fiches.mjs),
// rendu par la source avec les paiements des entreprises où la personne a « finances.voir », 45 jours avant et après la date.
async function paiementsPossibles(ctx, entites, { montant, date, recherche, devise }) {
  const lus = (await ctx.banque.paiements({ entites, date, montant, recherche: String(recherche || ""), devise })) || [];
  return lus.map((p) => ({
    sorte: "paiement",
    dossier: p.ref || "",
    client: propre(p.client, 60),
    date_du_paiement: p.date || null,
    montant: arrondi(p.montant),
    deja_en_banque: arrondi(p.deja || 0),
    reste: arrondi(p.reste),
    devise: String(p.devise || "").toUpperCase(),
    ...(p.autreDevise ? { autre_devise_que_le_compte: true } : {}),
    ...(p.exact ? { montant_exact: true } : {}),
    ...(p.reste === 0 ? { pleine: true } : {}),
    lien: `#/dossier/${p.dossier_id}?entite=${p.entite_id}`,
  }));
}
async function fichesPossibles(e, ctx) {
  let montant = montantTape(e.montant);
  let date = dateTapee(e.date);
  let sorte = e.sorte || "";
  if (date === null) return { erreur: "date_invalide", conseil: "La date s'écrit AAAA-MM-JJ." };
  if (montant.valeur === null && !montant.vide) return { erreur: "montant_invalide", conseil: "Le montant s'écrit en chiffres, sans signe." };
  let compteDevise = "";
  let droits;
  if (String(e.mouvement || "").trim()) {
    const t = await trouverLigne({ mouvement: e.mouvement }, ctx);
    if (!t.ligne) return t;
    droits = t.droits;
    if (estMasquee(t.ligne.m, t.ligne.parts, t.ligne.compte, droits)) return { erreur: "ligne_masquee", conseil: DETAIL_RESERVE };
    montant = { vide: false, valeur: Math.abs(Number(t.ligne.m.montant)) };
    date = t.ligne.m.date;
    sorte = sorte || (sensDe(t.ligne.m) === "entree" ? "commission" : "net");
    compteDevise = t.ligne.compte.devise || "";
  } else {
    if (montant.vide) return { erreur: "precise", conseil: "Donne la référence « M-… » d'une ligne, ou un montant." };
    const c = await comptesPermis(ctx);
    if (!c.comptes.length) return SANS_COMPTE;
    droits = c.droits;
  }
  const sortes = sorte === "paiement" ? [] : sorte === "commission" && String(e.sorte || "") === "" ? ["commission"] : sorte ? [sorte] : ["commission", "net"];
  // Les paiements des clients : un dépôt peut en régler un. Sorte demandée, ou déduite d'une entrée d'argent.
  const avecPaiements = sorte === "paiement" || (String(e.sorte || "") === "" && sorte !== "net");
  // Seules les entreprises où la personne a « partenaires.nets » ET « banque.voir » (les montants des fiches sont des chiffres internes).
  const entites = Object.keys(droits).filter((id) => voitNets(droits, id));
  const payeurs = avecPaiements && typeof ctx.banque.paiements === "function" ? Object.keys(droits).filter((id) => droitsDe(droits, id).includes("finances.voir")) : [];
  const clientsPayeurs = payeurs.length ? await paiementsPossibles(ctx, payeurs, { montant: montant.valeur, date, recherche: e.recherche, devise: compteDevise }) : null;
  if (!entites.length && !clientsPayeurs) return { erreur: "droit_nets_manquant", conseil: "Son accès ne montre pas les nets ni les commissions (droits « partenaires.lire » et « partenaires.nets ») : aucune fiche à proposer." };
  const vise = c2(montant.valeur);
  const mots = sansAccents(e.recherche).split(/\s+/).filter(Boolean);
  const out = [];
  let coupee = false;
  for (const s of entites.length ? sortes : []) {
    const lot = await ctx.banque.fiches({ cible: s, min: montant.valeur * 0.9, max: 1e12, entites });
    if ((lot.nets || []).length >= FICHES_LUES_MAX) coupee = true;
    const ix = indexLot(lot);
    const jMvt = jourNum(date);
    for (const n of ix.nets.values()) {
      if (!entites.includes(n.entite_id)) continue;
      const fiche = ficheDe(s, n, ix, droits, { devise: compteDevise });
      if (!fiche) continue;
      const plafond = plafondFiche(s, n);
      if (plafond === null) continue;
      const reste = c2(fiche.net_reste ?? fiche.commission_reste ?? 0);
      if (mots.length) {
        const texte = sansAccents([fiche.dossier, fiche.client, fiche.partenaire, fiche.service].join(" "));
        if (!mots.every((m) => texte.includes(m))) continue;
      }
      // Le rang : le montant exact d'abord (de la fiche entière ou de ce qui reste), puis l'écart relatif ajouté à l'écart de dates ; une
      // fiche pleine passe après, une fiche d'une autre devise tout à la fin.
      const ecart = Math.min(Math.abs(c2(plafond) - vise), Math.abs(reste - vise));
      const jours = jMvt !== null && fiche.date_service ? Math.abs(jourNum(fiche.date_service) - jMvt) : 365;
      const rang = (ecart === 0 ? 0 : 1e6) + (vise ? (ecart / vise) * 30 : 0) + Math.min(jours, 999) + (reste === 0 ? 5e6 : 0) + (fiche.annule ? 2e6 : 0) + (fiche.autre_devise_que_le_compte ? 1e7 : 0);
      out.push({ fiche: { sorte: s, ...fiche, ...(ecart === 0 ? { montant_exact: true } : {}) }, rang });
    }
  }
  // Un virement groupé règle souvent plusieurs services d'un même partenaire : les combinaisons qui font exactement le montant.
  const combinaisons = [];
  let lectureCoupee = coupee;
  for (const s of entites.length ? sortes : []) {
    const lot = await ctx.banque.fiches({ cible: s, min: 0.01, max: montant.valeur, entites });
    if ((lot.nets || []).length >= FICHES_LUES_MAX) lectureCoupee = true;
    const ix = indexLot(lot);
    const parPartenaire = new Map();
    for (const n of ix.nets.values()) {
      if (!entites.includes(n.entite_id)) continue;
      const fiche = ficheDe(s, n, ix, droits, { devise: compteDevise });
      if (!fiche || fiche.annule || fiche.autre_devise_que_le_compte || !fiche.partenaire) continue;
      if (mots.length && !mots.every((m) => sansAccents([fiche.dossier, fiche.client, fiche.partenaire, fiche.service].join(" ")).includes(m))) continue;
      const reste = c2(fiche.net_reste ?? fiche.commission_reste ?? 0);
      if (reste <= 0 || reste >= vise) continue;
      if (!parPartenaire.has(fiche.partenaire)) parPartenaire.set(fiche.partenaire, []);
      parPartenaire.get(fiche.partenaire).push({ fiche, reste });
    }
    for (const [partenaire, l] of parPartenaire) {
      const liste = l.sort((x, y) => String(x.fiche.date_service || "").localeCompare(String(y.fiche.date_service || ""))).slice(-COMBI_FICHES);
      const chercher = (debut, somme, pris) => {
        if (combinaisons.length >= COMBI_MAX) return;
        if (somme === vise && pris.length > 1) return void combinaisons.push({ sorte: s, partenaire, services: pris.map((x) => x.fiche) });
        if (pris.length >= COMBI_TAILLE) return;
        for (let i = debut; i < liste.length; i++) if (somme + liste[i].reste <= vise) chercher(i + 1, somme + liste[i].reste, [...pris, liste[i]]);
      };
      chercher(0, 0, []);
    }
  }
  const fiches = out.sort((a, b) => a.rang - b.rang).slice(0, FICHES_MAX).map((x) => x.fiche);
  const paiements = clientsPayeurs ? { paiements_clients: clientsPayeurs.slice(0, FICHES_MAX), total_paiements_clients: clientsPayeurs.length } : {};
  const quelque = fiches.length || combinaisons.length || (clientsPayeurs && clientsPayeurs.length);
  const etat = quelque ? (combinaisons.length > 1 ? "plusieurs" : "trouve") : lectureCoupee || !entites.length ? "pas_verifiable" : "zero_verifie";
  return borner({ etat, fiches, nombre_de_fiches: out.length, ...(combinaisons.length ? { combinaisons, combinaisons_note: "Chaque combinaison fait exactement le montant avec des services d'un même partenaire : possible, pas prouvé." } : {}), ...(lectureCoupee ? { lecture_coupee: "Trop de fiches pour toutes les lire : l'absence d'une fiche ne prouve rien. Nomme le partenaire." } : {}), ...(out.length > fiches.length ? { tronque: true } : {}), ...paiements, ...(quelque ? {} : { conseil: "Aucune fiche de ce montant autour de cette date : élargis (montant, date) ou cherche avec le nom du partenaire (champ « recherche »)." }) }, "fiches");
}

// ---- banque_nets_sortis -------------------------------------------------------------------------------------------------------------------
async function netsSortis(e, ctx) {
  const { droits, comptes } = await comptesPermis(ctx);
  if (!comptes.length) return SANS_COMPTE;
  // La base (banque_nets_sortis, migration 217) revérifie « partenaires.nets » et « dossiers.lire » et compte les virements de n'importe quel
  // compte de l'organisation sur les nets de l'entreprise demandée : un compte ouvert sous une entreprise paie les nets d'une autre
  // (décision du 01.12.2026). Le code l'appelle donc pour chaque entreprise de l'organisation où la personne a « partenaires.nets »
  // (« banque.voir » est déjà établi par les comptes lus ci-dessus), pas seulement celles qui ont un compte.
  const entites = Object.keys(droits).filter((id) => voitNets(droits, id));
  if (!entites.length) return { erreur: "droit_nets_manquant", conseil: "Son accès ne montre pas les nets (droits « partenaires.lire » et « partenaires.nets ») : rien à lire." };
  const sortis = [];
  for (const id of entites) for (const s of (await ctx.banque.netsSortis(id)) || []) if (s && s.net_id) sortis.push(s);
  if (!sortis.length) return { nets: [], total: 0, conseil: "Aucun net n'est rapproché en banque pour son accès." };
  const trop = sortis.length > SORTIS_MAX;
  const ix = indexLot(await ctx.banque.fiches({ ids: sortis.slice(0, SORTIS_MAX).map((s) => s.net_id), cible: "net" }));
  const mots = sansAccents(e.recherche).split(/\s+/).filter(Boolean);
  const nets = [];
  for (const s of sortis.slice(0, SORTIS_MAX)) {
    const n = ix.nets.get(s.net_id);
    const fiche = n ? ficheDe("net", n, ix, droits) : null;
    if (!fiche) continue;
    const paye = nombre(n.net_paye) || 0;
    const sorti = arrondi(s.montant);
    const ecart = arrondi(sorti - paye);
    if (!e.tout && c2(sorti) <= c2(paye)) continue;
    if (mots.length && !mots.every((m) => sansAccents([fiche.dossier, fiche.client, fiche.partenaire, fiche.service].join(" ")).includes(m))) continue;
    nets.push({ ...fiche, net_sorti_banque: sorti, ...(s.dernier ? { dernier_virement: s.dernier } : {}), net_ecart_avec_le_dossier: ecart, etat: paye <= 0 ? "virement rapproché, net pas noté payé dans le dossier" : c2(sorti) > c2(paye) ? "virement plus grand que ce qui est noté payé" : c2(sorti) === c2(paye) ? "noté payé" : "noté payé pour plus que le virement rapproché (autre virement, espèces ou relevé pas encore rapproché)" });
  }
  nets.sort((a, b) => b.net_ecart_avec_le_dossier - a.net_ecart_avec_le_dossier);
  return borner({ total: nets.length, nets: nets.slice(0, NETS_MAX), ...(nets.length > NETS_MAX || trop ? { tronque: true, conseil: "Précise le partenaire, le dossier ou le service (champ « recherche ») pour réduire la liste." } : {}) }, "nets");
}

// ---- Exécution ----------------------------------------------------------------------------------------------------------------------------
// Rend { resultat } comme les autres outils de lecture. Le droit est relu ici, à chaque appel : sans « banque.voir » nulle part, refus clair.
export async function executerBanque(nom, entree, ctx) {
  if (!NOMS_OUTILS_BANQUE.includes(nom) || !peutLireBanque(ctx)) return { resultat: { erreur: "outil_non_permis" } };
  const droits = (await ctx.banque.droits()) || {};
  if (!Object.keys(droits).some((id) => droitsDe(droits, id).includes(DROIT_BANQUE))) return { resultat: REFUS_DROIT };
  const f = { banque_mouvements: mouvements, banque_mouvement: mouvement, banque_fiches_possibles: fichesPossibles, banque_nets_sortis: netsSortis, banque_preparer_classement: preparerClassement }[nom];
  const r = await f(entree, ctx);
  // Toute réponse dit son état : jamais un vide qui se lirait comme « rien ».
  if (r && !r.etat) r.etat = r.erreur ? (["mouvement_introuvable", "compte_inconnu", "precise", "date_invalide", "montant_invalide", "mois_invalide", "mois_ou_dates", "entree_invalide"].includes(r.erreur) ? "introuvable" : "pas_verifiable") : r.plusieurs ? "plusieurs" : r.mouvement || r.masque || r.lien ? "trouve" : Array.isArray(r.nets) ? (r.nets.length ? "trouve" : r.tronque ? "pas_verifiable" : "zero_verifie") : "pas_verifiable";
  return { resultat: r };
}

// ---- Ce que la base garde ----------------------------------------------------------------------------------------------------------------
// Le résultat brut d'un outil de la Banque n'est JAMAIS écrit dans agent_messages : cette table se relit par la propriétaire du fil et par
// les administratrices qui voient l'équipe (migration 133, agent_voit_equipe), qui n'ont pas forcément « banque.voir » ni « salaires.voir »,
// et rien ne la purge. Claude reçoit le résultat entier pendant l'échange (le tableau en mémoire) ; la base ne garde que « relire avec l'outil ».
// Reste dans le fil ce que l'Assistant a écrit lui-même dans sa réponse. `messages` : l'historique en mémoire, d'où viennent les noms d'outils.
export function contenuSansLecturesBanque(contenu, messages = []) {
  if (!Array.isArray(contenu) || !contenu.some((b) => b && b.type === "tool_result")) return contenu;
  const noms = new Map();
  for (const m of messages || []) for (const b of m && m.role === "assistant" && Array.isArray(m.content) ? m.content : []) if (b && b.type === "tool_use") noms.set(b.id, b.name);
  return contenu.map((b) => (b && b.type === "tool_result" && NOMS_OUTILS_ARGENT.includes(noms.get(b.tool_use_id)) ? { ...b, content: RESULTAT_RETIRE } : b));
}

// ---- Historique -------------------------------------------------------------------------------------------------------------------------
// Ce que l'Assistant a lu de la Banque lors d'un message précédent ne repart pas chez Claude (fonction « agent ») : il relit avec l'outil,
// sous les droits du moment (un droit retiré, un compte fermé ou un salaire masqué depuis n'est plus rendu). La base n'est pas réécrite.
export function retirerLecturesBanque(messages = []) {
  const noms = new Map();
  for (const m of messages || []) for (const b of m && m.role === "assistant" && Array.isArray(m.content) ? m.content : []) if (b && b.type === "tool_use") noms.set(b.id, b.name);
  const banque = (b) => b && b.type === "tool_result" && NOMS_OUTILS_ARGENT.includes(noms.get(b.tool_use_id));
  return (messages || []).map((m) => {
    if (!m || m.role !== "user" || !Array.isArray(m.content) || !m.content.some(banque)) return m;
    return { ...m, content: m.content.map((b) => (banque(b) ? { ...b, content: RESULTAT_RETIRE } : b)) };
  });
}
