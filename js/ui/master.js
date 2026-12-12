// Master-modifierit: oma osio loopin 1 yläpuolella. Vaikuttavat kaikkiin raitoihin yhtä aikaa,
// joten loopit pysyvät tahdissa keskenään.
//
// Rakenne: ylärivillä kaikkien modifierien napit, joista enintään MAX_ACTIVE voi olla
// päällä yhtä aikaa. Jokainen päällä oleva modifier saa oman säätörivinsä.
// Uusi modifier lisätään MODS-listaan: { id, icon, name, create(engine) → ohjain }.
// Ohjain: { el, value, off(), update(st, ready) }, missä off() palauttaa ohituksen.
import { icons } from './icons.js';

export const MAX_ACTIVE = 4;

// ------------------------------------------------------------ kaksisuuntainen liuku
/**
 * Keskeltä jaettu liuku: täyttö piirtyy lepoarvosta nykyiseen arvoon.
 * o: { key (moottorin parametri), min, max, rest (lepo = ohitus), detents, snap, ticks,
 *      name, format(v), restName, negClass (vasemman puolen väri), live(st) → toteutuva arvo,
 *      needsLoop (säädin himmeä ennen ensimmäistä looppia), origin (täytön alku, oletus rest) }
 */
function bipolar(engine, o) {
  const ctl = document.createElement('div');
  ctl.className = 'spd' + (o.negClass ? ' ' + o.negClass : '');
  ctl.innerHTML = `
    <input class="spd-in" type="range" min="${o.min}" max="${o.max}" step="0.01" value="${o.rest}"
      aria-label="${o.name}" title="${o.name}. Kaksoisnapautus palauttaa ${o.restName}.">
    <div class="spd-ticks" aria-hidden="true">${o.ticks.map((t) => `<span>${t}</span>`).join('')}</div>`;
  const value = document.createElement('button');
  value.className = 'm-value';
  value.setAttribute('aria-label', 'Palauta ' + o.restName);
  value.title = 'Palauta ' + o.restName;
  const input = ctl.querySelector('.spd-in');
  const origin = o.origin != null ? o.origin : o.rest;          // täytön alkukohta
  const mid = (origin - o.min) / (o.max - o.min) * 100;
  let cur = o.rest, shown = '', row = null;

  const render = (v) => {
    const p = (v - o.min) / (o.max - o.min) * 100;
    if (row) {
      row.style.setProperty('--lo', Math.min(mid, p) + '%');
      row.style.setProperty('--hi', Math.max(mid, p) + '%');
      row.classList.toggle('neg', !!o.negClass && v < origin);
      row.classList.toggle('rest', v === o.rest);
    }
    if (parseFloat(input.value) !== v) input.value = v;
  };
  const set = (v) => { cur = v; engine.setGlobal(o.key, v); render(v); };

  const pick = (v) => {
    if (o.quantize) { const q = o.quantize(v); if (q !== v) return q; }   // portaat ohittavat napsahdukset
    for (const d of o.detents) if (Math.abs(v - d) < o.snap) v = d;
    return v;
  };
  input.addEventListener('input', () => set(pick(parseFloat(input.value))));
  input.addEventListener('dblclick', () => set(o.rest));
  value.addEventListener('click', () => set(o.rest));

  return {
    el: ctl, value,
    get cur() { return cur; },
    /** Asetetaan arvo uudelleen säännöillä (esim. portaat kytketty päälle). */
    requantize() { if (cur !== o.rest) set(pick(cur)); shown = ''; },
    attach(r) { row = r; render(cur); },
    off() { set(o.rest); },
    update(st, ready) {
      if (row) row.classList.toggle('idle', !!o.needsLoop && !ready);   // himmeä vain, jos tarvitsee loopin
      if (o.needsLoop) {
        input.disabled = !ready;
        // moottori palauttaa lepoarvon, kun kaikki loopit tyhjennetään
        if (!ready && cur !== o.rest) { cur = o.rest; render(cur); }
      }
      const now = o.live ? o.live(st) : cur;
      const txt = o.format(Math.abs(now - cur) < 0.005 ? cur : now);
      if (txt !== shown) { shown = txt; value.textContent = txt; }
    },
  };
}

