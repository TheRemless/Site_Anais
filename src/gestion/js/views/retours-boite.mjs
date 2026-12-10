// « Boîte » (#/retours/boite) : les retours reçus, pour l'administration de l'éditeur seule (la base contrôle le droit : peut_voir_retours).
// Nouveaux, en cours, faits ; répondre (la personne est prévenue) ; changer l'état ; préparer la correction. Le dépôt est PUBLIC : seul le texte relu
// par l'éditeur devient un ticket ; noms, hôtels, montants, numéros et références en sont retirés puis recontrôlés (ici et par la fonction).
// Ses mots bruts, l'image et le contexte privé ne sortent jamais.
import { etat } from "../etat.mjs";
import { h, vider, toast, modal, confirmer } from "../ui.mjs";
import { tr, N_ } from "../i18n.mjs";
import { vide } from "./commun.mjs";
import { acces } from "../retours-envoi.mjs";
import { corpsPublic, nettoyer, reperer, nomsDepuis, nomEcran } from "../retours-calc.mjs";
import { quand, pastilleGravite, contexteHtml, filHtml, imageDe } from "./retours.mjs";

const POIDS = { bloquant: 0, genant: 1, "": 2, detail: 3 };
const FILTRES = () => [["nouveau", tr("Nouveaux")], ["encours", tr("En cours")], ["fait", tr("Faits")]];
const ERREURS_TICKET = {
  limite_du_jour: N_("Limite de demandes du jour atteinte : réessayez demain."),
  non_configure: N_("Le jeton du dépôt n'est pas posé sur le serveur."),
  droit: N_("Ce compte n'a pas le droit d'ouvrir un ticket."),
  introuvable: N_("Ce retour n'existe plus."),
  hors_ligne: N_("Pas de connexion : le ticket n'est pas parti."),
};

