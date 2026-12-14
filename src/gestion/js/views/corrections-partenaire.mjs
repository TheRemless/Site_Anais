// Corriger une fiche partenaire (14.12.2026) : la changer d'entreprise (créée au mauvais endroit) ou la fusionner avec sa copie en double.
// Le geste est toujours montré avant d'être fait. Chargé à l'ouverture.
import { etat, permissionsDe, entitesAccessibles, reglagesDe, changerEntite, naviguer } from "../etat.mjs";
import { h, champ, modal, toast } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { tr, pluriel, N_ } from "../i18n.mjs";
import { typesPartenaires, typeDuPartenaire, nomType, CLE_AUTRE } from "../types-partenaires-calc.mjs";
import { genresService, genresProposes } from "../genres-service-calc.mjs";
import { fusionFiches, doublonsPartenaire } from "../fusion-partenaires-calc.mjs";
import { executer, lire, messageRefusCorrection, chargerStyle, recuperer } from "./corrections.mjs";

const simple = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
export const nomEntreprise = (id) => ((etat.brut.entites || []).find((e) => e.id === id) || {}).nom || "";
const organisationDe = (id) => ((etat.brut.entites || []).find((e) => e.id === id) || {}).organisation_id;

// Les autres entreprises de la même organisation où la personne peut écrire des partenaires.
export const entreprisesCibles = (deId) => entitesAccessibles().filter((e) => e.id !== deId && organisationDe(e.id) === organisationDe(deId) && permissionsDe(e.id).includes("partenaires.ecrire"));

// Ce qui empêche, en une phrase par raison.
const RAISONS = {
  reservations: [N_("{n} service est enregistré avec elle"), N_("{n} services sont enregistrés avec elle")],
  apporteur: [N_("{n} dossier a été apporté par elle"), N_("{n} dossiers ont été apportés par elle")],
  taches_dossier: [N_("{n} tâche de dossier la concerne"), N_("{n} tâches de dossier la concernent")],
  releves: [N_("{n} relevé pour la fiduciaire la concerne"), N_("{n} relevés pour la fiduciaire la concernent")],
  corbeille: [N_("{n} dossier de la corbeille l'utilise"), N_("{n} dossiers de la corbeille l'utilisent")],
  devis: [N_("{n} devis ou facture en attente s'en sert, sur une ligne sans réservation"), N_("{n} devis ou factures en attente s'en servent, sur des lignes sans réservation")],
};
export const raison = (b) => (RAISONS[b.code] ? pluriel(b.n, ...RAISONS[b.code]) : b.code === "compte_chauffeur" ? tr("un compte chauffeur y est rattaché") : messageRefusCorrection(new Error(`transfert:${b.code}`)));
export const estDroit = (b) => String(b.code).startsWith("droit_");

// Le genre de chaque tarif dans l'entreprise d'arrivée : le même nom, sinon aucun. Rend { genres: {ancien: nouveau|null}, perdus: [noms] }.
export function correspondanceGenres(tarifs, deId, versId) {
  const source = genresService(reglagesDe(deId));
  const cible = genresProposes(genresService(reglagesDe(versId)));
  const genres = {};
  const perdus = [];
  for (const cle of new Set(tarifs.map((x) => (x.details || {}).genre).filter(Boolean))) {
    const nom = (source.find((g) => g.cle === cle) || {}).nom;
    const meme = cible.find((g) => g.cle === cle) || cible.find((g) => simple(g.nom) === simple(nom));
    genres[cle] = meme ? meme.cle : null;
    if (!meme && nom) perdus.push(nom);
  }
  return { genres, perdus };
}

