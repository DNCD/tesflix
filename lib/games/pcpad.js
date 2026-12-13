// The car sends one controller format for every stream: chiaki's PlayStation
// layout (public/game.js). A PC wants Moonlight's (an Xbox-style pad through
// ViGEmBus on the PC), so the PC stream translates each state here.
//
// In:  buttons u32 (chiaki bits), l2 u8, r2 u8, lx ly rx ry i16, little-endian,
//      sticks as the Gamepad API reports them (y down is positive).
// Out: buttons u32 (Limelight.h *_FLAG bits), lt u8, rt u8, lx ly rx ry i16,
//      little-endian, y up is positive (XInput, as Moonlight sends it).

const PS = { cross: 1 << 0, circle: 1 << 1, square: 1 << 2, triangle: 1 << 3, left: 1 << 4, right: 1 << 5, up: 1 << 6, down: 1 << 7, l1: 1 << 8, r1: 1 << 9, l3: 1 << 10, r3: 1 << 11, options: 1 << 12, create: 1 << 13, touchpad: 1 << 14, ps: 1 << 15 };
export const ML = { up: 0x0001, down: 0x0002, left: 0x0004, right: 0x0008, play: 0x0010, back: 0x0020, ls: 0x0040, rs: 0x0080, lb: 0x0100, rb: 0x0200, special: 0x0400, a: 0x1000, b: 0x2000, x: 0x4000, y: 0x8000 };

// Same positions, Xbox names: Cross is A, Circle B, Square X, Triangle Y.
// Create and a touchpad click are View (Back), Options is Menu (Start), PS is the Guide button.
const MAP = [
  [PS.cross, ML.a], [PS.circle, ML.b], [PS.square, ML.x], [PS.triangle, ML.y],
  [PS.up, ML.up], [PS.down, ML.down], [PS.left, ML.left], [PS.right, ML.right],
  [PS.l1, ML.lb], [PS.r1, ML.rb], [PS.l3, ML.ls], [PS.r3, ML.rs],
  [PS.options, ML.play], [PS.create, ML.back], [PS.touchpad, ML.back], [PS.ps, ML.special],
];

// When the PC has been told it's a PlayStation pad, the touchpad click is its own button
// (Limelight.h TOUCHPAD_FLAG) and Create alone is Share.
export const ML_TOUCHPAD = 0x100000;
const MAP_PS = MAP.map(([from, to]) => (from === PS.touchpad ? [from, ML_TOUCHPAD] : [from, to]));

export function psButtonsToMoonlight(ps, asPs = false) {
  let out = 0;
  for (const [from, to] of asPs ? MAP_PS : MAP) if (ps & from) out |= to;
  return out;
}

// Flip a stick's Y. -32768 has no positive twin, so it's treated as -32767 first.
const flipY = (v) => -Math.max(v, -32767);

/** 16 bytes from the car (after the message type) → 16 bytes for tc-moonlight. */
export function psPadToMoonlight(pad, asPs = false) {
  const out = Buffer.alloc(16);
  out.writeUInt32LE(psButtonsToMoonlight(pad.readUInt32LE(0), asPs) >>> 0, 0);
  out[4] = pad[4];
  out[5] = pad[5];
  out.writeInt16LE(pad.readInt16LE(6), 6);
  out.writeInt16LE(flipY(pad.readInt16LE(8)), 8);
  out.writeInt16LE(pad.readInt16LE(10), 10);
  out.writeInt16LE(flipY(pad.readInt16LE(12)), 12);
  return out;
}
