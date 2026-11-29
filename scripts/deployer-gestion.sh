#!/usr/bin/env bash
# Déploie les fonctions Supabase de Gestion depuis origin/master, et seulement celles dont un fichier embarqué a changé depuis leur dernier
# déploiement (audit dev B1 et I26 du 20.11.2026 : whatsapp-preparer et whatsapp-envoi tournaient sur un vieux code de l'agent).
# Doc : docs/gestion/deployer-gestion.md.
#
#   scripts/deployer-gestion.sh            liste ce qui partirait, demande « o », déploie, note chaque commit déployé
#   scripts/deployer-gestion.sh --essai    liste seulement (rien ne part)
#   scripts/deployer-gestion.sh --tout     toutes les fonctions, changées ou non
#   scripts/deployer-gestion.sh --oui      sans question (après le oui de Jérémy), avec --teste-sur-gestion-test <commit> ou --sans-essai
#   scripts/deployer-gestion.sh agent whatsapp   seulement ces fonctions (si elles ont changé, ou avec --tout)
#
# Rien ne part sans essai sur la préproduction Gestion-Test (docs/gestion/exploitation.md) : le script le demande, ou le reçoit par
#   --teste-sur-gestion-test <commit>      « ce commit a été essayé sur Gestion-Test » : refusé si ce n'est pas celui qui partirait
#   --sans-essai "motif"                   passer outre (urgence) : le motif est noté au journal avant le premier envoi
#
# Refuse de partir si le dossier n'est pas exactement sur origin/master à jour (fichiers suivis modifiés, branche en retard ou en avance).
# Ne pose, ne lit et n'affiche aucun secret : les secrets restent ceux du projet (supabase secrets list).
# Journal des déploiements : $GESTION_DEPLOIEMENTS, par défaut ~/.gestion/deploiements.tsv (date, fonction, commit, qui), partagé par tous les
# worktrees de cette machine. Sans ligne pour une fonction, elle est considérée comme changée. La confirmation d'essai (ou le passage outre
# avec son motif) y a sa propre ligne, « (essai-gestion-test) » ou « (sans-essai) » à la place du nom de la fonction.
set -euo pipefail

PROJET="${GESTION_PROJET:-lkxqcmzeidlyssoqmqkh}"
JOURNAL="${GESTION_DEPLOIEMENTS:-$HOME/.gestion/deploiements.tsv}"
ESSAI=0
TOUT=0
OUI=0
TESTE=0
TESTE_COMMIT=""
SANS_ESSAI=""
SEULES=""

arreter() { echo "deployer-gestion : $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --essai) ESSAI=1 ;;
    --tout) TOUT=1 ;;
    --oui) OUI=1 ;;
    --teste-sur-gestion-test)
      TESTE_COMMIT="${2:-}"
      printf '%s' "$TESTE_COMMIT" | grep -qE '^[0-9a-f]{7,40}$' || arreter "--teste-sur-gestion-test demande le commit essayé (7 caractères au moins) : --teste-sur-gestion-test \"$(git rev-parse --short HEAD 2>/dev/null || echo commit)\""
      TESTE=1
      shift ;;
    --sans-essai)
      [ $# -ge 2 ] || arreter "--sans-essai demande un motif : --sans-essai \"pourquoi\""
      SANS_ESSAI="$(printf '%s' "$2" | tr '\t\r\n' '   ' | sed 's/^ *//; s/ *$//')"
      case "$SANS_ESSAI" in ""|-*) arreter "--sans-essai demande un motif : --sans-essai \"pourquoi\"" ;; esac
      shift ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    -*) arreter "option inconnue : $1" ;;
    *) SEULES="$SEULES $1" ;;
  esac
  shift
done

RACINE="$(git rev-parse --show-toplevel 2>/dev/null)" || arreter "pas dans un dépôt git"
cd "$RACINE"
[ -d supabase/functions ] || arreter "supabase/functions introuvable dans $RACINE"

# 1. Exactement origin/master, à jour, sans modification.
git fetch --quiet origin master || arreter "git fetch origin master impossible (réseau ?)"
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  git status --short --untracked-files=no >&2
  arreter "des fichiers suivis sont modifiés : rien ne part (commit, ou un worktree propre sur origin/master)"
fi
TETE="$(git rev-parse HEAD)"
MASTER="$(git rev-parse origin/master)"
[ "$TETE" = "$MASTER" ] || arreter "HEAD ($(git rev-parse --short HEAD)) n'est pas origin/master ($(git rev-parse --short origin/master)) : git switch --detach origin/master dans un worktree propre"

# 2. Ce que chaque fonction embarque (imports relatifs de proche en proche), plus supabase/config.toml (verify_jwt).
DEPS="$(node scripts/deployer-gestion-dependances.mjs "$RACINE")" || arreter "lecture des imports impossible"
# Un fichier embarqué qui n'est pas suivi par git partirait sans être dans master.
NON_SUIVIS="$(printf '%s\n' "$DEPS" | cut -f2 | sort -u | while read -r f; do git ls-files --error-unmatch -- "$f" >/dev/null 2>&1 || echo "$f"; done)"
[ -z "$NON_SUIVIS" ] || arreter "fichiers embarqués absents de git : $NON_SUIVIS"
FONCTIONS="$(printf '%s\n' "$DEPS" | cut -f1 | sort -u)"
if [ -n "$SEULES" ]; then
  for f in $SEULES; do printf '%s\n' "$FONCTIONS" | grep -qx "$f" || arreter "fonction inconnue : $f"; done
  FONCTIONS="$(for f in $SEULES; do echo "$f"; done | sort -u)"