export function ouvrirDeplacerPartenaire(p) {
  chargerStyle();
  const de = p.entite_id;
  const cibles = entreprisesCibles(de);
  const choix = h("select", { id: "cr-vers" }, h("option", { value: "" }, tr("Choisir l'entreprise")), cibles.map((e) => h("option", { value: e.id }, e.nom)));
  const zone = h("div", { class: "cr-apercu", "aria-live": "polite" });
  const corps = h("div", { class: "modal-corps" },
    h("p", null, tr("« {nom} » est dans {entreprise}. Ses tarifs et ses trajets partent avec elle.", { nom: p.nom, entreprise: nomEntreprise(de) })),
    champ(tr("Nouvelle entreprise"), choix),
    zone);
  const fermer = modal(tr("Changer d'entreprise"), corps, { large: true });
  let tour = 0;
  const dessiner = async () => {
    const vers = choix.value;
    const moi = ++tour;
    zone.replaceChildren();
    if (!vers) return;
    zone.replaceChildren(h("p", { class: "aide" }, tr("Vérification…")));
    let a;
    try {
      a = await lire("transferer_partenaire", { p_partenaire: p.id, p_vers: vers, p_apercu: true });
    } catch (err) {
      if (moi === tour) zone.replaceChildren(h("p", { class: "erreur-form" }, messageRefusCorrection(err)));
      return;
    }
    if (moi !== tour) return;
    montrer(vers, a);
  };
  choix.addEventListener("change", dessiner);
  if (cibles.length === 1) (choix.value = cibles[0].id), dessiner();

  function montrer(vers, a) {
    const arrivee = nomEntreprise(vers);
    const typesCible = typesPartenaires(reglagesDe(vers));
    const actuel = typeDuPartenaire(p, typesPartenaires(reglagesDe(de)));
    const meme = typesCible.find((t) => simple(nomType(t)) === simple(nomType(actuel)));
    const type = h("select", { id: "cr-type" }, typesCible.map((t) => h("option", { value: t.cle }, nomType(t))));
    type.value = meme ? meme.cle : CLE_AUTRE;
    const tarifs = (etat.brut.prestations || []).filter((x) => x.partenaire_id === p.id);
    const { genres, perdus } = correspondanceGenres(tarifs, de, vers);
    const deplacable = !a.deplacer.length;
    const copiable = !a.copier.filter((b) => b.code !== "droit_masquer").length;
    const masquer = h("input", { type: "checkbox", id: "cr-masquer", checked: !a.copier.some((b) => b.code === "droit_masquer") });
    if (a.copier.some((b) => b.code === "droit_masquer")) masquer.disabled = true;
    let copie = !deplacable;

    const contenu = [
      a.tarifs ? pluriel(a.tarifs, N_("{n} tarif"), N_("{n} tarifs")) : "",
      a.trajets ? pluriel(a.trajets, N_("{n} trajet"), N_("{n} trajets")) : "",
      a.nets ? tr("les prix nets") : "",
      a.prive ? tr("les coordonnées bancaires et commissions") : "",
    ].filter(Boolean);
    const alertes = () => [
      a.devise_de && a.devise_vers && a.devise_de !== a.devise_vers ? h("p", { class: "bandeau-info" }, tr("Les prix sont en {de} chez {depart} et seront lus en {vers} chez {arrivee} : les montants ne sont pas convertis. Vérifiez-les ensuite (Tarifs, Modifier plusieurs).", { de: a.devise_de, depart: nomEntreprise(de), vers: a.devise_vers, arrivee })) : null,
      perdus.length ? h("p", { class: "aide" }, tr("Genre absent chez {entreprise} : {noms}. Les tarifs concernés le perdent, leur famille reste.", { entreprise: arrivee, noms: perdus.join(", ") })) : null,
      a.homonyme ? h("p", { class: "bandeau-info" }, tr("Une fiche à ce nom existe déjà chez {entreprise}. Vous pourrez ensuite les fusionner depuis la fiche.", { entreprise: arrivee })) : null,
    ];
    const erreur = h("p", { class: "erreur-form", role: "alert" });
    const bouton = h("button", { class: "principal", type: "button" });
    const pied = h("div", { class: "actions" });
    const texteGeste = h("div");
    const rendre = () => {
      bouton.textContent = copie ? tr("Copier chez {entreprise}", { entreprise: arrivee }) : tr("Déplacer chez {entreprise}", { entreprise: arrivee });
      const bloque = copie ? !copiable : !deplacable;
      bouton.disabled = bloque;
      texteGeste.replaceChildren(
        ...(!deplacable
          ? [h("div", { class: "cr-blocage" },
              h("p", null, h("strong", null, tr("Elle ne peut pas être déplacée :"))),
              h("ul", { class: "liste-regles" }, a.deplacer.map((b) => h("li", null, raison(b)))),
              copiable && a.deplacer.some((b) => !estDroit(b)) ? h("p", null, tr("Copiez-la plutôt : une nouvelle fiche naît chez {arrivee} avec les mêmes tarifs, celle de {depart} est masquée et ce qui est enregistré ne change pas.", { arrivee, depart: nomEntreprise(de) })) : null)]
          : []),
        ...(copie && !copiable ? [h("ul", { class: "liste-regles" }, a.copier.map((b) => h("li", null, raison(b))))] : []),
        ...(copie && copiable ? [h("label", { class: "case", for: "cr-masquer" }, masquer, tr("Masquer la fiche dans {entreprise}", { entreprise: nomEntreprise(de) })), h("p", { class: "aide" }, tr("Les tâches et les conversations restent sur l'ancienne fiche."))] : []),
        ...(!copie && a.taches ? [h("p", { class: "aide" }, pluriel(a.taches, N_("{n} tâche part avec elle."), N_("{n} tâches partent avec elle.")))] : []),
        ...(!copie && a.conversations ? [h("p", { class: "aide" }, pluriel(a.conversations, N_("{n} conversation WhatsApp d'une autre entreprise ne sera plus reliée à la fiche."), N_("{n} conversations WhatsApp d'une autre entreprise ne seront plus reliées à la fiche.")))] : []),
        ...(!copie && a.contreparties ? [h("p", { class: "aide" }, pluriel(a.contreparties, N_("{n} compte bancaire reconnu par la Banque ne sera plus relié à la fiche."), N_("{n} comptes bancaires reconnus par la Banque ne seront plus reliés à la fiche.")))] : [])
      );
    };
    bouton.addEventListener("click", async () => {
      erreur.textContent = "";
      const copier = copie;
      try {
        const r = await executer("transferer_partenaire", { p_partenaire: p.id, p_vers: vers, p_copier: copier, p_type: type.value, p_genres: genres, p_masquer: copier && masquer.checked });
        fermer();
        changerEntite(vers, { vers: `#/partenaire/${r.id}` });
        toast(copier ? tr("Fiche copiée dans {entreprise}.", { entreprise: arrivee }) : tr("Fiche déplacée dans {entreprise}.", { entreprise: arrivee }), false, copier ? {} : {
          action: tr("Annuler"),
          faire: async () => {
            try {
              // La base a gardé l'état d'avant : genres, numéros de trajets, chauffeur par défaut et liens reviennent aussi.
              await executer("annuler_transfert", { p_id: r.annulation });
              changerEntite(de, { vers: `#/partenaire/${p.id}` });
              toast(tr("Fiche revenue dans {entreprise}.", { entreprise: nomEntreprise(de) }));
            } catch (err) {
              toast(messageRefusCorrection(err), true);
            }
          },
        });
      } catch (err) {
        erreur.textContent = messageRefusCorrection(err);
      }
    });
    const bascule = deplacable && copiable ? h("button", { class: "secondaire", type: "button" }, tr("Copier plutôt")) : null;
    if (bascule) bascule.addEventListener("click", () => ((copie = !copie), (bascule.textContent = copie ? tr("Déplacer plutôt") : tr("Copier plutôt")), rendre()));
    pied.append(...[bascule, bouton].filter(Boolean));
    rendre();
    zone.replaceChildren(
      h("p", null, contenu.length ? tr("Avec la fiche : {liste}.", { liste: contenu.join(", ") }) : tr("La fiche n'a encore ni tarif ni trajet.")),
      champ(tr("Type chez {entreprise}", { entreprise: arrivee }), type),
      texteGeste,
      ...alertes().filter(Boolean),
      erreur,
      pied
    );
  }
  return fermer;
}

