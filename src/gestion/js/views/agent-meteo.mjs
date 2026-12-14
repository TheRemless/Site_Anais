// La carte « Avis de météo » de l'Assistant (06.12.2026) : prévenir d'un coup les clients qui partent en bateau un jour donné, avec le message « Météo, report
// ou annulation » de l'entreprise (modèle existant, dans sa langue), relu et décochable client par client. Chargée seulement quand une discussion en contient une.
// Rien n'est écrit par cette carte, rien ne part tout seul : chaque message s'ouvre dans WhatsApp (ou se copie) au geste de la personne, comme dans le
// Point du soir. Aucun message au prestataire. Les clients et les services se relisent dans les fiches de l'écran : la fonction ne donne que la liste.
// Les mêmes protections que le Point du soir : un numéro sans indicatif n'est jamais deviné, un message qui cite un prestataire ne part pas.
import { coordonnees } from "../variables-agence-calc.mjs";
import { entitesAccessibles } from "../etat.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { h, icone, toast } from "../ui.mjs";
import { tr, N_, pluriel, langueActive } from "../i18n.mjs";
import { messagesDefautPour } from "../defauts.mjs";
import { gabaritsPropose, remplirGabarit, variablesMessage, langueClient, dateTexte } from "../operations-calc.mjs";
import { resteBloque } from "../agent-calc.mjs";
import { signerDe } from "../agent-reglages.mjs";
import { numeroWhatsApp, lienMessage } from "../agent-numero.mjs";
import { poserFeuille } from "./agent-feuille.mjs";

poserFeuille();

// Ce que la personne change sur la carte : les clients décochés, les textes retouchés, ceux déjà ouverts. Gardé dans l'onglet (sessionStorage) : un iPhone qui recharge
// la page au retour de WhatsApp retrouve les clients déjà ouverts et ne les prévient pas deux fois.
const memoire = new Map();
const cleStock = (c) => `gestion-meteo-${c.id}`;
const etatDe = (c) => {
  if (memoire.has(c.id)) return memoire.get(c.id);
  const e = { decoches: new Set(), textes: new Map(), faits: new Set() };
  try {
    const lu = JSON.parse(sessionStorage.getItem(cleStock(c)) || "null");
    if (lu) Object.assign(e, { decoches: new Set(lu.decoches || []), textes: new Map(Object.entries(lu.textes || {})), faits: new Set(lu.faits || []) });
  } catch {
    // stockage refusé ou illisible : la carte repart de zéro
  }
  memoire.set(c.id, e);
  return e;
};
const garder = (c, e) => {
  try {
    sessionStorage.setItem(cleStock(c), JSON.stringify({ decoches: [...e.decoches], textes: Object.fromEntries(e.textes), faits: [...e.faits] }));
  } catch {
    // tant pis : l'état reste en mémoire
  }
};

export const genreMeteo = () => N_("Avis de météo");
const permise = (id) => entitesAccessibles().some((e) => e.id === id);