// ------------------------------------------------------------------------- Speed
/** Nopeus luettavaksi: 1.00×, ◀ 0.50× (taaksepäin), ■ 0× (pysähdyksissä). */
export function formatSpeed(v) {
  if (Math.abs(v) < 0.005) return '■ 0×';
  return (v < 0 ? '◀ ' : '') + Math.abs(v).toFixed(2) + '×';
}

// Portaat: nopeus muuttuu 5 BPM:n askelin loopin perustempon ympärillä (1× osuu aina
// askeleelle). Valinta muistetaan tällä laitteella.
export const SPEED_STEP_BPM = 5;
const STEP_KEY = 'loopper.speedSteps';
export function quantizeSpeed(v, bpm, step = SPEED_STEP_BPM) {
  if (!(bpm > 0)) return v;
  const a = Math.abs(v);
  if (a < 0.03) return 0;
  const k = Math.round((a - 1) * bpm / step);
  const q = Math.max(0, 1 + k * step / bpm);
  return Math.min(2, q) * (v < 0 ? -1 : 1);
}

const speed = (engine) => {
  let steps = localStorage.getItem(STEP_KEY) === '1';
  let bpm = 0;                                     // loopin perustempo 1×:llä
  const ctl = bipolar(engine, {
    key: 'speed', min: -2, max: 2, rest: 1, origin: 0, detents: [-1, 0, 1], snap: 0.06,
    ticks: ['2', '1', '0', '1', '2'], negClass: 'rev',
    name: 'Nopeus: vasen = taaksepäin, keskellä pysähdys, oikea = eteenpäin',
    restName: 'normaali nopeus (1×)',
    quantize: (v) => (steps ? quantizeSpeed(v, bpm) : v),
    // portailla lukema näyttää lähimmän portaan (liukuman väliarvot eivät vilku)
    format: (v) => {
      if (!steps || !(bpm > 0)) return formatSpeed(v);
      const q = quantizeSpeed(v, bpm);
      return q === 0 ? '■ 0 BPM' : (q < 0 ? '◀ ' : '') + Math.round(Math.abs(q) * bpm) + ' BPM';
    },
    live: (st) => {
      if (st.met && st.master) bpm = st.met.bpm;
      return st.spd ? st.spd.now : 1;               // lukema näyttää liukuman
    },
    needsLoop: true,
  });
  const opt = document.createElement('button');
  opt.className = 'm-opt';
  opt.innerHTML = `<span class="m-opt-box" aria-hidden="true"></span><span><span class="m-opt-long">Portaat </span>${SPEED_STEP_BPM} BPM</span>`;
  opt.setAttribute("aria-label", `Portaat ${SPEED_STEP_BPM} BPM`);
  opt.title = `Nopeus muuttuu ${SPEED_STEP_BPM} BPM:n askelin`;
  const show = () => { opt.classList.toggle('on', steps); opt.setAttribute('aria-pressed', String(steps)); };
  opt.addEventListener('click', () => {
    steps = !steps;
    localStorage.setItem(STEP_KEY, steps ? '1' : '0');
    show();
    ctl.requantize();
  });
  show();
  ctl.opt = opt;   // näytetään otsikossa ikonin vieressä
  return ctl;
};

// ------------------------------------------------------------------------ Filter
// -1…1: vasen = low-pass (kirkkaus pois), keskellä ohi, oikea = high-pass (bassot pois).
// Sama taajuuskaava kuin äänimoottorissa (looper-processor.js: filterHz).
const LP_MIN = 120, HP_MAX = 6000, F_TOP = 20000, F_BOTTOM = 20;
export function filterHz(f) {
  return f < 0 ? F_TOP * Math.pow(LP_MIN / F_TOP, -f) : F_BOTTOM * Math.pow(HP_MAX / F_BOTTOM, f);
}
const hz = (x) => (x >= 1000 ? (x / 1000).toFixed(x >= 10000 ? 0 : 1) + ' kHz' : Math.round(x) + ' Hz');
export function formatFilter(f) {
  if (Math.abs(f) < 0.005) return 'Ohi';
  return (f < 0 ? 'LP ' : 'HP ') + hz(filterHz(f));
}