// ---- Fusion -------------------------------------------------------------------------------------------------------
const CHAMPS = { telephones: N_("téléphones"), emails: N_("e-mails"), personne: N_("personne"), line: "Line", web: N_("site"), adresse: N_("adresse"), embarcadere: N_("embarcadère"), licence: N_("licence"), zone: N_("zone"), annulation: N_("annulation"), enfants: N_("règles enfants"), checkin: N_("check-in"), pickups: N_("prise en charge à l'hôtel"), points_embarquement: N_("points d'embarquement") };

export function ouvrirFusionPartenaire(p, propose = null) {
  chargerStyle();
  const doublons = doublonsPartenaire(p, etat.db.partenaires);
  const estDouble = (x) => doublons.find((d) => d.partenaire.id === x.id);
  const autres = etat.db.partenaires.filter((x) => x.id !== p.id).sort((a, b) => (estDouble(b) ? 1 : 0) - (estDouble(a) ? 1 : 0) || a.nom.localeCompare(b.nom));
  const libelle = (x) => {
    const d = estDouble(x);
    return [x.nom, d ? (d.raison === "nom" ? tr("même nom") : tr("même numéro")) : "", x.actif === false ? tr("masqué") : ""].filter(Boolean).join(" · ");
  };
  // De quoi reconnaître deux fiches au même nom : ce qu'elles portent, leur numéro, leur date de création.
  const usage = (x) => ({
    services: (etat.db.reservations || []).filter((r) => r.partenaire_id === x.id).length,
    tarifs: etat.db.prestations.filter((t) => t.partenaire_id === x.id).length,
    trajets: etat.db.trajets.filter((t) => t.partenaire_id === x.id).length,
  });
  const resume = (x) => {
    const u = usage(x);
    const tel = (((x.contact || {}).telephones || [])[0] || {}).numero;
    return [
      pluriel(u.services, N_("{n} service"), N_("{n} services")),
      pluriel(u.tarifs, N_("{n} tarif"), N_("{n} tarifs")),
      u.trajets ? pluriel(u.trajets, N_("{n} trajet"), N_("{n} trajets")) : "",
      tel || "",
      x.created_at ? tr("créée le {date}", { date: formatDate(String(x.created_at).slice(0, 10)) }) : "",
    ].filter(Boolean).join(" · ");
  };
  // Gardée par défaut : celle qui a le plus de services, puis le plus de tarifs et de trajets, sinon la fiche ouverte.
  const poids = (x) => { const u = usage(x); return u.services * 10000 + u.tarifs + u.trajets; };
  const cote = (titre, x) => h("div", null, h("span", { class: "cr-sous" }, titre), h("strong", null, x.nom), h("span", { class: "cr-sous" }, resume(x)));
  const choix = h("select", { id: "cr-autre" }, h("option", { value: "" }, tr("Choisir la fiche en double")), autres.map((x) => h("option", { value: x.id }, libelle(x))));
  const zone = h("div", { class: "cr-apercu", "aria-live": "polite" });
  let inverse = false;
  const corps = h("div", { class: "modal-corps" },
    h("p", { class: "aide" }, tr("Le même prestataire saisi deux fois : tout passe sur une seule fiche, l'autre disparaît. Vous pourrez annuler la fusion depuis la corbeille.")),
    champ(tr("Autre fiche"), choix),
    zone);
  const fermer = modal(tr("Fusionner deux fiches"), corps, { large: true });
  let tour = 0;
  const dessiner = async () => {
    const autre = etat.db.partenaires.find((x) => x.id === choix.value);
    const moi = ++tour;
    zone.replaceChildren();
    if (!autre) return;
    const [premiere, seconde] = poids(autre) > poids(p) ? [autre, p] : [p, autre];
    const [garde, part] = inverse ? [seconde, premiere] : [premiere, seconde];
    let a;
    try {
      a = await lire("fusionner_partenaires", { p_garder: garde.id, p_absorbe: part.id, p_apercu: true });
    } catch (err) {
      if (moi === tour) zone.replaceChildren(h("p", { class: "erreur-form" }, messageRefusCorrection(err)));
      return;
    }
    if (moi !== tour) return;
    const f = fusionFiches(garde, part);
    const completes = [];
    for (const bloc of ["contact", "regles"]) for (const [k, v] of Object.entries(f[bloc] || {})) if (CHAMPS[k] && JSON.stringify(v) !== JSON.stringify((garde[bloc] || {})[k])) completes.push(tr(CHAMPS[k]));
    const notes = f.notes !== (garde.notes || "") ? f.notes.slice(String(garde.notes || "").length).trim() : "";
    const libelles = new Set(etat.db.prestations.filter((x) => x.partenaire_id === garde.id).map((x) => simple(x.libelle)));
    const enDouble = etat.db.prestations.filter((x) => x.partenaire_id === part.id && libelles.has(simple(x.libelle))).length;
    const passent = [
      a.services ? pluriel(a.services, N_("{n} service"), N_("{n} services")) : "",
      a.tarifs ? pluriel(a.tarifs, N_("{n} tarif"), N_("{n} tarifs")) : "",
      a.trajets ? pluriel(a.trajets, N_("{n} trajet"), N_("{n} trajets")) : "",
      a.taches ? pluriel(a.taches, N_("{n} tâche"), N_("{n} tâches")) : "",
      a.conversations ? pluriel(a.conversations, N_("{n} conversation"), N_("{n} conversations")) : "",
      a.dossiers ? pluriel(a.dossiers, N_("{n} dossier apporté"), N_("{n} dossiers apportés")) : "",
    ].filter(Boolean);
    const erreur = h("p", { class: "erreur-form", role: "alert" });
    const bouton = h("button", { class: "danger", type: "button", disabled: a.bloquants.length > 0, onclick: async () => {
      erreur.textContent = "";
      try {
        const r = await executer("fusionner_partenaires", { p_garder: garde.id, p_absorbe: part.id });
        fermer();
        naviguer(`#/partenaire/${garde.id}`);
        toast(tr("Fiches fusionnées : « {nom} » garde tout.", { nom: garde.nom }), false, r.corbeille ? { action: tr("Annuler"), faire: () => recuperer(r.corbeille) } : {});
      } catch (err) {
        erreur.textContent = messageRefusCorrection(err);
      }
    } }, tr("Fusionner"));
    zone.replaceChildren(...[
      h("div", { class: "cr-paire" },
        cote(tr("Fiche gardée"), garde),
        h("button", { class: "secondaire petit", type: "button", onclick: () => ((inverse = !inverse), dessiner()) }, tr("Inverser")),
        cote(tr("Fiche retirée"), part)),
      h("p", null, passent.length ? tr("Passent sur « {nom} » : {liste}.", { nom: garde.nom, liste: passent.join(", ") }) : tr("Rien d'autre que les informations de la fiche à reprendre.")),
      completes.length ? h("p", null, tr("Complété sur la fiche gardée : {liste}.", { liste: [...new Set(completes)].join(", ") })) : null,
      notes ? h("div", null, h("p", null, tr("Recopié dans les notes, rien ne se perd :")), h("pre", { class: "cr-notes" }, notes)) : null,
      a.services ? h("p", { class: "aide" }, tr("Les montants et les prix nets des services ne changent pas. Un voucher réimprimé portera les coordonnées de « {nom} ».", { nom: garde.nom })) : null,
      enDouble ? h("p", { class: "bandeau-info" }, pluriel(enDouble, N_("{n} tarif porte le même libellé qu'un tarif gardé : masquez le double ensuite (Tarifs, Modifier plusieurs)."), N_("{n} tarifs portent le même libellé que des tarifs gardés : masquez les doubles ensuite (Tarifs, Modifier plusieurs)."))) : null,
      a.releves ? h("p", { class: "bandeau-info" }, tr("Des relevés ont été préparés pour la fiche retirée : ils restent à son nom. Prévenez la fiduciaire si l'un d'eux est déjà parti.")) : null,
      a.bloquants.length ? h("ul", { class: "liste-regles cr-blocage" }, a.bloquants.map((b) => h("li", null, messageRefusCorrection(new Error(`fusion:${b.code}`))))) : null,
      erreur,
      h("div", { class: "actions" }, bouton),
    ].filter(Boolean));
  };
  choix.addEventListener("change", () => ((inverse = false), dessiner()));
  if (propose) (choix.value = propose), dessiner();
  return fermer;
}
