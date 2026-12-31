#!/usr/bin/env bash
# Runs ci.sh against real git history and a stand-in for `gh` that keeps statuses on disk.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
script="$root/.github/scripts/ci.sh"
scratch=$(mktemp -d)
failures=0
equal() {
  if [ "$2" = "$3" ]; then printf 'ok   %s\n' "$1"
  else printf 'FAIL %s: expected <%s>, got <%s>\n' "$1" "$2" "$3"; failures=1; fi
}

mkdir -p "$scratch/bin" "$scratch/api"
cat > "$scratch/bin/gh" <<'GH'
#!/usr/bin/env bash
set -euo pipefail
[ "$1" = api ] || exit 97
shift
filter='' path='' fields=()
while [ $# -gt 0 ]; do
  case $1 in
    --paginate | --silent) ;;
    --jq) filter=$2; shift ;;
    -f) fields+=("$2"); shift ;;
    *) path=${1%%\?*} ;;
  esac
  shift
done
if [ -n "${GH_DOWN:-}" ] && [[ $path == *$GH_DOWN* ]]; then echo '{"message":"Server Error"}'; exit 1; fi
case $path in
  repos/acme/example/commits/*/pulls) sha=${path%/pulls}; file="$API/pulls-${sha##*/}" ;;
  repos/acme/example/commits/*/statuses) sha=${path%/statuses}; file="$API/statuses-${sha##*/}" ;;
  repos/acme/example/statuses/*)
    printf '%s\n' "${fields[@]}" | jq -Rn '[inputs | capture("^(?<key>[^=]+)=(?<value>.*)$")]
      | from_entries + {creator: {login: "github-actions[bot]"}} | [.]' > "$API/statuses-${path##*/}"
    exit 0
    ;;
  *) exit 97 ;;
esac
if [ -f "$file" ]; then jq -r "$filter" "$file"; fi
GH
chmod +x "$scratch/bin/gh"
export PATH="$scratch/bin:$PATH" API="$scratch/api" GITHUB_REPOSITORY=acme/example
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=fixture GIT_AUTHOR_EMAIL=fixture@acme.example
export GIT_COMMITTER_NAME=fixture GIT_COMMITTER_EMAIL=fixture@acme.example

git init -q -b main "$scratch/repo"
cd "$scratch/repo"
commit() {
  mkdir -p "$(dirname "$1")"
  echo "$2" >> "$1"
  git add -- "$1"
  git commit -qm "$2"
}
sha() { git rev-parse "$1"; }
forget() { find "$API" -type f -delete; }

commit extension/src/app.ts base
base=$(sha HEAD)

# Leaves HEAD on the merge of branch $1 into main, as a pull_request run checks it out.
merge_into_main() { git checkout -q --detach main && git merge -q --no-ff "$1" -m "merge $1"; }

pull_request() { GITHUB_EVENT_NAME=pull_request GITHUB_SHA=$(sha HEAD) BEFORE_SHA='' bash "$script" plan; }
push() { GITHUB_EVENT_NAME=push GITHUB_SHA=$(sha main) BEFORE_SHA=$1 bash "$script" plan; }
record_pr() { GITHUB_SHA=$(sha HEAD) HEAD_SHA=$1 bash "$script" record; }
record_main() { GITHUB_SHA=$(sha "$1") HEAD_SHA='' bash "$script" record; }
# Merges the pull request for real and tells the stand-in which one the merge came from.
land() {
  git checkout -q main
  git merge -q --no-ff "$1" -m "land $1"
  echo "[{\"head\":{\"sha\":\"$(sha "$1")\"}}]" > "$API/pulls-$(sha main)"
}
fresh() {
  forget
  git checkout -q -B main "$base"
  git checkout -q -B topic "$base"
  commit "$1" topic
}

echo '# pull requests'
for path in README.md HANDOFF.md PRODUCT.md AGENTS.md CLAUDE.md helper/README.md \
  extension/src/chrome/README.md extension/src/features/README.md docs/SPEC.md docs/logo.svg \
  docs/install/welcome.png docs/mocks/tabs.png docs/mocks/index.html .claude/rules/logic.md \
  .claude/docs/TESTING.md; do
  fresh "$path"
  merge_into_main topic
  equal "docs only: $path" run=false "$(pull_request)"
done
for path in install.sh layby-helper bun.lock package.json vite.config.ts extension/src/app.ts \
  extension/public/notes.md extension/public/icon/16.png extension/e2e/a.spec.ts \
  helper/src/main.ts shared/src/a.ts docs/prototype/app.js docs/prototype/package.json \
  .github/workflows/ci.yml .github/scripts/ci.sh .gitignore NEW.md; do
  fresh "$path"
  merge_into_main topic
  equal "tested: $path" run=true "$(pull_request)"