fi

dernier_commit() { [ -f "$JOURNAL" ] && awk -F'\t' -v f="$1" '$2 == f { c = $3 } END { print c }' "$JOURNAL" || true; }

# 3. Ce qui part, et pourquoi.
A_DEPLOYER=""
echo "Commit : $(git log -1 --format='%h %s' HEAD)"
echo "Journal : $JOURNAL"
echo
for f in $FONCTIONS; do
  fichiers="$(printf '%s\n' "$DEPS" | awk -F'\t' -v f="$f" '$1 == f { print $2 }')"
  dernier="$(dernier_commit "$f")"
  if [ "$TOUT" = 1 ]; then
    raison="--tout"
  elif [ -z "$dernier" ]; then
    raison="aucun déploiement noté"
  elif ! git cat-file -e "${dernier}^{commit}" 2>/dev/null; then
    raison="commit noté inconnu ($dernier)"
  else
    # shellcheck disable=SC2086
    changes="$(git diff --name-only "$dernier" "$TETE" -- $fichiers supabase/config.toml)"
    if [ -z "$changes" ]; then
      printf '  =  %-20s à jour (%s)\n' "$f" "$(git rev-parse --short "$dernier")"
      continue
    fi
    raison="$(printf '%s' "$changes" | tr '\n' ' ')"
  fi
  printf '  >  %-20s %s\n' "$f" "$raison"
  A_DEPLOYER="$A_DEPLOYER $f"
done
echo

if [ -z "$A_DEPLOYER" ]; then echo "Rien à déployer."; exit 0; fi
if [ "$ESSAI" = 1 ]; then echo "Essai : rien n'est parti."; exit 0; fi

# Préproduction obligatoire : la confirmation vaut pour ce commit.
[ "$TESTE" = 0 ] || [ -z "$SANS_ESSAI" ] || arreter "--teste-sur-gestion-test et --sans-essai se contredisent : choisissez l'un des deux"
if [ "$TESTE" = 1 ]; then
  case "$TETE" in
    "$TESTE_COMMIT"*) ;;
    *) arreter "le commit essayé ($TESTE_COMMIT) n'est pas celui qui partirait ($(git rev-parse --short HEAD)) : rien ne part" ;;
  esac
elif [ -z "$SANS_ESSAI" ]; then
  REFUS="essayez d'abord ce commit sur Gestion-Test (docs/gestion/exploitation.md), puis --teste-sur-gestion-test $(git rev-parse --short HEAD) ; en urgence, --sans-essai \"motif\""
  [ "$OUI" != 1 ] && [ -t 0 ] || arreter "essai sur Gestion-Test non confirmé, rien ne part : $REFUS"
  printf 'Cible : projet %s. Le commit %s a-t-il été essayé sur Gestion-Test ? [o/N] ' "$PROJET" "$(git rev-parse --short HEAD)"
  read -r reponse || reponse=""
  [ "$reponse" = "o" ] || [ "$reponse" = "O" ] || arreter "rien ne part : $REFUS"
  TESTE=1
fi
if [ "$OUI" != 1 ]; then
  printf 'Déployer%s depuis %s vers le projet %s ? [o/N] ' "$A_DEPLOYER" "$(git rev-parse --short HEAD)" "$PROJET"
  [ -t 0 ] || arreter "pas de terminal pour répondre : relancer avec --oui (seulement après le oui de Jérémy)"
  read -r reponse || reponse=""
  [ "$reponse" = "o" ] || [ "$reponse" = "O" ] || arreter "annulé"
fi

# 4. Déploiement, une fonction à la fois ; chaque réussite est notée tout de suite. Une erreur arrête la suite.
if command -v supabase >/dev/null 2>&1; then SB="supabase"; else SB="npx -y supabase@3.0.0"; fi
mkdir -p "$(dirname "$JOURNAL")"
[ -f "$JOURNAL" ] || printf 'date\tfonction\tcommit\tqui\n' > "$JOURNAL"
QUI="$(whoami)"
# Noté avant le premier envoi : un passage outre reste visible même si le déploiement échoue.
if [ -n "$SANS_ESSAI" ]; then MARQUE="(sans-essai)"; else MARQUE="(essai-gestion-test)"; fi
printf '%s\t%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$MARQUE" "$TETE" "$QUI" "$SANS_ESSAI" >> "$JOURNAL"
for f in $A_DEPLOYER; do
  echo "== $f"
  # shellcheck disable=SC2086
  $SB functions deploy "$f" --remote="$PROJET" --use-api --yes || arreter "échec du déploiement de $f : les fonctions suivantes ne sont pas parties ($A_DEPLOYER)"
  printf '%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$f" "$TETE" "$QUI" >> "$JOURNAL"
done
echo
echo "Déployé depuis $(git rev-parse --short HEAD) :$A_DEPLOYER (noté dans $JOURNAL)"
