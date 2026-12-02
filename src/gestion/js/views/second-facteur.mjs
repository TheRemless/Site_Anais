// Second facteur de connexion (migration 247) : les écrans. « Mon compte » (activer, appareils, codes de secours), l'écran qui demande le code
// après le mot de passe, l'écran d'activation quand il est exigé, le bandeau du délai de grâce, et les comptes de l'équipe pour l'administration.
// La logique et les gestes vers Supabase sont dans ../second-facteur.mjs. Document : docs/gestion/second-facteur.md.
import { etat, organisation, choisirLangue } from "../etat.mjs";
import { h, champ, modal, toast, confirmer, vider } from "../ui.mjs";
import { tr, pluriel, LANGUES, langueActive, definirLangue, pretLangue } from "../i18n.mjs";
import { formatDate, jourLocal } from "../contexte-org.mjs";
import { confirmation } from "../confirmation.mjs";
import { codeComplet, secoursComplet, grouperCle, joursRestants, suspendObligation, estConcerne, raisonsAcces, aPrevenir } from "../second-facteur.mjs";
import { gestesDemo, CODE_DEMO } from "../second-facteur-demo.mjs";

let demo = null;
const gestesActuels = () => (etat.store && etat.store.secondFacteur) || (etat.store && etat.store.mode === "demo" ? (demo = demo || gestesDemo(() => ({ moi: etat.moi, profils: etat.brut.profils, roles: (id) => etat.brut.membres.filter((m) => m.user_id === id).map((m) => etat.brut.roles.find((r) => r.id === m.role_id)), clients: () => etat.store.clientsPlateforme() }))) : null);
// Le jour dans le fuseau de l'agence : la date limite est un instant, son jour en UTC peut être la veille ou le lendemain.
const jour = (iso) => formatDate(jourLocal(new Date(iso)));
const noteDemo = (g) => (g.demo ? h("p", { class: "bandeau-info" }, tr("Démonstration : rien n'est envoyé. Le code à saisir est {code}.", { code: CODE_DEMO })) : null);

const FORME_SECOURS = Array(4).fill("XXXX").join("-");

// ---- Morceaux communs -----------------------------------------------------------------------------------------------------------------
const champCode = (id = "code-second-facteur") =>
  h("input", { id, type: "text", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 7, required: true, style: "max-width:11rem;font-size:1.35rem;letter-spacing:.2em;font-variant-numeric:tabular-nums" });

// Un formulaire à un champ : il vérifie la forme, appelle `envoyer`, montre l'erreur sous le champ et rend le bouton.
function formulaire({ avant = null, controle, libelle, aide, valide, invalide, bouton, envoyer, apres = [], secondaire = null }) {
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const principal = h("button", { class: "principal", type: "submit" }, bouton);
  return h(
    "form",
    {
      class: "modal-corps",
      novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        erreur.textContent = "";
        if (!valide(controle.value)) return void ((erreur.textContent = invalide), controle.focus());
        principal.disabled = true;
        try {
          await envoyer(controle.value);
        } catch (err) {
          erreur.textContent = err.message;
          controle.focus();
          if (controle.select) controle.select();
          // Petit écran : le message entier, pas sa première ligne sous le bord.
          erreur.scrollIntoView({ block: "nearest" });
        } finally {
          principal.disabled = false;
        }
      },
    },
    avant,
    champ(libelle, controle, aide),
    erreur,
    h("div", { class: "actions" }, secondaire, principal),
    apres
  );
}

// La fenêtre des codes fermée avant d'avoir dit qu'ils sont gardés : on le dit, avec le moyen d'en refaire.
const codesPerdus = (g) => toast(tr("Codes de secours pas confirmés : ils ne seront plus affichés."), true, { action: tr("En refaire"), faire: () => ouvrirCodes(g) });

