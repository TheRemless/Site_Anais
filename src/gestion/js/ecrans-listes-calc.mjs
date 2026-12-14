// Les listes que l'agence range à sa façon : leurs colonnes (les siennes comprises), leur tri de départ et les vues nommées. Logique pure.
// `cx` décrit la personne et l'entreprise : { taxi, agence, voir, nets, netsDossiers, du, devise, reglages, defs, formats, nomPartenaire,
// partenaireDe }. Chaque écran dessine ses colonnes d'origine ; les colonnes ajoutées (`extra`) se lisent ici (`valeur` pour trier, `texte`).
import { N_, tr } from "./i18n.mjs";
import { lirePerso, lireEntreprise } from "./ecrans-calc.mjs";
import { champsFiches, valeursFiche } from "./champs-fiches-calc.mjs";
import { actives, champRempli, texteValeur } from "./champs-calc.mjs";
import { zoneDe, typesPartenaires, nomType, typeDuPartenaire } from "./types-partenaires-calc.mjs";

export const NOMS_LISTES = { dossiers: N_("Dossiers"), clients: N_("Clients"), partenaires: N_("Partenaires"), tarifs: N_("Tarifs"), reservations: N_("Réservations"), trajets: N_("Trajets") };

const premiereLigne = (t) => String(t || "").split("\n").find((l) => l.trim()) || "";
const texteDe = (v) => (v === null || v === undefined ? "" : String(v).trim());
// Une colonne ajoutée : `lire` rend la valeur brute (ce qui se trie), `montrer` son texte.
const extra = (cle, titre, lire, montrer = texteDe, plus = {}) => ({ cle, titre, extra: true, ...plus, valeur: (x) => { const v = lire(x); return v === "" || v === undefined ? null : v; }, texte: (x) => montrer(lire(x)) });
const base = (cle, titre, plus = {}) => ({ cle, titre, ...plus });

// Les champs de l'agence d'un objet, lus dans les définitions (clients, dossiers, réservations) ou dans les réglages (partenaires, tarifs).
function champsAjoutes(prefixe, defs, lire, formats) {
  return defs.map((d) => extra(`${prefixe}:${d.cle}`, d.libelle, (x) => {
    const v = (lire(x) || {})[d.cle];
    if (!champRempli(v)) return null;
    return d.type === "nombre" ? Number(v) : d.type === "oui_non" ? (v ? 1 : 0) : v;
  }, (v) => (v === null || v === undefined ? "" : texteValeur(d, d.type === "oui_non" ? v === 1 : v, formats))));
}

