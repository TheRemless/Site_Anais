// « Prix selon la saison et le groupe », dans la fiche d'un tarif : des périodes (dates, chaque année ou une seule fois) avec leur prix,
// prix enfant, supplément et nets ; des paliers (à partir de N personnes) ; « Vérifier un prix » pour une date et un groupe. Ce qui est vide
// garde le prix habituel. Le calcul est celui de partout (prix-calc.mjs).
import { h, champ, erreurChamp } from "../ui.mjs";
import { tr, pluriel, N_ } from "../i18n.mjs";
import { uid } from "../defauts.mjs";
import { lireMontant } from "../montant-calc.mjs";
import { montantEnDevise, formatNombre } from "../calc.mjs";
import { entreeMontant, montrerCompris, refuserMontant, refusSaisie } from "./champ-montant.mjs";
import { nombrePrix, saisonsDe, paliersDe, saisonContient, joursDeSaison, tarifAu, netAu } from "../prix-calc.mjs";
import { datesDePeriode, nomDePeriode, mentionDuJour } from "../tarif-infos-calc.mjs";
import { chargerListesCss } from "./listes-css.mjs";

const texte = (v) => (v === null || v === undefined ? "" : String(v));
const PAR_PERSONNE = ["pp", "ad"];
// Une date pour le champ d'une période annuelle (« MM-JJ ») : l'année en cours, une bissextile pour le 29 février.
const dateDeMoisJour = (md, annee) => `${md === "02-29" ? "2028" : annee}-${md}`;
const memesDates = (a, b) => !!a.annuel === !!b.annuel && a.du === b.du && a.au === b.au;

