// L'accès à la base du lot Signaler (06.12.2026), côté production : les fonctions des migrations 275 à 277 et la fonction « retours ».
// Posé par le store (store-supabase.mjs : retoursAcces) et chargé à la demande. Le droit de lire les retours de tous est celui de la base
// (peut_voir_retours) ; rien ici ne le décide. La démo a le même contrat dans retours-local.mjs.
// Toutes les fonctions rendent des objets simples ; une erreur de réseau se reconnaît à `hors_ligne`.
const reseau = (e) => !e || e.name === "TypeError" || /fetch|network|load failed|failed to/i.test(String(e.message || e)) || (typeof navigator !== "undefined" && navigator.onLine === false);

export function creerAcces({ sb, config }) {
  const lancer = async (nom, args = {}) => {
    try {
      const { data, error } = await sb.rpc(nom, args);
      if (error) return reseau(error) && !error.code ? { erreur: "hors_ligne" } : { erreur: error.code === "42883" || error.code === "PGRST202" ? "migration_manquante" : error.code === "42501" ? "droit" : "base", message: error.message };
      return data;
    } catch (e) {
      return { erreur: reseau(e) ? "hors_ligne" : "base", message: String(e && e.message) };
    }
  };
  const fonction = async (action, corps) => {
    const { data: s } = await sb.auth.getSession();
    const jeton = s && s.session && s.session.access_token;
    if (!jeton) return { erreur: "non_connecte" };
    try {
      const rep = await fetch(`${config.SUPABASE_URL}/functions/v1/retours`, { method: "POST", headers: { Authorization: `Bearer ${jeton}`, apikey: config.SUPABASE_ANON_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ action, ...corps }), signal: AbortSignal.timeout(25_000) });
      const r = await rep.json().catch(() => null);
      return rep.ok && r ? r : { erreur: (r && r.erreur) || "indisponible", ...(r && r.motifs ? { motifs: r.motifs } : {}), ...(r && r.ticket ? { ticket: r.ticket } : {}) };
    } catch (e) {
      return { erreur: e && e.name === "TimeoutError" ? "indisponible" : "hors_ligne" };
    }
  };
  const mettreEnForme = (l) => (l || []).map((x) => ({ ...x, fil: (x.retours_fil || []).slice().sort((a, b) => String(a.cree_le).localeCompare(String(b.cree_le))), retours_fil: undefined }));
  // Le droit se garde par personne : un changement de compte sans rechargement ne garde pas celui du précédent. La base reste le garde-fou.
  let droit = null;
  let droitPour = null;

  return {
    mode: "supabase",
    // ---- Retours ----
    async peutVoir(uid = null) {
      if (droitPour !== uid) (droit = null), (droitPour = uid);
      if (droit === null) {
        const r = await lancer("peut_voir_retours");
        droit = r === true;
        if (r && r.erreur) droit = null;
      }
      return droit === true;
    },
    async mesRetours(uid) {
      const { data, error } = await sb.from("retours").select("*, retours_fil(id, de, texte, cree_le)").eq("user_id", uid).order("envoye_le", { ascending: false }).limit(100);
      return error ? null : mettreEnForme(data);
    },
    async tousLesRetours() {
      const { data, error } = await sb.from("retours").select("*, retours_fil(id, de, texte, cree_le)").order("envoye_le", { ascending: false }).limit(300);
      return error ? null : mettreEnForme(data);
    },
    // Envoie un retour : l'image d'abord (bucket privé, sous le dossier de la personne), puis la ligne. Rendre le même identifiant deux fois ne crée rien.
    async envoyer(retour, { image = null, uid }) {
      let chemin = null;
      if (image) {
        chemin = `${uid}/${retour.id}.jpg`;
        try {
          // Sans « upsert » : la personne n'a pas le droit de remplacer un fichier. Un envoi rejoué après une coupure retrouve le sien déjà là (409).
          const { error } = await sb.storage.from("retours-images").upload(chemin, image, { contentType: "image/jpeg" });
          if (error && !(error.statusCode === "409" || error.statusCode === 409 || /already exists|Duplicate/i.test(error.message || ""))) {
            if (reseau(error) && !error.statusCode) return { erreur: "hors_ligne" };
            chemin = null;
          }
        } catch (e) {
          if (reseau(e)) return { erreur: "hors_ligne" };
          chemin = null;
        }
      }
      const r = await lancer("retour_envoyer", { p: { ...retour, image_chemin: chemin } });
      return r && r.ok ? { ok: true, retour: r.retour, sansImage: !!image && !chemin } : r || { erreur: "base" };
    },
    preciser: (id, texte, toujours) => lancer("retour_preciser", { p_id: id, p_texte: texte, p_toujours: !!toujours }),
    regle: (id) => lancer("retour_regle", { p_id: id }),
    // Retiré : la base rend le chemin de l'image, que l'appareil efface avec sa session (le fichier est à elle).
    async retirer(id) {
      const r = await lancer("retour_retirer", { p_id: id });
      if (r && r.ok && r.image_chemin) sb.storage.from("retours-images").remove([r.image_chemin]).catch(() => {});
      return r;
    },
    marquerLus: () => lancer("retours_lus"),
    etat: (id, etat) => lancer("retour_etat", { p_id: id, p_etat: etat }),
    repondre: (id, texte, etat) => lancer("retour_repondre", { p_id: id, p_texte: texte, p_etat: etat || null }),
    async adresseImage(chemin) {
      const { data, error } = await sb.storage.from("retours-images").createSignedUrl(chemin, 300);
      return error ? null : data.signedUrl;
    },
    // ---- Le modèle et le ticket (fonction « retours ») ----
    noms: (corps) => fonction("noms", corps),
    // L'éditeur supprime un retour : la ligne d'abord, puis son image (l'API du stockage, seule à effacer le fichier).
    async supprimer(id) {
      const r = await lancer("retour_supprimer", { p_id: id });
      if (r && r.ok && r.image_chemin) sb.storage.from("retours-images").remove([r.image_chemin]).catch(() => {});
      return r;
    },
    questions: (corps) => fonction("questions", corps),
    resume: (corps) => fonction("resume", corps),
    ticket: (corps) => fonction("ticket", corps),
    // ---- Le journal d'usage ----
    usageEtat: () => lancer("usage_etat"),
    usageAccepter: () => lancer("usage_accepter"),
    usagePause: (pause) => lancer("usage_pause", { p_pause: !!pause }),
    usageEffacer: () => lancer("usage_effacer"),
    usageRetirer: () => lancer("usage_retirer"),
    usageEnvoyer: ({ id, evenements, taches, propositions }) => lancer("usage_envoyer", { p_paquet: id, p_evenements: evenements, p_taches: taches, p_assistant: propositions }),
    usageSynthese: ({ entiteId = null, depuis = null } = {}) => lancer("usage_synthese", { p_entite: entiteId, ...(depuis ? { p_depuis: depuis } : {}) }),
  };
}
// Une réponse de refus : { erreur } ou { refuse } ; une réponse vide ou absente en est un aussi.
export const estRefus = (r) => !r || (typeof r === "object" && !!(r.erreur || r.refuse));
