// La carte « Avis de météo » de l'Assistant (06.12.2026) : prévenir d'un coup les clients qui partent en bateau un jour donné, avec le message « Météo, report
// ou annulation » de l'entreprise (modèle existant, dans sa langue), relu et décochable client par client. Chargée seulement quand une discussion en contient une.
// Rien n'est écrit par cette carte, rien ne part tout seul : chaque message s'ouvre dans WhatsApp (ou se copie) au geste de la personne, comme dans le
// Point du soir. Aucun message au prestataire. Les clients et les services se relisent dans les fiches de l'écran : la fonction ne donne que la liste.
import { etat, entitesAccessibles } from "../etat.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { h, icone, toast } from "../ui.mjs";
import { tr, N_, pluriel, langueActive } from "../i18n.mjs";
import { messagesDefautPour } from "../defauts.mjs";
import { gabaritsPropose, remplirGabarit, variablesMessage, langueClient, dateTexte, lienWhatsApp } from "../operations-calc.mjs";
import { chiffres } from "../partenaires-calc.mjs";
import { poserFeuille } from "./agent-feuille.mjs";

poserFeuille();

// Ce que la personne change sur la carte : les clients décochés, les textes retouchés, ceux déjà ouverts. Gardé hors de l'écran.
const saisies = new Map();
const etatDe = (c) => {
  if (!saisies.has(c.id)) saisies.set(c.id, { decoches: new Set(), textes: new Map(), faits: new Set() });
  return saisies.get(c.id);
};

export const genreMeteo = () => N_("Avis de météo");
const permise = (id) => entitesAccessibles().some((e) => e.id === id);

// Un client par dossier : ses services de ce jour, l'état de sa fiche dans l'écran. Les services qui ne sont plus à faire (annulés depuis) n'y sont plus.
export function destinataires(c, cx = contexteEntreprise(c.donnees.entite_id)) {
  const d = c.donnees;
  const parDossier = new Map();
  for (const s of d.services || []) {
    const r = cx.db.reservations.find((x) => x.id === s.reservation_id);
    if (!r || r.statut === "annule" || r.date_service !== d.date) continue;
    const dossier = cx.dossierDe(r.dossier_id);
    if (!dossier || dossier.annule) continue;
    const client = (cx.db.clients || []).find((x) => x.id === dossier.client_id) || {};
    if (!parDossier.has(dossier.id)) parDossier.set(dossier.id, { dossier, client, reservations: [] });
    parDossier.get(dossier.id).reservations.push(r);
  }
  return [...parDossier.values()].map((x) => ({ ...x, cle: x.dossier.id, nom: [x.client.prenom, x.client.nom].filter(Boolean).join(" "), telephone: x.client.telephone || "", numero: x.client.telephone ? chiffres(x.client.telephone) : "" }));
}

// Le modèle « météo » de l'entreprise, dans sa langue (l'anglais pour Secret : jamais de français chez un client anglophone).
function modele(cx) {
  const regl = cx.reglages();
  const langue = langueClient(regl);
  const stockes = (regl.messages || []).filter((m) => m && m.corps);
  const defauts = messagesDefautPour(regl).filter((m) => langue !== "en" || m.langue !== "fr");
  const { choisi } = gabaritsPropose(stockes, defauts, { pour: "client", langue, cle: "meteo" });
  return { choisi: choisi && choisi.cle === "meteo" ? choisi : null, langue };
}
export function messageDe(x, c, cx = contexteEntreprise(c.donnees.entite_id)) {
  const { choisi, langue } = modele(cx);
  if (!choisi) return "";
  const regl = cx.reglages();
  const e = cx.entite() || {};
  const vars = variablesMessage({ reservation: x.reservations[0], client: x.client, dossier: x.dossier, entreprise: { nom: (regl.emetteur || {}).nom || e.nom || "", devise: regl.devise || "" }, langue });
  // Deux services le même jour : le message les nomme tous les deux.
  if (x.reservations.length > 1) vars.prestation = x.reservations.map((r) => variablesMessage({ reservation: r, client: x.client, dossier: x.dossier, langue }).prestation).join(" + ");
  return remplirGabarit(choisi.corps, vars);
}

const ligne = (mot, ...valeur) => h("div", null, h("dt", null, mot), h("dd", null, ...valeur));

