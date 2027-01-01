// Nintendo's GameCube controller adapter (WUP-028). With the WinUSB driver Dolphin needs, Windows does not list it as a game
// controller and browsers refuse to open it themselves, so the local game server reads it (gamecube-bridge.js) and streams
// its reports to this page. On Linux the kernel binds the adapter to its HID driver; the bridge detaches that driver
// while it listens. Each of the four ports appears as a pad with the same shape as a browser Gamepad.

/** Address of the bridge on the game server. */
export const BRIDGE = '/gamecube';
// Deflection, in raw steps from the resting position, that counts as fully pushed. The sticks stop at their octagonal gate
// long before the end of the 0..255 range, and the triggers click before theirs.
const RANGE = { stick: 96, cStick: 88, trigger: 140 };
const BUTTONS = [[1, 0x01], [1, 0x02], [1, 0x04], [1, 0x08], [2, 0x02], [2, 0x04], [2, 0x08], [2, 0x01], [1, 0x80], [1, 0x40], [1, 0x10], [1, 0x20]];
const unit = (value) => Math.max(-1, Math.min(1, value));

/**
 * Reads one 37-byte report of the adapter into the four pads. A port's resting stick and trigger positions are taken from
 * its first report after the controller was plugged in, as on a real GameCube.
 * Buttons: A, B, X, Y, Z, R click, L click, Start, D-pad up, down, left, right.
 * Axes: control stick x, y, C-stick x, y (right and down are positive, as on other pads), L and R trigger from 0 to 1.
 */
export function parseGameCube(report, pads) {
  if (report.length < 37 || report[0] !== 0x21) return;
  pads.forEach((pad, port) => {
    const at = 1 + port * 9, connected = (report[at] & 0x30) !== 0;
    if (!connected) { pad.connected = false; pad.rest = null; return; }
    const raw = Array.from({ length: 6 }, (_, i) => report[at + 3 + i]);
    // Right after plugging in the sticks can still read as zero: wait for a plausible centre. A held trigger is no resting position.
    if (!pad.rest && raw.slice(0, 4).some((value) => value < 64 || value > 192)) { pad.connected = false; return; }
    pad.rest ??= raw.map((value, i) => i > 3 ? Math.min(value, 60) : value);
    pad.connected = true; pad.powered = (report[at] & 0x04) !== 0;
    BUTTONS.forEach(([byte, bit], i) => { const down = (report[at + byte] & bit) !== 0; pad.buttons[i].pressed = down; pad.buttons[i].value = Number(down); });
    const [x, y, cx, cy, left, right] = raw.map((value, i) => value - pad.rest[i]);
    pad.axes[0] = unit(x / RANGE.stick); pad.axes[1] = unit(-y / RANGE.stick) || 0;
    pad.axes[2] = unit(cx / RANGE.cStick); pad.axes[3] = unit(-cy / RANGE.cStick) || 0;
    pad.axes[4] = Math.max(0, unit(left / RANGE.trigger)); pad.axes[5] = Math.max(0, unit(right / RANGE.trigger));
  });
}

export const createGameCubePads = () => [0, 1, 2, 3].map((port) => ({
  id: `GameCube Controller (Port ${port + 1})`, index: 100 + port, port, mapping: 'gamecube', connected: false, powered: false, rest: null,
  axes: [0, 0, 0, 0, 0, 0], buttons: BUTTONS.map(() => ({ pressed: false, value: 0 })),
}));

/**
 * Connection to the bridge. status: 'off' (not wanted), 'connecting', 'ready', 'missing' (adapter not plugged in),
 * 'busy' (another program has it, usually Dolphin), 'permission' (the user may not open it; see detail) or
 * 'unavailable' (this server has no bridge).
 */
export function createGameCubeLink() {
  const pads = createGameCubePads();
  let source = null, status = 'off', detail = '', wanted = false;
  function close() {
    source?.close(); source = null;
    for (const pad of pads) { pad.connected = false; pad.rest = null; }
  }
  function open() {
    if (source || !wanted || document.hidden || typeof EventSource === 'undefined') return;
    status = 'connecting';
    source = new EventSource(`${BRIDGE}/events`);
    source.addEventListener('report', ({ data }) => {
      const report = new Uint8Array(data.length / 2);
      for (let i = 0; i < report.length; i++) report[i] = parseInt(data.substr(i * 2, 2), 16);
      parseGameCube(report, pads);
    });
    source.addEventListener('status', ({ data }) => {
      ({ state: status, detail = '' } = JSON.parse(data));
      if (status !== 'ready') for (const pad of pads) { pad.connected = false; pad.rest = null; }
    });
    source.onerror = () => {
      // A server without the bridge answers with something that is no event stream; the browser then gives up for good.
      if (source?.readyState === EventSource.CLOSED) { close(); status = 'unavailable'; } else if (status === 'ready') status = 'connecting';
    };
  }
  // The adapter can only belong to one program: a tab in the background hands it back so Dolphin can have it.
  document.addEventListener('visibilitychange', () => { if (document.hidden) { close(); if (wanted) status = 'connecting'; } else open(); });
  return {
    pads,
    get status() { return status; },
    get detail() { return detail; },
    enable(on) {
      wanted = on;
      if (on) open(); else { close(); status = 'off'; }
    },
    /** Lets a controller shake; needs the adapter's grey plug for power. */
    rumble(port, milliseconds) {
      if (status === 'ready' && pads[port].powered) fetch(`${BRIDGE}/rumble?port=${port}&ms=${Math.round(milliseconds)}`, { method: 'POST' }).catch(() => {});
    },
  };
}
