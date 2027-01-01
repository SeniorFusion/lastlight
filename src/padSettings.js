import { BUTTON_ACTIONS, STICK_ACTIONS, bindingLabel, bindingsFor, detectBinding, padKey, padName, padType, readPad, rebind, snapshot } from './gamepads.js';

const $ = (selector) => document.querySelector(selector);
const times = (value) => `${value.toFixed(1)}×`, percent = (value) => `${Math.round(value * 100)}%`;
const SLIDERS = [['key-look', 'look', times], ['pad-horizontal', 'horizontal', times], ['pad-vertical', 'vertical', times], ['pad-aim', 'aim', percent], ['pad-deadzone', 'deadzone', percent]];
const CHOICES = [['pad-curve', 'curve'], ['pad-assist', 'assist'], ['pad-invert', 'invertY'], ['pad-rumble', 'rumble']];
// The players with keys of their own; from the third on a controller is needed.
const KEYBOARD = [
  { name: 'Keyboard + mouse', look: 'MOUSE SENSITIVITY', keys: 'W A S D move · mouse looks · left click fires · right click aims\nSpace jumps · Shift sprints · R reloads · 1 / 2 / 3 weapons · E station / revive' },
  { name: 'Keyboard: arrows + I J K L', look: 'LOOK SPEED ON THE KEYBOARD', keys: 'Arrows move · I J K L look · P fires · Right Shift aims\nN jumps · U reloads · O switches weapon · Enter station / revive' },
];
const ADAPTER = {
  off: 'switched off',
  connecting: 'looking for it…',
  ready: 'connected',
  missing: 'not plugged in',
  busy: 'in use by another program. Close Dolphin, then it is picked up within two seconds',
  permission: 'no access rights to it',
  unavailable: 'needs the game started with “npm run dev” on this computer',
};
const LISTEN_SECONDS = 8;

/**
 * The controls tab: what each player plays with, how it feels and what the controller's buttons do.
 * players: the settings of every player, changed in place; changed(): called after every change; manager, gamecube: see gamepads.js, gamecube.js.
 */
