#!/bin/sh
# TesFlix doesn't run as root: ffmpeg, yt-dlp and the game helpers all read data
# from the internet. The container starts as root only to hand /config (and
# yt-dlp, which updates itself) to an ordinary user, then drops to it.
#
# PUID / PGID: the user and group to run as (default 99:100, Unraid's "nobody").
# Started with --user already, or anything here fails: carries on as it is.
PUID="${PUID:-99}"
PGID="${PGID:-100}"

if [ "$(id -u)" != "0" ] || [ "$PUID" = "0" ]; then exec "$@"; fi

mkdir -p "$CONFIG_DIR" 2>/dev/null
# What this start-up has to say is kept as well as printed: the server reads it (lib/selfcheck.js), so "why is Spotify
# missing" can be answered from the app and not only from the container's log. Begun afresh at each start.
START_LOG="$CONFIG_DIR/startup.txt"
: > "$START_LOG" 2>/dev/null
say() { echo "$@" >&2; echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >> "$START_LOG" 2>/dev/null; }
# (All of it but the kept Chrome package, which stays root's: see chrome_setup.)
# -h: a link is changed itself, not what it points at. Chrome leaves links that point nowhere in its profile
# (SingletonLock); without -h chown fails on those, and the server would run as root with no Chrome fetched.
if ! find "$CONFIG_DIR" -path "$CONFIG_DIR/cache/chrome" -prune -o -exec chown -h "$PUID:$PGID" {} + 2>/dev/null; then
  say "TesFlix: couldn't take ownership of $CONFIG_DIR for $PUID:$PGID; running as root instead." >&2
  AS_ROOT=1
fi
chown -R "$PUID:$PGID" /opt/yt-dlp 2>/dev/null || true
# Spotify's hidden browser draws on a pretend screen, which wants this folder to exist.
mkdir -p /tmp/.X11-unix 2>/dev/null && chmod 1777 /tmp/.X11-unix 2>/dev/null || true

# Hardware encoding: keep the groups that own the GPU devices passed in (/dev/dri).
GROUPS_KEEP="$PGID"
for d in /dev/dri/*; do
  [ -e "$d" ] || continue
  g="$(stat -c %g "$d" 2>/dev/null)" || continue
  case ",$GROUPS_KEEP," in *",$g,"*) ;; *) GROUPS_KEEP="$GROUPS_KEEP,$g" ;; esac
done

# Spotify's own player and Netflix need Google Chrome, and Google's terms don't let an image carry it.
# So this container fetches it from Google itself (apt checks Google's signature), keeps the
# package in /config/cache/chrome so a new container needn't download it again, and fetches
# a newer one when the kept one is two weeks old. It runs beside the server's start: Spotify
# and Netflix appear once Chrome is in. SPOTIFY=0 with NETFLIX=0 skips all of it.
chrome_setup() {
  cache="$CONFIG_DIR/cache/chrome"
  # The kept package is installed as root, so it has to be one root put there. The server runs as $PUID and owns the
  # folders above this one: it could swap the folder or a file in it for its own. Root's ownership is the proof it
  # didn't (nobody else can make a file root's); anything else found here is thrown away and fetched again.
  if [ -e "$cache" ] || [ -L "$cache" ]; then
    if [ -L "$cache" ] || [ "$(stat -c %u "$cache" 2>/dev/null)" != "0" ] || [ -n "$(find "$cache" ! -user 0 2>/dev/null | head -n 1)" ] || [ -n "$(find "$cache" -type l 2>/dev/null | head -n 1)" ]; then
      rm -rf "$cache"
    fi
  fi
  mkdir -p "$cache" || return
  chown 0:0 "$cache" 2>/dev/null; chmod 755 "$cache" 2>/dev/null
  # From here everything is done from inside the folder, by names in it: once in a folder that is root's and that only
  # root can write, renaming the path to it from outside changes nothing.
  cd "$cache" || return
  if [ "$(stat -c %u . 2>/dev/null)" != "0" ] || [ -n "$(find . ! -user 0 2>/dev/null | head -n 1)" ]; then
    say "TesFlix: the kept Chrome package isn't root's own; not installing it. Spotify and Netflix are off until the next start." >&2
    return
  fi
  kept="$(ls -t ./google-chrome-stable_*.deb 2>/dev/null | head -n 1)"
  fresh=""; [ -n "$kept" ] && [ -n "$(find "$kept" -mtime -14 2>/dev/null)" ] && fresh=1
  if [ -z "$fresh" ]; then
    if (apt-get update -qq -o Dir::Etc::sourcelist=/etc/apt/sources.list.d/chrome.list -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0 \
        && apt-get download -qq google-chrome-stable) >/dev/null 2>&1; then
      # (the one just fetched is the one that wasn't there before; the same version again is the kept one)
      new="$kept"
      for f in ./google-chrome-stable_*.deb; do [ "$f" = "$kept" ] || new="$f"; done
      for f in ./google-chrome-stable_*.deb; do [ "$f" = "$new" ] || rm -f "$f"; done
      chown 0:0 "$new" 2>/dev/null; chmod 644 "$new" 2>/dev/null
      touch "$new"
      kept="$new"
    elif [ -z "$kept" ]; then
      # The network may not be up yet as the container starts: asked again every minute for half an hour.
      tries=$((${tries:-0} + 1))
      if [ "$tries" -lt 30 ]; then [ "$tries" = 1 ] && say "TesFlix: couldn't fetch Google Chrome yet (is dl.google.com reachable?); trying again every minute." >&2; sleep 60; chrome_setup; return; fi
      say "TesFlix: couldn't fetch Google Chrome (is dl.google.com reachable?). Spotify and Netflix are off until the next start." >&2
      return
    fi
  fi
  command -v google-chrome-stable >/dev/null 2>&1 && [ -n "$fresh" ] && return
  if dpkg -i "$kept" >/dev/null 2>&1; then say "TesFlix: Google Chrome is in ($(google-chrome-stable --version 2>/dev/null)); Spotify and Netflix can be used."
  elif [ -z "$again" ]; then
    # A kept package that won't install (cut short, damaged) would fail the same way at every start: thrown away and fetched once more.
    say "TesFlix: the kept Google Chrome package wouldn't install; fetching it again." >&2
    rm -f ./google-chrome-stable_*.deb; again=1; chrome_setup; return
  else say "TesFlix: Google Chrome wouldn't install. Spotify and Netflix are off." >&2; fi
  rm -f /etc/apt/sources.list.d/google-chrome.list /etc/cron.daily/google-chrome 2>/dev/null
  # (The cache folder itself is the server's; the Chrome package in it stays root's.)
  chown "$PUID:$PGID" "$CONFIG_DIR/cache" 2>/dev/null
}
if { [ "${SPOTIFY:-1}" != "0" ] || [ "${NETFLIX:-1}" != "0" ]; } && [ -f /etc/apt/sources.list.d/chrome.list ]; then chrome_setup & fi

if [ -n "$AS_ROOT" ]; then exec "$@"; fi
export HOME=/tmp
if setpriv --reuid "$PUID" --regid "$PGID" --groups "$GROUPS_KEEP" true 2>/dev/null; then
  exec setpriv --reuid "$PUID" --regid "$PGID" --groups "$GROUPS_KEEP" "$@"
fi
say "TesFlix: couldn't switch to $PUID:$PGID; running as root instead." >&2
exec "$@"
