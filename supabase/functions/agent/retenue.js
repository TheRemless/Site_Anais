// La carte retenue (10.12.2026) : une carte que les contrôles ou la relecture jugent à corriger n'est pas montrée tout de suite. Le modèle
// reçoit les points et rappelle l'outil ; la nouvelle carte remplace la retenue, qui n'est jamais enregistrée (aucune carte empilée). S'il
// ne la refait pas, ou si l'échange s'arrête, elle est affichée telle quelle avec ses points : rien n'est jamais perdu ni bloqué.
// Une carte n'est retenue qu'une fois : sa remplaçante s'affiche, corrigée ou non.
import { aRelire, relire, sourceDeLEchange } from "./relecture.js";
import { sansAccents } from "./outils.js";

// Au plus trois cartes retenues par message (une demande de trois dossiers reste servie dans le temps).
export const RETENUES_MAX = 3;
// Au-delà, plus de retenue : il ne reste pas le temps d'un nouveau tour sous la limite de la fonction.
export const RETENIR_AVANT_MS = 70_000;
// La relecture : 20 s au plus, jamais moins de 6 s, et seulement s'il reste 30 s après elle avant la limite au mur.
export const RELECTURE_DELAI_MS = 20_000;
export const RELECTURE_DELAI_MIN_MS = 6_000;
export const RELECTURE_MARGE_MS = 30_000;
export const LIMITE_MUR_DEFAUT_MS = 135_000;

const CONSIGNE_RETENUE =
  "Cette carte n'est pas encore montrée à la personne. Corrige ces points et rappelle le même outil avec la carte complète (ou proposer_reservation si le dossier existe déjà) : elle remplacera celle-ci. Si un point ne peut pas être corrigé (information absente, choix de la personne), garde la carte telle quelle sans la rappeler, et dis ce point en une phrase : elle sera affichée avec ses avertissements.";
const CONSIGNE_AFFICHEE = "La carte est affichée avec ces points : dis-les en une phrase à la personne, sans refaire la carte.";

const mots = (t) => sansAccents(String(t || "")).replace(/[^a-z0-9\u0e00-\u0e7f]+/g, " ").trim().split(" ").filter(Boolean);
const nom = (t) => mots(t).sort().join(" ");
const tel = (t) => String(t || "").replace(/\D/g, "").slice(-8);
const servicesDe = (c) => (c.genre === "reservation" ? [c.donnees.service] : c.donnees.services || []).filter(Boolean);
const memeJour = (a, b) => servicesDe(a).some((x) => servicesDe(b).some((y) => (x.date || "") === (y.date || "")));
// L'aller et le retour d'un même jour (lieux inversés, sens « aller_retour ») sont deux services : l'un ne corrige jamais l'autre.
const inverses = (x, y) => x.sens === "aller_retour" && nom(x.lieu_pickup || x.de) !== "" && nom(x.vers) !== "" && nom(x.lieu_pickup || x.de) === nom(y.vers) && nom(x.vers) === nom(y.lieu_pickup || y.de);
// Le même service à la même date : la même heure, le même tarif ou le même texte. Deux services différents d'un même jour ne le sont pas.
const memeService = (a, b) =>
  servicesDe(a).some((x) =>
    servicesDe(b).some((y) => !inverses(x, y) && (x.date || "") === (y.date || "") && ((x.heure_pickup && x.heure_pickup === y.heure_pickup) || (x.offre && y.offre && x.offre.id === y.offre.id) || (nom(x.texte) && nom(x.texte) === nom(y.texte))))
  );
// Le même client : le même nom, le même téléphone, ou un nom complété (« Camille » puis « Camille Exemple ») pour les mêmes dates.
function memeClient(a, b) {
  const x = (a.donnees || {}).client || {};
  const y = (b.donnees || {}).client || {};
  if (nom(x.nom) && nom(x.nom) === nom(y.nom)) return true;
  if (tel(x.telephone).length >= 6 && tel(x.telephone) === tel(y.telephone)) return true;
  const [court, long] = [mots(x.nom), mots(y.nom)].sort((u, v) => u.length - v.length);
  return court.length > 0 && court.every((m) => long.includes(m)) && memeJour(a, b);
}

// Les genres qu'une nouvelle carte peut remplacer. Les autres (carte d'argent) ne sont jamais retenues : rien ne dirait que la suivante les
// corrige, et deux cartes s'empileraient. Elles s'affichent avec les points de la relecture.
export const GENRES_RETENUS = ["dossier", "reservation", "modification", "annulation"];

// Un prix refusé (net, montant non tapé) attend la personne : la carte s'affiche, la refaire n'y changerait rien.
const attendLaPersonne = (c) => [...(c.avertissements || []), ...(((c.donnees || {}).services || []).concat((c.donnees || {}).service || [])).flatMap((s) => (s && s.avertissements) || [])].some((a) => a === "prix_egal_net" || a === "prix_non_tape");

