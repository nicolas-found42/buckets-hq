#!/bin/sh
# Check only the index. Never read or log untracked personal files.
set -eu
cd "$(git rev-parse --show-toplevel)"
if [ -n "$(git ls-files --cached --ignored --exclude-from=.gitignore)" ]; then
  echo 'Private or ignored paths are staged. Unstage them and review locally.' >&2
  exit 1
fi
# Keep this check independent of ignore rules changed in the same commit.
if git ls-files | grep -Eiq '(^|/)(\.env(\..*)?|\.dev\.vars.*|\.cookies|credentials|config\.json|data|photos|ideas|posts|footage|research|nba-corpus|backups?)(/|$)|^cloud/(wrangler|queue)\.jsonc$|\.(sqlite[0-9]*|db|duckdb)(-.*)?$|\.(pem|key|p12|har|jsonl)$'; then
  echo 'A protected file is in Git. Remove it from the index before continuing.' >&2
  exit 1
fi
if [ "${1:-}" = "--staged" ]; then
  exec gitleaks git --pre-commit --staged --redact=100 --no-banner --no-color .
fi
exec gitleaks git --log-opts=--all --redact=100 --no-banner --no-color .
