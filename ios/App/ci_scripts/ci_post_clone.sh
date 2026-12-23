#!/bin/sh
set -e

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export HOMEBREW_NO_AUTO_UPDATE=1

if ! command -v node >/dev/null 2>&1; then
    brew install node
fi

echo "Node: $(node --version)"
echo "npm: $(npm --version)"

cd "$CI_PRIMARY_REPOSITORY_PATH"
echo "Working dir: $(pwd)"

npm install
if [ -z "${VITE_SENTRY_DSN:-}" ]; then
    echo "warning: VITE_SENTRY_DSN is unset. Verify error reporting before release."
fi
export VITE_APP_VERSION="${VITE_APP_VERSION:-$(git rev-parse HEAD)}"
npm run build
npx cap copy ios
