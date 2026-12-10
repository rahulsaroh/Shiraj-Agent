#!/usr/bin/env bash
set -eu

# Scan tracked files for known developer workspaces and home directories.
# Synthetic test paths and generic operating-system paths remain valid.
reject_matches() {
  local status=0
  git grep -nIiE "$@" || status=$?
  case "$status" in
    1) return 0 ;;
    0)
      echo 'Replace machine-specific paths with configurable roots or synthetic fixtures.' >&2
      return 1
      ;;
    *) return "$status" ;;
  esac
}

reject_matches '([[:alpha:]]:[/\\]+(organization|rahul|my drive[/\\]+(life|gym mentor|social media))[/\\]+|[/\\]+(users|home)[/\\]+(rahul|veryliu|zhoukai)([/\\]+|[^[:alnum:]_.-]|$))' \
  -- . ':!scripts/quality/check-machine-paths.sh'

reject_matches '([[:alpha:]]:[/\\]+users[/\\]+[[:alnum:]_.-]+|[[:alpha:]]:[/\\]+rahul[/\\]+|file:///[[:alpha:]]:/)' \
  -- docs packages/desktop/src/process/services/org/orgScope.ts scripts/smoke-installer-report.ps1
