// Stands in for tc-moonlight in tests: same commands, same framing. It sends a
// few events, a keyframe and an Opus packet, echoes the pad state it gets back
// as an event, and stops on "stop".
const out = (type, payload) => { const h = Buffer.alloc(5); h[0] = type; h.writeUInt32BE(payload.length, 1); process.stdout.write(Buffer.concat([h, payload])); };
const ev = (o) => out(3, Buffer.from(JSON.stringify(o)));
const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'params') { console.log(JSON.stringify({ launch: '&corever=1', core: 'fake' })); process.exit(0); }
if (cmd !== 'stream' || args.length !== 10) { console.error('usage'); process.exit(2); }
ev({ t: 'args', args, key: process.env.TC_RIKEY, iv: process.env.TC_RIIV });
ev({ t: 'video', codec: args[9], width: Number(args[5]), height: Number(args[6]), fps: Number(args[7]) });
ev({ t: 'audio', channels: 2, rate: 48000, frame: 240 });
ev({ t: 'connected' });
ev({ t: 'svc', rttMs: 3, rttVarMs: 1, assembleMs: 0.8, heldMs: 0.1, heldFrames: 0, host: 'not a number' }); // (as tc-moonlight's every 2 s; `host` must not reach the log)
out(1, Buffer.from([0, 0, 0, 0, 1, 0x67, 1, 0, 0, 0, 1, 0x68, 2, 0, 0, 0, 1, 0x65, 3]));
out(2, Buffer.from('opus'));
let buf = Buffer.alloc(0);
process.stdin.on('data', (c) => {
  buf = Buffer.concat([buf, c]);
  while (buf.length >= 5 && buf.length >= 5 + buf.readUInt32BE(1)) {
    const type = buf[0], p = buf.subarray(5, 5 + buf.readUInt32BE(1));
    buf = buf.subarray(5 + p.length);
    if (type === 1) ev({ t: 'echo', pad: p.toString('hex') });
    if (type >= 3 && type <= 8) ev({ t: 'echo-in', type, data: p.toString('hex') });
    if (type === 2 && String(p) === 'stop') { ev({ t: 'quit', error: false, reason: 'stopped' }); process.exit(0); }
  }
});
process.stdin.on('end', () => process.exit(0));
