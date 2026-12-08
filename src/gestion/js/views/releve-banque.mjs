// Le relevé des mouvements pour la fiduciaire, dans la Banque (Vue du mois) : ce qu'il faut vérifier avant de l'envoyer, puis le PDF A4.
// Le calcul est dans releve-banque-calc.mjs ; le document est en anglais, l'écran dans la langue de la personne.
import { etat, modeTaxi, reglagesDe } from "../etat.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { h, icone, toast } from "../ui.mjs";
import { construirePdf } from "../pdf-simple.mjs";
import { formatDate, aujourdhui } from "../calc.mjs";
import { tr, N_, pluriel, moisLong } from "../i18n.mjs";
import { releveMouvements, fichesDepuis, partAgence, raisonSansPart, MOTS, BLOQUANTS } from "../releve-banque-calc.mjs";
import { moisEn, montantEn } from "../releves-textes.mjs";
import { moisVoisin } from "../releves-calc.mjs";
import { finDe, importPartiel } from "../comptabilite-calc.mjs";
import { lienService } from "./fiduciaire-onglets.mjs";
import { entiteSecret } from "./fiduciaire-pdf.mjs";
import { partageFichiers, partager, enregistrer } from "./partage.mjs";

const LARGEUR = 794; // A4 à 96 dpi
const HAUTEUR = 1123;
const MOIS_COURTS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dateBanque = (iso) => `${iso.slice(8, 10)} ${MOIS_COURTS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

// L'en-tête du document suit le compte, jamais le menu : l'entreprise qui émet les factures pour la fiduciaire quand le compte est dans sa devise,
// sinon celle qui tient le compte.
function emetteurDe(compte) {
  const s = entiteSecret();
  const emettrice = s && s.organisation_id === compte.organisation_id ? reglagesDe(s.id) : null;
  const memeDevise = emettrice && String(emettrice.devise || "").toUpperCase() === String(compte.devise || "").toUpperCase();
  const r = (memeDevise ? emettrice : reglagesDe(compte.entite_id)) || {};
  return r.emetteur || {};
}

// Tout ce que le relevé lit en plus du mois affiché : les paiements visés, la part de l'agence sur chaque net payé, et les dépenses du mois d'avant
// (une facture du mois passé se paie souvent ce mois-ci : son fournisseur ne doit pas se perdre).
async function lire({ compte, periode, d }) {
  const brut = etat.brut || {};
  const valides = d.rapprochements.filter((r) => r.statut === "valide" && r.cible_id);
  const idsPaiements = new Set(valides.filter((r) => ["paiement", "rembourse_client"].includes(r.cible)).map((r) => r.cible_id));
  const idsNets = [...new Set(valides.filter((r) => r.cible === "net").map((r) => r.cible_id))];
  const [paiements, avant] = await Promise.all([
    idsPaiements.size ? etat.store.paiementsParIds([...idsPaiements]) : [],
    etat.store.banqueMois(compte.id, moisVoisin(periode, -1), []).then((x) => x.depenses || [], () => []),
  ]);
  const nets = new Map((brut.reservations_nets || []).map((n) => [n.id, n]));
  const resas = new Map((brut.reservations || []).map((r) => [r.id, r]));
  const raisons = new Map();
  const parts = new Map(
    await Promise.all(
      idsNets.map(async (id) => {
        const n = nets.get(id);
        const r = n && resas.get(n.reservation_id);
        if (!r) return [id, null];
        // La règle de la base seule connaît la remise et la devise : sans le droit de la lire, la commission reste inconnue. Une panne, elle, arrête tout.
        const calcul = await Promise.resolve().then(() => etat.store.fiduciaireCalcul(r.id)).catch((err) => {
          if (err.code === "42501" || /insuffisant|insufficient|not allowed|42501/i.test(err.message || "")) return null;
          throw err;
        });
        const part = partAgence(calcul, r.statut === "annule");
        if (part === null) raisons.set(id, raisonSansPart(calcul));
        return [id, part];
      })
    )
  );
  return releveMouvements({ imp: d.imp, mouvements: d.mouvements, rapprochements: d.rapprochements, depenses: [...d.depenses, ...avant], categories: d.categories, fiches: fichesDepuis({ brut, paiements, parts, raisons }) });
}

// ---- Le document ----------------------------------------------------------------------------------------------------------------------------------
function entete({ emetteur: e, periode, devise, brouillon }, premiere) {
  const licence = e.licence ? `${e.licence_libelle_en || e.licence_libelle || "Licence"} ${e.licence}` : "";
  return h(
    "header",
    null,
    h("div", null, h("strong", null, e.nom), premiere ? [e.sous_titre, ...String(e.adresse || "").split("\n"), licence, ...String(e.contact || e.telephone || "").split("\n")].filter(Boolean).map((t) => h("div", null, t)) : null),
    h("div", { class: "rb-droite" }, h("h1", null, MOTS.titre), h("div", null, moisEn(periode)), h("div", null, MOTS.devise(devise)), brouillon ? h("div", { class: "rb-brouillon" }, MOTS.brouillon) : null)
  );
}

const num = (v) => h("td", { class: "rb-num" }, v === null || v === undefined ? "" : montantEn(v));
const dateEtPartie = (l) => h("td", null, dateBanque(l.date), l.partie ? h("small", null, MOTS.partie(montantEn(l.partie))) : null);

// Un partenaire : son nom et son adresse en face de ses mouvements, gardés ensemble.
const blocPartenaire = (g, lignes, repris) =>
  h(
    "tbody",
    null,
    lignes.map((l, i) =>
      h(
        "tr",
        null,
        i ? null : h("td", { class: "rb-nom", rowspan: String(lignes.length) }, h("strong", null, g.nom, repris ? MOTS.suite : ""), g.adresse && !repris ? h("small", null, g.adresse) : null, g.sousTotal !== null && !repris ? h("small", { class: "rb-sous" }, MOTS.sousTotal(montantEn(g.sousTotal))) : null),
        dateEtPartie(l),
        num(l.montant),
        num(l.commission)
      )
    )
  );

// Les blocs du document, dans l'ordre : chacun tient sur une page, le titre d'une section ne reste jamais seul en bas.
function blocs(releve) {
  const sortie = [];
  for (const s of releve.sections) {
    const titre = h("tbody", { class: "rb-section" }, h("tr", null, h("td", null, s.titre), h("td", null), num(s.total), num(s.commission)));
    const corps = s.groupes
      ? s.groupes.flatMap((g) => {
          const morceaux = [];
          for (let i = 0; i < g.lignes.length; i += 25) morceaux.push(blocPartenaire(g, g.lignes.slice(i, i + 25), i > 0));
          return morceaux;
        })
      : s.lignes.map((l) => h("tbody", { class: "rb-ligne" }, h("tr", null, h("td", { class: "rb-nom" }, l.libelle), dateEtPartie(l), num(l.montant), num(null))));
    sortie.push([titre, corps[0]], ...corps.slice(1).map((b) => [b]));
  }
  const pied = (mot, valeur, commission = null) => h("tr", null, h("td", null, mot), h("td", null), num(valeur), num(commission));
  sortie.push([h("tbody", { class: "rb-pied-totaux" }, pied(MOTS.soldeDebut, releve.soldeDebut), pied(MOTS.entrees, releve.entrees), pied(MOTS.sorties, releve.sorties), pied(MOTS.soldeFin, releve.soldeFin), pied(MOTS.commissions, null, releve.commissions))]);
  return sortie;
}

// Remplit les pages une à une dans `hote` (la mesure demande la page affichée), puis les numérote.
export function composerReleve(hote, demande) {
  const pages = [];
  let table;
  const page = () => {
    table = h("table", null, h("thead", null, h("tr", null, h("th", null), h("th", null, MOTS.date), h("th", { class: "rb-num" }, MOTS.montant), h("th", { class: "rb-num" }, MOTS.commission))));
    const p = h("div", { class: "rb-page", lang: "en" }, entete(demande, !pages.length), table);
    pages.push(p);
    hote.append(p);
    return p;
  };
  let p = page();
  for (const bloc of blocs(demande.releve)) {
    table.append(...bloc);
    if (p.scrollHeight > p.clientHeight + 1 && table.tBodies.length > bloc.length) {
      for (const b of bloc) b.remove();
      p = page();
      table.append(...bloc);
    }
  }
  if (pages.length > 1) pages.forEach((x, i) => x.append(h("div", { class: "rb-numero" }, MOTS.page(i + 1, pages.length))));
  return pages;
}

export async function fabriquerPdf(demande, nom) {
  const { default: html2canvas } = await import("../../vendor/html2canvas.mjs");
  const hote = h("div", { class: "hote-releves banque", "aria-hidden": "true" });
  document.body.append(hote);
  try {
    const feuilles = composerReleve(hote, demande);
    if (feuilles.some((f) => f.scrollHeight > f.clientHeight + 1)) throw new Error(tr("Une page déborde et couperait une ligne. Aucun fichier n'est sorti : signalez-le."));
    const pages = [];
    for (const f of feuilles) {
      const toile = await html2canvas(f, { scale: 2, backgroundColor: "#ffffff", logging: false, width: LARGEUR, height: HAUTEUR, windowWidth: LARGEUR });
      const blob = await new Promise((ok, ko) => toile.toBlob((b) => (b ? ok(b) : ko(new Error(tr("Le PDF n'a pas pu être fabriqué.")))), "image/jpeg", 0.92));
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), largeur: toile.width, hauteur: toile.height });
    }
    return new File([construirePdf(pages, { titre: nom })], `${nom}.pdf`, { type: "application/pdf" });
  } finally {
    hote.remove();
  }
}

// ---- L'écran ----------------------------------------------------------------------------------------------------------------------------------------
const TEXTES = {
  texte: N_("Écrit tel quel dans le document : « {texte} »"),
  commission_prix: N_("{nom} : commission inconnue, le prix de vente du service manque"),
  commission_droits: N_("{nom} : commission inconnue, demandez à une personne qui gère la fiduciaire de faire ce relevé"),
  commission_devise: N_("{nom} : prix de vente en devise étrangère, notez-le converti dans l'écran Fiduciaire"),
  commission_sur_place: N_("{nom} : service noté payé sur place alors qu'un net est sorti du compte, corrigez le service ou le classement"),
  perte: N_("{nom} : vendu sous le net, la commission est négative"),
  adresse: N_("{nom} : adresse manquante"),
  partenaire: N_("Partenaire introuvable pour ce mouvement"),
  client: N_("Dossier introuvable pour ce paiement"),
};

function ligneManque(x, { argent, ouvrirMouvement }) {
  const m = x.mouvement;
  const quoi = tr(TEXTES[x.type === "commission" ? `commission_${x.raison}` : x.type], { texte: x.texte || "", nom: x.nom || tr("Partenaire") });
  const lien =
    x.type === "adresse" ? h("a", { class: "bouton secondaire petit", href: `#/partenaire/${x.partenaireId}` }, tr("Ouvrir le partenaire"))
    : x.raison === "droits" ? null
    : x.raison === "devise" ? h("a", { class: "bouton secondaire petit", href: "#/fiduciaire" }, tr("Ouvrir la fiduciaire"))
    : ["commission", "perte"].includes(x.type) && x.reservationId ? h("a", { class: "bouton secondaire petit", href: lienService((etat.brut.reservations || []).find((r) => r.id === x.reservationId) || {}) }, tr("Ouvrir le service"))
    : m ? h("button", { type: "button", class: "secondaire petit", onclick: () => ouvrirMouvement(m.id) }, tr("Ouvrir"))
    : null;
  return h("li", null, h("span", null, x.type === "adresse" || !m ? null : h("b", null, `${formatDate(m.date)}, ${argent(m.montant)} `), quoi), lien);
}

