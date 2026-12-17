// A YouTube playlist played through (public/playlist.js): the order, Repeat, Up Next between two of its videos, and what
// ends it. No page and no network.
const box = new Map();
globalThis.sessionStorage = { getItem: (k) => (box.has(k) ? box.get(k) : null), setItem: (k, v) => box.set(k, String(v)), removeItem: (k) => box.delete(k) };
const load = (n) => import(`../public/playlist.js?${n}`);
let bad = 0, n = 0;
const ok = (c, name) => { n++; console.log(`${c ? 'ok  ' : 'FAIL'} ${name}`); if (!c) bad++; };
const items = ['a', 'b', 'c', 'd'].map(id => ({ id, title: id.toUpperCase() }));
const P = await load(1);
const go = (v) => { P.openedInList('youtube', v.id); return v.id; };

ok(P.handPlaylist({ id: 'pl.X', items: [] }) === null && !P.inList(), 'an empty playlist opens nothing');
let v = P.handPlaylist({ id: 'pl.X', title: 'X', items, i: 1 });
ok(v.id === 'b' && P.handedFrom('b') === 'pl.X' && P.handedFrom('a') === '', 'a tap opens that video, and says which playlist it is from');
go(v);
ok(P.inList() && P.listNext().id === 'c', 'the one after it comes next');
ok(go(P.listStep(1)) === 'c' && go(P.listStep(1)) === 'd' && P.inList(), 'it goes on to the last');
ok(P.listNext() === null && P.listStep(1) === null, 'and stops there');
P.setListRepeat(true);
ok(P.listNext().id === 'a' && P.listAgain() === null, 'with Repeat, the first comes after the last');
P.setListRepeat(false);
ok(go(P.listAgain()) === 'a' && P.listAgain() === null, 'Play at the end starts it again, and only there');
ok(P.listStep(-1) === null, 'nothing before the first');

go(P.listStep(1)); // (at b)
P.listAside(); P.openedInList('plex', '77');
ok(P.inList() && P.listNext().id === 'c', 'a video from Up Next plays in between: the playlist carries on after it');
go(P.listStep(1)); // (at c)
P.parkList(); P.dropList(); P.musicStarts();
ok(!P.inList(), 'music from Up Next: the player closes');
P.parkList(); P.musicStarts();
ok(P.listUnparked() && go(P.listStep(1)) === 'd', 'two songs from Up Next in a row, and the playlist carries on from its place');
P.listStep(-1);
P.parkList(); P.dropList(); P.musicStarts(); P.listAside(); P.openedInList('plex', '78');
ok(P.inList() && P.listNext().id === 'd', 'music, then a video, from Up Next: it still carries on');
P.parkList(); P.dropList(); P.musicStarts(); P.musicStarts();
ok(!P.listUnparked(), 'other music started by a person ends it');

go(P.handPlaylist({ id: 'pl.X', items, i: 0 }));
const again = await load(2);
ok(again.inList() && (again.openedInList('youtube', 'a'), again.listNext().id === 'b'), 'a reload carries on with the playlist');
P.openedInList('youtube', 'zzzz');
ok(!P.inList() && !box.size, 'a video opened from elsewhere ends it');
const s = P.handPlaylist({ id: 'pl.X', items, i: 3, shuffle: true }); const seen = [go(s)]; for (let x; (x = P.listStep(1));) seen.push(go(x));
ok([...seen].sort().join('') === 'abcd', 'shuffled, each plays once');

P.handPlaylist({ id: 'pl.X', items, i: 0, all: true }); const all = P.openedInList('youtube', 'a');
P.handPlaylist({ id: 'pl.X', items, i: 1 });
ok(all === true && P.openedInList('youtube', 'b') === false, 'Play chose its first video; a tap is the person’s own choice');

const lives = [{ id: 'L', title: 'L', live: true }, ...items];
ok(P.handPlaylist({ id: 'pl.X', items: lives, i: 0 }) === null && P.handPlaylist({ id: 'pl.X', items: lives, i: 0, all: true }).id === 'a' && P.handPlaylist({ id: 'pl.X', items: lives, i: 3 }).id === 'c', 'a live video never ends: left out of the list, and alone when tapped');
P.handPlaylist({ id: 'pl.X', items, i: 2, shuffle: true }); const sh = P.handedShuffled(P.handPlaylist({ id: 'pl.X', items, shuffle: true }).id);
P.handPlaylist({ id: 'pl.X', items, i: 1 });
ok(sh === true && P.handedShuffled('b') === false, 'a shuffle says so, for "Play for everyone"');

console.log(`${n - bad} of ${n} passed`);
process.exit(bad ? 1 : 0);