// `changer(idChamp)` : la carte se redessine. Rend { corps, action } pour views/agent.mjs.
export function carteMeteo(c, { valider, changer }) {
  const d = c.donnees;
  if (!permise(d.entite_id)) return { corps: [h("p", { class: "aide" }, tr("Cette carte concerne une entreprise que vous ne voyez pas."))], action: null };
  const attend = c.statut === "proposee";
  const cx = contexteEntreprise(d.entite_id);
  const s = etatDe(c);
  const liste = destinataires(c, cx);
  const m = modele(cx);
  const choisis = liste.filter((x) => !s.decoches.has(x.cle));
  const texteDe = (x) => (s.textes.has(x.cle) ? s.textes.get(x.cle) : messageDe(x, c, cx));
  const corps = [h("p", { class: "agent-carte-client" }, [dateTexte(d.date, langueActive()), pluriel(liste.length, N_("{n} client en bateau"), N_("{n} clients en bateau"))].join(", "))];
  if (d.raison) corps.push(h("p", { class: "aide" }, d.raison));
  if (!m.choisi) corps.push(h("p", { class: "argent-alerte", role: "note" }, tr("Aucun message « Météo, report ou annulation » dans cette langue : créez-le dans l'écran Messages avant d'écrire aux clients.")));
  if (!liste.length) corps.push(h("p", { class: "aide" }, tr("Plus aucun service en bateau ce jour-là : tout a été annulé ou déplacé depuis.")));
  const id = (k) => `meteo-${k}-${c.id}`;
  corps.push(
    h(
      "ul",
      { class: "agent-services meteo-clients" },
      liste.map((x) => {
        const fait = s.faits.has(x.cle);
        const texte = texteDe(x);
        const ouvrir = () => {
          s.faits.add(x.cle);
          changer();
        };
        const lien = x.numero && texte ? lienWhatsApp(x.telephone, texte) : "";
        return h(
          "li",
          { class: `meteo-client${fait ? " fait" : ""}` },
          h(
            "div",
            { class: "meteo-entete" },
            attend
              ? h("label", { class: "case" }, h("input", { id: id(x.cle), type: "checkbox", checked: !s.decoches.has(x.cle), onchange: (e) => (e.target.checked ? s.decoches.delete(x.cle) : s.decoches.add(x.cle), changer(e.target.id)) }), h("span", null, h("strong", null, x.nom || tr("Client")), h("small", null, x.reservations.map((r) => [r.heure_pickup, r.libelle].filter(Boolean).join(" ")).join(" · "))))
              : h("span", null, h("strong", null, x.nom || tr("Client")), h("small", null, x.reservations.map((r) => [r.heure_pickup, r.libelle].filter(Boolean).join(" ")).join(" · "))),
            fait ? h("span", { class: "tag" }, icone("coche", 14), tr("Ouvert")) : !x.numero ? h("span", { class: "tag" }, tr("Sans numéro")) : null
          ),
          attend && !s.decoches.has(x.cle) && texte
            ? h(
                "details",
                { class: "annulation-message" },
                h("summary", null, tr("Message")),
                h("textarea", { id: id(`texte-${x.cle}`), rows: 7, "aria-label": tr("Message à {nom}", { nom: x.nom || tr("Client") }), onchange: (e) => s.textes.set(x.cle, e.target.value) }, texte),
                h(
                  "div",
                  { class: "actions gauche" },
                  lien ? h("a", { class: "bouton secondaire", href: lien, target: "_blank", rel: "noopener", onclick: () => ouvrir() }, icone("whatsapp", 16), tr("Ouvrir dans WhatsApp")) : null,
                  h("button", { class: "secondaire", type: "button", onclick: async () => { try { await navigator.clipboard.writeText(s.textes.has(x.cle) ? s.textes.get(x.cle) : texte); toast(tr("Message copié.")); ouvrir(); } catch { toast(tr("Copie impossible dans ce navigateur : sélectionnez le texte à la main."), true); } } }, icone("copier", 16), tr("Copier"))
                )
              )
            : null
        );
      })
    )
  );
  const sans = (d.exclus || {}).sans_numero || 0;
  const inconnus = (d.exclus || {}).inconnus || 0;
  corps.push(
    h(
      "dl",
      { class: "argent-etat" },
      ligne(tr("Pris en bateau d'après"), tr("le catalogue : modèle de voucher du service, mode du trajet, famille et groupe de la prestation (jamais son libellé)")),
      inconnus ? ligne(tr("Services hors catalogue"), pluriel(inconnus, N_("{n} service pas pris : à vérifier"), N_("{n} services pas pris : à vérifier"))) : null,
      sans ? ligne(tr("Sans numéro"), pluriel(sans, N_("{n} client : à joindre autrement"), N_("{n} clients : à joindre autrement"))) : null
    ),
    h("p", { class: "aide" }, tr("Rien ne part tout seul : chaque message s'ouvre dans WhatsApp à votre geste. Le prestataire n'est pas prévenu par l'outil."))
  );
  return {
    corps,
    action: { libelle: tr("Terminé ({n} sur {total})", { n: choisis.filter((x) => s.faits.has(x.cle)).length, total: choisis.length }), faire: valider, bloque: !liste.length },
  };
}
