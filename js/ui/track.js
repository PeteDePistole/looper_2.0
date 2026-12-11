// Yksi raita: tila, aaltomuoto ja ohjaimet – pelkillä kuvakkeilla.
import { ST } from '../audio/engine.js';
import { icons } from './icons.js';

const STATE_NAME = ['empty', 'rec', 'closing', 'play', 'dub', 'stop'];
// Saavutettavat nimet (ruudunlukija + vihje hiiren alla), eivät näy ruudulla.
const STATUS_NAME = ['Tyhjä', 'Nauhoittaa', 'Sulkeutuu', 'Soi', 'Dubbaa', 'Pysäytetty'];
const STATUS_ICON = ['empty', 'rec', 'wait', 'play', 'dub', 'stop'];
const MAIN = [
  { icon: 'rec', name: 'Nauhoita' },
  { icon: 'check', name: 'Sulje loop' },
  { icon: 'wait', name: 'Odota' },
  { icon: 'dub', name: 'Dubbaa' },
  { icon: 'check', name: 'Lopeta dubbaus' },
  { icon: 'play', name: 'Soita' },
];
const HOLD_MS = 900;
// Smooth Speed: säädin -2…2, loukut (snap) normaaliin, pysähdykseen ja taaksepäin normaaliin
const SPEED_DETENTS = [-1, 0, 1];
const SPEED_SNAP = 0.06;

/** Nopeus luettavaksi: 1.00×, ◀ 0.50× (taaksepäin), ■ (pysähdyksissä). */
export function formatSpeed(v) {
  if (Math.abs(v) < 0.005) return '■ 0×';
  return (v < 0 ? '◀ ' : '') + Math.abs(v).toFixed(2) + '×';
}

function iconButton(cls, name, iconName, extra = '') {
  return `<button class="${cls}" aria-label="${name}" title="${name}">${extra}${icons[iconName]}</button>`;
}