// Un client par client (ses services de ce jour, de tous ses dossiers) : un client qui part deux fois le même jour reçoit UN message. Les services qui ne sont plus à faire
// (annulés depuis, dossier annulé) n'y sont plus.
export function destinataires(c, cx = contexteEntreprise(c.donnees.entite_id)) {
  const d = c.donnees;
  const parClient = new Map();
  for (const s of d.services || []) {
    const r = cx.db.reservations.find((x) => x.id === s.reservation_id);
    if (!r || r.statut === "annule" || r.date_service !== d.date) continue;
    const dossier = cx.dossierDe(r.dossier_id);
    if (!dossier || dossier.annule) continue;
    const cle = dossier.client_id || dossier.id;
    if (!parClient.has(cle)) parClient.set(cle, { cle, dossier, client: (cx.db.clients || []).find((x) => x.id === dossier.client_id) || {}, reservations: [] });
    parClient.get(cle).reservations.push(r);
  }
  return [...parClient.values()].map((x) => ({ ...x, nom: [x.client.prenom, x.client.nom].filter(Boolean).join(" "), telephone: x.client.telephone || "", numero: numeroWhatsApp(x.client.telephone) || "" }));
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
// Excursions et Taxi écrivent sans signature : le nom de l'entreprise qui clôt le modèle part, avec sa virgule.
export function sansSignature(texte, nom) {
  const lignes = String(texte || "").replace(/\s+$/, "").split("\n");
  if (nom && lignes.length > 1 && lignes[lignes.length - 1].trim() === nom.trim()) {
    lignes.pop();
    while (lignes.length && !lignes[lignes.length - 1].trim()) lignes.pop();
    if (lignes.length) lignes[lignes.length - 1] = lignes[lignes.length - 1].replace(/,\s*$/, ".");
  }
  return lignes.join("\n");
}
export function messageDe(x, c, cx = contexteEntreprise(c.donnees.entite_id)) {
  const { choisi, langue } = modele(cx);
  if (!choisi) return "";
  const regl = cx.reglages();
  const e = cx.entite() || {};
  const nom = (regl.emetteur || {}).nom || e.nom || "";
  const vars = variablesMessage({ reservation: x.reservations[0], client: x.client, dossier: x.dossier, entreprise: { ...coordonnees(regl), nom, devise: regl.devise || "" }, langue });
  // Deux services le même jour : le message les nomme tous les deux.
  if (x.reservations.length > 1) vars.prestation = x.reservations.map((r) => variablesMessage({ reservation: r, client: x.client, dossier: x.dossier, langue }).prestation).join(" + ");
  const texte = remplirGabarit(choisi.corps, vars);
  return signerDe(regl) ? texte : sansSignature(texte, nom);
}
// Les noms de prestataires que le message ne doit jamais citer (comme le Point du soir : un service hors catalogue peut porter le nom de son prestataire dans son libellé).
const nomsInterdits = (cx, x) => {
  const siens = new Set([x.client.prenom, x.client.nom, x.nom].map((n) => String(n || "").trim().toLowerCase()).filter(Boolean));
  return (cx.db.partenaires || []).map((p) => String((p && p.nom) || "").trim()).filter((n) => n.length > 2 && !siens.has(n.toLowerCase()));
};
// Sur quoi le service est pris « en bateau » : la ligne du catalogue lue, pour que la personne vérifie (jamais le libellé).
function origine(r, cx) {
  const modeleVoucher = (r.details || {}).modele_voucher;
  if (["billet", "bateau"].includes(modeleVoucher)) return tr("modèle de voucher « {modele} »", { modele: modeleVoucher });
  const t = r.trajet_id ? (cx.db.trajets || []).find((y) => y.id === r.trajet_id) : null;
  if (t) return tr("trajet : {mode}", { mode: t.mode || `${t.de} → ${t.vers}` });
  const p = r.prestation_id ? (cx.db.prestations || []).find((y) => y.id === r.prestation_id) : null;
  return p ? tr("catalogue : {famille}, {groupe}", { famille: p.famille || "", groupe: p.groupe || "—" }) : "";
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
  const sansNumero = liste.filter((x) => !x.numero).length;
  const corps = [h("p", { class: "agent-carte-client" }, [dateTexte(d.date, langueActive()), pluriel(liste.length, N_("{n} client en bateau"), N_("{n} clients en bateau"))].join(", "))];
  if (d.raison) corps.push(h("p", { class: "aide" }, d.raison));
  if (!m.choisi) corps.push(h("p", { class: "argent-alerte", role: "note" }, tr("Aucun message « Météo, report ou annulation » dans cette langue : créez-le dans l'écran Messages avant d'écrire aux clients.")));
  if (!liste.length) corps.push(h("p", { class: "aide" }, tr("Plus aucun service en bateau ce jour-là : tout a été annulé ou déplacé depuis.")));
  const auDela = (d.exclus || {}).au_dela || 0;
  if (auDela) corps.push(h("p", { class: "argent-alerte", role: "note" }, pluriel(auDela, N_("{n} service de plus part en bateau ce jour-là et n'est pas sur cette carte : demandez une autre carte pour eux."), N_("{n} services de plus partent en bateau ce jour-là et ne sont pas sur cette carte : demandez une autre carte pour eux."))));
  const id = (k) => `meteo-${k}-${c.id}`;
  const lignes = liste.map((x) => {
    const fait = s.faits.has(x.cle);
    const texte = texteDe(x);
    const interdits = nomsInterdits(cx, x);
    const bloques = texte ? resteBloque(texte, { noms: interdits }) : [];
    const ouvert = () => {
      s.faits.add(x.cle);
      garder(c, s);
      changer();
    };
    const zone = h("textarea", { id: id(`texte-${x.cle}`), rows: 7, "aria-label": tr("Message à {nom}", { nom: x.nom || tr("Client") }), onchange: (e) => (s.textes.set(x.cle, e.target.value), garder(c, s), changer()) }, texte);
    // Le texte est relu au clic, tel qu'il est dans la zone : une retouche part, pas le texte d'avant ; un prestataire cité arrête l'envoi.
    const controle = () => {
      if (!resteBloque(zone.value, { noms: interdits }).length) return true;
      toast(tr("Le message cite un prestataire : retirez-le avant de l'envoyer."), true);
      return false;
    };
    const resumeServices = x.reservations.map((r) => [r.heure_pickup, r.libelle].filter(Boolean).join(" ")).join(" · ");
    const sources = [...new Set(x.reservations.map((r) => origine(r, cx)).filter(Boolean))].join(" ; ");
    const tete = h("span", null, h("strong", null, x.nom || tr("Client")), h("small", null, resumeServices), sources ? h("small", { class: "meteo-source" }, sources) : null);
    return h(
      "li",
      { class: `meteo-client${fait ? " fait" : ""}` },
      h(
        "div",
        { class: "meteo-entete" },
        attend ? h("label", { class: "case" }, h("input", { id: id(x.cle), type: "checkbox", checked: !s.decoches.has(x.cle), onchange: (e) => (e.target.checked ? s.decoches.delete(x.cle) : s.decoches.add(x.cle), garder(c, s), changer(e.target.id)) }), tete) : tete,
        fait ? h("span", { class: "tag" }, icone("coche", 14), tr("Ouvert")) : !x.numero ? h("span", { class: "tag" }, tr("Sans numéro")) : null
      ),
      bloques.length ? h("p", { class: "argent-alerte", role: "note" }, tr("Le message cite un prestataire (« {nom} ») : retirez-le du texte avant de l'envoyer.", { nom: bloques[0] })) : null,
      attend && !s.decoches.has(x.cle) && texte
        ? h(
            "details",
            { class: "annulation-message" },
            h("summary", null, tr("Message")),
            zone,
            h(
              "div",
              { class: "actions gauche" },
              x.numero ? h("button", { class: "secondaire", type: "button", onclick: () => { if (!controle()) return; window.open(lienMessage(x.telephone, zone.value), "_blank", "noopener"); ouvert(); } }, icone("whatsapp", 16), tr("Ouvrir dans WhatsApp")) : null,
              h("button", { class: "secondaire", type: "button", onclick: async () => { if (!controle()) return; try { await navigator.clipboard.writeText(zone.value); toast(tr("Message copié.")); ouvert(); } catch { toast(tr("Copie impossible dans ce navigateur : sélectionnez le texte à la main."), true); } } }, icone("copier", 16), tr("Copier"))
            )
          )
        : null
    );
  });
  corps.push(h("ul", { class: "agent-services meteo-clients" }, lignes));
  const inconnus = (d.exclus || {}).inconnus || 0;
  corps.push(
    h(
      "dl",
      { class: "argent-etat" },
      ligne(tr("Pris en bateau d'après"), tr("le catalogue : modèle de voucher du service, mode du trajet, famille et groupe de la prestation (jamais son libellé)")),
      inconnus ? ligne(tr("Services hors catalogue"), pluriel(inconnus, N_("{n} service pas pris : à vérifier"), N_("{n} services pas pris : à vérifier"))) : null,
      sansNumero ? ligne(tr("Sans numéro"), pluriel(sansNumero, N_("{n} client : à joindre autrement"), N_("{n} clients : à joindre autrement"))) : null
    ),
    h("p", { class: "aide" }, tr("Rien ne part tout seul : chaque message s'ouvre dans WhatsApp à votre geste. Le prestataire n'est pas prévenu par l'outil."))
  );
  return {
    corps,
    action: { libelle: tr("Terminé ({n} sur {total})", { n: choisis.filter((x) => s.faits.has(x.cle)).length, total: choisis.length }), faire: valider, bloque: !liste.length },
  };
}