// `x` : le tarif ; `net` : sa ligne de nets ou null ; `nets` : la personne voit les nets ; `fige` : elle ne change pas les prix de vente.
// `unite()` : l'unité choisie dans la fiche ; `autres` : les autres tarifs (pour reprendre leurs dates) ; `supplement()` : le tarif « par
// personne supplémentaire » de celui-ci ou null ; `netDe(p)` : sa ligne de nets ; `base()` : { prix, enfant, net, netEnfant } saisis dans la fiche.
export function editeurVariantes({ x, net = null, nets = false, fige = false, unite, autres = [], supplement = () => null, netDe = () => null, base, devise, ajd }) {
  chargerListesCss();
  const annee = ajd.slice(0, 4);
  const d = x.details || {};
  const dn = (net && net.details) || {};
  const netsSaisons = new Map((Array.isArray(dn.saisons) ? dn.saisons : []).map((s) => [s.id, s]));
  const palierEtat = (t, ns) => {
    const n = (ns || []).find((y) => Number(y.de) === Number(t.de)) || {};
    return { de: texte(t.de), prix: texte(t.prix), enfant: texte(t.enfant), net: texte(n.net), netEnfant: texte(n.net_enfant), els: {} };
  };
  // Le supplément déjà réglé sur la même période (même identifiant, sinon mêmes dates).
  const periodeDuSupplement = (s) => {
    const sup = supplement();
    const liste = sup ? saisonsDe(sup) : [];
    return liste.find((y) => y.id === s.id) || liste.find((y) => memesDates(y, s)) || null;
  };
  const periodeEtat = (s, ouvert = false) => {
    const n = netsSaisons.get(s.id) || {};
    const sup = periodeDuSupplement(s);
    const netSup = sup ? (((netDe(supplement()) || {}).details || {}).saisons || []).find((y) => y.id === sup.id) || {} : {};
    return { id: s.id || uid(), avaitSupp: !!sup, nom: texte(s.nom), du: s.du || "", au: s.au || "", annuel: s.annuel !== false, prix: texte(s.prix), enfant: texte(s.enfant), net: texte(n.net), netEnfant: texte(n.net_enfant), supp: texte(sup && sup.prix), netSupp: texte(netSup.net), paliers: paliersDe(s).map((t) => palierEtat(t, n.paliers)), ouvert, els: {} };
  };
  const periodes = saisonsDe(x).map((s) => periodeEtat(s));
  const paliers = paliersDe(d).map((t) => palierEtat(t, dn.paliers));
  const departIds = new Set(periodes.map((p) => p.id));

  const liste = h("div", { class: "tp-liste" });
  const zonePaliers = h("div", { class: "tp-paliers-base" });
  const avis = h("ul", { class: "tp-avis", role: "status" });
  const essai = h("div", { class: "tp-essai-resultat", role: "status" });
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const essaiDate = h("input", { id: "tp-essai-date", type: "date", value: ajd, oninput: () => majEssai() });
  const essaiNb = h("input", { id: "tp-essai-nb", inputmode: "numeric", value: "2", autocomplete: "off", oninput: () => majEssai() });

  const enfantPermis = () => PAR_PERSONNE.includes(unite());
  const paliersPermis = () => unite() !== "sup";
  const argent = (v) => (devise() ? montantEnDevise(v, devise()) : formatNombre(v));
  const lu = (v) => lireMontant(v).valeur ?? null;

  const montant = (objet, cle, id, libelle, { lecture = fige, placeholder = "" } = {}) => {
    const c = entreeMontant({ id, value: objet[cle], placeholder, "aria-label": libelle });
    c.readOnly = !!lecture;
    c.addEventListener("input", () => {
      objet[cle] = c.value;
      erreur.textContent = "";
      majResumes();
    });
    objet.els[cle] = c;
    const bloc = champ(libelle, c);
    if (!lecture) montrerCompris(c, devise, lireMontant);
    return bloc;
  };
  const habituel = (v) => (lu(v) === null ? tr("habituel") : tr("habituel : {prix}", { prix: formatNombre(lu(v)) }));

  const lignePalier = (t, i, listeP, prefixe, redessiner) => {
    const de = h("input", { id: `${prefixe}-de-${i}`, inputmode: "numeric", value: t.de, autocomplete: "off", readonly: fige, "aria-label": tr("À partir de combien de personnes") });
    de.addEventListener("input", () => {
      t.de = de.value;
      erreurChamp(de, null);
      majResumes();
    });
    t.els.de = de;
    return h("div", { class: "tp-palier" },
      champ(tr("À partir de (personnes)"), de),
      montant(t, "prix", `${prefixe}-prix-${i}`, tr("Prix")),
      enfantPermis() ? montant(t, "enfant", `${prefixe}-enf-${i}`, tr("Prix enfant")) : null,
      nets ? montant(t, "net", `${prefixe}-net-${i}`, tr("Net"), { lecture: false }) : null,
      nets && enfantPermis() ? montant(t, "netEnfant", `${prefixe}-netenf-${i}`, tr("Net enfant"), { lecture: false }) : null,
      fige ? null : h("button", { type: "button", class: "lien danger-texte tp-retirer", "aria-label": tr("Retirer le palier à partir de {n} personnes", { n: t.de || "?" }), onclick: () => (listeP.splice(listeP.indexOf(t), 1), redessiner()) }, tr("Retirer"))
    );
  };
  const blocPaliers = (listeP, prefixe, redessiner) =>
    h("div", { class: "tp-paliers" },
      listeP.map((t, i) => lignePalier(t, i, listeP, prefixe, redessiner)),
      fige ? null : h("button", { type: "button", class: "secondaire tp-ajouter-palier", id: `${prefixe}-ajouter`, onclick: () => {
        const plus = listeP.length ? Math.max(...listeP.map((t) => Number(t.de) || 0)) + 2 : 4;
        listeP.push({ de: String(plus), prix: "", enfant: "", net: "", netEnfant: "", els: {} });
        redessiner();
        document.getElementById(`${prefixe}-prix-${listeP.length - 1}`)?.focus();
      } }, tr("Ajouter un palier de groupe")));

  const resumeDe = (p) => {
    const s = { ...p, id: p.id };
    const prix = lu(p.prix);
    return [p.du && p.au ? datesDePeriode(s) : tr("dates à choisir"), prix !== null ? argent(prix) : tr("prix habituel"), lu(p.enfant) !== null && enfantPermis() ? tr("enfant {prix}", { prix: argent(lu(p.enfant)) }) : "", p.paliers.length ? pluriel(p.paliers.length, N_("{n} palier"), N_("{n} paliers")) : ""].filter(Boolean).join(" · ");
  };

  const carte = (p, i) => {
    const titre = h("strong", null);
    const sous = h("small", null);
    p.els.titre = titre;
    p.els.sous = sous;
    const nom = h("input", { id: `tp-nom-${i}`, value: p.nom, maxlength: 60, autocomplete: "off", readonly: fige, placeholder: tr("Haute saison, Nouvel An…") });
    nom.addEventListener("input", () => ((p.nom = nom.value), majResumes()));
    const du = h("input", { id: `tp-du-${i}`, type: "date", readonly: fige, value: p.du ? (p.annuel ? dateDeMoisJour(p.du.slice(-5), annee) : p.du) : "" });
    const au = h("input", { id: `tp-au-${i}`, type: "date", readonly: fige, value: p.au ? (p.annuel ? dateDeMoisJour(p.au.slice(-5), annee) : p.au) : "" });
    p.els.du = du;
    p.els.au = au;
    const annuel = h("input", { id: `tp-annuel-${i}`, type: "checkbox", checked: p.annuel, disabled: fige });
    const prendre = () => {
      p.annuel = annuel.checked;
      p.du = du.value ? (p.annuel ? du.value.slice(5) : du.value) : "";
      p.au = au.value ? (p.annuel ? au.value.slice(5) : au.value) : "";
      erreurChamp(du, null);
      erreurChamp(au, null);
      majResumes();
    };
    for (const c of [du, au, annuel]) c.addEventListener("change", prendre);
    const sup = supplement();
    const det = h("details", { class: "tp-periode", open: p.ouvert },
      h("summary", null, h("span", { class: "tp-resume" }, titre, sous)),
      h("div", { class: "tp-corps" },
        champ(tr("Nom de la période"), nom),
        h("div", { class: "tp-grille" }, champ(tr("Du"), du), champ(tr("Au"), au)),
        h("label", { class: "case", for: `tp-annuel-${i}` }, annuel, tr("Revient chaque année")),
        h("div", { class: "tp-grille" },
          montant(p, "prix", `tp-prix-${i}`, tr("Prix de vente"), { placeholder: habituel(base().prix) }),
          enfantPermis() ? montant(p, "enfant", `tp-enf-${i}`, tr("Prix enfant"), { placeholder: habituel(base().enfant) }) : null,
          nets ? montant(p, "net", `tp-net-${i}`, tr("Net"), { lecture: false, placeholder: habituel(base().net) }) : null,
          nets && enfantPermis() ? montant(p, "netEnfant", `tp-netenf-${i}`, tr("Net enfant"), { lecture: false, placeholder: habituel(base().netEnfant) }) : null,
          sup ? montant(p, "supp", `tp-supp-${i}`, tr("Supplément par personne en plus"), { placeholder: habituel(texte(sup.prix_vente)) }) : null,
          sup && nets ? montant(p, "netSupp", `tp-netsupp-${i}`, tr("Net du supplément"), { lecture: false, placeholder: habituel(texte((netDe(sup) || {}).net)) }) : null
        ),
        paliersPermis() ? blocPaliers(p.paliers, `tp-p${i}`, () => dessiner(p)) : null,
        fige ? null : h("button", { type: "button", class: "lien danger-texte", onclick: () => (periodes.splice(periodes.indexOf(p), 1), dessiner()) }, tr("Retirer cette période"))
      )
    );
    det.addEventListener("toggle", () => (p.ouvert = det.open));
    return det;
  };

  // Le tarif tel qu'il serait enregistré (sans refus : ce qui ne se lit pas est ignoré), pour les avis et l'essai.
  const rond = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== "" && v !== undefined));
  const assembler = () => {
    const pl = (liste) => liste.filter((t) => Number(t.de) >= 1).map((t) => ({ vente: rond({ de: Number(t.de), prix: lu(t.prix), enfant: enfantPermis() ? lu(t.enfant) : null }), net: rond({ de: Number(t.de), net: lu(t.net), net_enfant: enfantPermis() ? lu(t.netEnfant) : null }) }));
    const pleines = periodes.filter((p) => p.du && p.au);
    const saisons = pleines.map((p) => {
      const ses = paliersPermis() ? pl(p.paliers) : [];
      return { ...rond({ id: p.id, nom: p.nom.trim(), du: p.du, au: p.au, annuel: p.annuel, prix: lu(p.prix), enfant: enfantPermis() ? lu(p.enfant) : null }), ...(ses.length ? { paliers: ses.map((t) => t.vente) } : {}) };
    });
    const netSaisons = pleines.map((p) => {
      const ses = paliersPermis() ? pl(p.paliers).filter((t) => Object.keys(t.net).length > 1) : [];
      return { ...rond({ id: p.id, net: lu(p.net), net_enfant: enfantPermis() ? lu(p.netEnfant) : null }), ...(ses.length ? { paliers: ses.map((t) => t.net) } : {}) };
    }).filter((s) => Object.keys(s).length > 1);
    const basePaliers = paliersPermis() ? pl(paliers) : [];
    const netPaliers = basePaliers.map((t) => t.net).filter((t) => Object.keys(t).length > 1);
    return { saisons, netSaisons, paliers: basePaliers.map((t) => t.vente), netPaliers };
  };
  const essaiTarif = () => {
    const v = assembler();
    const b = base();
    const details = { ...(lu(b.enfant) !== null && enfantPermis() ? { enfant: lu(b.enfant) } : {}), saisons: v.saisons, paliers: v.paliers };
    return { tarif: { id: x.id || "essai", unite: unite(), prix_vente: lu(b.prix), details }, ligneNet: { net: lu(b.net), net_enfant: lu(b.netEnfant), details: { saisons: v.netSaisons, paliers: v.netPaliers } } };
  };

  function majEssai() {
    const { tarif, ligneNet } = essaiTarif();
    const quand = { date: essaiDate.value, personnes: Number(essaiNb.value) || null };
    const jour = tarifAu(tarif, quand);
    const netJour = nets ? netAu(tarif, ligneNet, quand) : null;
    const mention = mentionDuJour(tarif, quand);
    const enfant = enfantPermis() ? nombrePrix(jour.details.enfant) : null;
    essai.replaceChildren(
      h("strong", null, jour.prix_vente === null || jour.prix_vente === undefined ? tr("prix à saisir") : argent(jour.prix_vente)),
      enfant !== null ? h("span", null, tr("enfant {prix}", { prix: argent(enfant) })) : null,
      netJour && nombrePrix(netJour.net) !== null ? h("span", null, tr("net {prix}", { prix: argent(nombrePrix(netJour.net)) })) : null,
      h("span", { class: "doux" }, mention || tr("prix habituel"))
    );
  }

  function majResumes() {
    for (const p of periodes) {
      if (!p.els.titre) continue;
      p.els.titre.textContent = p.nom.trim() || tr("Période sans nom");
      p.els.sous.textContent = resumeDe(p);
    }
    const lignes = [];
    const pleines = periodes.filter((p) => p.du && p.au);
    for (let i = 0; i < pleines.length; i++) {
      for (let j = i + 1; j < pleines.length; j++) {
        const [a, b] = [pleines[i], pleines[j]];
        if (!seChevauchent(a, b, annee)) continue;
        lignes.push(tr("« {a} » et « {b} » ont des jours en commun : la plus précise l'emporte (une année précise avant une période annuelle, puis la plus courte).", { a: nomDePeriode(a), b: nomDePeriode(b) }));
      }
    }
    // Vente au net ou dessous : signalé, jamais bloqué.
    if (nets) for (const p of pleines) {
      const vente = lu(p.prix) ?? lu(base().prix);
      const n = lu(p.net) ?? lu(base().net);
      if (vente !== null && n !== null && vente > 0 && vente <= n) lignes.push(tr("« {a} » : le prix de vente ne dépasse pas le net.", { a: nomDePeriode(p) }));
    }
    avis.replaceChildren(...lignes.slice(0, 5).map((t) => h("li", null, t)));
    avis.hidden = !lignes.length;
    majEssai();
  }

  function dessiner(ouverte = null) {
    if (ouverte) ouverte.ouvert = true;
    const sup = supplement();
    liste.replaceChildren(...periodes.map((p, i) => carte(p, i)), ...(periodes.length ? [] : [h("p", { class: "vide-court" }, tr("Aucune période : le prix habituel vaut toute l'année."))]),
      ...(sup && periodes.length ? [h("p", { class: "aide" }, tr("Le supplément s'enregistre sur « {libelle} », avec les mêmes dates.", { libelle: sup.libelle }))] : []));
    zonePaliers.replaceChildren(...(paliersPermis() ? [h("p", { class: "aide" }, tr("Le prix change selon le nombre de personnes, hors période. Les bébés ne comptent pas.")), blocPaliers(paliers, "tp-base", () => dessiner())] : []));
    majResumes();
  }

  const nouvelle = () => {
    const p = { id: uid(), nom: "", du: "", au: "", annuel: true, prix: "", enfant: "", net: "", netEnfant: "", supp: "", netSupp: "", paliers: [], ouvert: true, els: {} };
    periodes.push(p);
    dessiner();
    document.getElementById(`tp-nom-${periodes.length - 1}`)?.focus();
  };
  // Reprendre les noms et les dates d'un autre tarif (les prix restent à saisir) : une saison vaut souvent pour tout un partenaire.
  const modeles = autres.filter((p) => p.id !== x.id && saisonsDe(p).length);
  const reprendre = !fige && modeles.length
    ? h("select", { id: "tp-reprendre", onchange: (e) => {
        const p = modeles.find((y) => y.id === e.target.value);
        e.target.value = "";
        if (!p) return;
        for (const s of saisonsDe(p)) if (!periodes.some((y) => memesDates(y, s))) periodes.push({ ...periodeEtat({ id: s.id, nom: s.nom, du: s.du, au: s.au, annuel: !!s.annuel }, true), prix: "", enfant: "", net: "", netEnfant: "" });
        dessiner();
      } }, h("option", { value: "" }, tr("Reprendre les dates d'un autre tarif")), modeles.map((p) => h("option", { value: p.id }, p.libelle)))
    : null;

  const noeud = h("fieldset", { class: "tp", id: "tp" },
    h("legend", null, tr("Prix selon la saison et le groupe")),
    fige ? h("p", { class: "aide" }, tr("Les prix des périodes sont réservés à qui a le droit « Modifier les prix de vente ».")) : h("p", { class: "aide" }, tr("La date du service décide. Un champ vide garde le prix habituel. Les réservations, devis et factures déjà faits ne changent pas.")),
    liste,
    fige ? null : h("div", { class: "tp-actions" }, h("button", { type: "button", class: "secondaire", id: "tp-ajouter", onclick: nouvelle }, tr("Ajouter une période")), reprendre),
    avis,
    zonePaliers,
    h("details", { class: "tp-essai" }, h("summary", null, tr("Vérifier un prix")), h("div", { class: "tp-grille" }, champ(tr("Date du service"), essaiDate), champ(tr("Personnes"), essaiNb)), essai),
    erreur
  );
  dessiner();

  // Lit la saisie. Rend null (la raison est affichée, le champ a le focus) ou { details, netDetails, supplement }.
  const lire = () => {
    erreur.textContent = "";
    const refus = (p, el, message) => {
      if (p) {
        p.ouvert = true;
        const det = p.els.titre && p.els.titre.closest("details");
        if (det) det.open = true;
      }
      if (el) (erreurChamp(el, message), el.focus());
      erreur.textContent = message;
      return null;
    };
    const montantsLus = (objet, cles, p) => {
      for (const k of cles) {
        const c = objet.els[k];
        if (!c || c.readOnly || !c.isConnected) continue;
        const r = lireMontant(objet[k]);
        if (r.erreur && r.erreur !== "vide") {
          if (p) p.ouvert = true;
          const det = c.closest("details");
          if (det) det.open = true;
          refuserMontant(c, refusSaisie(objet[k], r.erreur));
          return false;
        }
      }
      return true;
    };
    const verifierPaliers = (listeP, p) => {
      const vus = new Set();
      for (const t of listeP) {
        if (!/^\d{1,3}$/.test(String(t.de).trim()) || Number(t.de) < 1) return refus(p, t.els.de, tr("Indiquez à partir de combien de personnes."));
        if (vus.has(Number(t.de))) return refus(p, t.els.de, tr("Deux paliers commencent au même nombre de personnes."));
        vus.add(Number(t.de));
        if (!montantsLus(t, ["prix", "enfant", "net", "netEnfant"], p)) return null;
        if (lu(t.prix) === null && lu(t.enfant) === null && lu(t.net) === null && lu(t.netEnfant) === null) return refus(p, t.els.prix, tr("Indiquez le prix de ce palier, ou retirez-le."));
      }
      return true;
    };
    for (const p of periodes) {
      if (!montantsLus(p, ["prix", "enfant", "net", "netEnfant", "supp", "netSupp"], p)) return null;
      if (!p.du) return refus(p, p.els.du, tr("Indiquez les deux dates de la période."));
      if (!p.au) return refus(p, p.els.au, tr("Indiquez les deux dates de la période."));
      if (!p.annuel && p.au < p.du) return refus(p, p.els.au, tr("La date de fin est avant la date de début."));
      if (verifierPaliers(paliersPermis() ? p.paliers : [], p) !== true) return null;
      const rempli = [p.prix, p.enfant, p.net, p.netEnfant, p.supp, p.netSupp].some((v) => lu(v) !== null) || (paliersPermis() && p.paliers.length);
      if (!rempli) return refus(p, p.els.prix, tr("Indiquez au moins un prix pour cette période, ou retirez-la."));
    }
    if (verifierPaliers(paliersPermis() ? paliers : [], null) !== true) return null;
    const v = assembler();
    const details = { ...(v.saisons.length ? { saisons: v.saisons } : {}), ...(v.paliers.length ? { paliers: v.paliers } : {}) };
    const netDetails = { ...(v.netSaisons.length ? { saisons: v.netSaisons } : {}), ...(v.netPaliers.length ? { paliers: v.netPaliers } : {}) };
    return { details, netDetails, supplement: supplement() && !fige ? periodes.map((p) => ({ id: p.id, nom: p.nom.trim(), du: p.du, au: p.au, annuel: p.annuel, avait: p.avaitSupp, prix: lu(p.supp), net: lu(p.netSupp) })) : null, departIds };
  };
  return { noeud, lire, majUnite: () => dessiner(), majBase: () => majResumes() };
}

