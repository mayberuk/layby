#!/usr/bin/env bash
# usage: ci.sh plan | record | verdict
set -euo pipefail

# A tested tree travels in a commit status: main cannot read caches that a pull request saves.
context=ci/tested-tree

tree_of() { git rev-parse --verify --quiet "$1^{tree}"; }

# True when a status GitHub Actions put on commit $1 says tree $2 passed.
recorded() {
  local trees
  trees=$(gh api --paginate "repos/$GITHUB_REPOSITORY/commits/$1/statuses?per_page=100" --jq "
    .[] | select(.context == \"$context\" and .state == \"success\"
      and .creator.login == \"github-actions[bot]\") | .description") || return 1
  grep -qxF -- "$2" <<<"$trees"
}

# Nothing builds, tests or ships these. Markdown elsewhere could ship, so there is no blanket *.md.
docs_only() {
  local paths path
  paths=$(git diff --name-only --no-renames "$1" "$2") || return 1
  [ -n "$paths" ] || return 1
  while IFS= read -r path; do
    case $path in
      README.md | HANDOFF.md | PRODUCT.md | AGENTS.md | CLAUDE.md) ;;
      helper/README.md | extension/src/chrome/README.md | extension/src/features/README.md) ;;
      docs/*.md | docs/logo.svg | docs/install/*.png | docs/mocks/*.html | docs/mocks/*.png) ;;
      .claude/docs/*.md | .claude/rules/*.md) ;;
      *) return 1 ;;
    esac
  done <<<"$paths"
}

# Succeeds only when there is proof that the test jobs have nothing new to test.
nothing_to_test() {
  local tree heads head before
  case $GITHUB_EVENT_NAME in
    pull_request)
      # HEAD is GitHub's merge of the branch into main, so HEAD^1 is main.
      git rev-parse --verify --quiet 'HEAD^2' >/dev/null && docs_only 'HEAD^1' HEAD
      ;;
    push)
      tree=$(tree_of "$GITHUB_SHA") || return 1
      heads=$(gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/pulls" --jq '.[].head.sha') || heads=
      for head in $heads; do
        if recorded "$head" "$tree"; then return 0; fi
      done
      # A newer push cancels the run before it, so a docs-only push also needs the old main to have passed.
      before=$(tree_of "$BEFORE_SHA") || return 1
      docs_only "$BEFORE_SHA" "$GITHUB_SHA" && recorded "$BEFORE_SHA" "$before"
      ;;
    *) return 1 ;;
  esac
}

case ${1-} in
  plan)
    if nothing_to_test; then echo run=false; else echo run=true; fi
    ;;
  record)
    tree=$(tree_of "$GITHUB_SHA")
    gh api "repos/$GITHUB_REPOSITORY/statuses/${HEAD_SHA:-$GITHUB_SHA}" --silent \
      -f state=success -f "context=$context" -f "description=$tree"
    ;;
  verdict)
    jq -r 'to_entries[] | "\(.key): \(.value.result)"' <<<"$NEEDS"
    jq -e '(.plan.outputs.run == "false") as $skip
      | .plan.result == "success"
        and ([del(.plan)[].result] | all(. == "success" or ($skip and . == "skipped")))' \
      <<<"$NEEDS" >/dev/null
    ;;
  *)
    echo 'usage: ci.sh plan|record|verdict' >&2
    exit 64
    ;;
esac
