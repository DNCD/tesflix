# tc-chiaki

TesFlix's PlayStation Remote Play helper. It's a small C program built on the library from [chiaki-ng](https://github.com/streetpea/chiaki-ng) (tag `v1.10.1`, unmodified).

Licence: **AGPL-3.0**, like chiaki-ng. This source ships inside the TesFlix image at `/app/src/tc-chiaki`. The Dockerfile's `chiaki` stage shows exactly how it's built.

The TesFlix server runs it as a separate process (`lib/games/ps.js`):

| Command | Use |
|---|---|
| `tc-chiaki discover <ip>…` | Asks addresses whether a PlayStation is there (one JSON line each) |
| `tc-chiaki wake <ip> <regist_key> <ps5>` | Wakes a console from rest mode |
| `tc-chiaki register <ip> <account_id> <pin> <ps5>` | Links a console with the Link Device code |
| `tc-chiaki psnlink <console_id> <ps5> <account_id>` | Links a console through PlayStation Network, with no code (the account’s token in `TC_PSN_TOKEN`) |
| `tc-chiaki stream …` | Streams the console's video and audio on stdout and reads controller input on stdin (a console away from the server goes through PlayStation Network; framing is described at the top of `tc-chiaki.c`) |
