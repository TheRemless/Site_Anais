// Les contrôles automatiques d'une carte qui crée une réservation (10.12.2026, cas du 09.12) : le modèle livrait une carte sans savoir ce qu'elle
// donnerait (voucher de bateau pour un tour par la route, chauffeur resté dans le texte, fiche client en double). Chaque contrôle est
// déterministe, porte un code, dit au modèle quoi corriger, et son code reste sur la carte pour la personne s'il n'est pas corrigé
// (src/gestion/js/agent-controles-textes.mjs). Appelés par outils.js (executer) après proposer_dossier et proposer_reservation, et par
// simuler_creation. Rien n'est écrit, rien n'est bloqué : une carte non corrigée s'affiche avec ses points.
//
// `retenir` : le modèle peut corriger lui-même (boucle.js garde alors la carte une fois, au lieu de l'afficher tout de suite).
// Les noms de partenaires ne partent au modèle qu'avec « partenaires.lire » ; jamais un net, une marge ni une commission.
import { DROIT_PARTENAIRES, cleHotel, montantsDuTexte, partenairesCites, partenairesCitesParMot, sansAccents, voitPartenaires } from "./outils.js";
import { entrepriseActive } from "./unifie.js";

const plat = (t) => sansAccents(String(t || "")).replace(/[’‘]/g, "'");