const COLONNES = {
  dossiers(cx) {
    const date = (v) => (v ? cx.formats.date(String(v).slice(0, 10)) : "");
    const client = (x) => x.r.client || {};
    return [
      ...(cx.agence ? [base("ref", tr("Réf."))] : []),
      base("client", tr("Client"), { fixe: true }),
      base("intitule", cx.taxi ? tr("Course") : cx.agence ? tr("Voyage") : tr("Prestation")),
      base("date", cx.agence ? tr("Départ") : tr("Date")),
      base("statut", tr("Statut")),
      ...(cx.taxi ? [base("confirmation", tr("Confirmation")), ...(cx.netsDossiers ? [base("commission", tr("Commission"))] : [])] : []),
      ...(cx.voir ? [base("total", cx.taxi ? tr("Prix") : tr("Total")), ...(cx.taxi ? [] : [base("reste", tr("Reste à payer"))])] : []),
      ...(cx.taxi ? [] : [base("etape", tr("Prochaine étape"))]),
      extra("telephone", tr("Téléphone"), (x) => client(x).telephone),
      extra("email", tr("E-mail"), (x) => client(x).email),
      extra("hotel", cx.agence ? tr("Adresse") : tr("Hôtel ou adresse"), (x) => premiereLigne(client(x).adresse)),
      ...(cx.agence ? [] : [extra("reference", tr("Réf."), (x) => x.r.dossier.ref)]),
      extra("cree", tr("Créé le"), (x) => String(x.r.dossier.created_at || "").slice(0, 10), date),
      ...champsAjoutes("cd", actives(cx.defs || [], "dossier"), (x) => x.r.dossier.champs, cx.formats),
      ...champsAjoutes("cc", actives(cx.defs || [], "client"), (x) => client(x).champs, cx.formats),
    ];
  },
  clients(cx) {
    return [
      base("nom", tr("Client"), { fixe: true }),
      base("tel", tr("Téléphone")),
      base("n", tr("Dossiers")),
      base("prochaine", tr("Prochaine date")),
      ...(cx.voir ? [base("reste", tr("Reste à payer"))] : []),
      extra("email", tr("E-mail"), (x) => x.c.email),
      extra("adresse", tr("Adresse"), (x) => String(x.c.adresse || "").split("\n").filter(Boolean).join(", ")),
      extra("notes", tr("Notes"), (x) => premiereLigne(x.c.notes)),
      ...champsAjoutes("cc", actives(cx.defs || [], "client"), (x) => x.c.champs, cx.formats),
    ];
  },
  partenaires(cx) {
    const types = typesPartenaires(cx.reglages);
    return [
      base("nom", tr("Partenaire"), { fixe: true }),
      base("tel", tr("Téléphone")),
      ...(cx.taxi ? [] : [base("contrat", tr("Contrat"))]),
      base("avenir", tr("À venir")),
      ...(cx.du ? [base("du", tr("Dû"))] : []),
      extra("zone", tr("Zone"), (p) => zoneDe(p)),
      extra("type", tr("Type"), (p) => nomType(typeDuPartenaire(p, types))),
      extra("personne", tr("Personne"), (p) => (p.contact || {}).personne),
      extra("email", tr("E-mail"), (p) => (((p.contact || {}).emails || []).join(", "))),
      ...champsAjoutes("cf", champsFiches(cx.reglages, "partenaire"), (p) => valeursFiche("partenaire", p), cx.formats),
    ];
  },
  tarifs(cx) {
    const partenaire = (x) => (x.partenaire_id ? cx.partenaireDe(x.partenaire_id) : null);
    return [
      base("libelle", tr("Prestation"), { fixe: true }),
      base("unite", tr("Unité")),
      base("vente", tr("Vente")),
      ...(cx.nets ? [base("net", tr("Net")), base("marge", tr("Marge"))] : []),
      extra("partenaire", tr("Partenaire"), (x) => (x.partenaire_id ? cx.nomPartenaire(x.partenaire_id) : "")),
      extra("zone", tr("Zone"), (x) => zoneDe(partenaire(x))),
      extra("groupe", tr("Groupe"), (x) => x.groupe),
      extra("horaires", tr("Horaires"), (x) => (x.details || {}).horaires),
      extra("duree", tr("Durée"), (x) => (x.details || {}).duree),
      ...champsAjoutes("cf", champsFiches(cx.reglages, "tarif"), (x) => valeursFiche("tarif", x), cx.formats),
    ];
  },
  trajets(cx) {
    return [
      base("cie", tr("Compagnie")),
      base("trajet", tr("Trajet"), { fixe: true }),
      base("depart", tr("Départ")),
      base("arrivee", tr("Arrivée")),
      base("duree", tr("Durée")),
      base("adulte", tr("Adulte")),
      ...(cx.nets ? [base("net", tr("Net")), base("marge", tr("Marge"))] : []),
      base("enfant", tr("Enfant")),
      extra("zone", tr("Zone"), (t) => zoneDe(t.partenaire_id ? cx.partenaireDe(t.partenaire_id) : null)),
      extra("mode", tr("Bateau ou véhicule"), (t) => t.mode),
      extra("numero", tr("Numéro de ligne"), (t) => t.numero),
      extra("periode", tr("Période"), (t) => t.periode),
    ];
  },
  // Les réservations sont des cartes jour par jour : on leur ajoute des lignes, on ne range pas de colonnes.
  reservations(cx) {
    return [
      extra("zone", tr("Zone"), (r) => zoneDe(r.partenaire_id ? cx.partenaireDe(r.partenaire_id) : null)),
      extra("reference", tr("Référence du partenaire"), (r) => r.reference_partenaire),
      extra("telephone", tr("Téléphone"), (r) => cx.telephoneDe(r)),
      ...champsAjoutes("cr", actives(cx.defs || [], "reservation"), (r) => r.champs, cx.formats),
    ];
  },
};
export const colonnesDe = (liste, cx) => COLONNES[liste](cx);

// Les tris proposés comme « tri de départ » : ceux de l'écran, puis chaque colonne ajoutée.
export function trisDe(liste, cx) {
  const spec = colonnesDe(liste, cx);
  const ajoutes = spec.filter((c) => c.extra).map((c) => ({ cle: c.cle, titre: c.titre }));
  if (liste === "reservations") return [];
  if (liste === "dossiers") return [{ cle: cx.agence ? "depart" : "date", titre: tr("Par date") }, { cle: "client", titre: tr("Par nom") }, cx.taxi ? { cle: "total", titre: tr("Par prix") } : { cle: "reste", titre: tr("Par reste à payer") }, { cle: "recents", titre: tr("Plus récents") }, ...ajoutes];
  return [...spec.filter((c) => !c.extra).map((c) => ({ cle: c.cle, titre: c.titre })), ...(liste === "tarifs" ? [{ cle: "partenaire", titre: tr("Partenaire") }] : []), ...ajoutes.filter((c) => !(liste === "tarifs" && c.cle === "partenaire"))];
}

