// Démonstration de l'onglet « Assistant » : rien ne part chez Anthropic ni chez Google. Un agent simulé répond au cas type d'une course
// avec rendez-vous (pickup à un hôtel, arrivée à une heure donnée, attente, puis aéroport), avec le vrai calcul des heures
// (agent-planifier.mjs) : les durées de la table de temps de l'entreprise d'abord, sinon des temps simulés, toujours signalés comme tels. Il émet les mêmes événements que la fonction « agent ».
import { planifierCourse, tempsSimule, decalerDate, texteDuree } from "./agent-planifier.mjs";
import { dureeAvecFerry, detailMorceaux } from "./agent-temps.mjs";
import { numeroVolTape } from "./calc.mjs";
import { tr, langueActive } from "./i18n.mjs";

const JOURS = { dimanche: 0, sunday: 0, lundi: 1, monday: 1, mardi: 2, tuesday: 2, mercredi: 3, wednesday: 3, jeudi: 4, thursday: 4, vendredi: 5, friday: 5, samedi: 6, saturday: 6 };
const sans = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
// Les mots d'une demande : un morceau qui en contient un n'est pas la suite d'un lieu.
const MOTS_DEMANDE = /rendez|rdv|appoint|attente|wait|puis|then|vol\b|flight|personne|people|valise|bag|a[ée]roport|airport|hospital|h[oô]pital|clini|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi|saturday|sunday|monday|tuesday|wednesday|thursday|friday|demain|tomorrow/i;
const heure = (h, m) => `${String(h).padStart(2, "0")}:${String(m || 0).padStart(2, "0")}`;