// Les mots qui disent la mer, la route, un transfert ou une sortie (texte sans accents).
export const MOTS_BATEAU = /\b(?:boats?|bateaux?|speed ?boats?|long ?-?tail\w*|ferry|ferries|catamarans?|snorkel\w*|plongee|diving|dive|kayaks?|sail\w*|croisiere|cruise|islands|iles|phi ?-?phi)\b/;
export const MOTS_ROUTE = /\b(?:taxis?|minivans?|vans?|songthaews?|sawngthaews?|tuk ?-?tuks?|jeeps?|car|cars|voiture|chauffeur|driver|by road|par la route)\b/;
export const MOTS_TRANSFERT = /\b(?:transfers?|transferts?|airport|aeroport)\b/;
export const MOTS_SORTIE = /\b(?:tours?|excursion\w*|day trip|full day|half day|journee|demi-journee|visite|sortie)\b/;
// « avec Mr X », « driver Khun Y » : une personne nommée avec son titre.
const PERSONNE = /\b(?:with|avec|driver|chauffeur|guide|by|chez|via)\s*:?\s+((?:mr|mrs|ms|miss|khun|m\.|mme|monsieur|madame)\.?\s*[\p{L}'-]{2,})/giu;
// Le morceau qui suit « avec », « driver »… : un partenaire peut y être cité par un seul mot de son nom.
const APRES_AVEC = /\b(?:with|avec|driver|chauffeur|guide|by|chez|via)\b\s*:?\s*((?:[\p{L}'.-]+\s*){1,3})/giu;
const VOUCHERS = { billet: "billet de bateau", bateau: "sortie en bateau", transfert: "transfert", location: "location", activite: "activité" };
export const libelleVoucher = (type) => VOUCHERS[type] || "aucun voucher";

const estApporteur = (p) => p && p.categorie === "apporteur";
const roule = (p) => /land transfer|taxis?|transport/i.test(String((p && p.categorie) || ""));

// Les partenaires d'une entreprise cités dans un texte : par leur nom, ou après « avec », « driver »… par un mot de leur nom.
export function prestatairesCites(texte, partenaires = []) {
  const t = String(texte || "");
  if (!t.trim()) return [];
  const noms = partenaires.map((p) => p.nom).filter(Boolean);
  const vus = new Set(partenairesCites(t, noms));
  for (const m of t.matchAll(APRES_AVEC)) for (const n of partenairesCitesParMot(m[1], noms)) vus.add(n);
  return partenaires.filter((p) => vus.has(p.nom));
}
export const personnesNommees = (texte) => [...String(texte || "").matchAll(PERSONNE)].map((m) => m[1].replace(/\s+/g, " ").trim());

// Le message de la personne pour cet échange : ce qu'elle vient d'écrire, sinon son dernier message gardé.
export const demandeDe = (ctx, memo) => String((ctx && ctx.demandePersonne) || ((memo && memo.textes) || []).filter((t) => String(t).trim()).at(-1) || "");

// Les services d'une carte, tels qu'elle les propose.
export const servicesDeCarte = (carte) => (carte && carte.donnees ? (carte.genre === "reservation" ? [carte.donnees.service] : carte.donnees.services || []) : []).filter(Boolean);

// Chaque contrôle : { code, verifier(x) } → [{ message, retenir, service?, valeur? }]. `x` : { carte, services, lignes (la simulation),
// demande, seule (un seul service : le message entier parle de lui), partenairesDe(entiteId), voitNom(entiteId), clients, memo }.
const ou = (x, l) => (x.services.length > 1 ? `Service ${l.index + 1} : ` : "");
const texteDe = (s) => [s && s.texte, s && s.note_interne, s && s.remarque_voucher].filter(Boolean).join(" · ");
// Les lieux de la carte (hôtel, pickup, dépose) ne désignent pas un prestataire, même quand ils en partagent le nom.
function sansLieux(texte, carte, services) {
  const lieux = [((carte.donnees || {}).client || {}).hotel, ...services.flatMap((s) => [s.lieu_pickup, s.de, s.vers])].filter((v) => String(v || "").trim().length >= 4);
  return lieux.sort((a, b) => b.length - a.length).reduce((t, v) => t.split(plat(v)).join(" "), plat(texte));
}

export const CONTROLES = [
  {
    code: "prestataire_non_pose",
    verifier(x) {
      return x.lignes.flatMap((l) => {
        const s = x.services[l.index] || {};
        if (!l.hors_catalogue || l.partenaire_id) return [];
        const textes = [texteDe(s), x.seule ? x.demande : ""].join("\n");
        const cites = prestatairesCites(sansLieux(textes, x.carte, x.services), x.partenairesDe(l.entite_id));
        const personnes = personnesNommees(textes);
        if (!cites.length && !personnes.length) return [];
        const qui = cites.length ? (x.voitNom(l.entite_id) ? `« ${cites[0].nom} », un partenaire de la liste` : "un partenaire de la liste") : `« ${personnes[0]} »`;
        return [{ service: l.index, retenir: cites.length > 0, message: `${ou(x, l)}la demande nomme ${qui}, mais le service n'a aucun partenaire : il serait payé chez nous sans chauffeur ni prestataire. ${cites.length ? "Mets son nom dans « partenaire »." : "Mets son nom dans « partenaire » ; s'il n'a pas de fiche, dis à la personne de la créer."}` }];
      });
    },
  },
  {
    code: "prestataire_different",
    verifier(x) {
      const poses = new Set(x.lignes.map((l) => l.partenaire_id).filter(Boolean));
      const faits = [];
      const dits = new Set();
      const juger = (l, texte) => {
        const cites = prestatairesCites(sansLieux(texte, x.carte, x.services), x.partenairesDe(l.entite_id));
        if (!cites.length || cites.some((p) => (x.seule || l.partenaire_id ? p.id === l.partenaire_id : poses.has(p.id)))) return;
        if (cites.some((p) => dits.has(p.id))) return;
        cites.forEach((p) => dits.add(p.id));
        const qui = x.voitNom(l.entite_id) ? `« ${cites[0].nom} »` : "un partenaire";
        const pose = l.partenaire_id && x.voitNom(l.entite_id) ? x.partenairesDe(l.entite_id).find((p) => p.id === l.partenaire_id) : null;
        faits.push({ service: l.index, retenir: true, message: `${ou(x, l)}la demande nomme ${qui}, le service a ${pose ? `« ${pose.nom} »` : l.partenaire_id ? "un autre partenaire" : "aucun partenaire"}. Mets son nom dans « partenaire », ou prends sa ligne du catalogue.` });
      };
      // Un service hors catalogue sans partenaire est jugé par « prestataire_non_pose ».
      for (const l of x.lignes) if (!(l.hors_catalogue && !l.partenaire_id)) juger(l, [texteDe(x.services[l.index]), x.seule ? x.demande : ""].join("\n"));
      return faits;
    },
  },
  {
    code: "voucher_sans_rapport",
    verifier(x) {
      return x.lignes.flatMap((l) => {
        // Un trajet du catalogue dit lui-même s'il va par l'eau ou par la route. Seulement là où le modèle de voucher s'imprime.
        if (!l.voucher || l.famille === "trajet" || (l.papier && l.papier !== "voucher")) return [];
        const s = x.services[l.index] || {};
        const service = plat(texteDe(s));
        const demande = x.seule ? plat(x.demande) : "";
        const tout = plat([x.seule ? x.demande : "", texteDe(s)].join("\n"));
        const routeDite = (t) => MOTS_ROUTE.test(t) || prestatairesCites(t, x.partenairesDe(l.entite_id)).some(roule);
        const parLaRoute = routeDite(tout);
        // Une carte qui écrit « boat tour » d'elle-même ne se justifie pas toute seule quand les mots de la personne parlent de route.
        const mer = MOTS_BATEAU.test(demande) || (!routeDite(demande) && MOTS_BATEAU.test(service));
        let pourquoi = "";
        if ((l.voucher === "bateau" || l.voucher === "billet") && parLaRoute && !mer) pourquoi = "la demande parle de route (chauffeur, taxi, van) et d'aucun bateau";
        else if (l.voucher === "transfert" && MOTS_SORTIE.test(tout) && !MOTS_TRANSFERT.test(tout)) pourquoi = "la demande parle d'un tour ou d'une journée, pas d'un transfert";
        else if ((l.voucher === "bateau" || l.voucher === "activite") && MOTS_TRANSFERT.test(service) && !MOTS_SORTIE.test(service)) pourquoi = "le service est un transfert";
        if (!pourquoi) return [];
        return [{ service: l.index, retenir: true, valeur: l.voucher, message: `${ou(x, l)}la carte donnerait un voucher « ${libelleVoucher(l.voucher)} » (${l.libelle}) alors que ${pourquoi}. Prends la bonne ligne du catalogue, pose « modele_voucher », ou propose-le hors catalogue (« ref » vide, « activite » à vrai pour un tour) avec les mots de la personne.` }];
      });
    },
  },
  {
    code: "pickup_egal_depose",
    verifier(x) {
      return x.lignes
        .filter((l) => (l.voucher === "transfert" || l.voucher === "billet") && l.sens !== "aller_retour" && cleHotel(l.lieu_pickup) && cleHotel(l.lieu_pickup) === cleHotel(l.depose))
        .map((l) => ({ service: l.index, retenir: true, message: `${ou(x, l)}le pickup et la dépose sont le même lieu (${l.lieu_pickup}) pour un transfert. Donne les deux lieux ; si c'est une journée avec retour à l'hôtel, c'est une activité (« activite » à vrai).` }));
    },
  },
  {
    // Un aller-retour décidé sur la carte « dossier » sans le trajet du retour (lot D : deux services, un par sens). La carte « reservation » n'a
    // qu'un service : l'écran propose « Ajouter le retour ».
    code: "retour_absent",
    verifier(x) {
      if (x.carte.genre !== "dossier") return [];
      const decides = x.lignes.filter((l) => l.sens === "aller_retour");
      if (decides.length !== 1) return [];
      const [l] = decides;
      const inverse = (o) => o !== l && cleHotel(o.lieu_pickup) && cleHotel(o.lieu_pickup) === cleHotel(l.depose) && cleHotel(o.depose) === cleHotel(l.lieu_pickup);
      if (x.lignes.some(inverse)) return [];
      return [{ service: l.index, retenir: true, message: `${ou(x, l)}le service est un aller-retour mais le retour n'est pas sur la carte : donne DEUX services, un par sens, avec la date du retour. Date inconnue : dis qu'elle manque.` }];
    },
  },
  {
    code: "reglement_fiche",
    verifier(x) {
      return x.lignes
        .filter((l) => l.reglement === "chez_nous" && l.mode_fiche === "sur_place")
        .map((l) => ({ service: l.index, retenir: false, message: `${ou(x, l)}le service serait payé « chez nous » alors que la fiche du partenaire dit « sur place ». Dis-le à la personne : elle le change sur la carte.` }));
    },
  },
  {
    code: "prix_vide",
    verifier(x) {
      // Un message d'une page du carnet : la fiche prend le prix de la page, que la simulation ne lit pas.
      if ((x.carte.donnees || {}).message_page) return [];
      return x.lignes
        .filter((l) => l.montant === null && !l.bloque_offre)
        .map((l) => {
          const s = x.services[l.index] || {};
          // Un prix refusé (net, non tapé) a sa propre consigne : refaire la carte n'y changerait rien. Un montant écrit et non repris se corrige.
          const refuse = (s.avertissements || []).some((a) => String(a).startsWith("prix_"));
          const retenir = !refuse && x.seule && montantsDuTexte(x.demande).some((n) => x.memo && x.memo.tapes instanceof Set && x.memo.tapes.has(n));
          return { service: l.index, retenir, message: `${ou(x, l)}aucun prix. ${retenir ? "La personne a écrit un montant : mets-le dans « prix_saisi » si c'est le prix de ce service." : "Ne l'invente pas : dis qu'il reste à fixer."}` };
        });
    },
  },
  {
    code: "tour_sans_heure",
    verifier(x) {
      return x.lignes
        .filter((l) => (l.voucher === "activite" || l.voucher === "bateau") && l.papier !== "aucun" && !l.heure_pickup)
        .map((l) => {
          const retenir = x.seule && /\b(?:[01]?\d|2[0-3])\s?(?:h|:)\s?[0-5]?\d?\b/i.test(x.demande);
          return { service: l.index, retenir, message: `${ou(x, l)}la sortie n'a pas d'heure de pickup. ${retenir ? "La demande donne une heure : reprends-la dans « heure_pickup »." : "Demande-la seulement si elle manque pour le voucher."}` };
        });
    },
  },
  {
    code: "client_existant",
    async verifier(x) {
      if (x.carte.genre !== "dossier") return [];
      const c = x.carte.donnees.client || {};
      const mots = (t) => plat(t).replace(/[^a-z0-9฀-๿]+/g, " ").split(" ").filter(Boolean).sort().join(" ");
      const nom = mots(c.nom);
      if (nom.length < 3) return [];
      const tel = String(c.telephone || "").replace(/\D/g, "").slice(-8);
      const memeTel = (y) => tel.length >= 6 && String(y.telephone || "").replace(/\D/g, "").endsWith(tel);
      const clients = await x.clientsNommes(c.nom);
      const pareils = clients.filter((y) => mots([y.prenom, y.nom].filter(Boolean).join(" ")) === nom);
      // Le même téléphone : la fiche de création reprend la fiche d'elle-même (views/demande.mjs, retenirClient).
      if (!pareils.length || pareils.some(memeTel)) return [];
      const connu = pareils.find((y) => String(y.telephone || "").trim());
      return [{ retenir: true, message: `Une fiche client porte déjà le nom « ${c.nom} » (${connu ? `téléphone ${connu.telephone}` : "sans téléphone"}). Cherche-la (chercher_clients) : si c'est la même personne et qu'elle a un dossier pour ce séjour, utilise proposer_reservation ; sinon ${connu ? "mets son téléphone dans « client_telephone » pour que la fiche soit reprise" : "dis à la personne de choisir la fiche existante avec « Vérifier avant »"}. Dans le doute, demande-lui.` }];
    },
  },
];

// Les clients d'un nom, par la recherche de la fonction (quelques lignes) ou la table entière (essais, démo).
async function clientsNommes(ctx, nom) {
  if (ctx.chercherClients) return (await ctx.chercherClients(nom))[0] || [];
  return (await ctx.charger("clients")) || [];
}

// Rend [{ code, message, retenir, service?, valeur? }]. `simulation` : { services } (simulation-ecran.js), ou null : les contrôles qui la
// demandent ne rendent rien. Un contrôle en panne n'arrête rien.
export async function controler(carte, simulation, ctx = {}, memo = {}) {
  if (!carte || !["dossier", "reservation"].includes(carte.genre) || (carte.donnees && carte.donnees.course)) return [];
  const services = servicesDeCarte(carte);
  const tous = (await ctx.charger("partenaires")) || [];
  const active = (entrepriseActive(ctx) || {}).id || null;
  const lignes = ((simulation && simulation.services) || []).map((l) => (l.bloque === "offre_introuvable" ? { ...l, bloque_offre: true, montant: null } : l));
  // Le nom du client n'est pas un prestataire, même s'ils se ressemblent.
  const client = plat((carte.donnees.client || {}).nom || "");
  const x = {
    carte,
    services,
    lignes,
    memo,
    demande: demandeDe(ctx, memo),
    seule: services.length === 1,
    partenairesDe: (entiteId) => tous.filter((p) => p && p.actif !== false && !estApporteur(p) && (!(entiteId || active) || !p.entite_id || p.entite_id === (entiteId || active)) && !(client && client.includes(plat(p.nom)))),
    voitNom: (entiteId) => (entiteId ? voitPartenaires(ctx, entiteId) : (ctx.permissions || []).includes(DROIT_PARTENAIRES)),
    clientsNommes: (nom) => clientsNommes(ctx, nom),
  };
  const faits = [];
  for (const c of CONTROLES) {
    try {
      for (const f of await c.verifier(x)) faits.push({ code: c.code, ...f });
    } catch (err) {
      console.error("agent : contrôle", c.code, err instanceof Error ? err.message : err);
    }
  }
  return faits;
}

// Ce qui reste sur la carte pour la personne : le code, avec le voucher prévu quand il est en cause.
export const codesDeCarte = (faits = []) => [...new Set(faits.map((f) => (f.valeur ? `${f.code}:${f.valeur}` : f.code)))];
// Les services visés par chaque code : l'écran retire un point quand la personne a corrigé elle-même ce champ sur chacun de ces services.
export const servicesDesFaits = (faits = []) =>
  faits.reduce((out, f) => (Number.isInteger(f.service) ? { ...out, [f.code]: [...new Set([...(out[f.code] || []), f.service])] } : out), {});
