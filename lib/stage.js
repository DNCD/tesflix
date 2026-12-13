// Whether a service is on this server, from its one setting (PRIMEVIDEO, APPLETV…):
//
//   unset  'listed'  Offered to everyone on the server, like any other service.
//   1      'listed'  The same.
//   0      'off'     Not on this server at all: its addresses answer 404, and nothing lists it.
//
// A service is listed by default: one that reaches the main branch is offered to everyone and expected to work (new
// services no longer ship unlisted, 2026-12-08). Its entry in public/services.js needs `<id>Ok`, so it is offered only
// where it is on. `0` is the one way to take it off a server.
//
// A feature still being tried can pass its own `unset` ('off'), so it is on only with its setting at 1. None does now:
// watch along is on like a service, and `WATCHALONG=0` takes it off (not something to set up).
/** 'off' or 'listed', from the environment setting of that name. `unset`: what it is when not set ('listed', or 'off' for a feature). */
export const stage = (name, unset = 'listed') => { const v = process.env[name]; return v === '0' ? 'off' : v === '1' ? 'listed' : unset; };

// Dev mode: trials that are not features (the first, a browser on the server steered from the vehicle: lib/devbrowse.js).
// On only with DEVMODE=1 on the container. Off, each trial's addresses answer 404 and nothing of it starts; on or off,
// nothing in the app links to one. A trial that sits behind it asks devMode(), and lists itself here:
//   /dev/browse   lib/devbrowse.js
/** Is dev mode on (DEVMODE=1)? Read at each request, so a test can turn it on and off. */
export const devMode = () => stage('DEVMODE', 'off') === 'listed';
