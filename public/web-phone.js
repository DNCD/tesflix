// Signing in to Disney+, HBO Max, Paramount+, Hulu and Apple TV from a phone (web.html, opened by the QR code on the
// vehicle), as netflix-phone.js does for Netflix: TesFlix's own form (signin-form.js) asks for whatever the service's
// sign-in page is asking for just now and shows its buttons; what is typed is entered into that page by the TesFlix
// server (lib/webvideo.js; Apple TV's, lib/appletv.js). The code in the address is what lets this phone do that; it
// ends when the sign-in is done or after ten minutes.
import { $ } from './util.js';
import { serviceOf } from './services.js';
import { SD_LINE, newDevice, ownForm, signinUrl } from './signin-form.js';

const args = new URLSearchParams(location.hash.slice(1));
const code = args.get('c') || '', svc = serviceOf(args.get('s') || '');
const name = svc && (svc.web || svc.id === 'appletv') ? svc.name : '';

if (name) {
  document.title = `${name} · TesFlix`;
  $('head').textContent = `Sign in to ${name}`;
  $('cap').textContent = newDevice(name);
  if (svc.sd) { $('cap-sd').textContent = SD_LINE; $('cap-sd').hidden = false; } // (said here once: services.js `sd`)
}
if (code && name) {
  ownForm({ el: { step: $('step'), notes: $('notes'), form: $('form'), err: $('err') }, url: signinUrl(svc.id, code), name, title: $('head').textContent,
    done: () => { $('ask').hidden = true; $('done').hidden = false; },
    stuck: `${name} didn’t move on. Check what you typed and try again, or use “Sign in on this screen” on the vehicle.` });
} else $('err').textContent = 'Scan the code on the vehicle’s screen to sign in.';