// La nouvelle carte est-elle la correction de la carte retenue ? Dans le doute, non : deux cartes visibles valent mieux qu'une carte perdue.
// `dossierExistant` : la carte retenue l'a été pour une fiche client déjà connue, le modèle peut la refaire en ajout au dossier.
export function remplace(nouvelle, retenue, { dossierExistant = false } = {}) {
  const a = retenue.donnees || {};
  const b = nouvelle.donnees || {};
  if (nouvelle.genre === "reservation" && retenue.genre === "dossier") return dossierExistant && memeService(nouvelle, retenue);
  if (nouvelle.genre !== retenue.genre) return false;
  if (nouvelle.genre === "dossier") return memeClient(nouvelle, retenue);
  if (nouvelle.genre === "reservation") return a.dossier_id === b.dossier_id && memeService(nouvelle, retenue);
  if (nouvelle.genre === "modification") return a.reservation_id === b.reservation_id && a.champ === b.champ;
  if (nouvelle.genre === "annulation") return a.dossier_id === b.dossier_id;
  return false;
}

// `relecture` : { anthropic, modele, peutPayer(appels) } ou null. `appels` : le journal des appels de l'échange (la relecture s'y ajoute).
export function gardien({ relecture = null, messages, appels, garderCarte, envoyer, debut, maintenant, limiteMur = null, toursMax }) {
  const retenues = [];
  let faites = 0;
  const ecoule = () => maintenant() - debut;

  async function relue(r) {
    const carte = r.carte;
    const simulation = r.verification ? r.verification.simulation : null;
    if (!relecture || !aRelire(carte)) return null;
    const reste = (limiteMur || LIMITE_MUR_DEFAUT_MS) - ecoule();
    const delaiMs = Math.min(RELECTURE_DELAI_MS, reste - RELECTURE_MARGE_MS);
    if (delaiMs < RELECTURE_DELAI_MIN_MS) return null;
    try {
      if (relecture.peutPayer && !relecture.peutPayer(appels)) return null;
      await envoyer({ t: "etape", outil: "relecture" });
      const r = await relire({ anthropic: relecture.anthropic, modele: relecture.modele, source: sourceDeLEchange(messages), carte, simulation, delaiMs });
      if (r.appel) appels.push(r.appel);
      return r.problemes;
    } catch (err) {
      console.error("agent : relecture", err instanceof Error ? err.message : err);
      return null;
    }
  }

  async function montrer(carte) {
    const c = await garderCarte(carte);
    if (c) await envoyer({ t: "carte", carte: c });
    return c;
  }

  return {
    // La relecture d'une carte : jouée en parallèle des autres outils du tour. Rend les problèmes, ou null.
    relire: relue,
    // `r` : le résultat d'executer qui porte une carte, `problemes` : sa relecture. Appelée dans l'ordre des appels du modèle, pour que
    // les cartes s'enregistrent dans l'ordre demandé (« Tout valider » le suit). Rend { contenu, erreur? } du résultat d'outil.
    async carte(r, tour, problemes = null) {
      const carte = problemes && problemes.length ? { ...r.carte, avertissements: [...(r.carte.avertissements || []), ...problemes.map((p) => `relecture:${p.message}`)] } : r.carte;
      // Une correction : la carte retenue à un tour d'avant s'efface devant elle, et celle-ci s'affiche.
      const anciennes = retenues.filter((x) => x.tour < tour && remplace(carte, x.carte, x));
      for (const x of anciennes) retenues.splice(retenues.indexOf(x), 1);
      const aCorriger = !!((r.verification && r.verification.retenir) || (problemes && problemes.length));
      const points = problemes && problemes.length ? { relecture: problemes } : {};
      if (aCorriger && GENRES_RETENUS.includes(carte.genre) && !anciennes.length && !attendLaPersonne(carte) && faites < RETENUES_MAX && ecoule() < RETENIR_AVANT_MS && tour < toursMax - 2) {
        faites += 1;
        retenues.push({ carte, tour, dossierExistant: (carte.avertissements || []).includes("client_existant") });
        const { carte_affichee, etat, ...reste } = r.contenu;
        return { contenu: { carte_affichee: false, etat: "retenue pour correction", ...reste, ...points, consigne: CONSIGNE_RETENUE } };
      }
      if (!(await montrer(carte))) return { contenu: { erreur: "carte_non_enregistree" }, erreur: true };
      return { contenu: { ...r.contenu, ...points, ...(aCorriger || (r.contenu && r.contenu.controles) ? { consigne: CONSIGNE_AFFICHEE } : {}) } };
    },
    // Fin de l'échange, quelle qu'elle soit : les cartes retenues et jamais refaites s'affichent avec leurs points.
    async vider() {
      for (const x of retenues.splice(0)) {
        try {
          if (!(await montrer(x.carte))) throw new Error("carte retenue non enregistrée");
        } catch (err) {
          console.error("agent : carte retenue", err instanceof Error ? err.message : err);
          // La personne doit le savoir : le modèle a pu parler d'une carte qui n'arrivera pas.
          await envoyer({ t: "erreur", erreur: "indisponible" });
        }
      }
    },
  };
}
