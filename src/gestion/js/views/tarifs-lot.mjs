// Plusieurs tarifs à la fois (14.12.2026) : hausse ou baisse avec arrondi, genre, groupe, masquer, avec le tableau avant et après, puis
// « Annuler ». Déplacer ou copier des tarifs vers un autre partenaire. Jamais une réservation ni un document. Chargé à la demande.
import { etat, peut, permissionsDe, reglages, modeTaxi, netPrestation, nomPartenaire } from "../etat.mjs";
import { h, champ, modal, toast, erreurChamp } from "../ui.mjs";
import { entreeMontant, montrerCompris, montantDuChamp } from "./champ-montant.mjs";
import { lireMontant } from "../montant-calc.mjs";
import { tr, pluriel, N_ } from "../i18n.mjs";
import { prix, voitNets } from "./prix.mjs";
import { genresService, genresProposes } from "../genres-service-calc.mjs";
import { preparerLot, inverserLot, PAS_ARRONDI } from "../lot-tarifs-calc.mjs";
import { PRODUITS_SITE } from "../site-produits.mjs";
import { executer, lire, messageRefusCorrection, chargerStyle } from "./corrections.mjs";
import { raison, estDroit, correspondanceGenres, nomEntreprise, entreprisesCibles } from "./corrections-partenaire.mjs";

const NOMS = { prix_vente: N_("Vente"), enfant: N_("Enfant"), net: N_("Net"), net_enfant: N_("Net enfant"), genre: N_("Genre"), groupe: N_("Groupe"), actif: N_("Proposé") };
const PRIX = new Set(["prix_vente", "enfant", "net", "net_enfant"]);

// ---- Annuler la dernière modification ------------------------------------------------------------------------------
// Gardée tant que Gestion reste ouvert (sessionStorage : des prix nets n'ont rien à faire sur l'appareil après).
const cleDernier = () => `gestion-lot-tarifs:${etat.entiteId}:${(etat.session || {}).id}`;
export function dernierLot() {
  try {
    return JSON.parse(sessionStorage.getItem(cleDernier()) || "null");
  } catch {
    return null;
  }
}
export function oublierLot() {
  try {
    sessionStorage.removeItem(cleDernier());
  } catch {
    // stockage refusé : « Annuler » reste dans le message
  }
}
function garderLot(lignes) {
  try {
    sessionStorage.setItem(cleDernier(), JSON.stringify({ quand: new Date().toISOString(), entite: etat.entiteId, lignes }));
  } catch {
    // stockage refusé : « Annuler » reste dans le message
  }
}

export async function annulerLot(lot, apres) {
  try {
    const r = await executer("tarifs_en_lot", { p_entite: lot.entite, p_lignes: inverserLot(lot.lignes), p_strict: false });
    oublierLot();
    toast(r.sautes.length ? pluriel(r.sautes.length, N_("Annulé. {n} tarif modifié depuis n'a pas été touché."), N_("Annulé. {n} tarifs modifiés depuis n'ont pas été touchés.")) : tr("Annulé : les valeurs d'avant sont revenues."), !!r.sautes.length);
    apres();
  } catch (err) {
    toast(messageRefusCorrection(err), true);
  }
}

const idsSurLeSite = () => new Set(PRODUITS_SITE.flatMap((p) => (p.options || []).flatMap((o) => (o.tarifs || []).map((t) => t.prestation)).concat((p.tarifs || []).map((t) => t.prestation))));

