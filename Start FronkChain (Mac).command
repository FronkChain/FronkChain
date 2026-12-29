#!/bin/bash
cd "$(dirname "$0")" || exit 1
PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
SITE=https://nodejs.org/dist/latest-v24.x
# Gets the installer from nodejs.org, checks that it arrived whole, and opens it. The Mac does the rest.
get_node() {
  local dir line sum file
  dir=$(mktemp -d) || return 1
  line=$(curl -fsSL "$SITE/SHASUMS256.txt" | grep -E '^[0-9a-f]{64}  node-v24\.[0-9]+\.[0-9]+\.pkg$') || return 1
  sum=${line%% *}; file=${line##* }
  echo "Downloading $file from nodejs.org..."
  curl -fL --progress-bar -o "$dir/$file" "$SITE/$file" || return 1
  [ "$(shasum -a 256 "$dir/$file" | cut -d' ' -f1)" = "$sum" ] || { echo "The download is damaged."; return 1; }
  echo "The installer opens now. Click through it, then come back to this window."
  open -W "$dir/$file"
  command -v node >/dev/null
}
if ! command -v node >/dev/null; then
  echo "FronkChain runs on Node.js, a free program that this Mac doesn't have yet."
  read -r -p "Download it from nodejs.org and install it now? (y/n) " yes
  if ! { [[ "$yes" == [yY]* ]] && get_node; }; then
    echo "Install the LTS version from https://nodejs.org and open this again."
    read -r -p "Press Enter to close."
    exit 1
  fi
fi
echo "Leave this window open. Closing it stops FronkChain."
node fronk.js --open
read -r -p "Press Enter to close."
