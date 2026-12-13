// The advertisements GeForce NOW's free tier shows while waiting for a rig. They can only be
// played by Google's own ad player (IMA), so that runs HERE, in a frame of its own, under a
// content policy of its own that lets Google's ad addresses in (the route /gfn-ads in
// server.js). The frame is on TesFlix's own address, not boxed off with `sandbox`: boxed off
// it has no storage, and Google soon stops giving it advertisements (see public/gfn.js).
// The page outside says which advertisement to play; what really happens to it is said back
// (LOADED, IMPRESSION, STARTED, the quartiles, COMPLETE), and the page tells the session.
// The advertisement plays as it is, full size, with its sound. Its sound can be turned off by
// the person watching, with the button the page outside shows, and only by them: that is done
// through Google's player, so Google is told the truth of it, and each wait starts with sound.
(() => {
  // (In a Chrome on the server there is no page outside: what happens is said through `tcAdsOut`, which that Chrome is given: lib/games/gfn-adview.js.)
  const post = (m) => { if (typeof window.tcAdsOut === 'function') { try { window.tcAdsOut(JSON.stringify({ tcAds: 1, ...m })); } catch {} } else parent.postMessage({ tcAds: 1, ...m }, '*'); };
  let loader = null, manager = null, tag = '', wanted = false, quiet = false; // (`quiet`: the person turned the sound off) (`wanted`: false once told to stop, so one asked for just before isn't started after)
  const video = document.getElementById('v'), box = document.getElementById('ads');
  const sdk = () => new Promise((ok, no) => {
    if (window.google && window.google.ima) return ok();
    const s = document.createElement('script');
    s.src = 'https://imasdk.googleapis.com/js/sdkloader/ima3.js';
    s.onload = () => ok(); s.onerror = () => no(new Error('blocked'));
    document.head.appendChild(s);
  });
  const fail = (e) => {
    const err = e && e.getError ? e.getError() : e;
    post({ event: 'ERROR', code: err && err.getErrorCode ? err.getErrorCode() : 0, message: String(err && err.getMessage ? err.getMessage() : err && err.message || err).slice(0, 200) });
    unwatch();
    try { manager && manager.destroy(); } catch {} manager = null;
  };
  // A clip that has loaded and then doesn't play (seen in the vehicle, 2026-12-04: a black frame, and the
  // wait stood still for good): after 8 s without moving, or 10 s paused, the page outside is told, and
  // it asks for another. A paused one is asked to carry on once first.
  let watch = null, moved = 0, lastLeft = null, started = false, pausedAt = 0, nudged = false;
  const unwatch = () => { clearInterval(watch); watch = null; };
  const stalled = () => { unwatch(); post({ event: 'STALLED' }); try { manager && manager.destroy(); } catch {} manager = null; };
  function watchClip() {
    unwatch(); moved = Date.now(); lastLeft = null; started = false; pausedAt = 0; nudged = false;
    watch = setInterval(() => {
      if (!manager) return unwatch();
      const now = Date.now();
      if (pausedAt) { if (!nudged && now - pausedAt > 3000) { nudged = true; try { manager.resume(); } catch {} } if (now - pausedAt > 10000) stalled(); return; }
      let left = -1; try { left = manager.getRemainingTime(); } catch {}
      if (started && left >= 0 && left !== lastLeft) { lastLeft = left; moved = now; }
      if (now - moved > 8000) stalled();
    }, 1000);
  }
  function say(name, ev) {
    if (name === 'LOADED') watchClip();
    else if (name === 'STARTED') { started = true; moved = Date.now(); }
    else if (name === 'PAUSED') pausedAt = Date.now();
    else if (name === 'RESUMED') { pausedAt = 0; moved = Date.now(); }
    else if (name === 'COMPLETE' || name === 'SKIPPED' || name === 'ALL_ADS_COMPLETED') unwatch();
    const ad = ev && ev.getAd && ev.getAd();
    const dur = ad ? Math.round(ad.getDuration() * 1000) : 0;
    let left = -1; try { left = manager.getRemainingTime(); } catch {}
    const pod = ad && ad.getAdPodInfo && ad.getAdPodInfo();
    post({ event: name, durationMs: dur > 0 ? dur : 0, watchedMs: name === 'COMPLETE' ? Math.max(0, dur) : dur > 0 && left >= 0 ? Math.max(0, Math.min(dur, Math.round(dur - left * 1000))) : 0,
      position: pod ? pod.getAdPosition() : 0, total: pod ? pod.getTotalAds() : 0 });
  }
  function ask() {
    const r = new google.ima.AdsRequest();
    r.adTagUrl = tag;
    r.linearAdSlotWidth = innerWidth; r.linearAdSlotHeight = innerHeight;
    r.nonLinearAdSlotWidth = innerWidth; r.nonLinearAdSlotHeight = Math.round(innerHeight / 3);
    r.setAdWillAutoPlay(true); r.setAdWillPlayMuted(quiet);
    loader.requestAds(r);
  }
  async function play(t) {
    tag = String(t || ''); wanted = true;
    if (!/^https:\/\/pubads\.g\.doubleclick\.net\//.test(tag)) return post({ event: 'ERROR', message: 'not an advertisement address' });
    try { await sdk(); } catch { return post({ event: 'ERROR', code: -1, message: 'Google’s ad player was blocked' }); }
    try { manager && manager.destroy(); } catch {} manager = null;
    if (!loader) {
      const dc = new google.ima.AdDisplayContainer(box, video);
      dc.initialize();
      loader = new google.ima.AdsLoader(dc);
      loader.addEventListener(google.ima.AdErrorEvent.Type.AD_ERROR, fail);
      loader.addEventListener(google.ima.AdsManagerLoadedEvent.Type.ADS_MANAGER_LOADED, (e) => {
        manager = e.getAdsManager(video);
        if (!wanted) { try { manager.destroy(); } catch {} manager = null; return; }
        const T = google.ima.AdEvent.Type;
        for (const name of ['LOADED', 'IMPRESSION', 'STARTED', 'FIRST_QUARTILE', 'MIDPOINT', 'THIRD_QUARTILE', 'COMPLETE', 'SKIPPED', 'PAUSED', 'RESUMED', 'ALL_ADS_COMPLETED']) manager.addEventListener(T[name], (ev) => say(name, ev));
        manager.addEventListener(google.ima.AdErrorEvent.Type.AD_ERROR, fail);
        try { manager.init(innerWidth, innerHeight, google.ima.ViewMode.NORMAL); manager.setVolume(quiet ? 0 : 1); manager.start(); } catch (err) { fail(err); }
      });
    }
    try { loader.contentComplete(); ask(); } catch (err) { fail(err); }
  }
  addEventListener('message', (e) => {
    const d = e.data || {};
    if (e.source !== parent || d.tcAds !== 1) return;
    if (d.cmd === 'play') play(d.tag);
    else if (d.cmd === 'sound') { quiet = !d.on; try { manager && manager.setVolume(quiet ? 0 : 1); } catch {} }
    else if (d.cmd === 'stop') { wanted = false; unwatch(); try { manager && manager.destroy(); } catch {} manager = null; try { video.pause(); } catch {} }
  });
  addEventListener('resize', () => { try { manager && manager.resize(innerWidth, innerHeight, google.ima.ViewMode.NORMAL); } catch {} });
  post({ event: 'READY' });
})();