export function createPadSettings({ players, changed, manager, gamecube }) {
  const device = $('#pad-device'), status = $('#pad-status'), rows = $('#pad-bindings'), switches = [...document.querySelectorAll('.player-switch button')];
  let player = 0, visible = false, listed = '', shown = '', listening = null, assigned = [];
  const mine = () => players[player];

  function sync() {
    for (const [id, key, format] of SLIDERS) { $(`#${id}`).value = mine()[key]; $(`#${id}-value`).value = format(mine()[key]); }
    for (const [id, key] of CHOICES) { const element = $(`#${id}`); if (element.type === 'checkbox') element.checked = mine()[key]; else element.value = mine()[key]; }
    for (const button of switches) button.setAttribute('aria-pressed', String(Number(button.dataset.player) === player));
    $('#key-options').hidden = !KEYBOARD[player];
    $('#key-look-label').textContent = KEYBOARD[player]?.look ?? ''; $('#key-list').textContent = KEYBOARD[player]?.keys ?? '';
    $('#pad-options').hidden = mine().device === 'keyboard';
    listening = null; listed = shown = '';
  }
  for (const [id, key] of SLIDERS) $(`#${id}`).addEventListener('input', ({ target }) => { mine()[key] = Number(target.value); sync(); changed(); });
  for (const [id, key] of CHOICES) {
    $(`#${id}`).addEventListener('input', ({ target }) => { mine()[key] = target.type === 'checkbox' ? target.checked : target.value; changed(); });
  }
  for (const button of switches) button.addEventListener('click', () => { player = Number(button.dataset.player); sync(); });
  device.addEventListener('input', () => {
    mine().device = device.value;
    // Taking the controller somebody else had chosen leaves them with whichever one is free.
    for (const other of players) if (other !== mine() && other.device === device.value && !['keyboard', 'auto'].includes(device.value)) other.device = 'auto';
    sync(); changed();
  });

  for (const [action, label, hint] of [...BUTTON_ACTIONS, ...STICK_ACTIONS]) {
    const row = document.createElement('div'), button = document.createElement('button');
    row.className = 'bind-row'; row.append(Object.assign(document.createElement('span'), { textContent: label }), button);
    button.type = 'button'; button.dataset.action = action; button.dataset.hint = hint ?? 'PRESS A BUTTON'; button.setAttribute('aria-label', label);
    button.addEventListener('click', () => {
      const pad = assigned[player];
      listening = !pad || listening?.action === action ? null : { action, start: snapshot(pad), key: padKey(pad), until: performance.now() + LISTEN_SECONDS * 1000 };
      shown = '';
    });
    rows.append(row);
  }
  $('#pad-reset').addEventListener('click', () => {
    const pad = assigned[player];
    if (!pad) return;
    delete mine().bindings[padType(pad)];
    listening = null; shown = ''; changed();
  });

  function listDevices(pads) {
    const owners = pads.map((pad) => assigned.indexOf(pad)), signature = `${player}|${mine().device}|${pads.map(padKey).join('|')}|${owners}`;
    if (signature === listed) return;
    listed = signature;
    const option = (value, text) => Object.assign(document.createElement('option'), { value, textContent: text });
    const names = pads.map(padName), twins = (name) => names.filter((other) => other === name).length > 1;
    const label = (i) => `${names[i]}${twins(names[i]) ? ` #${names.slice(0, i + 1).filter((name) => name === names[i]).length}` : ''}${owners[i] >= 0 && owners[i] !== player ? ` — player ${owners[i] + 1} has it` : ''}`;
    device.replaceChildren(...(KEYBOARD[player] ? [option('keyboard', KEYBOARD[player].name)] : []), option('auto', 'Controller — any free one'), ...pads.map((pad, i) => option(padKey(pad), label(i))));
    if (![...device.options].some(({ value }) => value === mine().device)) device.append(option(mine().device, `${mine().device.replace(/^\d+:/, '')} — not connected`));
    device.value = mine().device;
  }
  function describe(pad, pads, layout) {
    if (mine().device === 'keyboard') return `IN USE: ${KEYBOARD[player].name}\n${pads.length ? `${pads.length} controller${pads.length > 1 ? 's' : ''} connected. Choose one above to play with it.` : 'To play with a controller, plug it in, press any button on it and choose it above.'}`;
    if (!pad) {
      const taken = pads.length === 1 ? 'The only one is taken' : pads.length === 2 ? 'Both are taken' : `All ${pads.length} are taken`;
      return `${pads.length ? `NO FREE CONTROLLER. ${taken}. Plug in another and press any button on it.` : 'NO CONTROLLER FOUND. Plug one in and press any button on it.'}\n${KEYBOARD[player] ? `Until then: ${KEYBOARD[player].name}.` : `Player ${player + 1} has no keys on the keyboard and cannot play without one.`}`;
    }
    const { moveX, moveY, lookX, lookY, held } = readPad(pad, layout, mine()), names = BUTTON_ACTIONS.filter(([action]) => held[action]).map(([, label]) => label);
    const pair = (x, y) => `${x.toFixed(2)} / ${y.toFixed(2)}`;
    return `IN USE: ${padName(pad)}\nMOVE ${pair(moveX, moveY)} · LOOK ${pair(lookX, lookY)} · ${names.join(', ') || 'no button held'}`;
  }

  return {
    /** Index of the player being set up, -1 while the tab is out of view. */
    get player() { return visible ? player : -1; },
    show(on) { visible = on; sync(); },
    /** To be called every frame with the pads of the players, see assign() in gamepads.js. */
    update(current) {
      assigned = current;
      if (!visible) return;
      const pads = manager.list(), pad = assigned[player] ?? null;
      listDevices(pads);
      if (listening && (!pad || padKey(pad) !== listening.key || performance.now() > listening.until)) { listening = null; shown = ''; }
      if (listening) {
        const binding = detectBinding(pad, listening.start, listening.action);
        if (binding) {
          mine().bindings[padType(pad)] = rebind(bindingsFor(pad, mine()), listening.action, binding);
          listening = null; shown = ''; changed();
        }
      }
      const layout = pad ? bindingsFor(pad, mine()) : null, signature = `${pad ? padKey(pad) : ''}|${listening?.action ?? ''}|${JSON.stringify(layout)}`;
      if (signature !== shown) {
        shown = signature;
        for (const button of rows.querySelectorAll('button')) {
          const active = listening?.action === button.dataset.action;
          button.textContent = active ? `${button.dataset.hint}…` : pad ? bindingLabel(pad, layout[button.dataset.action]) : '—';
          button.classList.toggle('listening', active); button.disabled = !pad;
        }
        $('#pad-reset').disabled = !pad;
      }
      const ports = gamecube.pads.filter(({ connected }) => connected).map(({ port }) => port + 1);
      const adapter = `GameCube adapter: ${ADAPTER[gamecube.status] ?? gamecube.status}${gamecube.status === 'ready' ? ports.length ? `, controller in port ${ports.join(' and ')}` : ', no controller plugged into it' : ''}`;
      const text = `${describe(pad, pads, layout)}\n${adapter}${gamecube.status !== 'ready' && gamecube.detail ? `\n${gamecube.detail}` : ''}`;
      if (status.textContent !== text) status.textContent = text;
    },
  };
}
