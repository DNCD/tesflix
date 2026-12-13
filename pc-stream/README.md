# tc-moonlight

TesFlix's PC game streaming helper. It's a small C program built on [moonlight-common-c](https://github.com/moonlight-stream/moonlight-common-c), the protocol core of the official Moonlight apps (commit `f900dd4767759c7b9d0e93bcea666b55c69ea62f`, the one moonlight-qt v6.2.0 ships, unmodified). It does the stream itself: the RTSP handshake, the ENet control channel, RTP video with FEC, and encrypted audio and input.

Licence: **GPL-3.0**, like moonlight-common-c. This source ships inside the TesFlix image at `/app/src/tc-moonlight`. The Dockerfile's `moonlight` stage shows exactly how it's built.

The TesFlix server (`lib/games/pcs.js`) runs it as a separate process, the same way it runs `tc-chiaki` for PlayStations. The server starts the game first (Sunshine's `/launch` or `/resume`, in `lib/games/moonlight.js`), then hands the helper what it needs to connect.

| Command | Use |
|---|---|
| `tc-moonlight params` | Prints the part of the launch query this protocol core needs (`{"launch":"&corever=1",...}`) |
| `tc-moonlight stream <host> <appversion> <gfeversion> <rtsp_url> <codec_support> <width> <height> <fps> <kbps> <h264\|h265>` | Streams video and audio on stdout and reads controller, keyboard, typed text, mouse and scroll input on stdin. The input key and IV come in `TC_RIKEY` / `TC_RIIV`. |

The framing on stdout and stdin is tc-chiaki's (described at the top of `tc-moonlight.c`), so the server's relay and the vehicle's player don't care which one is running. The one difference: the pad state on stdin is already in Moonlight's layout (Xbox-style button flags, Y up). The server translates the vehicle's PlayStation-layout pad (`lib/games/pcpad.js`).

Network: every stream connection is opened by the helper (TCP 48010 for RTSP; UDP 47998 video, 47999 control, 48000 audio, from the helper to the PC). Sunshine sends video and audio back to whatever address and port its pings came from, so Docker's normal bridge network works: nothing has to reach the container from outside.
