// When a video counts as finished: for the sources whose place TesFlix keeps itself (YouTube: lib/youtube.js; a Live TV
// provider's films and episodes: lib/iptv.js), and for the player's own "go back to where it was?" (public/playback.js) and
// a multi-view tile's (lib/multiview.js), so the server and the page agree. Finished, a video leaves Continue Watching and
// next plays from the start. The sources that say for themselves what was watched (Plex, Jellyfin, Stremio, the services
// played in a hidden Chrome) keep their own rule; only the player's question uses this one there.
// Nothing here touches the page or the server, so the tests run it as it is (test/parsers-test.mjs).

/** How much may be left of a video `duration` seconds long for it to count as finished: a tenth of it, but never under
 *  30 seconds and never over 5 minutes (4 minutes: 30 s; 20 minutes: 2 minutes; 45 minutes: 4½; 3 hours: 5). */
export const finishedLeft = (duration) => Math.min(300, Math.max(30, (Number(duration) || 0) / 10));
/** Whether a video `duration` long, at second `t`, is finished: less than finishedLeft of it is left. A length not known
 *  (0, none): never, as before. */
export const isFinished = (t, duration) => Number(duration) > 0 && Number(duration) - (Number(t) || 0) < finishedLeft(duration);