export async function vueBoite() {
  const a = await acces();
  const racine = h("div", { class: "rt-page rt-boite" });
  let lignes = [];
  const V = { filtre: "nouveau", sel: null, vu: false };
  const trouver = (id) => lignes.find((r) => r.id === id) || null;
  const mobile = () => !matchMedia("(min-width: 900px)").matches;
  const connus = (r) => [...nomsDepuis([(etat.db ? etat.db.clients : []).flatMap((c) => [c.prenom, c.nom, c.hotel]), (etat.db ? etat.db.partenaires : []).map((p) => p.nom), [r && r.auteur]]).map((n) => ["client", n])];

  async function charger() {
    const l = await a.tousLesRetours();
    if (l === null) {
      vider(racine).append(h("p", { class: "erreur-form", role: "alert" }, tr("Impossible de lire les retours pour l'instant.")), h("button", { class: "secondaire", type: "button", onclick: charger }, tr("Réessayer")));
      return;
    }
    lignes = l;
    rendre();
  }
  const liste = () => lignes.filter((r) => r.etat === V.filtre).sort((x, y) => (POIDS[x.gravite || ""] - POIDS[y.gravite || ""]) || String(y.envoye_le).localeCompare(String(x.envoye_le)));

  function detail(r) {
    const etats = h("div", { class: "rt-etats", role: "group", "aria-label": tr("État") }, [["nouveau", tr("Nouveau")], ["encours", tr("En cours")], ["fait", tr("Fait")]].map(([v, n]) => h("button", { type: "button", "aria-pressed": String(r.etat === v), onclick: () => changer(r, v) }, n)));
    const z = h("textarea", { name: "m", rows: "2", maxlength: "600", "aria-label": tr("Votre réponse"), placeholder: tr("Votre réponse") });
    const err = h("p", { class: "rt-erreur", role: "alert" });
    const rapides = [["fait", tr("Corrigé, réessaie")], ["encours", tr("Je regarde ce soir")], [null, tr("Tu peux me montrer ?")]];
    return h("div", { class: "rt-detail-j" },
      h("p", { class: "rt-meta" }, pastilleGravite(r.gravite), h("span", null, `${tr("de")} ${r.auteur || ""}, `, h("span", { class: "num" }, quand(r.envoye_le)))),
      etats,
      r.ticket_numero ? h("p", { class: "rt-ticket" }, tr("Ticket n° {n} ouvert, correction en préparation", { n: r.ticket_numero }), r.ticket_url ? h("a", { href: r.ticket_url, target: "_blank", rel: "noopener noreferrer" }, tr("Voir")) : null)
        : r.etat !== "fait" ? h("button", { type: "button", class: "principal rt-large", onclick: (e) => { e.currentTarget.disabled = true; preparer(r).finally(() => (e.currentTarget.disabled = false)); } }, tr("Préparer la correction")) : null,
      h("button", { type: "button", class: "lien lien-danger", onclick: () => supprimer(r) }, tr("Supprimer ce retour")),
      h("h3", null, tr("Ce qui se passe")), h("p", null, r.passe),
      h("h3", null, tr("Ce qu'elle ou il attendait")), r.attendu ? h("p", null, r.attendu) : h("p", { class: "rt-doux" }, tr("Non dit")),
      h("h3", null, tr("Ses mots")), h("blockquote", null, (r.mots || []).map((m) => h("p", null, m))),
      h("h3", null, tr("Étapes")), (r.etapes || []).length ? h("ol", { class: "rt-etapes" }, r.etapes.map((e) => h("li", null, h("span", { class: "num" }, e.h || ""), `${nomEcran(e.ecran)}`))) : h("p", { class: "rt-doux" }, tr("Aucun geste joint")),
      r.image_chemin ? [h("h3", null, tr("Image")), imageDe(r)] : null,
      h("h3", null, tr("Contexte")), contexteHtml(r),
      h("h3", null, tr("Répondre")), filHtml(r, "editeur"),
      h("div", { class: "rt-rapides" }, rapides.map(([e, x]) => h("button", { type: "button", class: "secondaire mini", onclick: () => repondre(r, x, e, err) }, x))),
      h("form", { class: "rt-reponse", novalidate: "", onsubmit: (ev) => (ev.preventDefault(), z.value.trim() ? repondre(r, z.value.trim(), null, err) : ((err.textContent = tr("Écrivez la réponse avant de l'envoyer")), z.focus())) }, z, h("button", { type: "submit", class: "secondaire" }, tr("Envoyer la réponse")), err));
  }
  async function changer(r, e) {
    if (r.etat === e) return;
    const res = await a.etat(r.id, e);
    if (res && res.erreur) return toast(tr("Pas enregistré. Réessayez dans un instant."), true);
    V.filtre = e;
    toast(tr("État changé, la personne le voit"));
    charger();
  }
  async function supprimer(r) {
    if (!(await confirmer(tr("Supprimer ce retour pour de bon ? La personne ne le verra plus, son image non plus."), tr("Supprimer"), true))) return;
    const res = await a.supprimer(r.id);
    if (res && res.erreur) return toast(tr("Pas supprimé. Réessayez dans un instant."), true);
    V.sel = null;
    toast(tr("Retour supprimé"));
    charger();
  }
  async function repondre(r, texte, e, err) {
    const res = await a.repondre(r.id, texte, e);
    if (res && res.erreur) return (err.textContent = tr("La réponse n'est pas partie. Réessayez dans un instant."));
    if (e) V.filtre = e;
    toast(tr("Réponse envoyée, {nom} est prévenu·e", { nom: r.auteur || "" }));
    charger();
  }

  // ---- Préparer la correction : le texte public, écrit et relu par l'éditeur ----
  // Le dépôt est public : le texte du ticket n'est PAS prérempli avec ce que la personne a dit. Il reçoit l'écran, le mode, l'appareil et la gravité ; les deux lignes
  // « ce qui se passe » et « attendu » sont à écrire. À côté, ses mots avant et après nettoyage (noms de l'entreprise du retour, lus par la fonction) servent de repère.
  async function preparer(r) {
    const lu = await a.noms({ retour_id: r.id });
    const serveur = lu && Array.isArray(lu.noms) ? lu.noms : null;
    const c = [...connus(r), ...(serveur || []).map((n) => ["client", n])];
    const titre0 = "";
    const corps0 = corpsPublic(r, c);
    const brut = [r.titre, r.passe, r.attendu, ...(r.mots || [])].join(" ");
    const jamais = [r.contexte && r.contexte.ref, ...reperer(brut, c).map((x) => x.v), r.image_chemin ? tr("l'image") : null].filter(Boolean).filter((v, k, l) => l.indexOf(v) === k);
    const fi = h("input", { name: "titre", maxlength: "80", type: "text", placeholder: tr("Un titre court, écrit par vous") });
    fi.value = titre0;
    const fc = h("textarea", { name: "corps", rows: "9", maxlength: "3000" });
    fc.value = corps0;
    const relu = h("input", { type: "checkbox", name: "relu" });
    const err = h("p", { class: "rt-erreur", role: "alert" });
    const envoyer = h("button", { type: "submit", class: "principal" }, tr("Ouvrir le ticket"));
    const non = (m, champ) => ((err.textContent = m), champ && champ.focus());
    const f = h("form", { class: "rt-ticket-f", novalidate: "", onsubmit: async (e) => {
      e.preventDefault();
      const t = fi.value.trim(), k = fc.value.trim();
      if (!t) return non(tr("Donnez un titre au ticket"), fi);
      if (k.length < 20) return non(tr("Le texte est trop court pour une correction"), fc);
      const reste = reperer(`${t}\n${k}`, c);
      if (reste.length) return non(tr("Il reste « {v} », qui ne doit pas être public. Retirez-le.", { v: reste[0].v }), reperer(t, c).length ? fi : fc);
      if (!relu.checked) return non(tr("Cochez la relecture avant d'ouvrir"), relu);
      envoyer.disabled = true;
      const res = await a.ticket({ retour_id: r.id, titre: t, corps: k });
      envoyer.disabled = false;
      if (res && res.ticket && !res.erreur) {
        fermer();
        toast(tr("Ticket n° {n} ouvert, correction en préparation", { n: res.ticket.numero }));
        return charger();
      }
      // L'issue est ouverte mais le retour ne l'a pas notée : la dire, sans laisser rouvrir une seconde issue.
      if (res && res.erreur === "ticket_non_note" && res.ticket) {
        fermer();
        toast(tr("Ticket n° {n} ouvert, mais il n'a pas pu être noté sur le retour.", { n: res.ticket.numero }), true);
        return charger();
      }
      if (res && res.erreur === "texte_prive") return non(tr("Le serveur a trouvé un nom, un montant ou un numéro : {motifs}. Retirez-le.", { motifs: (res.motifs || []).join(", ") }), fc);
      non(ERREURS_TICKET[res && res.erreur] ? tr(ERREURS_TICKET[res.erreur]) : tr("Le ticket n'a pas pu être ouvert. Réessayez dans un instant."));
    } },
      h("p", { class: "rt-public" }, tr("Le dépôt est public. Tout ce qui est ci-dessous sera lisible par n'importe qui.")),
      serveur ? null : h("p", { class: "rt-erreur" }, tr("Les noms de l'entreprise n'ont pas pu être lus : relisez avec encore plus d'attention.")),
      h("div", { class: "rt-f" }, h("span", null, tr("Ses mots, avant et après nettoyage (pour vous guider, ils ne sont pas repris)")), h("blockquote", { class: "rt-diff" }, [r.passe, r.attendu, ...(r.mots || [])].filter(Boolean).map((m) => h("p", null, surligner(m, c))))),
      jamais.length ? h("div", { class: "rt-f" }, h("span", null, tr("Ne part pas")), h("ul", { class: "rt-jamais" }, jamais.map((v) => h("li", null, h("del", null, v))))) : null,
      h("label", { class: "rt-f" }, h("span", null, tr("Titre du ticket")), fi),
      h("label", { class: "rt-f" }, h("span", null, tr("Texte public")), fc),
      h("label", { class: "rt-coche" }, relu, h("span", null, tr("J'ai relu, rien sur un client"))),
      err,
      h("div", { class: "rt-pied" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), envoyer));
    const fermer = modal(tr("Préparer la correction"), f, { large: true, protege: false, classe: "rt" });
  }
  function surligner(texte, connu) {
    const frag = document.createDocumentFragment();
    let i = 0;
    for (const p of reperer(texte, connu)) {
      frag.append(texte.slice(i, p.a), h("del", null, p.v), h("ins", null, nettoyer(p.v, connu)));
      i = p.b;
    }
    frag.append(texte.slice(i));
    return frag;
  }

  function rendre() {
    // Première vue : sans rien de nouveau, la boîte s'ouvre sur ce qui est en cours.
    if (!V.vu && V.filtre === "nouveau" && !lignes.some((r) => r.etat === "nouveau")) V.filtre = "encours";
    V.vu = true;
    const l = liste();
    const sel = trouver(V.sel) && trouver(V.sel).etat === V.filtre ? trouver(V.sel) : null;
    vider(racine);
    const n = (e) => lignes.filter((r) => r.etat === e).length;
    const filtres = h("div", { class: "rt-filtres", role: "group", "aria-label": tr("État") }, FILTRES().map(([v, nom]) => h("button", { type: "button", "aria-pressed": String(V.filtre === v), onclick: () => ((V.filtre = v), (V.sel = null), rendre()) }, nom, h("span", { class: "n" }, n(v)))));
    if (mobile() && sel) {
      racine.append(h("button", { type: "button", class: "secondaire mini", onclick: () => ((V.sel = null), rendre()) }, tr("Retours")), h("h2", null, sel.titre), detail(sel));
      return;
    }
    const ul = l.length
      ? h("ul", { class: "boite rt-l" }, l.map((r) => h("li", null, h("button", { type: "button", "aria-current": String(r.id === V.sel), onclick: () => ((V.sel = r.id), rendre(), mobile() && window.scrollTo(0, 0)) },
          pastilleGravite(r.gravite), h("span", { class: "rt-l-t" }, h("strong", null, r.titre), h("small", null, r.ou || "")),
          h("span", { class: "rt-l-d" }, h("span", { class: "num" }, quand(r.envoye_le)), h("small", null, r.fil && r.fil.length && r.fil[r.fil.length - 1].de === "auteur" ? tr("a répondu") : r.ticket_numero ? `#${r.ticket_numero}` : r.regle ? tr("réglé") : ""))))))
      : vide(V.filtre === "nouveau" ? tr("Aucun nouveau retour") : V.filtre === "encours" ? tr("Rien en cours") : tr("Rien de fait pour l'instant"), "");
    racine.append(filtres, h("div", { class: "rt-deux-colonnes" }, ul, sel ? h("aside", { class: "rt-panneau" }, h("h2", null, sel.titre), detail(sel)) : h("aside", { class: "rt-panneau rt-panneau-vide" }, h("p", { class: "rt-doux" }, tr("Choisissez un retour")))));
  }
  await charger();
  return racine;
}