export class TrackView {
  constructor(i, engine, { onOpen, onLocked }) {
    this.i = i;
    this.engine = engine;
    this.onLocked = onLocked;
    // smooth: Smooth Speed -modifier käytössä (näyttää säätimen); speed = nopeus
    this.params = { vol: 0.8, pan: 0, mute: false, solo: false, layers: 0.92, sync: true, smooth: false, speed: 1 };
    this.lastKey = '';
    this.locked = false;
    this.size = { w: 0, h: 0, dpr: 1 };
    this.colors = null;

    const el = document.createElement('section');
    el.className = 'track';
    el.dataset.state = 'empty';
    el.setAttribute('aria-label', `Raita ${i + 1}`);
    el.innerHTML = `
      <header class="t-head">
        <span class="t-num" aria-hidden="true">${i + 1}</span>
        ${iconButton('t-more', `Raidan ${i + 1} asetukset`, 'more')}
        <span class="t-status" role="status">${icons.empty}</span>
        <span class="t-meta"></span>
      </header>
      <div class="t-wave"><canvas aria-hidden="true"></canvas></div>
      <div class="t-mod" hidden>
        ${iconButton('b-sm mod-reset', 'Smooth Speed – palauta normaali nopeus', 'speed')}
        <div class="spd">
          <input class="spd-in" type="range" min="-2" max="2" step="0.01" value="1"
            aria-label="Nopeus: vasen = taaksepäin, keskellä pysähdys, oikea = eteenpäin"
            title="Nopeus: vasen = taaksepäin, keskellä pysähdys, oikea = eteenpäin. Kaksoisnapautus palauttaa 1×.">
          <div class="spd-ticks" aria-hidden="true"><span>2</span><span>1</span><span>0</span><span>1</span><span>2</span></div>
        </div>
        <output class="spd-val" aria-live="off">1.00×</output>
      </div>
      <div class="t-ctrl">
        <div class="t-main">
          ${iconButton('b-main', 'Nauhoita', 'rec')}
          ${iconButton('b-stop', 'Stop – pidä pohjassa tyhjentääksesi', 'stop', '<span class="hold"></span>')}
        </div>
        <div class="t-sub">
          ${iconButton('b-sm undo', 'Kumoa kerros', 'undo')}
          ${iconButton('b-sm redo', 'Palauta kerros', 'redo')}
          ${iconButton('b-sm b-tog mute', 'Mykistä', 'mute')}
          ${iconButton('b-sm b-tog solo', 'Soolo', 'solo')}
          <span class="vol-ico" aria-hidden="true">${icons.volume}</span>
          <input class="vol" type="range" min="0" max="1" step="0.01" value="0.8" aria-label="Voimakkuus" title="Voimakkuus">
        </div>
      </div>`;
    this.el = el;
    const $ = (s) => el.querySelector(s);
    this.canvas = $('canvas');
    this.g = this.canvas.getContext('2d');
    this.mainBtn = $('.b-main');
    this.stopBtn = $('.b-stop');
    this.statusEl = $('.t-status');
    this.metaEl = $('.t-meta');
    this.undoBtn = $('.undo');
    this.redoBtn = $('.redo');
    this.muteBtn = $('.mute');
    this.soloBtn = $('.solo');
    this.volEl = $('.vol');

    // Pääpainike ja stop reagoivat heti kosketukseen (ajoitus).
    const tapMain = () => {
      if (this.locked) { if (this.onLocked) this.onLocked(); return; }
      this.engine.tap(i);
    };
    this.mainBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); tapMain(); });
    this.mainBtn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tapMain(); }
    });
    this.setupStop();
    this.undoBtn.addEventListener('click', () => this.engine.undo(i));
    this.redoBtn.addEventListener('click', () => this.engine.redo(i));
    this.muteBtn.addEventListener('click', () => this.set('mute', !this.params.mute));
    this.soloBtn.addEventListener('click', () => this.set('solo', !this.params.solo));
    this.volEl.addEventListener('input', () => this.set('vol', parseFloat(this.volEl.value)));
    $('.t-more').addEventListener('click', () => onOpen(i));

    this.setupSpeed();

    new ResizeObserver(() => this.resize()).observe($('.t-wave'));
    this.setupHold($('.t-wave'));
  }

  // Aallon painaminen: muut raidat hiljenevät niin kauan kuin aalto on pohjassa.
  // Jokainen raita seuraa omaa kosketustaan, joten useita voi pitää pohjassa yhtä aikaa.
  setupHold(wave) {
    let pid = null;
    const release = (e) => {
      if (pid === null || (e && e.pointerId !== pid)) return;
      pid = null;
      wave.classList.remove('held');
      this.engine.setParam(this.i, 'hold', false);
    };
    wave.addEventListener('pointerdown', (e) => {
      if (pid !== null) return;
      e.preventDefault();
      pid = e.pointerId;
      try { wave.setPointerCapture(pid); } catch { /* ei kaappausta */ }
      wave.classList.add('held');
      this.engine.setParam(this.i, 'hold', true);
    });
    wave.addEventListener('pointerup', release);
    wave.addEventListener('pointercancel', release);
    wave.addEventListener('lostpointercapture', release);
    wave.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // Smooth Speed: keskeltä jaettu liuku. Vasen puoli = taaksepäin, keskellä pysähdys,
  // oikea = eteenpäin, päädyt = tuplanopeus. Loukut 1×, 0 ja -1× kohdalla;
  // kaksoisnapautus tai kuvake palauttaa normaalin nopeuden.
  setupSpeed() {
    const $ = (s) => this.el.querySelector(s);
    this.modEl = $('.t-mod');
    this.spdIn = $('.spd-in');
    this.spdVal = $('.spd-val');
    this.spdShown = null;
    this.spdIn.addEventListener('input', () => {
      let v = parseFloat(this.spdIn.value);
      for (const d of SPEED_DETENTS) if (Math.abs(v - d) < SPEED_SNAP) v = d;
      this.set('speed', v);
    });
    this.spdIn.addEventListener('dblclick', () => this.set('speed', 1));
    $('.mod-reset').addEventListener('click', () => this.set('speed', 1));
  }

  /** Säätimen ulkoasu: täyttö keskeltä nykyiseen arvoon, taaksepäin eri värillä. */
  renderSpeed(v) {
    const p = (v + 2) / 4 * 100;
    const el = this.modEl;
    el.style.setProperty('--lo', Math.min(50, p) + '%');
    el.style.setProperty('--hi', Math.max(50, p) + '%');
    el.classList.toggle('rev', v < 0);
    el.classList.toggle('off', v === 1);
    if (document.activeElement !== this.spdIn || parseFloat(this.spdIn.value) !== v) this.spdIn.value = v;
  }

  // Stop laukeaa heti. Pohjassa pitäminen ~1 s tyhjentää raidan.
  setupStop() {
    const btn = this.stopBtn;
    let timer = 0;
    const cancel = () => { clearTimeout(timer); btn.classList.remove('holding'); };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.engine.stop(this.i);
      btn.classList.add('holding');
      timer = setTimeout(() => { btn.classList.remove('holding'); this.engine.clear(this.i); }, HOLD_MS);
    });
    btn.addEventListener('pointerup', cancel);
    btn.addEventListener('pointerleave', cancel);
    btn.addEventListener('pointercancel', cancel);
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.engine.stop(this.i); }
    });
  }

  set(key, value) {
    if (key === 'smooth') {
      // Modifier pois = ohitus: raita palaa normaaliin nopeuteen.
      this.params.smooth = !!value;
      this.modEl.hidden = !value;
      if (!value) this.set('speed', 1);
      else this.renderSpeed(this.params.speed);
      return;
    }
    this.params[key] = value;
    this.engine.setParam(this.i, key, value);
    if (key === 'speed') this.renderSpeed(value);
    if (key === 'vol') this.volEl.value = value;
    if (key === 'mute') { this.muteBtn.classList.toggle('on', value); this.muteBtn.setAttribute('aria-pressed', String(value)); }
    if (key === 'solo') { this.soloBtn.classList.toggle('on', value); this.soloBtn.setAttribute('aria-pressed', String(value)); }
  }

  applyParams(p) {
    // Tallennettu sessio ei tunne smooth-lippua: muu kuin normaali nopeus avaa säätimen.
    if (p.smooth === undefined && p.speed !== undefined) p = { ...p, smooth: p.speed !== 1 };
    for (const k of Object.keys(this.params)) if (p[k] !== undefined) this.set(k, p[k]);
    this.set('sync', true); // raita 2 seuraa aina raidan 1 pituutta
  }

  resize() {
    const r = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.size = { w: r.width, h: r.height, dpr };
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.colors = null;
  }

  readColors() {
    const cs = getComputedStyle(this.el);
    const v = (n) => cs.getPropertyValue(n).trim();
    this.colors = { ink: v('--ink'), muted: v('--wave'), line: v('--line'), rec: v('--rec'), dub: v('--dub') };
  }

  /** Lyhyt huomautus: kuvake hytkähtää (esim. lukittu raita). */
  nudge() {
    this.el.classList.remove('nudge');
    void this.el.offsetWidth;
    this.el.classList.add('nudge');
    this.el.addEventListener('animationend', () => this.el.classList.remove('nudge'), { once: true });
  }

  update(t, eng) {
    const sr = eng.sr, master = eng.master;
    this.locked = t.s === ST.EMPTY && !master && this.i !== 0 && eng.tracks[0].s !== ST.REC;

    // Metatieto: vain luvut ja symbolit.
    let meta = '';
    if (t.s === ST.REC && eng.met && eng.met.ci && this.i === 0) {
      meta = `${icons.countin}<b>${eng.met.ci}</b>`;     // esilaskenta
    } else if (t.s === ST.REC) {
      meta = `<b>${(t.rl / sr).toFixed(1)}</b>`;
      // kaikki loopit ovat ensimmäisen loopin mittaisia: näytetään edistyminen
      if (master) meta += `<span class="arrow">/</span><b>${(master / sr).toFixed(2)}</b>`;
    } else if (t.len) {
      meta = `${icons.loop}<b>${(t.len / sr).toFixed(2)}</b>`;
    } else if (this.i === 0 && !master) {
      // määrittää loopin; kiinteä pituus näytetään tahteina
      meta = eng.met && eng.met.bars ? `${icons.grid}<b>${eng.met.bars}</b>` : icons.loop;
    }

    // Smooth Speed: lukema näyttää toteutuvan nopeuden, joten liukuma näkyy.
    if (this.params.smooth) {
      const sp = t.sp != null ? t.sp : this.params.speed;
      const txt = formatSpeed(Math.abs(sp - this.params.speed) < 0.005 ? this.params.speed : sp);
      if (txt !== this.spdShown) { this.spdShown = txt; this.spdVal.textContent = txt; }
    }

    const statusIcon = this.locked ? 'lock' : STATUS_ICON[t.s];
    const statusName = this.locked ? 'Odottaa raitaa 1' : STATUS_NAME[t.s];
    const key = `${t.s}|${meta}|${t.u}|${t.r}|${this.locked}|${t.fx}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.el.dataset.state = STATE_NAME[t.s];
    this.el.classList.toggle('locked', this.locked);
    this.statusEl.innerHTML = icons[statusIcon];
    this.statusEl.title = statusName;
    this.statusEl.setAttribute('aria-label', statusName);
    this.metaEl.innerHTML = meta;
    // Kiinteän pituuden nauhoitus (yksi kierros) sulkeutuu itse: nappi odottaa.
    const m = t.fx ? { icon: 'wait', name: 'Nauhoittaa yhden kierroksen' } : MAIN[t.s];
    this.mainBtn.innerHTML = icons[this.locked ? 'lock' : m.icon];
    this.mainBtn.setAttribute('aria-label', this.locked ? 'Odottaa raitaa 1' : m.name);
    this.mainBtn.title = this.mainBtn.getAttribute('aria-label');
    this.mainBtn.disabled = t.s === ST.CLOSING || !!t.fx;
    this.undoBtn.disabled = !t.u;
    this.redoBtn.disabled = !t.r;
    this.stopBtn.disabled = t.s === ST.EMPTY;
  }

  /** Aaltomuoto: ohuet pylväät, soitettu osa tummempi, ohut toistopää, loop-rajat. */
  draw(t, peaks, history, eng) {
    const { w, h, dpr } = this.size;
    if (!w || !h) return;
    if (!this.colors) this.readColors();
    const C = this.colors;
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    const mid = h / 2;
    const amp = h / 2 - 10;
    const nb = Math.max(16, Math.floor(w / 3.5));
    const step = w / nb;
    const bar = Math.max(1, step * 0.58);
    const px = (b) => b * step;

    g.fillStyle = C.line;
    g.fillRect(0, Math.round(mid), w, 1);

    if (t.s === ST.REC && history) {
      const arr = history.arr, L = arr.length;
      g.fillStyle = C.rec;
      for (let b = 0; b < nb; b++) {
        const v = arr[(history.idx - nb + b + L * 8) % L];
        const bh = Math.max(0.5, Math.sqrt(v) * amp);
        g.fillRect(px(b), mid - bh, bar, bh * 2);
      }
      return;
    }
    if (!peaks || !t.len) return;

    const phase = t.pos / t.len;
    const head = phase * nb;
    const P = peaks.length;
    for (let b = 0; b < nb; b++) {
      const p0 = Math.floor(b * P / nb), p1 = Math.max(p0 + 1, Math.floor((b + 1) * P / nb));
      let v = 0;
      for (let p = p0; p < p1; p++) if (peaks[p] > v) v = peaks[p];
      const bh = Math.max(0.5, Math.sqrt(Math.min(1, v)) * amp);
      g.fillStyle = b < head && t.s !== ST.STOP ? C.ink : C.muted;
      g.fillRect(px(b), mid - bh, bar, bh * 2);
    }
    if (eng.master && t.len > eng.master * 1.01) {
      const n = Math.round(t.len / eng.master);
      g.fillStyle = C.line;
      for (let k = 1; k < n; k++) g.fillRect(Math.round(w * k / n), 0, 1, h);
    }
    if (t.s !== ST.STOP) {
      g.fillStyle = t.s === ST.DUB ? C.dub : C.ink;
      g.fillRect(Math.round(phase * w), 0, 1.5, h);
    }
  }
}