// Les dix codes, montrés une fois. On ne sort qu'après avoir dit qu'ils sont gardés.
function blocCodes(codes, fini) {
  const texte = [tr("Codes de secours Gestion"), tr("Chaque code ne sert qu'une fois."), "", ...codes, ""].join("\n");
  const garde = h("input", { id: "codes-gardes", type: "checkbox", onchange: () => (suite.disabled = !garde.checked) });
  const suite = h("button", { class: "principal", type: "button", disabled: true, onclick: fini }, tr("Terminer"));
  const telecharger = () => {
    const url = URL.createObjectURL(new Blob([texte], { type: "text/plain" }));
    h("a", { href: url, download: "codes-secours-gestion.txt" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  const copier = async () => {
    try {
      await navigator.clipboard.writeText(texte);
      toast(tr("Codes copiés."));
    } catch {
      toast(tr("Copie impossible : notez les codes ou téléchargez-les."), true);
    }
  };
  return h(
    "div",
    { class: "modal-corps" },
    h("p", null, h("strong", null, tr("Gardez ces dix codes de secours.")), " ", tr("Si vous perdez votre téléphone, un seul de ces codes vous laisse entrer. Chacun ne sert qu'une fois et ils ne seront plus affichés.")),
    h("ul", { "data-codes": "", style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(12.5rem,1fr));gap:4px 16px;margin:0 0 16px;padding:12px 16px;list-style:none;background:var(--surface-2);border-radius:var(--rayon);font-family:ui-monospace,Menlo,Consolas,monospace;font-size:var(--texte-m)" }, codes.map((c) => h("li", null, c))),
    h("div", { class: "actions gauche" }, h("button", { class: "secondaire", type: "button", onclick: copier }, tr("Copier")), h("button", { class: "secondaire", type: "button", onclick: telecharger }, tr("Télécharger"))),
    h("p", { class: "aide" }, tr("Rangez-les ailleurs que dans ce téléphone : gestionnaire de mots de passe, ou papier au bureau.")),
    h("label", { for: "codes-gardes", style: "display:flex;gap:12px;align-items:center;min-height:var(--cible)" }, garde, h("span", null, tr("J'ai gardé ces codes en lieu sûr."))),
    h("div", { class: "actions" }, suite)
  );
}

// Activer un appareil : le QR et la clé, puis un code. `fini(codes)` : les codes de secours à montrer, ou null (second appareil, codes gardés).
// `cle` garde l'appareil commencé quand l'écran se redessine dans une autre langue : un QR déjà scanné reste bon.
function blocActivation(g, { nom, avecCodes, fini, secondaire = null, cle = {} }) {
  const zone = h("div", { "aria-live": "polite" }, h("p", { class: "aide" }, tr("Préparation…")));
  const preparer = async () => {
    try {
      const a = cle.appareil || (cle.appareil = await g.commencer(nom));
      vider(zone).append(
        formulaire({
          avant: [
            noteDemo(g),
            h(
              "ol",
              { style: "margin:0 0 16px;padding-left:1.25rem" },
              h("li", null, tr("Sur votre téléphone, ouvrez une application de codes : Mots de passe (iPhone), Google Authenticator ou une autre.")),
              h("li", null, tr("Ajoutez un compte et scannez ce carré."))
            ),
            h("img", { src: a.qr, width: 184, height: 184, alt: tr("QR à scanner avec l'application de codes"), style: "display:block;margin:0 0 12px;padding:8px;background:#fff;border:1px solid var(--bord);border-radius:var(--rayon)" }),
            a.uri ? h("p", null, h("a", { href: a.uri, style: "display:inline-flex;align-items:center;min-height:var(--cible)" }, tr("Vous êtes sur ce téléphone ? Ouvrir l'application de codes"))) : null,
            h(
              "details",
              { style: "margin:0 0 16px" },
              h("summary", { style: "min-height:var(--cible);display:flex;align-items:center" }, tr("Impossible de scanner ? Saisir la clé à la main")),
              h("p", { "data-cle": "", style: "font-family:ui-monospace,Menlo,Consolas,monospace;overflow-wrap:anywhere;user-select:all" }, grouperCle(a.cle)),
              h("p", { class: "aide" }, tr("Type de clé : basée sur l'heure. Cette clé vaut votre second facteur, ne l'envoyez à personne."))
            ),
          ],
          controle: champCode("code-activation"),
          libelle: tr("Code à six chiffres affiché par l'application"),
          aide: tr("Rien n'est activé tant que ce code n'est pas vérifié."),
          valide: codeComplet,
          invalide: tr("Le code a six chiffres."),
          bouton: tr("Vérifier et activer"),
          secondaire,
          envoyer: async (code) => {
            await g.confirmer(a.id, code);
            // L'appareil est actif dès cet instant. Si les codes ne viennent pas, on le dit : ils se recréent dans « Mon compte ».
            let codes = null;
            if (avecCodes) {
              try {
                codes = await g.codes();
              } catch (err) {
                toast(tr("Second facteur activé, mais les codes de secours n'ont pas pu être créés : {message} Recommencez dans « Mon compte ».", { message: err.message }), true);
              }
            }
            fini(codes);
          },
        })
      );
      const c = zone.querySelector("#code-activation");
      if (c && matchMedia("(pointer: fine)").matches) c.focus();
    } catch (err) {
      vider(zone).append(h("p", { class: "erreur-form", role: "alert" }, err.message), h("div", { class: "actions" }, secondaire, h("button", { class: "principal", type: "button", onclick: preparer }, tr("Réessayer"))));
    }
  };
  preparer();
  return zone;
}

// ---- « Mon compte » -------------------------------------------------------------------------------------------------------------------
export function ouvrirActivation({ premier = true, nom = tr("Téléphone"), apres = () => {} } = {}) {
  const g = gestesActuels();
  const corps = h("div");
  let aGarder = false;
  const fermer = modal(premier ? tr("Activer le second facteur") : tr("Ajouter un appareil"), corps, { protege: false, ferme: () => aGarder && (retirerAnnonce(), codesPerdus(g)) });
  const finir = (message) => (fermer(), retirerAnnonce(), toast(message), apres());
  const lancer = (n) =>
    vider(corps).append(
      blocActivation(g, {
        nom: n,
        avecCodes: premier,
        fini: (codes) => (codes ? (aGarder = true) && vider(corps).append(blocCodes(codes, () => (aGarder = false) || finir(tr("Second facteur activé. Votre code sera demandé à chaque connexion.")))) : finir(premier ? tr("Second facteur activé. Votre code sera demandé à chaque connexion.") : tr("Appareil ajouté."))),
        secondaire: h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")),
      })
    );
  if (premier) return void lancer(nom);
  corps.append(
    formulaire({
      controle: h("input", { id: "nom-appareil", type: "text", maxlength: 40, required: true, autocomplete: "off" }),
      libelle: tr("Nom de l'appareil"),
      aide: tr("Pour le reconnaître dans la liste. Par exemple « iPad du bureau »."),
      valide: (v) => v.trim().length > 0,
      invalide: tr("Donnez un nom à cet appareil."),
      bouton: tr("Continuer"),
      secondaire: h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")),
      envoyer: async (v) => lancer(v.trim()),
    })
  );
}

function ouvrirCodes(g) {
  const corps = h("div");
  let aGarder = false;
  const fermer = modal(tr("Codes de secours"), corps, { protege: false, ferme: () => aGarder && codesPerdus(g) });
  corps.append(
    h(
      "div",
      { class: "modal-corps" },
      h("p", null, tr("Dix nouveaux codes remplacent les précédents, qui ne marcheront plus.")),
      h(
        "div",
        { class: "actions" },
        h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")),
        h("button", { class: "principal", type: "button", onclick: async () => {
          try {
            const codes = await g.codes();
            aGarder = true;
            vider(corps).append(blocCodes(codes, () => ((aGarder = false), fermer())));
          } catch (err) {
            toast(err.message, true);
          }
        } }, tr("Créer dix codes"))
      )
    )
  );
}

function ouvrirRetrait(g, appareil, { dernier, exige }) {
  let fermer;
  fermer = modal(
    tr("Retirer « {nom} »", { nom: appareil.nom }),
    formulaire({
      avant: [noteDemo(g), h("p", null, dernier ? tr("C'est votre dernier appareil : votre compte ne sera plus protégé que par le mot de passe.") : tr("Saisissez un code d'un appareil que vous gardez."))],
      controle: champCode("code-retrait"),
      libelle: tr("Code à six chiffres"),
      valide: codeComplet,
      invalide: tr("Le code a six chiffres."),
      bouton: tr("Retirer l'appareil"),
      secondaire: h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")),
      envoyer: async (code) => {
        await g.retirer(appareil.id, code);
        fermer();
        toast(dernier ? tr("Second facteur retiré.") : tr("Appareil retiré."));
        if (dernier && exige) annoncerSecondFacteur(await g.etat(), g);
      },
    }),
    { protege: false }
  );
}

// La partie « Second facteur » de « Mon compte ». `fermer` ferme ce menu avant d'ouvrir une autre fenêtre. Vide tant que la migration manque.
export function sectionSecondFacteur(fermer, apresLangue = () => {}) {
  const g = gestesActuels();
  const zone = h("div", { class: "compte-second-facteur" });
  if (!g) return zone;
  const bouton = (texte, faire, classe = "secondaire") => h("button", { class: classe, type: "button", onclick: () => (fermer(), faire()) }, texte);
  const dessiner = async () => {
    const e = await g.etat();
    if (!e) return;
    const appareils = e.actif ? await g.appareils() : [];
    const concerne = !!e.exige_le;
    const equipe = etat.moi && (etat.moi.super_admin || etat.moi.plateforme) ? bouton(tr("Second facteur de l'équipe"), () => ouvrirEquipe()) : null;
    vider(zone).append(
      h("h3", null, tr("Second facteur de connexion")),
      h("p", { class: "aide" }, e.actif ? tr("Actif. Après le mot de passe, un code à six chiffres de votre téléphone est demandé.") : tr("Inactif. Avec lui, un mot de passe volé ne suffit plus pour ouvrir votre compte : il faut aussi votre téléphone.")),
      !e.actif && concerne ? h("p", { class: "bandeau-info" }, tr("Obligatoire pour votre compte à partir du {date}.", { date: jour(e.exige_le) })) : "",
      e.actif
        ? h(
            "ul",
            { style: "margin:0 0 8px;padding:0;list-style:none" },
            appareils.map((a) =>
              h(
                "li",
                { style: "display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 12px;padding:4px 0;border-bottom:1px solid var(--bord)" },
                h("span", null, h("strong", null, a.nom), h("span", { class: "sous-ligne" }, tr("Ajouté le {date}", { date: jour(a.cree_le) }))),
                // Exigé : un second appareil d'abord, le retrait ensuite. Sinon la base fermerait l'outil aussitôt.
                appareils.length === 1 && concerne
                  ? h("span", { class: "aide", style: "max-width:15rem" }, tr("Obligatoire : ajoutez un autre appareil avant de retirer celui-ci."))
                  : h("button", { class: "secondaire petit", type: "button", "aria-label": tr("Retirer « {nom} »", { nom: a.nom }), onclick: () => (fermer(), ouvrirRetrait(g, a, { dernier: appareils.length === 1, exige: concerne })) }, tr("Retirer"))
              )
            )
          )
        : "",
      e.actif ? h("p", { class: "aide" }, e.codes ? pluriel(e.codes, "{n} code de secours restant.", "{n} codes de secours restants.") : tr("Aucun code de secours : créez-en, ils servent si vous perdez votre téléphone.")) : "",
      h(
        "div",
        { class: "actions gauche" },
        e.actif ? bouton(tr("Ajouter un appareil"), () => ouvrirActivation({ premier: false })) : bouton(tr("Activer le second facteur"), () => ouvrirActivation()),
        e.actif ? bouton(tr("Nouveaux codes de secours"), () => ouvrirCodes(g)) : null,
        equipe,
        g.demo && e.actif ? bouton(tr("Voir l'écran de connexion"), () => demanderSecondFacteur("code", g, e).then((ok) => (g.langueChoisie && ((g.langueChoisie = null), apresLangue()), toast(ok ? tr("Code accepté : la session est ouverte.") : tr("Déconnexion simulée."))))) : null
      )
    );
  };
  dessiner().catch((err) => console.warn("second facteur", err));
  return zone;
}

// ---- Connexion ------------------------------------------------------------------------------------------------------------------------
// Par-dessus tout l'outil, sans menu ni fermeture : saisir un code, ou activer quand c'est exigé. Rend true (session admise) ou false
// (déconnexion). Le reste de la page ne reçoit ni focus ni clic pendant ce temps.
let enCours = null;
export function demanderSecondFacteur(etape, g, e) {
  enCours = enCours || montrer(etape, g, e).finally(() => (enCours = null));
  return enCours;
}
function montrer(etape, g, e) {
  return new Promise((repondre) => {
    const corps = h("div", { class: "connexion", style: "margin:0 auto;padding:max(24px,8vh) 20px 40px;max-width:440px" });
    const fond = h("div", { class: "second-facteur", role: "dialog", "aria-modal": "true", "aria-label": tr("Second facteur de connexion"), style: "position:fixed;inset:0;z-index:190;overflow-y:auto;background:var(--fond)" }, corps);
    const geles = [...document.body.children].filter((x) => x.id !== "toasts" && !x.inert);
    const titre = document.title;
    const finir = (ok) => {
      for (const x of geles) x.inert = false;
      document.title = titre;
      fond.remove();
      repondre(ok);
    };
    const sortir = () => h("button", { class: "lien", type: "button", onclick: () => finir(false) }, tr("Se déconnecter"));
    // Le choix de la langue, avant l'ouverture seulement : une fois l'outil ouvert, il suit déjà le compte. Le choix s'applique ici aussitôt et
    // s'écrit sur le compte dès que la session est admise (avecSecondFacteur, second-facteur.mjs).
    let refaire = () => {};
    const langues = () =>
      etat.brut && !g.demo
        ? null
        : h(
            "div",
            { class: "langues", role: "group", "aria-label": "Langue / Language" },
            LANGUES.map((l) => h("button", { type: "button", lang: l.code, class: "langue", "aria-pressed": l.code === langueActive() ? "true" : "false", onclick: async () => {
              if (l.code === langueActive()) return;
              g.langueChoisie = l.code;
              if (g.demo) await choisirLangue(l.code);
              else definirLangue(l.code), await pretLangue();
              fond.setAttribute("aria-label", tr("Second facteur de connexion"));
              document.title = tr("Second facteur - Gestion");
              refaire();
            } }, l.nom))
          );
    const placer = (...noeuds) => {
      vider(corps).append(...[...noeuds, langues()].filter(Boolean));
      const c = corps.querySelector("input[type=text]");
      if (c) c.focus();
    };
    const admise = async (suite) => {
      // L'état vient de la base : elle seule dit si la session est admise.
      const neuf = await g.etat().catch(() => null);
      if (neuf && !neuf.admise && !neuf.actif) return activer(neuf);
      finir(suite);
    };
    const codes = (liste, suite) => (refaire = () => codes(liste, suite)) && placer(h("h1", null, tr("Codes de secours")), blocCodes(liste, suite));
    const saisir = () => (refaire = saisir) &&
      placer(
        h("h1", null, tr("Votre code")),
        h("p", { class: "sous" }, tr("Ouvrez l'application de codes de votre téléphone et saisissez le code de Gestion.")),
        noteDemo(g),
        formulaire({
          controle: champCode(),
          libelle: tr("Code à six chiffres"),
          valide: codeComplet,
          invalide: tr("Le code a six chiffres."),
          bouton: tr("Continuer"),
          envoyer: async (code) => (await g.verifier(code), admise(true)),
        }),
        h("p", null, h("button", { class: "lien", type: "button", style: "text-align:left", onclick: secours }, tr("Téléphone perdu ? Utiliser un code de secours"))),
        h("p", null, sortir())
      );
    const secours = () => (refaire = secours) &&
      placer(
        h("h1", null, tr("Code de secours")),
        h("p", { class: "sous" }, tr("Un des dix codes gardés à l'activation. Il retire vos appareils et ferme vos autres sessions : vous en activerez un nouveau.")),
        formulaire({
          controle: h("input", { id: "code-secours", type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: 24, required: true, placeholder: FORME_SECOURS }),
          libelle: tr("Code de secours"),
          valide: secoursComplet,
          invalide: tr("Le code de secours a seize signes."),
          bouton: tr("Utiliser ce code"),
          envoyer: async (code) => {
            const r = await g.secours(code);
            activer({ apresSecours: true, codes: r.codes });
          },
        }),
        h("p", { class: "aide" }, tr("Plus de code ? Une autre personne qui administre votre agence retire votre second facteur : « Mon compte », « Second facteur de l'équipe ». Sinon, écrivez à l'éditeur de l'outil.")),
        h("p", null, h("button", { class: "lien", type: "button", onclick: saisir }, tr("Revenir au code du téléphone"))),
        h("p", null, sortir())
      );
    // Exigé, ou juste après un code de secours. Dans ce dernier cas, plus tard reste possible si aucun réglage ne l'exige.
    const cle = {};
    const activer = async (etatLu) => {
      refaire = () => activer(etatLu);
      const apresSecours = !!etatLu.apresSecours;
      const lu = apresSecours ? await g.etat().catch(() => null) : etatLu;
      const oblige = !!lu && !lu.admise;
      const gardes = lu ? lu.codes : 0;
      placer(
        h("h1", null, tr("Activer le second facteur")),
        h("p", { class: "sous" }, oblige ? tr("Votre compte doit avoir un second facteur pour ouvrir Gestion. Il faut deux minutes et votre téléphone.") : tr("Code accepté, vos anciens appareils sont retirés. Activez votre nouveau téléphone maintenant.")),
        blocActivation(g, {
          nom: tr("Téléphone"),
          cle,
          // Les codes restants servent encore : on n'en refait que s'il n'y en a plus.
          avecCodes: !gardes,
          fini: (liste) => (liste ? codes(liste, () => admise(true)) : admise(true)),
        }),
        oblige ? null : h("p", null, h("button", { class: "lien", type: "button", onclick: () => finir(true) }, tr("Plus tard"))),
        h("p", null, sortir())
      );
    };
    for (const x of geles) x.inert = true;
    document.body.append(fond);
    document.title = tr("Second facteur - Gestion");
    if (etape === "activer") activer(e || {});
    else saisir();
  });
}

// ---- Délai de grâce -------------------------------------------------------------------------------------------------------------------
// Un bandeau à chaque ouverture de l'outil, mis de côté pour la journée. Il dit la date et mène droit à l'activation.
const CLE_PLUS_TARD = "gestion-second-facteur-plus-tard";
let annonce = null;
let annoncee = false;
const retirerAnnonce = () => (annonce && annonce.remove(), (annonce = null));
export function annoncerSecondFacteur(e, g) {
  if (annoncee && annonce) return;
  if (!e || e.actif || !e.exige_le) return;
  const aujourdhui = new Date().toDateString();
  try {
    if (localStorage.getItem(CLE_PLUS_TARD) === aujourdhui) return;
  } catch {}
  annoncee = true;
  const plusTard = () => {
    try {
      localStorage.setItem(CLE_PLUS_TARD, aujourdhui);
    } catch {}
    retirerAnnonce();
  };
  const n = joursRestants(e.exige_le);
  annonce = h(
    "div",
    { class: "bandeau-version second-facteur-annonce", role: "status" },
    h("span", null, pluriel(n, "Second facteur de connexion : à activer avant le {date} (il reste {n} jour). Ensuite, Gestion ne s'ouvrira plus sans lui.", "Second facteur de connexion : à activer avant le {date} (il reste {n} jours). Ensuite, Gestion ne s'ouvrira plus sans lui.", { date: jour(e.exige_le) })),
    h("span", { style: "display:flex;gap:8px;flex-wrap:wrap" }, h("button", { class: "principal petit", type: "button", onclick: () => (retirerAnnonce(), ouvrirActivation()) }, tr("Activer")), h("button", { class: "secondaire petit", type: "button", onclick: plusTard }, tr("Plus tard")))
  );
  document.body.append(annonce);
}

// ---- L'équipe -------------------------------------------------------------------------------------------------------------------------
const DELAIS = [7, 14, 30];
// Changer la date d'une obligation en vigueur la suspend : la conséquence en clair, le nombre de personnes concernées, l'annulation par défaut.
const confirmerSuspension = (jours, n) =>
  confirmation(({ fin, annuler }) =>
    modal(
      tr("Suspendre l'obligation ?"),
      h(
        "div",
        { class: "modal-corps" },
        h("p", null, pluriel(n, "Le second facteur ne sera plus exigé jusqu'au {date} pour {n} personne.", "Le second facteur ne sera plus exigé jusqu'au {date} pour {n} personnes.", { date: jour(Date.now() + jours * 864e5) })),
        h("p", { class: "aide" }, tr("Les personnes qui l'ont activé continuent de saisir leur code.")),
        h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", "data-autofocus": "", onclick: () => fin(false) }, tr("Annuler")), h("button", { type: "button", class: "danger", onclick: () => fin(true) }, tr("Suspendre et changer la date")))
      ),
      { protege: false, ferme: annuler }
    )
  );
// Le réglage d'une organisation (ou de l'éditeur, org vide) et ses comptes.
function blocEquipe(g, org, { titre = null, phrase }) {
  const zone = h("div", { "data-equipe": org || "editeur" }, h("p", { class: "aide" }, tr("Chargement…")));
  const geste = async (faire, message) => {
    try {
      await faire();
      toast(message);
      await dessiner();
    } catch (err) {
      toast(err.message, true);
    }
  };
  const retablir = async (c) => {
    if (!(await confirmer(tr("Retirer le second facteur de {nom} ? Faites-le seulement si cette personne vous l'a demandé de vive voix. Ses appareils, ses codes de secours et ses sessions sont effacés. Elle se reconnecte avec son mot de passe et en active un nouveau. Le geste est écrit au journal et l'administration est prévenue.", { nom: c.nom }), tr("Retirer"), true))) return;
    await geste(() => g.retirerPour(c.user_id), tr("Second facteur retiré."));
  };
  // Pourquoi une personne est concernée, sous son nom.
  const raisons = (c) => (c.plateforme ? [tr("Compte éditeur")] : c.admin ? [tr("Administration")] : raisonsAcces(c.acces).map((r) => tr(r))).join(", ");
  const tableau = (comptes, statut) =>
    h(
      "table",
      { class: "tableau simple" },
      h("thead", null, h("tr", null, h("th", { scope: "col", style: "width:50%" }, tr("Personne")), h("th", { scope: "col", style: "width:25%" }, tr("Second facteur")), h("th", { scope: "col" }))),
      h(
        "tbody",
        null,
        comptes.map((c) =>
          h(
            "tr",
            null,
            h("td", { "data-label": tr("Personne") }, h("span", null, h("strong", null, c.nom), raisons(c) ? h("span", { class: "sous-ligne" }, raisons(c)) : null)),
            h("td", { "data-label": tr("Second facteur") }, statut(c)),
            h("td", null, c.actif && !c.moi && (!c.plateforme || etat.moi.plateforme) ? h("button", { class: "secondaire petit", type: "button", "aria-label": tr("Retirer le second facteur de {nom}", { nom: c.nom }), onclick: () => retablir(c) }, tr("Téléphone perdu")) : "")
          )
        )
      )
    );
  async function dessiner() {
    const e = await g.equipe(org);
    const concernes = e.comptes.filter((c) => estConcerne(c, org));
    const autres = e.comptes.filter((c) => !estConcerne(c, org));
    // L'éditeur ne voit d'un client que ses administrateurs : la base compte les autres personnes concernées.
    const total = e.concernes ?? concernes.length;
    const manquent = e.manquent ?? concernes.filter((c) => !c.actif).length;
    const delai = h("select", { id: `delai-${org || "editeur"}` }, DELAIS.map((n) => h("option", { value: n }, pluriel(n, "{n} jour", "{n} jours"))));
    delai.value = "14";
    const allumer = async () => {
      if (suspendObligation(e.exige_le) && !(await confirmerSuspension(Number(delai.value), total))) return;
      await geste(() => g.regler(org, true, Number(delai.value)), tr("Réglage enregistré."));
    };
    const eteindre = async () => {
      if (await confirmer(tr("Ne plus exiger le second facteur ? Les personnes qui l'ont activé le gardent."), tr("Ne plus exiger"), true)) await geste(() => g.regler(org, false), tr("Réglage enregistré."));
    };
    vider(zone).append(
      ...[
        titre ? h("h3", null, titre) : null,
        e.exige_le
          ? h("p", null, h("strong", null, Date.parse(e.exige_le) > Date.now() ? tr("Obligatoire à partir du {date}.", { date: jour(e.exige_le) }) : tr("Obligatoire depuis le {date}.", { date: jour(e.exige_le) })), " ", manquent ? pluriel(manquent, "{n} compte concerné ne l'a pas encore activé.", "{n} comptes concernés ne l'ont pas encore activé.") : tr("Tous les comptes concernés l'ont activé."))
          : h("p", null, h("strong", null, tr("Facultatif.")), " ", total ? pluriel(total, "Si vous l'exigez, {n} personne est concernée.", "Si vous l'exigez, {n} personnes sont concernées.") : "", " ", total && manquent ? pluriel(manquent, "{n} ne l'a pas encore activé.", "{n} ne l'ont pas encore activé.") : ""),
        h("p", { class: "aide" }, phrase(e)),
        // Allumé : la date se change (délai compté d'aujourd'hui) ou le réglage s'éteint.
        h(
          "div",
          { style: "display:flex;flex-wrap:wrap;align-items:flex-end;gap:0 12px" },
          champ(e.exige_le ? tr("Nouveau délai, à partir d'aujourd'hui") : tr("Délai laissé aux personnes concernées"), delai),
          h(
            "div",
            { class: "champ", style: "display:flex;flex-wrap:wrap;gap:8px 12px" },
            h("button", { class: "secondaire", type: "button", onclick: allumer }, e.exige_le ? tr("Changer la date") : tr("Rendre obligatoire")),
            e.exige_le ? h("button", { class: "secondaire", type: "button", onclick: eteindre }, tr("Ne plus exiger")) : null
          )
        ),
        autres.length ? h("h3", null, tr("Personnes concernées")) : null,
        tableau(concernes, (c) => (c.actif ? h("span", { class: "tag" }, tr("Actif")) : e.exige_le ? h("span", { class: "tag attention" }, tr("À activer")) : h("span", { class: "sous-ligne" }, tr("Inactif")))),
        autres.length ? h("h3", null, tr("Autres comptes")) : null,
        autres.length ? tableau(autres, (c) => h("span", { class: c.actif ? "tag" : "sous-ligne" }, c.actif ? tr("Actif") : tr("Inactif, facultatif"))) : null,
      ].filter(Boolean)
    );
  }
  dessiner().catch((err) => vider(zone).append(h("p", { class: "erreur-form", role: "alert" }, err.message)));
  return zone;
}

// La règle en une phrase, d'après les droits qui obligent en ce moment (l'éditeur règle la liste).
const phraseAgence = (e) => {
  if (!e.droits) return tr("Sont concernées les personnes qui administrent toute l'organisation.");
  const a = (domaine) => e.droits.some((c) => c.startsWith(domaine));
  const quoi = [tr("tous les droits"), a("salaires.") ? tr("l'accès aux salaires") : "", a("banque.") ? tr("l'accès à la banque") : ""].filter(Boolean);
  return tr("Sont concernées les personnes qui administrent l'organisation et celles dont un rôle donne {droits}. Qui reçoit un tel rôle après la date doit activer son second facteur tout de suite, sans nouveau délai.", { droits: new Intl.ListFormat(document.documentElement.lang || "fr", { type: "disjunction" }).format(quoi) });
};
const phraseEditeur = () => tr("Sont concernés les comptes éditeur. Les agences ont chacune leur réglage.");

// Avant d'enregistrer un rôle (Administration) : ce que l'obligation change pour qui le reçoit. `vues()` rend { ids, apres } : les personnes touchées
// et les rôles qu'elles auraient ; `neuf: true` pour une invitation. Caché tant que l'agence n'exige rien ou que personne n'est concerné.
export function avisRole(vues) {
  const zone = h("p", { class: "bandeau-info", role: "status", "data-avis-second-facteur": "", hidden: true });
  const g = gestesActuels();
  let equipe = null;
  const maj = () => {
    const { ids = [], apres, neuf = false } = vues();
    const liste = aPrevenir(neuf && equipe ? { ...equipe, comptes: [{ user_id: "", actif: false }] } : equipe, neuf ? [""] : ids, apres);
    zone.hidden = !liste.length;
    if (!liste.length) return void (zone.textContent = "");
    const n = liste.length;
    const noms = { n, nom: liste[0].nom || "", date: jour(equipe.exige_le) };
    const enVigueur = suspendObligation(equipe.exige_le);
    zone.textContent = neuf
      ? enVigueur ? tr("Ce rôle demande un second facteur : la personne l'activera à sa première connexion, avec son téléphone.") : tr("Ce rôle demande un second facteur : la personne devra l'activer avant le {date}.", noms)
      : n === 1
        ? enVigueur ? tr("{nom} n'aura accès à Gestion qu'après avoir activé son second facteur. Il faut deux minutes et son téléphone.", noms) : tr("{nom} devra activer son second facteur avant le {date}.", noms)
        : enVigueur ? tr("{n} personnes n'auront accès à Gestion qu'après avoir activé leur second facteur. Il faut deux minutes et leur téléphone.", noms) : tr("{n} personnes devront activer leur second facteur avant le {date}.", noms);
  };
  const org = organisation();
  if (g && org) g.equipe(org.id).then((e) => ((equipe = e), maj()), () => {});
  return { zone, maj };
}

export function ouvrirEquipe() {
  const g = gestesActuels();
  const org = etat.moi.super_admin ? (organisation() || { id: etat.moi.organisation_id }).id : null;
  const corps = h("div", { class: "modal-corps" });
  if (g.demo && org) for (const p of etat.brut.profils.filter((x) => x.organisation_id === org && x.user_id !== etat.moi.user_id).slice(0, 1)) g.simulerCollegue(p.user_id);
  if (org) corps.append(blocEquipe(g, org, { phrase: phraseAgence }));
  if (etat.moi.plateforme) corps.append(sectionSecondFacteurEditeur(g, org));
  modal(tr("Second facteur de l'équipe"), corps, { large: true, protege: false });
}

// L'éditeur : ses propres comptes, puis les administrateurs d'un client choisi dans la liste (téléphone perdu, réglage du client).
function sectionSecondFacteurEditeur(g, sauf) {
  const clients = ((etat.brut && etat.brut.organisations) || []).filter((o) => o.id !== sauf).sort((a, b) => String(a.nom).localeCompare(String(b.nom)));
  const detail = h("div");
  const choix = h("select", { id: "second-facteur-client", onchange: () => (vider(detail), choix.value && detail.append(blocEquipe(g, choix.value, { phrase: phraseAgence }))) }, h("option", { value: "" }, tr("Choisir une agence")), clients.map((o) => h("option", { value: o.id }, o.nom)));
  return h("div", null, blocEquipe(g, null, { titre: tr("Comptes éditeur"), phrase: phraseEditeur }), clients.length ? [h("h3", null, tr("Une agence cliente")), champ(tr("Agence"), choix, tr("Vous ne voyez que ses administrateurs. Les nombres comptent toutes les personnes concernées.")), detail] : null);
}

// Pour un compte éditeur sans entreprise, qui n'a pas le menu « Mon compte » : sa seule page porte ce bloc (views/options-organisation.mjs).
export function blocSecondFacteurEditeur() {
  const zone = h("div");
  const g = gestesActuels();
  if (!g || !etat.moi || !etat.moi.plateforme) return zone;
  const dessiner = () =>
    g.etat().then((e) => {
      if (!e) return;
      vider(zone).append(
        h("h2", null, tr("Second facteur de connexion")),
        h("p", { class: "aide" }, e.actif ? tr("Actif. Après le mot de passe, un code à six chiffres de votre téléphone est demandé.") : tr("Inactif. Avec lui, un mot de passe volé ne suffit plus pour ouvrir votre compte : il faut aussi votre téléphone.")),
        h("div", { class: "actions gauche" }, h("button", { class: "secondaire", type: "button", onclick: () => ouvrirMonSecondFacteur(dessiner) }, tr("Mon second facteur")), h("button", { class: "secondaire", type: "button", onclick: ouvrirEquipe }, tr("Second facteur de l'équipe")))
      );
    });
  dessiner().catch((err) => console.warn("second facteur", err));
  return zone;
}
function ouvrirMonSecondFacteur(apres) {
  let fermer;
  const corps = h("div", { class: "modal-corps compte-menu" });
  fermer = modal(tr("Mon second facteur"), corps, { protege: false, ferme: apres });
  corps.append(sectionSecondFacteur(() => fermer()));
}