const gardes = new WeakMap();

export function blocReleveFiduciaire({ compte, periode, d, argent, ouvrirMouvement, voirATraiter }) {
  // Le taxi reste hors fiduciaire : ni depuis son menu, ni pour un compte qu'il tient.
  if (modeTaxi() || contexteEntreprise(compte.entite_id).modeTaxi()) return null;
  const nomMois = `${moisLong(`${periode}-01`)} ${periode.slice(0, 4)}`;
  const corps = h("div", { class: "rb-corps" }, h("p", { class: "aide" }, tr("Lecture de la banque…")));
  const bloc = h(
    "section",
    { class: "rb-bloc", "aria-labelledby": "rb-titre" },
    h("h2", { id: "rb-titre" }, tr("Relevé pour la fiduciaire")),
    h("p", { class: "aide" }, tr("Chaque mouvement du compte rangé par catégorie, les commissions, les soldes. Le PDF est en anglais.")),
    corps
  );
  const montrer = (releve) => {
    // Les mouvements à expliquer tiennent en une ligne : la liste existe déjà dans l'onglet Mouvements. Le reste se corrige point par point.
    const aExpliquer = releve.manques.filter((x) => x.type === "inexplique").length;
    const alertes = releve.manques.filter((x) => !["ecart", "inexplique"].includes(x.type));
    const ecart = releve.manques.find((x) => x.type === "ecart");
    const avertissements = [
      ecart ? tr("Le total ne retombe pas sur le solde de la banque (écart {montant}) : importez de nouveau le relevé.", { montant: argent(ecart.montant) }) : null,
      importPartiel(d.imp) ? tr("Le relevé a été importé avant la fin du mois : il peut manquer des lignes.") : null,
      aujourdhui() <= finDe(periode) ? tr("Le mois n'est pas fini : les chiffres vont encore bouger.") : null,
    ].filter(Boolean);
    const brouillon = !releve.definitif || importPartiel(d.imp) || aujourdhui() <= finDe(periode);
    const zone = h("div", { class: "actions gauche" });
    const nom = `bank-movements-${periode}${brouillon ? "-draft" : ""}`;
    const bouton = h("button", { type: "button", class: "principal" }, icone("telecharger"), brouillon ? tr("Créer un brouillon (PDF)") : tr("Créer le PDF"));
    bouton.addEventListener("click", async () => {
      bouton.disabled = true;
      const libelle = [...bouton.childNodes];
      bouton.replaceChildren(tr("Fabrication du PDF…"));
      try {
        const devise = String(compte.devise || "").toUpperCase();
        const fichier = await fabriquerPdf({ releve, periode, devise, brouillon, emetteur: emetteurDe(compte) }, nom);
        // Au téléphone le PDF part par la liste de partage, qui demande un second toucher ; au bureau il s'enregistre.
        if (partageFichiers([fichier]) && !matchMedia("(hover: hover)").matches) {
          zone.replaceChildren(
            h("button", { type: "button", class: "principal", onclick: async () => { const r = await partager([fichier]); if (r && r.erreur) enregistrer([fichier]); } }, tr("Envoyer le PDF")),
            h("button", { type: "button", class: "secondaire", onclick: () => enregistrer([fichier]) }, tr("Enregistrer"))
          );
        } else {
          enregistrer([fichier]);
          toast(tr("Relevé enregistré."));
        }
      } catch (err) {
        toast(err.message || String(err), true);
      } finally {
        bouton.disabled = false;
        bouton.replaceChildren(...libelle);
      }
    });
    zone.append(bouton);
    corps.replaceChildren(
      ...[
        h("p", { class: "rb-resume" }, [pluriel(releve.mouvements, N_("{n} mouvement"), N_("{n} mouvements")), tr("entrées {montant}", { montant: argent(releve.entrees) }), tr("sorties {montant}", { montant: argent(releve.sorties) }), tr("commissions {montant}", { montant: releve.commissions === null ? "—" : argent(releve.commissions) })].join(" · ")),
        ...avertissements.map((t) => h("p", { class: "rb-avertissement", role: "status" }, icone("alerte", 16), t)),
        aExpliquer ? h("p", { class: "rb-a-expliquer" }, h("span", null, pluriel(aExpliquer, N_("{n} mouvement à expliquer avant le PDF définitif."), N_("{n} mouvements à expliquer avant le PDF définitif."))), h("button", { type: "button", class: "secondaire petit", onclick: voirATraiter }, tr("Les expliquer"))) : null,
        releve.mouvements ? zone : h("p", { class: "aide" }, tr("Aucun mouvement en {mois}.", { mois: nomMois })),
        alertes.some((x) => BLOQUANTS.includes(x.type)) ? h("p", { class: "rb-avertissement" }, icone("alerte", 16), tr("Le PDF reste un brouillon tant qu'un partenaire, un client ou une commission manque.")) : null,
        alertes.length ? h("details", { class: "rb-manques", open: alertes.length <= 6 || null }, h("summary", null, pluriel(alertes.length, N_("{n} point à vérifier avant d'envoyer"), N_("{n} points à vérifier avant d'envoyer"))), h("ul", null, alertes.map((x) => ligneManque(x, { argent, ouvrirMouvement })))) : null,
      ].filter(Boolean)
    );
  };
  // L'écran se redessine à chaque geste : une lecture sert tant que les données du mois sont les mêmes.
  const deja = gardes.get(d);
  const lecture = deja || lire({ compte, periode, d });
  gardes.set(d, lecture);
  lecture.then(montrer, (err) => {
    gardes.delete(d);
    corps.replaceChildren(h("p", { class: "erreur", role: "alert" }, tr("Le relevé n'a pas pu être préparé : {erreur}", { erreur: err.message || String(err) })));
  });
  return bloc;
}