const filter = (engine) => bipolar(engine, {
  key: 'filter', min: -1, max: 1, rest: 0, detents: [0], snap: 0.04,
  ticks: ['LP', '', '0', '', 'HP'],
  name: 'Filter: vasen = low-pass (pehmentää diskantin), keskellä ohi, oikea = high-pass (poistaa bassot)',
  restName: 'suodatus pois',
  format: formatFilter,
});

// ----------------------------------------------------------------------- Dropper
// -1…1: vasen = satunnaisia katkoja, keskellä ohi, oikea = loopin tahtiin toistuva kuvio.
// Mitä kauemmas keskeltä, sitä tiheämpiä ja lyhyempiä katkoja; ääripäissä ääni murenee.
export function formatDropper(d) {
  if (Math.abs(d) < 0.005) return 'Ohi';
  return Math.round(Math.abs(d) * 100) + ' %';   // tila (satunnainen / kuvio) näkyy asteikossa
}

const dropper = (engine) => bipolar(engine, {
  key: 'dropper', min: -1, max: 1, rest: 0, detents: [0], snap: 0.04,
  ticks: ['Satunnainen', '', '0', '', 'Kuvio'],
  name: 'Dropper: vasen = satunnaisia katkoja, keskellä ohi, oikea = toistuva kuvio. Reunoilla ääni murenee.',
  restName: 'katkot pois',
  format: formatDropper,
});

// -------------------------------------------------------------------------- Tape
// 0…1: ehjästä rikkinäiseen nauhuriin. Huojunta, värinä, saturaatio, diskantin
// katoaminen, tason heittely ja kohina kasvavat kaikki saman liu'un mukana.
export function formatTape(a) {
  return a < 0.005 ? 'Ehjä' : Math.round(a * 100) + ' %';
}

const tape = (engine) => bipolar(engine, {
  key: 'tape', min: 0, max: 1, rest: 0, detents: [0], snap: 0.02,
  ticks: ['Ehjä', '', '', '', 'Rikki'],
  name: 'Tape: vasen = ehjä nauha, oikealle mentäessä nauhurin häiriöt kasvavat',
  restName: 'ehjä nauha',
  format: formatTape,
});

// --------------------------------------------------------------------- Stretcher
// -1…1 → kerroin 4^x: vasen = hitaampi (¼×), keskellä ohi, oikea = nopeampi (4×).
// Tempo muuttuu, sävelkorkeus pysyy (rakeinen aikavenytys äänimoottorissa).
export function formatStretch(f) {
  if (Math.abs(f - 1) < 0.005) return 'Ohi';
  return f < 1 ? (1 / f).toFixed(2) + '× hitaampi' : f.toFixed(2) + '× nopeampi';
}

const stretcher = (engine) => bipolar(engine, {
  key: 'stretch', min: -1, max: 1, rest: 0, detents: [-1, -0.5, 0, 0.5, 1], snap: 0.04,
  ticks: ['¼×', '½×', '1×', '2×', '4×'],
  name: 'Stretcher: vasen = hitaampi, keskellä ohi, oikea = nopeampi. Sävelkorkeus pysyy.',
  restName: 'normaali tempo (1×)',
  format: (x) => formatStretch(Math.pow(4, x)),
  live: (st) => (st.spd && st.spd.str ? Math.log(st.spd.str) / Math.log(4) : 0),
  needsLoop: true,
});

export const MODS = [
  { id: 'speed', icon: 'speed', name: 'Speed', create: speed },
  { id: 'filter', icon: 'filter', name: 'Filter', create: filter },
  { id: 'dropper', icon: 'dropper', name: 'Dropper', create: dropper },
  { id: 'tape', icon: 'tape', name: 'Tape', create: tape },
  { id: 'stretch', icon: 'stretch', name: 'Stretcher', create: stretcher },
];

