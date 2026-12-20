#!/bin/sh
set -eu

# Run from the package folder, wherever the script is called from.
cd "$(dirname "$0")/.."

if [ ! -f dist/index.js ]; then
  echo "dist/index.js not found; run 'npm run build:release' first" >&2
  exit 1
fi

cp rds-ca-bundle.pem dist/
touch dist/.env
cd dist
rm -f oscar-api.zip
zip -r oscar-api.zip ./*
aws lambda update-function-code --function-name "$ARN" --zip-file fileb://oscar-api.zip --publish