done
fresh README.md
commit extension/src/app.ts code
merge_into_main topic
equal 'docs and code together are tested' run=true "$(pull_request)"
fresh README.md
mkdir docs
git mv extension/src/app.ts docs/app.md
git commit -qm move
merge_into_main topic
equal 'code renamed into the docs is tested' run=true "$(pull_request)"
git checkout -q topic
equal 'a checkout that is not a merge is tested' run=true "$(pull_request)"

echo '# pushes to main'
fresh extension/src/topic.ts
merge_into_main topic
record_pr "$(sha topic)"
land topic
equal 'main matches what the pull request tested' run=false "$(push "$base")"
equal 'a failed pull request lookup runs everything' run=true "$(GH_DOWN=/pulls push "$base")"
equal 'a failed status lookup runs everything' run=true "$(GH_DOWN=/statuses push "$base")"
record=$API/statuses-$(sha topic)
cp "$record" "$scratch/good"
for change in '.[0].creator.login = "someone"' '.[0].state = "failure"' '.[0].context = "other"'; do
  jq "$change" "$scratch/good" > "$record"
  equal "not a record: $change" run=true "$(push "$base")"
done
rm "$record"
equal 'no record runs everything' run=true "$(push "$base")"

fresh extension/src/topic.ts
merge_into_main topic
record_pr "$(sha topic)"
git checkout -q main
commit extension/src/other.ts 'main moved in between'
moved=$(sha main)
record_main main
land topic
equal 'main moved in between, so main is tested again' run=true "$(push "$moved")"

fresh README.md
record_main "$base"
land topic
equal 'docs only over a main that passed' run=false "$(push "$base")"
for event in schedule workflow_dispatch; do
  equal "$event runs everything on a main that passed" run=true \
    "$(GITHUB_EVENT_NAME=$event GITHUB_SHA=$(sha main) BEFORE_SHA=$base bash "$script" plan)"
done
rm "$API/statuses-$base"
equal 'docs only over a main with no pass runs everything' run=true "$(push "$base")"
equal 'an unknown previous commit runs everything' run=true \
  "$(push 0000000000000000000000000000000000000000)"

fresh README.md
record_main "$base"
git checkout -q main
commit extension/src/other.ts 'code whose run was cancelled'
untested=$(sha main)
land topic
equal 'docs landing on untested code runs everything' run=true "$(push "$untested")"

echo '# the final check'
verdict() {
  local status=0
  NEEDS=$1 bash "$script" verdict >/dev/null || status=1
  echo "$status"
}
needs() {
  printf '{"plan":{"result":"%s","outputs":{"run":"%s"}},"check":{"result":"%s"},"mac":{"result":"%s"}}' "$@"
}
equal 'all passed' 0 "$(verdict "$(needs success true success success)")"
equal 'skipped as planned' 0 "$(verdict "$(needs success false skipped skipped)")"
equal 'skipped though planned' 1 "$(verdict "$(needs success true success skipped)")"
equal 'failed' 1 "$(verdict "$(needs success true failure success)")"
equal 'cancelled' 1 "$(verdict "$(needs success true success cancelled)")"
equal 'failed despite a skip plan' 1 "$(verdict "$(needs success false failure skipped)")"
equal 'the plan itself failed' 1 "$(verdict "$(needs failure false skipped skipped)")"
equal 'the plan gave no answer' 1 "$(verdict "$(needs success '' skipped skipped)")"

echo '# the workflow'
workflow="$root/.github/workflows/ci.yml"
jobs=$(awk '/^jobs:/ { on=1; next } on && /^  [a-z0-9_-]+:$/ { gsub(/[ :]/, ""); print }' "$workflow")
tested=$(grep -vxE 'ci-ok|record' <<<"$jobs" | paste -sd, - | sed 's/,/, /g')
equal 'the final check waits for every job' "[$tested]" \
  "$(awk '$0 == "  ci-ok:" { on=1 } on && /^    needs:/ { sub(/^    needs: /, ""); print; exit }' "$workflow")"
equal 'every job has a time limit' "$(wc -l <<<"$jobs")" "$(grep -c '^    timeout-minutes:' "$workflow")"

condition=$(awk '$0 == "  record:" { on=1 } on && /^    if:/ { take=1; next } take && /^    runs-on:/ { exit } take' "$workflow" | xargs)
equal 'only a tree that was tested, and never from a fork, is recorded' \
  '!cancelled() && needs.ci-ok.result == success && (github.event_name == push || (needs.plan.outputs.run == true && github.event.pull_request.head.repo.full_name == github.repository))' \
  "$condition"

exit "$failures"