// Deux périodes ont-elles un jour en commun ? Parcourt la plus courte, jour par jour (400 au plus), sur les années utiles.
function seChevauchent(a, b, annee) {
  const [court, long] = joursDeSaison(a) <= joursDeSaison(b) ? [a, b] : [b, a];
  const debut = court.annuel ? `${long.annuel ? annee : long.du.slice(0, 4)}-${court.du.slice(-5)}` : court.du;
  const t0 = Date.parse(`${debut.endsWith("02-29") ? `2028-02-29` : debut}T00:00:00Z`);
  const n = Math.min(joursDeSaison(court), 400);
  for (let i = 0; i < n; i++) if (saisonContient(long, new Date(t0 + i * 86400000).toISOString().slice(0, 10))) return true;
  return false;
}

// Le tarif « par personne supplémentaire » reçoit les mêmes périodes que son tarif de base (`lignes` : ce que rend `lire().supplement`).
// Seules les périodes du tarif de base sont touchées. `nets` : la personne voit les nets (sinon ceux du supplément restent tels quels).
// Rend { saisons, netSaisons } à écrire, ou null quand rien ne change.
export function periodesDuSupplement(sup, netSup, lignes, departIds, { nets = true } = {}) {
  const avant = saisonsDe(sup).map((s) => ({ ...s }));
  const netsAvant = ((((netSup || {}).details || {}).saisons) || []).map((s) => ({ ...s }));
  let saisons = avant.map((s) => ({ ...s }));
  let netSaisons = netsAvant.map((s) => ({ ...s }));
  const trouver = (l) => saisons.find((s) => s.id === l.id) || saisons.find((s) => memesDates(s, l));
  const gardees = new Set(lignes.map((l) => l.id));
  // Une période retirée du tarif de base quitte aussi le supplément.
  for (const id of departIds) if (!gardees.has(id)) (saisons = saisons.filter((s) => s.id !== id)), (netSaisons = netSaisons.filter((s) => s.id !== id));
  for (const l of lignes) {
    let s = trouver(l);
    if (l.prix === null && l.net === null) {
      // Plus de supplément pour cette période : celle qu'on a vue dans la fiche, ou venue d'elle, s'en va.
      if (s && (l.avait || s.id === l.id)) {
        saisons = saisons.filter((y) => y !== s);
        netSaisons = netSaisons.filter((y) => y.id !== s.id);
      }
      continue;
    }
    if (!s) saisons.push((s = { id: l.id }));
    Object.assign(s, { ...(l.nom ? { nom: l.nom } : {}), du: l.du, au: l.au, annuel: l.annuel });
    if (l.prix === null) delete s.prix;
    else s.prix = l.prix;
    if (!nets) continue;
    netSaisons = netSaisons.filter((y) => y.id !== s.id);
    if (l.net !== null) netSaisons.push({ id: s.id, net: l.net });
  }
  const meme = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  return meme(saisons, avant) && meme(netSaisons, netsAvant) ? null : { saisons, netSaisons };
}