// ------------------------------------------------------------------ osio
export class MasterView {
  /** active: päällä olevat modifierit (id:t valintajärjestyksessä); onChange(ids) tallentaa. */
  constructor(engine, { active = [], onChange, onFull } = {}) {
    this.engine = engine;
    this.onChange = onChange;
    this.onFull = onFull;
    this.active = [];            // [{ mod, ctl, row }]
    this.ready = null;

    const el = document.createElement('section');
    el.className = 'master';
    el.setAttribute('aria-label', 'Master-modifierit: vaikuttavat kaikkiin raitoihin');
    el.innerHTML = `
      <div class="m-bar">
        <span class="m-ico" title="Master-modifierit: vaikuttavat kaikkiin raitoihin" aria-hidden="true">${icons.master}</span>
        <div class="m-chips" role="group" aria-label="Valitse enintään ${MAX_ACTIVE} modifieria"></div>
        <span class="m-count" aria-hidden="true"></span>
      </div>
      <div class="m-slots"></div>`;
    this.el = el;
    this.chipsEl = el.querySelector('.m-chips');
    this.slotsEl = el.querySelector('.m-slots');
    this.countEl = el.querySelector('.m-count');
    this.chips = new Map();
    for (const mod of MODS) {
      const b = document.createElement('button');
      b.className = 'm-chip';
      b.setAttribute('aria-pressed', 'false');
      b.setAttribute('aria-label', `${mod.name}: päälle / pois`);
      b.title = `${mod.name}: päälle / pois`;
      b.innerHTML = icons[mod.icon];
      b.addEventListener('click', () => this.toggle(mod.id, true));
      this.chipsEl.append(b);
      this.chips.set(mod.id, b);
    }
    for (const id of active) this.toggle(id, false);
    this.renderChips();
  }

  isOn(id) { return this.active.some((a) => a.mod.id === id); }

  /** Modifier päälle/pois. Jo MAX_ACTIVE päällä: uusi ei mahdu, osio hytkähtää. */
  toggle(id, save) {
    const mod = MODS.find((m) => m.id === id);
    if (!mod) return;
    const i = this.active.findIndex((a) => a.mod.id === id);
    if (i >= 0) {
      const a = this.active[i];
      a.ctl.off();                       // pois = ohitus
      a.row.remove();
      this.active.splice(i, 1);
    } else {
      if (this.active.length >= MAX_ACTIVE) {
        this.nudge();
        if (this.onFull) this.onFull();
        return;
      }
      const ctl = mod.create(this.engine);
      const row = document.createElement('div');
      row.className = 'm-slot';
      row.dataset.mod = mod.id;
      const head = document.createElement('div');
      head.className = 'm-slot-head';
      head.innerHTML = `<span class="m-slot-ico">${icons[mod.icon]}</span><span class="m-slot-name">${mod.name}</span>`;
      if (ctl.opt) head.append(ctl.opt);
      const body = document.createElement('div');
      body.className = 'm-slot-body';
      body.append(ctl.el);
      const val = document.createElement('div');
      val.className = 'm-slot-val';
      val.append(ctl.value);
      row.append(head, body, val);
      this.slotsEl.append(row);
      ctl.attach(row);
      this.active.push({ mod, ctl, row });
      if (this.lastState) ctl.update(this.lastState, !!this.lastState.master);
    }
    this.renderChips();
    if (save && this.onChange) this.onChange(this.active.map((a) => a.mod.id));
  }

  renderChips() {
    const full = this.active.length >= MAX_ACTIVE;
    for (const [id, b] of this.chips) {
      const on = this.isOn(id);
      b.classList.toggle('on', on);
      b.classList.toggle('full', full && !on);
      b.setAttribute('aria-pressed', String(on));
    }
    this.el.classList.toggle('has-active', this.active.length > 0);
    this.countEl.textContent = `${this.active.length}/${MAX_ACTIVE}`;
  }

  /** Lyhyt huomautus liikkeellä (esim. nauhoitus estetty, paikat täynnä). */
  nudge() {
    this.el.classList.remove('nudge');
    void this.el.offsetWidth;
    this.el.classList.add('nudge');
    this.el.addEventListener('animationend', () => this.el.classList.remove('nudge'), { once: true });
  }

  /** Kutsutaan joka ruudulla. */
  update(st) {
    this.lastState = st;
    const ready = !!st.master;
    if (ready !== this.ready) { this.ready = ready; this.el.classList.toggle('idle', !ready); }
    for (const a of this.active) a.ctl.update(st, ready);
  }
}
