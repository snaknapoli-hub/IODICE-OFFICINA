#!/usr/bin/env bash
# Crea il repository PRIVATO "officina-iodice" su GitHub, carica il codice e protegge "main".
# Da eseguire una volta, dal computer del proprietario, con GitHub CLI autenticata (gh auth login).
#   bash scripts/github-setup.sh <proprietario-o-organizzazione>
set -euo pipefail
OWNER="${1:?Indica l'utente o l'organizzazione GitHub}"
REPO="$OWNER/officina-iodice"
gh repo view "$REPO" >/dev/null 2>&1 && { echo "Il repository $REPO esiste già: non lo modifico."; exit 1; }
gh repo create "$REPO" --private --description "Gestionale Officina Iodice" --disable-wiki
git remote add origin "https://github.com/$REPO.git" 2>/dev/null || git remote set-url origin "https://github.com/$REPO.git"
git push -u origin main
git push -u origin develop
gh api -X PATCH "repos/$REPO" -f delete_branch_on_merge=true -f allow_merge_commit=false -f allow_squash_merge=true >/dev/null
gh api -X PUT "repos/$REPO/vulnerability-alerts" >/dev/null || true
gh api -X PUT "repos/$REPO/automated-security-fixes" >/dev/null || true
# Protezione di main: niente push diretti, pull request con 1 revisione, controlli CircleCI obbligatori.
gh api -X PUT "repos/$REPO/branches/main/protection" --input - <<JSON
{
  "required_status_checks": { "strict": true, "contexts": [
    "ci/circleci: qualita", "ci/circleci: database", "ci/circleci: e2e",
    "ci/circleci: segreti", "ci/circleci: semgrep", "ci/circleci: osv" ] },
  "enforce_admins": true,
  "required_pull_request_reviews": { "required_approving_review_count": 1, "require_code_owner_reviews": true, "dismiss_stale_reviews": true },
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false,
  "required_conversation_resolution": true
}
JSON
echo "Fatto: https://github.com/$REPO (main protetto)."
echo "Nota: con un solo sviluppatore, la revisione obbligatoria richiede un secondo account o va ridotta a 0 nelle impostazioni."