// ---- Ce qui est réglé --------------------------------------------------------------------------------------------------------------
const objet = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
export const reglageListe = (liste) => objet(objet(lirePerso().listes)[liste] || objet(lireEntreprise().listes)[liste]);
export const vuesDe = (liste) => [...(objet(lireEntreprise().vues)[liste] || []).map((v) => ({ ...v, portee: "entreprise" })), ...(objet(lirePerso().vues)[liste] || []).map((v) => ({ ...v, portee: "perso" }))];

// La vue choisie, gardée tant que l'outil reste ouvert (une par liste et par entreprise).
const actives_ = new Map();
export const vueActive = (cle, liste) => vuesDe(liste).find((v) => v.id === actives_.get(`${cle}|${liste}`)) || null;
export const choisirVue = (cle, liste, id) => (id ? actives_.set(`${cle}|${liste}`, id) : actives_.delete(`${cle}|${liste}`));

// Ce qui s'applique maintenant : la vue choisie, complétée par le réglage de la liste.
export function confListe(cle, liste) {
  const r = reglageListe(liste);
  const v = vueActive(cle, liste);
  if (!v) return r;
  return { ...r, ...(v.colonnes ? { colonnes: v.colonnes, connues: v.connues } : {}), ...(v.tri ? { tri: v.tri } : {}) };
}

// Les colonnes à montrer, dans l'ordre. Sans réglage : celles de départ. Une colonne apparue depuis l'enregistrement (droit reçu, module
// allumé) prend sa place de départ, et une colonne fixe ne disparaît jamais.
export function choisirColonnes(spec, conf = {}) {
  if (!Array.isArray(conf.colonnes)) return spec.filter((c) => !c.extra);
  const par = new Map(spec.map((c) => [c.cle, c]));
  const connues = new Set(conf.connues || conf.colonnes);
  const sortie = [...new Set(conf.colonnes)].map((c) => par.get(c)).filter(Boolean);
  spec.forEach((c, i) => {
    if (!sortie.includes(c) && !c.extra && (c.fixe || !connues.has(c.cle))) sortie.splice(Math.min(i, sortie.length), 0, c);
  });
  return sortie;
}
export const colonnesChoisies = (cle, liste, cx) => choisirColonnes(colonnesDe(liste, cx), confListe(cle, liste));
export const extrasChoisis = (cle, liste, cx) => colonnesChoisies(cle, liste, cx).filter((c) => c.extra);

// Le tri de départ, seulement s'il porte sur quelque chose que cette personne peut trier. Rend { cle, sens } ou null.
export function triDeDepart(cle, liste, cx) {
  const tri = confListe(cle, liste).tri;
  if (!tri || !tri.cle) return null;
  const connus = trisDe(liste, cx);
  // « Par date » s'appelle « depart » en agence.
  const c = liste === "dossiers" && (tri.cle === "date" || tri.cle === "depart") ? (cx.agence ? "depart" : "date") : tri.cle;
  return connus.some((t) => t.cle === c) ? { cle: c, sens: tri.sens < 0 ? -1 : 1 } : null;
}

// Comparer deux valeurs d'une colonne ajoutée : les vides en dernier, les nombres comme des nombres.
export function comparerValeurs(a, b, sens = 1) {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : 1;
  if (b === null || b === undefined) return -1;
  return sens * (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true }));
}

// ---- Écriture (fonctions pures : elles rendent la couche à enregistrer) --------------------------------------------------------------
const sansVide = (o) => (Object.keys(o).length ? o : undefined);
export function poserDans(couche, groupe, liste, valeur) {
  const g = { ...objet(objet(couche)[groupe]) };
  if (valeur === null || valeur === undefined || (Array.isArray(valeur) && !valeur.length)) delete g[liste];
  else g[liste] = valeur;
  const sortie = { ...objet(couche) };
  if (sansVide(g)) sortie[groupe] = g;
  else delete sortie[groupe];
  return sortie;
}
export const nouvelId = (hasard = Math.random) => `v${hasard().toString(36).slice(2, 8)}`;