// Ce que la démo sait lire d'une demande de course : le point de pickup, le rendez-vous et son heure, l'attente, l'aéroport, le jour.
export function lireCourse(texte, aujourdhui) {
  const t = String(texte || "");
  const s = sans(t);
  // « at » avant « a » : « pickup at Hotel » donnait « t Hotel » (audit produit AS-03).
  const mPickup = /(?:pick ?up|prise en charge|depuis|from)\s*(?:at\b|au\b|à|a\b|:)?\s*([^,\n.;]+?(?:,\s*(?:Koh|Ko)\s+\w+)?)(?=\s*(?:,|\n|\.|;| samedi| dimanche| lundi| mardi| mercredi| jeudi| vendredi| saturday| sunday| monday| tuesday| wednesday| thursday| friday| pour | to |$))/i.exec(t);
  let pickup = (mPickup || [])[1] || "";
  // Un lieu en deux morceaux (« Hotel Sunset, Klong Dao ») : le morceau suivant, court et sans mot de la demande, en fait partie.
  if (mPickup) {
    const suite = /^\s*,\s*([A-Z][\w'-]*(?:\s+[A-Z][\w'-]*){0,2})\s*(?=,|\n|\.|;|$)/.exec(t.slice(mPickup.index + mPickup[0].length));
    if (suite && !MOTS_DEMANDE.test(suite[1])) pickup = `${pickup}, ${suite[1]}`;
  }
  const rdv =
    (/((?:[A-Z][\w'-]*\s+){0,4}(?:International\s+)?(?:Hospital|Hôpital|Clinic|Clinique)(?:\s+[A-Z][\w'-]*){0,3}|(?:hôpital|hopital|clinique)\s+[^,\n.;]+)/.exec(t) || [])[1] ||
    // « rendez-vous à <lieu> à 16:00 », « appointment at <place> at 4:00 » : le lieu nommé avant l'heure.
    (/(?:rendez[- ]vous|rdv|appointment)\s+(?:à|a|au|chez|at)\s+(?!\d)([^,\n.;]+?)\s+(?:à|a|at|vers|around)\s+\d{1,2}\s*(?:h|:)/i.exec(t) || [])[1] ||
    "";
  const hRdv = /(?:vers|à|a|at|around|arriv\w*\s+(?:vers|à|a|at)?)\s*(\d{1,2})\s*(?:h|:)\s*(\d{2})?/i.exec(t);
  const attente =
    /attente\s+(?:d['’]?\s*environ\s+|de\s+|d['’]\s*)?(?:environ\s+)?(\d+(?:[.,]\d+)?)\s*(h|heure|min)/i.exec(t) ||
    /wait(?:ing)?\s+(?:about\s+|around\s+)?(\d+(?:[.,]\d+)?)\s*(h|hour|min)/i.exec(t) ||
    // « une heure d'attente », « 30 min d'attente », « one hour wait »
    (() => {
      const m = /\b(une|un|one|an|\d+(?:[.,]\d+)?)\s*(h|heures?|hours?|min\w*)\s*(?:d['’]\s*attente|wait)/i.exec(t);
      return m ? [m[0], /^(une|un|one|an)$/i.test(m[1]) ? "1" : m[1], m[2]] : null;
    })();
  const aeroport = /a[ée]roport|airport/i.test(t) ? (/krabi/i.test(t) ? "Krabi International Airport" : /phuket/i.test(t) ? "Phuket International Airport" : "") : "";
  let date = "";
  for (const [mot, n] of Object.entries(JOURS)) {
    if (new RegExp(`\\b${mot}\\b`).test(s)) {
      const d = new Date(`${aujourdhui}T12:00:00Z`);
      const ecart = (n - d.getUTCDay() + 7) % 7 || 7;
      date = decalerDate(aujourdhui, ecart);
      break;
    }
  }
  if (!date && /demain|tomorrow/.test(s)) date = decalerDate(aujourdhui, 1);
  const minutesAttente = attente ? Math.round(Number(attente[1].replace(",", ".")) * (/^h/i.test(attente[2]) ? 60 : 1)) : 0;
  return { pickup: pickup.trim(), rdv: rdv.trim(), heureRdv: hRdv ? heure(hRdv[1], hRdv[2]) : "", attente: minutesAttente, aeroport, date };
}

// Heure du vol, personnes et bagages tapés dans une réponse (« vol à 19h30, 2 personnes, 3 valises »).
export function lireComplements(texte) {
  const t = String(texte || "");
  const vol = /(?:vol|flight|d[ée]collage)[^\d]{0,12}(\d{1,2})\s*(?:h|:)\s*(\d{2})?/i.exec(t);
  const pax = /(\d+)\s*(?:personnes?|pers\b|adultes?|people|pax|adults?)/i.exec(t);
  const bag = /(\d+)\s*(?:valises?|bagages?|bags?|luggage|suitcases?)/i.exec(t);
  return { heureVol: vol ? heure(vol[1], vol[2]) : "", numeroVol: numeroVolTape(t), international: /vol international|international flight|vol hors de thaïlande/i.test(t), personnes: pax ? Number(pax[1]) : 0, bagages: bag ? Number(bag[1]) : null };
}

// La date dans la langue de la personne (AS-11) ; le message au client reste en anglais.
const dateLongue = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(langueActive() === "en" ? "en-GB" : "fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const dateAnglaise = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

// Ce que la démo reconnaît sans course lue (AS-03) : les deux autres exemples de la conversation vide.
const ITINERAIRE = /horaires|itin[ée]raire|trajets entre|entre ses h[oô]tels|schedule|itinerary|between (?:his|her|their) hotels/i;
const DECALER = /d[ée]cal|avancer|retarder|reporter|move (?:the |his |her |their )?pick ?up|shift|reschedule|change (?:the )?pick ?up time/i;

// Un séjour type quand aucun message de client n'est collé : des lieux que la démo sait chiffrer, aucun prix.
const SEJOUR_EXEMPLE = [
  { de: "Krabi International Airport", vers: "Hotel Sunset, Klong Dao", jour: 1, heure: "14:00" },
  { de: "Hotel Sunset, Klong Dao", vers: "Ao Nang", jour: 4, heure: "10:00" },
  { de: "Ao Nang", vers: "Krabi International Airport", jour: 7, heure: "09:00" },
];

const enMinutes = (h) => {
  const [a, b] = String(h).split(":").map(Number);
  return a * 60 + (b || 0);
};
const versHeure = (m) => heure(Math.floor((((m % 1440) + 1440) % 1440) / 60), ((m % 60) + 60) % 60);

async function itineraire({ aujourdhui, entreprise, signer, lignes, liaisons, hotels }) {
  const ev = [{ t: "etape", outil: "temps_trajet", texte: tr("Je calcule les temps de trajet") }];
  const lignesMsg = [];
  const lignesTexte = [];
  for (const l of SEJOUR_EXEMPLE) {
    const r = await dureeAvecFerry(l.de, l.vers, { lignes, liaisons, hotels, simule: tempsSimule });
    const date = decalerDate(aujourdhui, l.jour);
    if (!r || r.manque || !(r.duree_min > 0)) {
      lignesTexte.push(tr("{de} → {vers} : aucune durée connue, à demander.", { de: l.de, vers: l.vers }));
      continue;
    }
    const duree = texteDuree(r.duree_min);
    lignesTexte.push(tr("{date} : {de} → {vers}, environ {duree}.", { date: dateLongue(date), de: l.de, vers: l.vers, duree }));
    lignesMsg.push(`→ ${dateAnglaise(date)}: ${l.de} → ${l.vers}, pickup at ${l.heure}, about ${texteDureeAnglaise(r.duree_min)}`);
  }
  ev.push({
    t: "texte",
    delta: [
      tr("En démonstration, je prends un séjour type (aucun message de client collé) :"),
      ...lignesTexte,
      "",
      tr("Temps de route simulés pour la démo. Les prix restent à fixer par vous : je ne les propose pas."),
    ].join("\n"),
  });
  ev.push({ t: "etape", outil: "proposer_reponse", texte: tr("Je prépare la réponse") });
  const message = ["Hello,", "", "Thank you for your message 😊 Here are your transfers:", "", ...lignesMsg, "", "I'll send you the prices shortly.", ...(signer ? ["", `Have a nice day, ${entreprise}`] : [])].join("\n");
  ev.push({ t: "carte", carte: { genre: "reponse", titre: tr("Horaires des trajets, prix à suivre"), donnees: { langue: "en", message }, avertissements: [] } });
  return ev;
}

// Décaler le pickup : la course de la conversation si la démo en a lu une, sinon celle de l'exemple. Le vrai assistant retrouve le dossier
// et propose la modification du service ; la démo prépare le message au client.
function decalage(texte, { course, plan, entreprise, signer }) {
  const m = /(\d+)\s*(min|h)/i.exec(texte);
  const ecart = m ? Number(m[1]) * (/h/i.test(m[2]) ? 60 : 1) : 30;
  // Plus tôt par défaut : un pickup plus tard ferait arriver après le rendez-vous calculé.
  const plusTard = /retarder|plus tard|later/i.test(texte);
  const ancien = plan.pickup.heure;
  const nouveau = versHeure(enMinutes(ancien) + (plusTard ? ecart : -ecart));
  const ev = [{ t: "etape", outil: "lire_dossier", texte: tr("Je retrouve le dossier") }];
  ev.push({
    t: "texte",
    delta: [
      tr("En démonstration, je prends la course du {date} : pickup à {ancien} à {lieu}.", { date: dateLongue(course.date), ancien, lieu: course.pickup }),
      tr("Décalé de {ecart} min, le pickup passe à {nouveau}. Avec le vrai assistant, je propose aussi la modification du service, à valider.", { ecart, nouveau }),
    ].join("\n"),
  });
  ev.push({ t: "etape", outil: "proposer_reponse", texte: tr("Je prépare la réponse") });
  const message = ["Hello,", "", `Small change for ${dateAnglaise(course.date)}: your pickup at ${course.pickup} is now at ${nouveau} instead of ${ancien}.`, "", "Thank you for your understanding 😊", ...(signer ? ["", `Have a nice day, ${entreprise}`] : [])].join("\n");
  ev.push({ t: "carte", carte: { genre: "reponse", titre: tr("Pickup décalé à {heure}", { heure: nouveau }), donnees: { langue: "en", message }, avertissements: [] } });
  return ev;
}

const texteDureeAnglaise = (min) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h} h${m ? ` ${String(m).padStart(2, "0")}` : ""}` : `${m} min`;
};

// La course de l'exemple de la conversation vide (pickup à l'hôtel, rendez-vous à 16:00, une heure d'attente, puis l'aéroport).
const courseExemple = (aujourdhui) => ({ pickup: "Hotel Sunset, Klong Dao", rdv: "Koh Lanta Hospital", heureRdv: "16:00", attente: 60, aeroport: "Krabi International Airport", date: decalerDate(aujourdhui, 1) });

async function planDe(course, comp, opts) {
  const points = [{ lieu: course.pickup || tr("Point de prise en charge") }, { lieu: course.rdv, arrivee_voulue: course.heureRdv, attente_min: course.attente }];
  if (course.aeroport) points.push({ lieu: course.aeroport });
  const trajets = await Promise.all(points.slice(1).map((p, i) => dureeAvecFerry(points[i].lieu, p.lieu, { ...opts, simule: tempsSimule })));
  return { points, trajets, plan: trajets.some((x) => !x || x.manque) ? null : planifierCourse({ date: course.date, points, trajets, vol: comp && comp.heureVol ? { heure: comp.heureVol, international: !!comp.international } : null }) };
}

// Un tour de conversation simulé. `etat` : ce que la démo a retenu de la conversation (course lue, compléments). Rend les événements et le
// nouvel état. Les cartes rendues n'ont pas encore d'identifiant : le magasin de démo les enregistre. Les textes à la personne sont dans sa
// langue (tr, AS-11) ; le message au client reste en anglais, comme celui du vrai assistant.
export async function repondreDemo(texte, { aujourdhui, etat = {}, entreprise = "", signer = false, lignes = [], liaisons = [], hotels = [] } = {}) {
  const ev = [];
  let course = etat.course || null;
  const nouvelle = lireCourse(texte, aujourdhui);
  const lue = !!(nouvelle.heureRdv && nouvelle.rdv);
  if (lue) course = { ...nouvelle, date: nouvelle.date || decalerDate(aujourdhui, 1) };
  const comp = { ...(etat.complements || {}), ...Object.fromEntries(Object.entries(lireComplements(texte)).filter(([, v]) => v !== "" && v !== 0 && v !== null && v !== false)) };
  const opts = { lignes, liaisons, hotels };

  if (!lue && DECALER.test(texte)) {
    const c = course || courseExemple(aujourdhui);
    const { plan } = await planDe(c, comp, opts);
    if (plan && plan.ok) return { evenements: decalage(texte, { course: c, plan, entreprise, signer }), etat: { ...etat, course: c, complements: comp } };
  }
  if (!lue && ITINERAIRE.test(texte)) return { evenements: await itineraire({ aujourdhui, entreprise, signer, ...opts }), etat: { ...etat, complements: comp } };

  if (!course) {
    ev.push({
      t: "texte",
      delta: tr(
        "En démonstration, je sais planifier une course avec un rendez-vous, donner les horaires d'un séjour et décaler un pickup. Écrivez par exemple le point de prise en charge, le rendez-vous avec son heure, l'attente et la destination finale.\n\nAvec le vrai assistant, je cherche aussi dans le catalogue, les horaires des bateaux, les hôtels et les dossiers."
      ),
    });
    return { evenements: ev, etat: { ...etat, complements: comp } };
  }

  ev.push({ t: "etape", outil: "planifier_course", texte: tr("Je calcule les horaires de la course") });
  const { points, trajets, plan } = await planDe(course, comp, opts);
  if (trajets.some((x) => !x || x.manque)) {
    const i = trajets.findIndex((x) => !x || x.manque);
    ev.push({ t: "texte", delta: tr("Je n'ai aucune durée pour {trajet} : ni dans la table des temps de trajet, ni en démonstration. Combien de temps comptez-vous ? Je pourrai l'ajouter à la table.", { trajet: (trajets[i] && trajets[i].manque) || `${points[i].lieu} → ${points[i + 1].lieu}` }) });
    return { evenements: ev, etat: { ...etat, course, complements: comp } };
  }
  if (!plan.ok) {
    ev.push({ t: "texte", delta: tr("Il me manque une heure de rendez-vous pour calculer la course.") });
    return { evenements: ev, etat: { ...etat, course, complements: comp } };
  }
  ev.push({ t: "planning", planning: plan });
  for (const t of plan.trajets) if (t.morceaux) t.detail = `${detailMorceaux(t.morceaux, texteDuree)}, marge ${t.marge_min} min`;
  const rdv = plan.etapes[1];
  const fin = plan.etapes[plan.etapes.length - 1];
  const details = plan.trajets.filter((t) => t.detail).map((t) => `${t.detail}.`);
  const phrases = [
    ...details,
    tr("Pour être à {rdv} à {heure} le {date}, pickup à {pickup} à {lieu}.", { rdv: course.rdv, heure: course.heureRdv, date: dateLongue(course.date), pickup: plan.pickup.heure, lieu: course.pickup || tr("l'hôtel") }),
    course.attente
      ? tr("Arrivée prévue vers {arrivee}, puis {attente} min d'attente et départ à {depart}.", { arrivee: rdv.arrivee_prevue.heure, attente: course.attente, depart: rdv.depart.heure })
      : tr("Arrivée prévue vers {arrivee}.", { arrivee: rdv.arrivee_prevue.heure }),
    course.aeroport ? tr("Arrivée à l'aéroport vers {arrivee}, au plus tard {limite}.", { arrivee: fin.arrivee_prevue.heure, limite: fin.arrivee_au_plus_tard.heure }) : "",
  ].filter(Boolean);
  if (plan.vol) {
    const v = plan.vol;
    phrases.push(
      v.verdict === "tenable"
        ? tr("Le vol de {heure} est tenable : il reste {marge} min de marge sur l'arrivée limite de {limite}.", { heure: v.heure, marge: v.marge_restante_min, limite: v.arrivee_limite.heure })
        : v.verdict === "juste"
          ? tr("Le vol de {heure} est juste : l'arrivée limite est {limite} et toutes les marges y passent. Un pickup 15 min plus tôt règle ça.", { heure: v.heure, limite: v.arrivee_limite.heure })
          : tr("Le vol de {heure} n'est pas tenable avec un rendez-vous à {rdv} : l'arrivée limite à l'aéroport est {limite}.", { heure: v.heure, rdv: course.heureRdv, limite: v.arrivee_limite.heure })
    );
  }
  const manque = [!comp.heureVol && course.aeroport ? tr("l'heure du vol") : "", !comp.personnes ? tr("le nombre de personnes") : "", comp.bagages === undefined || comp.bagages === null ? tr("les bagages") : ""].filter(Boolean);
  if (manque.length) phrases.push("", tr("Pour finir, il me faut {liste}.", { liste: manque.join(", ").replace(/, ([^,]*)$/, ` ${tr("et")} $1`) }));
  phrases.push("", tr("Le prix de la course reste à fixer par vous : je ne le propose pas."));
  if (plan.alertes.includes("temps_simules")) phrases.push("", tr("Temps de route simulés pour la démo : en service, ils viennent d'OpenStreetMap, sinon de la table des temps de trajet."));
  else if (plan.alertes.includes("temps_a_verifier")) phrases.push("", tr("Une durée vient d'une ligne de la table encore à vérifier."));
  ev.push({ t: "texte", delta: phrases.join("\n") });

  if (!manque.length && (!plan.vol || plan.vol.verdict !== "pas_tenable")) {
    ev.push({ t: "etape", outil: "proposer_dossier", texte: tr("Je prépare le dossier") });
    // Comme la fonction depuis le 22.11.2026 : les bagages dans leur champ, la remarque du voucher en anglais, rien dans la note interne.
    const service = (de, vers, h, remarque) => ({ texte: `${tr("Transfert privé")} ${de} → ${vers}`, libelle: `${de} → ${vers}`, offre: null, date: course.date, heure_pickup: h, lieu_pickup: de, de, vers, adultes: comp.personnes, enfants: 0, sieges: 0, sieges_bebe: 0, sans_siege: false, sieges_requis: true, bagages: Number(comp.bagages) || 0, prix: null, origine_prix: "a_fixer", remarque_voucher: remarque, note_interne: "", avertissements: [] });
    const services = [service(course.pickup, course.rdv, plan.pickup.heure, `Appointment at ${course.heureRdv}.`)];
    if (course.aeroport) services.push({ ...service(course.rdv, course.aeroport, rdv.depart.heure, `Flight at ${comp.heureVol}.`), vol: comp.numeroVol || "" });
    ev.push({ t: "carte", carte: { genre: "dossier", titre: tr("Course du {date}", { date: dateLongue(course.date) }), donnees: { client: { nom: "", telephone: "", hotel: course.pickup, langue: "en" }, adultes: comp.personnes, enfants: 0, bebes: 0, services }, avertissements: [] } });
    ev.push({ t: "etape", outil: "proposer_reponse", texte: tr("Je prépare la réponse") });
    const message = [
      "Hello,",
      "",
      `Thank you for your message 😊 Here is the plan for ${dateAnglaise(course.date)}:`,
      "",
      `→ Pickup at ${course.pickup} at ${plan.pickup.heure}`,
      `→ Arrival at ${course.rdv} around ${rdv.arrivee_prevue.heure}, for your ${course.heureRdv} appointment`,
      ...(course.aeroport ? [`→ Departure to the airport at ${rdv.depart.heure}, arrival around ${fin.arrivee_prevue.heure}`] : []),
      "",
      "I'll send you the price for this private transfer shortly.",
      ...(signer ? ["", `Have a nice day, ${entreprise}`] : []),
    ].join("\n");
    ev.push({ t: "carte", carte: { genre: "reponse", titre: tr("Plan de la course, prix à suivre"), donnees: { langue: "en", message }, avertissements: [] } });
    ev.push({ t: "texte", delta: "\n\n" + tr("J'ai préparé le dossier (prix à fixer) et la réponse au client. Rien n'est enregistré ni envoyé : à vous de valider.") });
  }
  return { evenements: ev, etat: { ...etat, course, complements: comp } };
}