// ---- Modifier ------------------------------------------------------------------------------------------------------
export function ouvrirModifierTarifs(ids, apres, depart = {}) {
  chargerStyle();
  const choisis = etat.db.prestations.filter((x) => ids.has(x.id));
  if (!choisis.length) return toast(tr("Cochez au moins un tarif."), true);
  const nets = voitNets() && !modeTaxi();
  const peutPrix = peut("partenaires.prix");
  const netDe = (x) => (nets ? netPrestation(x) : null);
  const devise = reglages().devise || "";

  const sens = h("select", { id: "lt-sens" }, h("option", { value: "" }, tr("Ne pas changer")), h("option", { value: "1" }, tr("Augmenter")), h("option", { value: "-1" }, tr("Baisser")));
  const mode = h("select", { id: "lt-mode", "aria-label": tr("En pour cent ou en montant") }, h("option", { value: "pct" }, "%"), h("option", { value: "montant" }, devise || tr("Montant")));
  const valeur = entreeMontant({ id: "lt-valeur", value: "" });
  const pas = h("select", { id: "lt-pas" }, PAS_ARRONDI.map((v) => h("option", { value: String(v) }, v === 0.01 ? tr("Sans arrondi") : tr("À {pas} près", { pas: String(v) }))));
  pas.value = "0.01";
  const haut = h("input", { type: "checkbox", id: "lt-haut" });
  const champsPrix = [
    peutPrix ? ["prix_vente", tr("Prix de vente"), true] : null,
    peutPrix ? ["enfant", tr("Prix enfant"), true] : null,
    nets ? ["net", tr("Prix net"), !peutPrix] : null,
    nets ? ["net_enfant", tr("Net enfant"), !peutPrix] : null,
  ].filter(Boolean).map(([cle, libelle, coche]) => ({ cle, case: h("input", { type: "checkbox", id: `lt-c-${cle}`, checked: coche }), libelle }));
  const detailPrix = h("div", { class: "cr-prix" },
    h("div", { class: "grille-form compacte" }, champ(tr("De combien"), valeur), champ(tr("En"), mode), champ(tr("Arrondi"), pas)),
    h("label", { class: "case", for: "lt-haut" }, haut, tr("Toujours arrondir vers le haut")),
    h("fieldset", { class: "cr-quels" }, h("legend", null, tr("Quels prix")), champsPrix.map((c) => h("label", { class: "case", for: c.case.id }, c.case, c.libelle))));

  const genres = genresProposes(genresService(reglages()));
  const genre = h("select", { id: "lt-genre" }, h("option", { value: "" }, tr("Ne pas changer")), h("option", { value: "-" }, tr("Aucun genre")), genres.map((g) => h("option", { value: g.cle }, g.nom)));
  const groupes = [...new Set(etat.db.prestations.map((x) => x.groupe).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const groupe = h("input", { id: "lt-groupe", list: "lt-groupes", placeholder: tr("Laisser tel quel"), maxlength: 80 });
  const actif = h("select", { id: "lt-actif" }, h("option", { value: "" }, tr("Ne pas changer")), h("option", { value: "non" }, tr("Masquer")), h("option", { value: "oui" }, tr("Proposer à nouveau")));
  if (depart.actif !== undefined) actif.value = depart.actif ? "oui" : "non";

  const bilan = h("p", { class: "cr-bilan", role: "status" });
  const tableau = h("div", { class: "cr-avant-apres" });
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const bouton = h("button", { class: "principal", type: "submit", disabled: true });
  let pret = null;

  // La hausse saisie : null quand il n'y en a pas, undefined quand elle est illisible.
  const regle = (dire = false) => {
    if (!sens.value) return null;
    const texte = valeur.value.trim();
    if (!texte) return null;
    let v;
    if (mode.value === "pct") {
      v = /^\d+([.,]\d+)?$/.test(texte) ? Number(texte.replace(",", ".")) : NaN;
      if (!(v >= 0 && v <= 1000)) return dire && erreurChamp(valeur, tr("Saisissez un nombre.")), undefined;
    } else {
      const lu = lireMontant(texte);
      if (lu.erreur) return dire && montantDuChamp(valeur, lireMontant), undefined;
      v = lu.valeur;
    }
    if (dire) erreurChamp(valeur, null);
    return { sens: Number(sens.value), mode: mode.value, valeur: v, pas: Number(pas.value), haut: haut.checked };
  };
  const montrerValeur = (cle, v) => (v === null || v === undefined || v === "" ? "—" : PRIX.has(cle) ? prix(v) : cle === "actif" ? (v ? tr("Oui") : tr("Non")) : cle === "genre" ? (genres.find((g) => g.cle === v) || {}).nom || "—" : v);

  const calculer = () => {
    detailPrix.hidden = !sens.value;
    valeur.parentNode.classList.toggle("sans-compris", mode.value === "pct");
    const r = regle();
    const champs = champsPrix.filter((c) => c.case.checked).map((c) => c.cle);
    const changement = {
      prix: r && champs.length ? { regle: r, champs } : null,
      genre: genre.value === "" ? undefined : genre.value === "-" ? null : genre.value,
      groupe: groupe.value.trim() === "" ? undefined : groupe.value.trim(),
      actif: actif.value === "" ? undefined : actif.value === "oui",
    };
    const rien = !changement.prix && changement.genre === undefined && changement.groupe === undefined && changement.actif === undefined;
    const p = preparerLot(choisis, netDe, changement);
    pret = rien || r === undefined || p.negatifs || !p.lignes.length ? null : p;
    bouton.disabled = !pret;
    bouton.textContent = pret ? pluriel(pret.lignes.length, N_("Appliquer à {n} tarif"), N_("Appliquer à {n} tarifs")) : tr("Appliquer");
    const site = idsSurLeSite();
    const surSite = p.lignes.filter((l) => site.has(l.id) && Object.keys(l.valeurs).some((k) => k === "prix_vente" || k === "enfant")).length;
    bilan.replaceChildren(
      ...(rien ? [tr("Choisissez ce qui change : rien n'est écrit avant « Appliquer ».")] : [
        pluriel(p.lignes.length, N_("{n} tarif change"), N_("{n} tarifs changent")),
        p.inchanges ? `, ${pluriel(p.inchanges, N_("{n} reste tel quel"), N_("{n} restent tels quels"))}` : "",
        p.sansPrix ? `. ${pluriel(p.sansPrix, N_("{n} sans prix ou offert n'est pas recalculé"), N_("{n} sans prix ou offerts ne sont pas recalculés"))}` : "",
        ".",
      ]),
      ...(p.negatifs ? [h("strong", { class: "erreur-form" }, ` ${tr("Cette baisse rend des prix négatifs.")}`)] : []),
      ...(surSite ? [h("span", { class: "cr-site" }, pluriel(surSite, N_("{n} de ces tarifs est affiché sur le site web : le site ne change pas tout seul."), N_("{n} de ces tarifs sont affichés sur le site web : le site ne change pas tout seul.")))] : [])
    );
    tableau.replaceChildren(
      ...(rien || !p.lignes.length ? [] : [h("table", { class: "cr-table" },
        h("thead", null, h("tr", null, h("th", { scope: "col" }, tr("Tarif")), h("th", { scope: "col" }, tr("Avant")), h("th", { scope: "col" }, tr("Après")))),
        h("tbody", null, p.lignes.map((l) => {
          const x = choisis.find((y) => y.id === l.id);
          const cles = Object.keys(l.valeurs);
          const colonne = (source) => h("td", null, cles.map((k) => h("span", { class: "cr-valeur" }, h("small", null, `${tr(NOMS[k])} `), String(montrerValeur(k, source[k])))));
          return h("tr", null, h("td", null, h("strong", null, l.libelle), h("small", { class: "cr-sous" }, nomPartenaire(x.partenaire_id))), colonne(l.attendu), colonne(l.valeurs));
        })))])
    );
  };

  const form = h("form", {
    class: "modal-corps",
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      erreur.textContent = "";
      if (regle(true) === undefined || !pret) return;
      const lignes = pret.lignes.map(({ id, libelle, attendu, valeurs }) => ({ id, libelle, attendu, valeurs }));
      const entite = etat.entiteId;
      try {
        const r = await executer("tarifs_en_lot", { p_entite: entite, p_lignes: lignes, p_strict: true });
        garderLot(lignes);
        fermer();
        apres();
        toast(pluriel(r.modifies, N_("{n} tarif modifié."), N_("{n} tarifs modifiés.")), false, { action: tr("Annuler"), faire: () => annulerLot({ entite, lignes }, apres) });
      } catch (err) {
        erreur.textContent = messageRefusCorrection(err);
      }
    },
  },
    h("p", { class: "aide" }, pluriel(choisis.length, N_("{n} tarif coché. Les réservations, factures et vouchers déjà faits ne changent pas."), N_("{n} tarifs cochés. Les réservations, factures et vouchers déjà faits ne changent pas."))),
    champsPrix.length ? champ(tr("Prix"), sens) : null,
    champsPrix.length ? detailPrix : null,
    h("div", { class: "grille-form" }, genres.length ? champ(tr("Genre de service"), genre) : null, champ(tr("Groupe"), [groupe, h("datalist", { id: "lt-groupes" }, groupes.map((g) => h("option", { value: g })))]), champ(tr("Proposé pour les nouvelles saisies"), actif)),
    bilan,
    tableau,
    erreur,
    h("div", { class: "actions" }, bouton)
  );
  form.addEventListener("input", calculer);
  form.addEventListener("change", calculer);
  montrerCompris(valeur, () => (mode.value === "montant" ? reglages().devise : ""), lireMontant);
  calculer();
  const fermer = modal(tr("Modifier plusieurs tarifs"), form, { large: true });
  return fermer;
}

// ---- Déplacer ou copier --------------------------------------------------------------------------------------------
export function ouvrirDeplacerTarifs(ids, apres) {
  chargerStyle();
  const choisis = etat.db.prestations.filter((x) => ids.has(x.id));
  if (!choisis.length) return toast(tr("Cochez au moins un tarif."), true);
  const de = etat.entiteId;
  const partenairesDe = (e) => (etat.brut.partenaires || []).filter((p) => p.entite_id === e && p.actif !== false && !(choisis.length === 1 && p.id === choisis[0].partenaire_id)).sort((a, b) => a.nom.localeCompare(b.nom));
  const entreprises = [{ id: de, nom: nomEntreprise(de) }, ...entreprisesCibles(de)].filter((e) => permissionsDe(e.id).includes("partenaires.ecrire"));
  const cible = h("select", { id: "lt-cible" }, h("option", { value: "" }, tr("Choisir le partenaire")), entreprises.flatMap((e) => partenairesDe(e.id).map((p) => h("option", { value: p.id }, e.id === de ? p.nom : `${p.nom} · ${e.nom}`))));
  const zone = h("div", { class: "cr-apercu", "aria-live": "polite" });
  const origines = choisis.map((x) => [x.id, x.partenaire_id]);
  let tour = 0;
  let copie = null;

  const dessiner = async () => {
    const moi = ++tour;
    zone.replaceChildren();
    const p = (etat.brut.partenaires || []).find((x) => x.id === cible.value);
    if (!p) return;
    const vers = p.entite_id;
    const { genres, perdus } = vers === de ? { genres: {}, perdus: [] } : correspondanceGenres(choisis, de, vers);
    let a;
    try {
      a = await lire("transferer_tarifs", { p_ids: [...ids], p_vers: p.id, p_apercu: true });
    } catch (err) {
      if (moi === tour) zone.replaceChildren(h("p", { class: "erreur-form" }, messageRefusCorrection(err)));
      return;
    }
    if (moi !== tour) return;
    const deplacable = !a.deplacer.length;
    const bloquantCopie = a.copier.filter((b) => b.code !== "droit_masquer");
    const enCopie = copie === null ? !deplacable : copie || !deplacable;
    const masquer = h("input", { type: "checkbox", id: "lt-masquer", checked: !deplacable && !a.copier.some((b) => b.code === "droit_masquer") });
    if (a.copier.some((b) => b.code === "droit_masquer")) masquer.disabled = true;
    const erreur = h("p", { class: "erreur-form", role: "alert" });
    const geste = (copier, libelle) => h("button", { class: "principal", type: "button", disabled: copier ? bloquantCopie.length > 0 : !deplacable, onclick: async () => {
      erreur.textContent = "";
      try {
        const r = await executer("transferer_tarifs", { p_ids: [...ids], p_vers: p.id, p_copier: copier, p_genres: genres, p_masquer: copier && masquer.checked });
        fermer();
        apres();
        const retour = !copier && vers === de && !r.detachees && origines.every(([, pid]) => pid);
        toast(copier ? pluriel(r.tarifs, N_("{n} tarif copié chez {nom}."), N_("{n} tarifs copiés chez {nom}."), { nom: p.nom }) : pluriel(r.tarifs, N_("{n} tarif déplacé chez {nom}."), N_("{n} tarifs déplacés chez {nom}."), { nom: p.nom }), false, retour ? {
          action: tr("Annuler"),
          faire: async () => {
            try {
              for (const pid of new Set(origines.map(([, x]) => x))) {
                const siens = origines.filter(([, x]) => x === pid).map(([id]) => id);
                await executer("transferer_tarifs", { p_ids: siens, p_vers: pid });
              }
              toast(tr("Annulé : les tarifs sont revenus."));
              apres();
            } catch (err) {
              toast(messageRefusCorrection(err), true);
            }
          },
        } : {});
      } catch (err) {
        erreur.textContent = messageRefusCorrection(err);
      }
    } }, libelle);
    const nom = p.nom;
    const bascule = deplacable && !bloquantCopie.length ? h("button", { class: "secondaire", type: "button", onclick: () => ((copie = !enCopie), dessiner()) }, enCopie ? tr("Déplacer plutôt") : tr("Copier plutôt")) : null;
    zone.replaceChildren(
      ...[
        a.options ? h("p", { class: "aide" }, pluriel(a.options, N_("{n} option de ces services part avec eux."), N_("{n} options de ces services partent avec eux."))) : null,
        a.detachees && !enCopie ? h("p", { class: "aide" }, pluriel(a.detachees, N_("{n} lien d'option entre deux tarifs séparés sera retiré."), N_("{n} liens d'option entre des tarifs séparés seront retirés."))) : null,
        !deplacable ? h("div", { class: "cr-blocage" },
          h("p", null, h("strong", null, tr("Ces tarifs ne peuvent pas être déplacés :"))),
          h("ul", { class: "liste-regles" }, a.deplacer.map((b) => h("li", null, b.code === "reservations" ? pluriel(b.n, N_("{n} tarif est utilisé par une réservation : {noms}"), N_("{n} tarifs sont utilisés par des réservations : {noms}"), { noms: a.utilises.join(", ") }) : raison(b)))),
          !bloquantCopie.length && a.deplacer.some((b) => !estDroit(b)) ? h("p", null, tr("Copiez-les plutôt : les réservations gardent les anciens tarifs, que vous pouvez masquer.")) : null) : null,
        enCopie && bloquantCopie.length ? h("ul", { class: "liste-regles cr-blocage" }, bloquantCopie.map((b) => h("li", null, raison(b)))) : null,
        enCopie && !bloquantCopie.length ? h("label", { class: "case", for: "lt-masquer" }, masquer, tr("Masquer les tarifs d'origine")) : null,
        a.devise_de && a.devise_vers && a.devise_de !== a.devise_vers ? h("p", { class: "bandeau-info" }, tr("Les prix sont en {de} et seront lus en {vers} : les montants ne sont pas convertis.", { de: a.devise_de, vers: a.devise_vers })) : null,
        perdus.length ? h("p", { class: "aide" }, tr("Genre absent chez {entreprise} : {noms}. Les tarifs concernés le perdent, leur famille reste.", { entreprise: nomEntreprise(vers), noms: perdus.join(", ") })) : null,
        erreur,
        h("div", { class: "actions" }, bascule, geste(enCopie, enCopie ? pluriel(a.tarifs, N_("Copier {n} tarif chez {nom}"), N_("Copier {n} tarifs chez {nom}"), { nom }) : pluriel(a.tarifs, N_("Déplacer {n} tarif chez {nom}"), N_("Déplacer {n} tarifs chez {nom}"), { nom }))),
      ].filter(Boolean)
    );
  };
  cible.addEventListener("change", () => ((copie = null), dessiner()));
  const corps = h("div", { class: "modal-corps" },
    h("p", { class: "aide" }, choisis.length === 1 ? tr("« {libelle} » : choisissez le partenaire qui doit l'avoir.", { libelle: choisis[0].libelle }) : pluriel(choisis.length, N_("{n} tarif coché : choisissez le partenaire qui doit l'avoir."), N_("{n} tarifs cochés : choisissez le partenaire qui doit les avoir."))),
    champ(tr("Partenaire d'arrivée"), cible),
    zone);
  const fermer = modal(tr("Déplacer ou copier"), corps, { large: true });
  return fermer;
}
