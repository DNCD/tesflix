// Signing in to Netflix from a phone (netflix.html, opened by the QR code on the vehicle).
// This is TesFlix's own form (signin-form.js). It asks for whatever Netflix's sign-in page is
// asking for just now (an email, then a code or a password) and shows Netflix's own buttons;
// what is typed is sent to the TesFlix server, which enters it into Netflix's page (lib/netflix.js).
// The code in the address is what lets this phone do that; it ends when the sign-in is done or
// after ten minutes.
import { $ } from './util.js';
import { ownForm, signinUrl } from './signin-form.js';

const code = new URLSearchParams(location.hash.slice(1)).get('c') || '';
if (code) {
  ownForm({ el: { step: $('step'), notes: $('notes'), form: $('form'), err: $('err') }, url: signinUrl('netflix', code), name: 'Netflix', title: 'Sign in to Netflix',
    done: () => { $('ask').hidden = true; $('done').hidden = false; },
    stuck: 'Netflix didn’t move on. Check what you typed and try again, or use “Sign in on this screen” on the vehicle.' });
} else $('err').textContent = 'Scan the code on the vehicle’s screen to sign in.';
