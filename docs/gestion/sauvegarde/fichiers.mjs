// Les fichiers joints d'une organisation (pièces des dossiers, médias WhatsApp). La base n'en garde que la liste : leur contenu est dans le stockage
// de Supabase et ni la sauvegarde ni l'export ne le contiennent (organisation.md, « Les fichiers »).
//
//   node fichiers.mjs telecharger <fichier.gso> --dossier ~/Documents/fichiers-client    copie les fichiers listés depuis le projet d'origine
//   node fichiers.mjs envoyer     <fichier.gso> --dossier ~/Documents/fichiers-client    les envoie dans le projet restauré (remplace)
//
// GESTION_STOCKAGE_URL : adresse du projet (https://identifiant-de-projet.supabase.co). GESTION_STOCKAGE_CLE : sa clé de service, saisie par
// `read -rs`, jamais en argument. La clé de service ouvre tout le projet : la retirer de l'environnement après usage (`unset`).
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { dechiffrer, deserialiser } from "./sauvegarde-lib.mjs";
import { phraseDuTrousseau } from "./sauvegarder.mjs";
import { verifierOrganisation } from "./organisation-lib.mjs";
import { horsDepot } from "./organisation.mjs";

// Un nom de fichier ne sort jamais du dossier choisi.
export function cheminLocal(dossier, { dossier: bac, chemin }) {
  const morceaux = [bac, ...String(chemin).split("/")];
  if (morceaux.some((m) => !m || m === "." || m === ".." || m.includes("\\") || m.includes("\0"))) throw new Error(`nom de fichier refusé : ${bac}/${chemin}`);
  return path.join(path.resolve(dossier), ...morceaux);
}
const adresse = (url, f) => `${url.replace(/\/+$/, "")}/storage/v1/object/${[f.dossier, ...f.chemin.split("/")].map(encodeURIComponent).join("/")}`;
const entetes = (cle) => ({ Authorization: `Bearer ${cle}`, apikey: cle });

// Rend la liste des échecs ; un fichier en échec n'arrête pas les suivants.
export async function telecharger({ fichiers, dossier, url, cle, http = fetch }) {
  const echecs = [];
  for (const f of fichiers) {
    try {
      const cible = cheminLocal(dossier, f);
      const r = await http(adresse(url, f), { headers: entetes(cle) });
      if (!r.ok) throw new Error(`réponse ${r.status}`);
      const octets = Buffer.from(await r.arrayBuffer());
      if (f.taille !== null && f.taille !== undefined && octets.length !== Number(f.taille)) throw new Error(`${octets.length} octets reçus au lieu de ${f.taille}`);
      fs.mkdirSync(path.dirname(cible), { recursive: true, mode: 0o700 });
      fs.writeFileSync(cible, octets, { mode: 0o600 });
    } catch (err) {
      echecs.push(`${f.dossier}/${f.chemin} : ${err.message}`);
    }
  }
  return echecs;
}

// Envoi avec remplacement (x-upsert) : crée la fiche du stockage et le fichier d'un seul geste, y compris si une fiche sans contenu existe déjà.
export async function envoyer({ fichiers, dossier, url, cle, http = fetch }) {
  const echecs = [];
  for (const f of fichiers) {
    try {
      const octets = fs.readFileSync(cheminLocal(dossier, f));
      const r = await http(adresse(url, f), { method: "POST", headers: { ...entetes(cle), "x-upsert": "true", "content-type": f.type || "application/octet-stream" }, body: octets });
      if (!r.ok) throw new Error(`réponse ${r.status} ${(await r.text()).slice(0, 150)}`);
    } catch (err) {
      echecs.push(`${f.dossier}/${f.chemin} : ${err.message}`);
    }
  }
  return echecs;
}

async function principal() {
  const [commande, fichier, option, dossier] = process.argv.slice(2);
  const url = process.env.GESTION_STOCKAGE_URL;
  const cle = process.env.GESTION_STOCKAGE_CLE;
  if (!["telecharger", "envoyer"].includes(commande) || !fichier || option !== "--dossier" || !dossier || !url || !cle) {
    console.error("Usage : GESTION_STOCKAGE_URL=… GESTION_STOCKAGE_CLE=… node fichiers.mjs telecharger|envoyer <fichier.gso> --dossier <dossier hors dépôt>");
    process.exit(2);
  }
  if (!/^https:\/\/|^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("adresse refusée : https seulement (http pour une base locale)");
  const e = deserialiser(dechiffrer(fs.readFileSync(fichier), phraseDuTrousseau()));
  const problemes = verifierOrganisation(e);
  if (problemes.length) throw new Error(`export incohérent : ${problemes.slice(0, 3).join(" ; ")}`);
  horsDepot(path.join(dossier, "x"));
  const fichiers = e.manifest.fichiers;
  const echecs = await (commande === "telecharger" ? telecharger : envoyer)({ fichiers, dossier, url, cle });
  console.log(`${fichiers.length - echecs.length} fichier(s) sur ${fichiers.length} ${commande === "telecharger" ? "téléchargé(s)" : "envoyé(s)"}.`);
  for (const x of echecs) console.log(`  ÉCHEC ${x}`);
  for (const f of e.manifest.fichiers_absents_du_stockage) console.log(`  Pièce sans fichier à l'origine : ${f.dossier}/${f.chemin}`);
  if (echecs.length) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  principal().catch((err) => {
    console.error(`ÉCHEC : ${err.message}`);
    process.exit(1);
  });
}
