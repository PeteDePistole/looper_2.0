// Groundhog, The Looper – sovelluksen käynnistys ja käyttöliittymän kokoaminen.
// Käyttöliittymä ei näytä tekstiä: kaikki on kuvakkeita. Nimet ovat aria-label/title-attribuuteissa.
import { Engine, ST, MAX_TRACKS } from './audio/engine.js';
import { TrackView } from './ui/track.js';
import { MasterView } from './ui/master.js';
import { icons } from './ui/icons.js';
import { openSheet, closeSheet, h, slider, segmented, toast, holdButton, iconBtn, section } from './ui/sheet.js';
import { encodeWav, renderSession } from './io/wav.js';
import { openTrimmer } from './ui/trim.js';
import * as store from './io/storage.js';

const engine = new Engine();
const tracks = [];
let master = null;           // master-modifierien osio (MasterView)
let lastState = null;
let stateStamp = 0;
const history = { arr: new Float32Array(512), idx: 0 };
let meterLevel = 0;
let clipHold = 0;
const DEFAULT_PARAMS = { vol: 0.8, pan: 0, mute: false, solo: false, layers: 0.92, sync: true };

// ------------------------------------------------------------ asetukset
const SETTINGS_KEY = 'loopper.settings.v1';
const settings = Object.assign(
  { latencyMs: null, monitor: true, inGain: 1, masterVol: 0.9, theme: 'dark', tracks: 2, inCh: -1, mMods: [] },
  readJSON(SETTINGS_KEY),
);
// Metronomin asetukset säilyvät; päällä/pois ei (sovellus aukeaa aina hiljaisena).
settings.met = Object.assign({ bpm: 120, beats: 4, vol: 0.6, countIn: true, quant: true, bars: 0 }, settings.met);
let metOn = false;

/** Teema: 'dark' (oletus), 'light' tai 'auto' (järjestelmän mukaan). */
function applyTheme(theme) {
  settings.theme = theme;
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  requestAnimationFrame(() => {
    if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    for (const tv of tracks) tv.colors = null;   // aaltomuodot lukevat värit uudelleen
  });
}
applyTheme(settings.theme);
function readJSON(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } }
function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* */ } }

// ------------------------------------------------------------- aloitus
const app = document.getElementById('app');
const splash = document.getElementById('splash');
document.getElementById('start').addEventListener('click', () => boot());

async function boot() {
  splash.classList.add('busy');
  let res;
  engine.preferredDevice = settings.inputId || '';
  engine.inCh = settings.inCh;
  try {
    res = await engine.start({ mic: true });
  } catch (e) {
    console.error(e);
    splash.classList.remove('busy');
    toast('alert', 'Äänen käynnistys epäonnistui', 'warn', 3000);
    return;
  }
  if (settings.latencyMs == null) settings.latencyMs = Math.round(engine.estimateLatency() * 1000);
  applyEngineSettings();

  buildUI();
  splash.classList.add('gone');
  app.hidden = false;
  setTimeout(() => splash.remove(), 500);

  if (res.micError) {
    // Ilman äänituloa ei ole mitä looppaa: avaa äänitulon valinta suoraan.
    console.warn(res.micError);
    toast('alert', 'Äänituloa ei saatu käyttöön', 'warn', 2500);
    openInput();
  } else {
    // Laitetunniste voi vaihtua: etsi tallennettu laite nimellä, jos avautui eri laite.
    await restorePreferredInput();
    toast('input', 'Sisääntulo: ' + (engine.inputLabel || 'yhdistetty'), 'ok');
    await matchInputRate();
  }
  setupInputWatch();
  store.requestPersistence();
  keepAwake();
  requestAnimationFrame(frame);
}

/** Vie tallennetut asetukset äänimoottoriin (käynnistys ja uudelleenkäynnistys). */
function applyEngineSettings() {
  engine.setLatencySeconds(settings.latencyMs / 1000);
  engine.setGlobal('monitor', settings.monitor ? 1 : 0);
  engine.setGlobal('inGain', settings.inGain);
  engine.setGlobal('masterVol', settings.masterVol);
  for (const k of ['bpm', 'beats', 'vol', 'countIn', 'quant', 'bars']) engine.setMet(k, settings.met[k]);
}

/** Rakenna äänimoottori uudelleen nykyiselle äänireitille; loopit säilyvät. */
/**
 * Paras laatu: jos äänitulolaite toimii eri näytetaajuudella kuin äänimoottori,
 * käynnistä moottori uudelleen laitteen taajuudella (loopit säilyvät).
 */
async function matchInputRate() {
  const r = engine.rateMismatch;
  if (!r) return;
  const busy = engine.state && engine.state.tracks.some((t) => t.s === ST.REC || t.s === ST.CLOSING || t.s === ST.DUB);
  if (busy) return;
  await restartAudio(`Sovitetaan näytetaajuus laitteelle: ${r / 1000} kHz`);
}

async function restartAudio(msg = 'Käynnistetään ääni uudelleen') {
  toast('wait', msg);
  try {
    const res = await engine.restart();
    applyEngineSettings();
    if (metOn) engine.setMet('on', true);
    for (const tv of tracks) tv.applyParams(tv.params);
    if (res.micError) toast('alert', 'Sisääntuloa ei saatu käyttöön', 'warn', 2400);
    else toast('check', 'Ääni käynnistetty: ' + (engine.inputLabel || 'ei sisääntuloa'), 'ok');
  } catch (e) {
    console.error(e);
    toast('alert', 'Uudelleenkäynnistys epäonnistui', 'warn', 2400);
  }
  if (inputSheetRefresh) inputSheetRefresh();
}

// ------------------------------------------------------- käyttöliittymä
function ib(cls, name, iconName) {
  return `<button class="${cls}" aria-label="${name}" title="${name}">${icons[iconName]}</button>`;
}

function buildUI() {
  const top = document.getElementById('topbar');
  top.innerHTML = `
    <span class="logo" title="Groundhog, The Looper"><img src="icons/mascot.png" width="512" height="468" alt="Groundhog, The Looper"></span>
    <div class="tb-group" title="Sisääntulo">
      ${ib('icon-btn in-btn', 'Äänitulo: valitse laite', 'input')}
      <div class="meter" aria-label="Sisääntulon taso"><i></i></div>
      ${ib('icon-btn mon', 'Monitori', 'phones')}
    </div>
    <div class="tb-group" title="Loopin pituus">
      <span class="tb-ico">${icons.loop}</span>
      <div class="loopinfo"><b aria-label="Loopin pituus sekunteina"></b><div class="progress"><i></i></div></div>
    </div>
    <div class="spacer"></div>
    <div class="transport">
      ${ib('tbtn add-track', 'Lisää raita', 'plus')}
      ${ib('tbtn play-all', 'Soita kaikki', 'play')}
      ${ib('tbtn stop-all', 'Pysäytä kaikki (pidä pohjassa 1 s)', 'stop')}
      ${ib('tbtn metro', 'Metronomi (pidä pohjassa: asetukset)', 'metronome')}
      <button class="metro-info" aria-label="Metronomin asetukset" title="Metronomin asetukset">
        <b></b><span class="beats"></span>
      </button>
    </div>
    <div class="menu">
      ${ib('icon-btn sessions', 'Sessiot', 'folder')}
      ${ib('icon-btn export', 'Vie WAV', 'share')}
      ${ib('icon-btn settings', 'Asetukset', 'gear')}
    </div>`;

  // Kuljetusnapit laukeavat heti kosketuksesta, jotta pysäytys osuu rytmiin.
  const instant = (sel, fn) => {
    const b = top.querySelector(sel);
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); fn(); });
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  };
  instant('.play-all', () => engine.playAll());
  setupStopAll(top.querySelector('.stop-all'));
  top.querySelector('.add-track').addEventListener('click', () => {
    if (addTrack()) tracks[tracks.length - 1].el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  setupMetroButton(top.querySelector('.metro'));
  top.querySelector('.metro-info').addEventListener('click', openMetronome);
  top.querySelector('.sessions').addEventListener('click', openSessions);
  top.querySelector('.export').addEventListener('click', openExport);
  top.querySelector('.settings').addEventListener('click', openSettings);
  top.querySelector('.mon').addEventListener('click', () => setMonitor(!settings.monitor));
  top.querySelector('.in-btn').addEventListener('click', openInput);
  renderMonitor();

  // Master-modifierit: oma osio loopin 1 yläpuolella, näkyy aina (ei vieri raitojen mukana).
  // Enintään kaksi modifieria päällä yhtä aikaa; valinnat muistetaan.
  master = new MasterView(engine, {
    active: settings.mMods,
    onChange: (ids) => { settings.mMods = ids; saveSettings(); },
    onFull: () => toast('alert', 'Enintään 4 modifieria – kytke ensin jokin pois', 'warn'),
  });
  document.getElementById('master-slot').replaceWith(master.el);

  const want = Math.max(1, Math.min(MAX_TRACKS, settings.tracks));
  while (tracks.length < want) addTrack(false);

  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (settings.theme === 'auto') applyTheme('auto');
  });

  engine.addEventListener('state', (e) => { lastState = e.detail; stateStamp = performance.now(); });
  engine.addEventListener('notice', (e) => {
    if (e.detail === 'first') pointToFirst();
    else if (e.detail === 'busy') toast('wait', 'Edellinen nauhoitus sulkeutuu vielä', 'warn');
    else if (e.detail === 'maxlen') toast('latency', 'Enimmäispituus täyttyi, loop suljettiin', 'warn');
    else if (e.detail === 'speed') { toast('speed', 'Palauta master-nopeus 1× ennen nauhoitusta', 'warn'); if (master) master.nudge(); }
    else if (e.detail === 'stretch') { toast('stretch', 'Palauta Stretcher 1×:aan ennen nauhoitusta', 'warn'); if (master) master.nudge(); }
  });
  setupKeyboard();
}

/** Lisää raita näkyviin (moottorissa raidat ovat valmiina). Palauttaa true, jos lisättiin. */
function addTrack(save = true) {
  if (tracks.length >= MAX_TRACKS) { toast('alert', `Enintään ${MAX_TRACKS} raitaa`, 'warn'); return false; }
  const i = tracks.length;
  const tv = new TrackView(i, engine, { onOpen: openTrack, onLocked: pointToFirst });
  tracks.push(tv);
  const list = document.getElementById('tracks');
  list.append(tv.el);
  layoutTracks();
  const add = document.querySelector('.add-track');
  if (add) add.disabled = tracks.length >= MAX_TRACKS;
  if (save) { settings.tracks = tracks.length; saveSettings(); }
  return true;
}

/** Raidat jakavat tilan; yli 3 raitaa: raidoilla on vähimmäiskorkeus ja lista vierii. */
function layoutTracks() {
  const list = document.getElementById('tracks');
  list.style.setProperty('--n', tracks.length);
  list.classList.toggle('many', tracks.length > 3);
}

/** Poista raita i. Seuraavat raidat siirtyvät ylöspäin asetuksineen. */
function removeTrack(i) {
  if (tracks.length <= 1 || i >= tracks.length) return;
  engine.removeTrack(i);
  const params = tracks.map((tv) => ({ ...tv.params }));
  params.splice(i, 1);
  const list = document.getElementById('tracks');
  for (const tv of tracks) tv.el.remove();
  tracks.length = 0;
  for (const p of params) { addTrack(false); tracks[tracks.length - 1].applyParams(p); }
  layoutTracks();
  settings.tracks = tracks.length;
  saveSettings();
  toast('x', `Raita ${i + 1} poistettu`);
}

/** Raita 1 määrittää loopin: muistutetaan siitä liikkeellä, ei tekstillä. */
function pointToFirst() {
  tracks[0].nudge();
  toast('lock', 'Aloita raidasta 1', 'warn');
}

function setMonitor(v) {
  settings.monitor = v;
  engine.setGlobal('monitor', v ? 1 : 0);
  saveSettings();
  renderMonitor();
}
function renderMonitor() {
  const mon = document.querySelector('.mon');
  if (!mon) return;
  mon.classList.toggle('on', settings.monitor);
  mon.setAttribute('aria-pressed', String(settings.monitor));
}

// ------------------------------------------------------------- piirto
let lastT = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;
  const st = lastState;
  if (st) {
    // edetyt näytteet edellisestä tilasta; master Smooth Speed hidastaa tai kääntää toiston
    const el = (now - stateStamp) / 1000 * st.sr * (st.spd && !st.halted ? (st.spd.pos != null ? st.spd.pos : st.spd.now) : 1);
    history.arr[history.idx] = st.inPeak;
    history.idx = (history.idx + 1) % history.arr.length;
    meterLevel = Math.max(st.inPeak, meterLevel * Math.pow(0.04, dt));
    if (st.inPeak > 0.98) clipHold = 1.2;
    clipHold = Math.max(0, clipHold - dt);

    for (let i = 0; i < tracks.length; i++) {
      const t = st.tracks[i];
      const est = { ...t };
      const moving = t.s === ST.PLAY || t.s === ST.DUB || t.s === ST.CLOSING;
      if (moving && t.len) est.pos = (((t.pos + el) % t.len) + t.len) % t.len;
      if (t.s === ST.REC) est.rl = t.rl + el;
      tracks[i].update(est, st);
      tracks[i].draw(est, engine.peaks[i], history, st);
    }
    drawMeter();
    drawLoop(st, el);
    drawMetro(st);
    if (master) master.update(st);
  }
  requestAnimationFrame(frame);
}

function drawMeter() {
  const m = document.querySelector('.meter');
  if (!m) return;
  const db = 20 * Math.log10(Math.max(meterLevel, 1e-5));
  const norm = Math.min(1, Math.max(0, (db + 48) / 48));
  m.firstElementChild.style.width = (norm * 100).toFixed(1) + '%';
  m.classList.toggle('clip', clipHold > 0);
}

let loopTxt = null;
function drawLoop(st, el) {
  const bar = document.querySelector('.progress i');
  const txtEl = document.querySelector('.loopinfo b');
  if (!bar) return;
  let txt = '', ph = 0;
  if (st.master) {
    txt = (st.master / st.sr).toFixed(2);
    const mt = st.mt >= 0 ? st.tracks[st.mt] : null;
    if (mt && mt.len) {
      const moving = mt.s === ST.PLAY || mt.s === ST.DUB;
      ph = ((((mt.pos + (moving ? el : 0)) % st.master) + st.master) % st.master) / st.master;
    } else {
      ph = st.halted ? 0 : ((st.frame + el) % st.master) / st.master;
    }
  }
  if (txt !== loopTxt) { loopTxt = txt; txtEl.textContent = txt; }
  bar.style.width = (ph * 100).toFixed(2) + '%';
}

// ------------------------------------------------------------- äänitulo
let inputSheetRefresh = null;
let knownInputs = null;     // laitetunnisteet, jotta uusi kytketty laite huomataan

const deviceName = (d, k) => d.label || `Äänitulo ${k + 1}`;

/** Ota laite käyttöön ja muista se (tunniste ja nimi, koska tunniste voi vaihtua). */
async function selectInput(dev) {
  try {
    const label = await engine.openMic(dev ? dev.deviceId : '');
    settings.inputId = engine.inputDeviceId || (dev ? dev.deviceId : '');
    settings.inputLabel = label || (dev ? dev.label : '');
    engine.preferredDevice = settings.inputId;
    saveSettings();
    markNewInput(false);
    toast('input', 'Sisääntulo: ' + (label || 'yhdistetty'), 'ok');
    await matchInputRate();
  } catch (e) {
    console.warn(e);
    toast('alert', 'Laitetta ei saatu käyttöön', 'warn', 2400);
  }
  if (inputSheetRefresh) inputSheetRefresh();
}

async function restorePreferredInput() {
  if (!settings.inputLabel || engine.inputLabel === settings.inputLabel) return;
  const list = await engine.listInputs().catch(() => []);
  const dev = list.find((d) => d.label === settings.inputLabel);
  if (dev) {
    try { await engine.openMic(dev.deviceId); settings.inputId = engine.inputDeviceId; saveSettings(); } catch { /* jää oletukseen */ }
  }
}

function markNewInput(on) {
  const b = document.querySelector('.in-btn');
  if (b) b.classList.toggle('new', on);
}

/** Seuraa laitteiden kytkemistä: tallennettu laite otetaan takaisin käyttöön, uusi merkitään. */
function setupInputWatch() {
  const md = navigator.mediaDevices;
  if (!md || !md.addEventListener) return;
  engine.listInputs().then((l) => { knownInputs = new Set(l.map((d) => d.deviceId)); }).catch(() => {});
  md.addEventListener('devicechange', async () => {
    const list = await engine.listInputs().catch(() => []);
    const fresh = knownInputs ? list.filter((d) => !knownInputs.has(d.deviceId)) : [];
    knownInputs = new Set(list.map((d) => d.deviceId));
    const saved = settings.inputLabel && list.find((d) => d.label === settings.inputLabel);
    if (saved && engine.hasMic && (engine.inputLost || engine.inputLabel !== saved.label)) {
      await selectInput(saved);                       // esim. OP-Z kytketty takaisin
    } else if (fresh.length) {
      markNewInput(true);                             // uusi laite: kuvake vilkkuu
    }
    if (inputSheetRefresh) inputSheetRefresh();
  });
  engine.addEventListener('inputstate', () => { if (inputSheetRefresh) inputSheetRefresh(); });
  // iOS keskeyttää äänen reitin vaihtuessa ('interrupted'): jatketaan seuraavasta kosketuksesta.
  window.addEventListener('pointerdown', () => {
    if (engine.ctx && engine.ctx.state !== 'running' && engine.ctx.state !== 'closed') engine.ctx.resume().catch(() => {});
  }, true);
  engine.addEventListener('inputlost', () => {
    toast('alert', 'Sisääntulo irrotettu', 'warn', 2400);
    markNewInput(true);
    if (inputSheetRefresh) inputSheetRefresh();
  });
}

function openInput() {
  markNewInput(false);
  openSheet('input', 'Äänitulo', (body, sheet) => {
    const list = h('div', { class: 'devlist', role: 'radiogroup', 'aria-label': 'Äänitulolaitteet' });
    const status = h('p', { class: 'hint' });

    const render = async () => {
      let devs = [];
      try { devs = await engine.listInputs(); } catch { /* ei tukea */ }
      list.innerHTML = '';
      const named = devs.some((d) => d.label);
      if (!engine.hasMic || !named) {
        // Ilman käyttölupaa selain ei kerro laitteiden nimiä.
        list.append(iconBtn('input', 'Salli äänitulo', () => selectInput(null), 'btn icon primary', 'Salli äänitulo'));
      }
      devs.forEach((d, k) => {
        const active = engine.hasMic && (d.deviceId === engine.inputDeviceId || (!!d.label && d.label === engine.inputLabel));
        const b = h('button', {
          class: 'dev' + (active ? ' on' : ''), role: 'radio', 'aria-checked': String(active),
          title: deviceName(d, k),
          html: `${icons.input}<span class="dev-name">${escapeHtml(deviceName(d, k))}</span>${active ? icons.check : ''}`,
        });
        b.addEventListener('click', () => { if (!active) selectInput(d); });
        list.append(b);
      });
      if (!devs.length) list.append(h('p', { class: 'hint' }, 'Äänitulolaitteita ei löytynyt.'));
      status.textContent = !engine.hasMic ? 'Äänitulo ei ole käytössä.'
        : engine.inputLost ? `Irrotettu: ${engine.inputLabel || 'laite'}. Kytke uudelleen tai valitse toinen.`
        : 'Käytössä: ' + (engine.inputLabel || 'oletuslaite');
    };
    // Signaali ja vianetsintä: laitteen kanavat suoraan virrasta + taso looperiin.
    const meterW = (p) => Math.min(100, Math.max(0, (20 * Math.log10(Math.max(p, 1e-5)) + 60) / 60 * 100)).toFixed(1) + '%';
    const level = h('div', { class: 'meter lg', 'aria-label': 'Taso looperiin' }, h('i'));
    const levelDb = h('span', { class: 'val' }, '');
    const chans = h('div', { class: 'chans', 'aria-label': 'Laitteen kanavat' });
    const chanSel = h('div', { class: 'stack' });
    const info = h('p', { class: 'diag' });
    let chanCount = 0;
    const buildChans = (n) => {
      chanCount = n;
      chans.innerHTML = '';
      for (let c = 0; c < n; c++) chans.append(h('div', { class: 'chan' }, h('span', {}, String(c + 1)), h('div', { class: 'meter' }, h('i'))));
      chanSel.innerHTML = '';
      if (n > 2) {
        const opts = [{ value: -1, name: 'Kanavat automaattisesti', label: 'Auto' }];
        for (let k = 0; k < Math.min(8, n); k += 2) opts.push({ value: k, name: `Kanavat ${k + 1}–${k + 2}`, label: `${k + 1}–${k + 2}` });
        chanSel.append(
          h('p', { class: 'hint' }, 'Laitteessa on useita kanavia. Valitse pari, jossa syntikan ääni kulkee.'),
          segmented(opts, settings.inCh, (v) => { settings.inCh = v; engine.setInputChannels(v); saveSettings(); }),
        );
      }
    };
    let peak = 0;
    const chPeaks = new Float32Array(8);
    const tick = setInterval(() => {
      const p = lastState ? lastState.inPeak : 0;
      peak = Math.max(p, peak * 0.85);
      const db = 20 * Math.log10(Math.max(peak, 1e-5));
      level.firstElementChild.style.width = meterW(peak);
      levelDb.textContent = peak > 1e-5 ? db.toFixed(0) + ' dB' : '−∞';
      const s = engine.inputInfo();
      const n = engine.hasMic ? Math.max(2, Math.min(8, s.channelCount || 2)) : 0;
      if (n !== chanCount) buildChans(n);
      engine.channelLevels(n).forEach((v, c) => {
        chPeaks[c] = Math.max(v, chPeaks[c] * 0.85);
        const bar = chans.children[c] && chans.children[c].querySelector('i');
        if (bar) bar.style.width = meterW(chPeaks[c]);
      });
      const ctxTxt = { running: 'käynnissä', suspended: 'pysähtynyt', interrupted: 'keskeytetty' }[s.ctxState] || s.ctxState;
      info.textContent = [
        s.sampleRate ? `Laite ${s.sampleRate} Hz` : null,
        s.channelCount ? `${s.channelCount} kan.` : null,
        s.readyState === 'live' ? (s.muted ? 'mykistetty' : 'aktiivinen') : (engine.hasMic ? 'päättynyt' : null),
        `Ääni ${s.ctxRate} Hz / 32-bit float, ${ctxTxt}`,
        s.sampleRate ? (s.sampleRate === s.ctxRate ? 'ei taajuusmuunnosta' : 'taajuusmuunnos käytössä') : null,
      ].filter(Boolean).join(' · ');
    }, 100);

    inputSheetRefresh = render;
    sheet.onClose = () => { inputSheetRefresh = null; clearInterval(tick); };

    // Tulotaso: otsikko ja dB-lukema samalla rivillä, säädin alla.
    const gainSlider = slider({
      bare: true, name: 'Tulotaso (dB)', min: 0, max: 2, step: 0.01, value: settings.inGain,
      format: (v) => (v === 0 ? '−∞' : (20 * Math.log10(v)).toFixed(1)) + ' dB',
      onInput: (v) => { settings.inGain = v; engine.setGlobal('inGain', v); saveSettings(); },
    });
    const gainHead = section('gain', 'Tulotaso');
    gainHead.append(gainSlider.valueEl);

    const restartBtn = iconBtn('refresh', 'Käynnistä ääni uudelleen (loopit säilyvät)', async () => {
      restartBtn.disabled = true;
      await restartAudio();
      restartBtn.disabled = false;
    }, 'btn icon', 'Käynnistä ääni uudelleen');

    body.append(
      section('input', 'Laite'),
      status,
      list,
      h('div', { class: 'row' },
        iconBtn('refresh', 'Päivitä laitelista', () => render(), 'btn icon', 'Päivitä lista'),
        iconBtn('input', 'Yhdistä valittu laite uudelleen', () => {
          engine.listInputs().then((l) => selectInput(l.find((d) => d.deviceId === engine.inputDeviceId || d.label === engine.inputLabel) || null));
        }, 'btn icon', 'Yhdistä uudelleen')),
      h('hr'),
      section('gain', 'Signaali'),
      chans,
      chanSel,
      info,
      h('div', { class: 'row' }, restartBtn),
      h('hr'),
      gainHead,
      gainSlider,
    );
    render();
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ------------------------------------------------------------- metronomi
function setMetOn(v) {
  metOn = v;
  engine.setMet('on', v);
  const b = document.querySelector('.metro');
  b.classList.toggle('on', v);
  b.setAttribute('aria-pressed', String(v));
  if (metSheetSync) metSheetSync();
}

function setMet(key, v) {
  settings.met[key] = v;
  engine.setMet(key, v);
  saveSettings();
}

/** Napautus: päälle/pois. Pitkä painallus: asetukset. */
function setupMetroButton(b) {
  let timer = 0, long = false;
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    long = false;
    timer = setTimeout(() => { long = true; openMetronome(); }, 550);
  });
  const end = (fire) => {
    if (!timer) return;
    clearTimeout(timer); timer = 0;
    if (fire && !long) setMetOn(!metOn);
  };
  b.addEventListener('pointerup', () => end(true));
  b.addEventListener('pointerleave', () => end(false));
  b.addEventListener('pointercancel', () => end(false));
  b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setMetOn(!metOn); } });
}

let metroKey = '';
function drawMetro(st) {
  const m = st.met;
  if (!m) return;
  const key = `${Math.round(m.bpm * 10)}|${m.beats}|${m.on ? m.beat : -1}|${m.ci}`;
  if (key === metroKey) return;
  const beatsChanged = metroKey.split('|')[1] !== String(m.beats);
  metroKey = key;
  const info = document.querySelector('.metro-info');
  if (!info) return;
  info.querySelector('b').textContent = m.ci ? m.ci : formatBpm(m.bpm);
  info.classList.toggle('count', m.ci > 0);
  const dots = info.querySelector('.beats');
  if (beatsChanged) dots.innerHTML = '<i></i>'.repeat(m.beats);
  dots.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', m.on && k === m.beat));
  if (metSheetSync) metSheetSync(m);
}

function formatBpm(v) { return Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1); }

const SIGNATURES = [[2, 4], [3, 4], [4, 4], [5, 4], [6, 8], [7, 8]];
let metSheetSync = null;
function openMetronome() {
  openSheet('metronome', 'Metronomi', (body, sheet) => {
    const onSeg = segmented(
      [{ value: true, icon: 'metronome', name: 'Metronomi päällä', label: 'Päällä' }, { value: false, icon: 'mute', name: 'Metronomi pois', label: 'Pois' }],
      metOn, (v) => setMetOn(v),
    );

    // Tempo ennen looppia: liukusäädin, numerokenttä, ±1 ja napautustempo.
    const clampBpm = (v) => Math.max(40, Math.min(240, Math.round(v * 10) / 10));
    const bpmInput = h('input', {
      type: 'number', class: 'text num-input', min: 40, max: 240, step: 0.1, inputmode: 'decimal',
      value: formatBpm(settings.met.bpm), 'aria-label': 'Tempo (BPM)', title: 'Tempo (BPM)',
    });
    const applyBpm = (v, from) => {
      v = clampBpm(v);
      setMet('bpm', v);
      if (from !== 'slider') bpmSlider.setValue(v);
      if (from !== 'input') bpmInput.value = formatBpm(v);
      renderLength();
    };
    const bpmSlider = slider({
      icon: 'metronome', label: 'Tempo', name: 'Tempo (BPM)', min: 40, max: 240, step: 1, value: settings.met.bpm,
      format: (v) => formatBpm(v) + ' BPM', onInput: (v) => applyBpm(v, 'slider'),
    });
    bpmInput.addEventListener('change', () => {
      const v = parseFloat(String(bpmInput.value).replace(',', '.'));
      if (Number.isFinite(v)) applyBpm(v); else bpmInput.value = formatBpm(settings.met.bpm);
    });
    bpmInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') bpmInput.blur(); });
    const nudgeBpm = (d) => applyBpm(Math.round(settings.met.bpm) + d);
    const taps = [];
    const tapBtn = iconBtn('tap', 'Napauta tempo', () => {
      const now = performance.now();
      if (taps.length && now - taps[taps.length - 1] > 2000) taps.length = 0;
      taps.push(now);
      if (taps.length > 6) taps.shift();
      if (taps.length < 2) return;
      const avg = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
      applyBpm(Math.round(60000 / avg));
    }, 'btn icon grow', 'Napauta');
    const freeTempo = h('div', { class: 'stack' },
      bpmSlider,
      h('div', { class: 'row' },
        iconBtn('minus', 'Tempo −1', () => nudgeBpm(-1)),
        bpmInput,
        iconBtn('plus', 'Tempo +1', () => nudgeBpm(1)),
        tapBtn),
    );

    // Kun loop on olemassa, tempo seuraa sitä: säädetään iskujen määrää loopissa.
    const lockedVal = h('span', { class: 'val' });
    const nbVal = h('b', { class: 'num' });
    const stepBeats = (d) => {
      const nb = (lastState && lastState.met && lastState.met.nb) || 1;
      engine.setMet('loopBeats', nb + d);
    };
    const loopTempo = h('div', { class: 'stack' },
      h('div', { class: 'field' }, h('span', { class: 'f-ico', html: icons.loop }), h('span', { class: 'f-name' }, 'Tempo seuraa looppia'), lockedVal),
      h('div', { class: 'row center' },
        h('span', { class: 'f-name' }, 'Iskuja loopissa'), h('span', { class: 'grow' }),
        iconBtn('minus', 'Vähemmän iskuja', () => stepBeats(-1)), nbVal, iconBtn('plus', 'Enemmän iskuja', () => stepBeats(1))),
    );

    // Tahtilaji: osoittaja = iskuja tahdissa (tempo lasketaan iskuina).
    const beatsSeg = segmented(
      SIGNATURES.map(([n, d]) => ({ value: n, name: `Tahtilaji ${n}/${d}`, label: `${n}/${d}` })),
      settings.met.beats, (v) => { setMet('beats', v); renderLength(); },
    );

    // Ensimmäisen loopin pituus tahteina (0 = vapaa, loop suljetaan napautuksella).
    const maxBars = () => (lastState && lastState.met && lastState.met.maxBars) || 64;
    const lenVal = h('b', { class: 'num wide' });
    const lenSec = h('span', { class: 'val' });
    const lenMinus = iconBtn('minus', 'Lyhyempi loop', () => stepBars(-1));
    const lenPlus = iconBtn('plus', 'Pidempi loop', () => stepBars(1));
    const stepBars = (d) => {
      const steps = [0, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32].filter((b) => b <= maxBars());
      let i = steps.indexOf(settings.met.bars);
      if (i < 0) i = steps.findIndex((b) => b > settings.met.bars) - (d > 0 ? 1 : 0);
      i = Math.max(0, Math.min(steps.length - 1, i + d));
      setMet('bars', steps[i]);
      renderLength();
    };
    const quantSeg = segmented([{ value: true, icon: 'grid', name: 'Pyöristä tahteihin', label: 'Pyöristä tahteihin' }, { value: false, icon: 'x', name: 'Ei pyöristystä', label: 'Ei' }],
      settings.met.quant, (v) => setMet('quant', v));
    const lenHint = h('p', { class: 'hint' });
    function renderLength() {
      const b = Math.min(settings.met.bars, maxBars());
      const sec = b * settings.met.beats * 60 / settings.met.bpm;
      lenVal.textContent = b ? `${b} ${b === 1 ? 'tahti' : 'tahtia'}` : 'Vapaa';
      lenSec.textContent = b ? sec.toFixed(2).replace('.', ',') + ' s' : '';
      lenMinus.disabled = b === 0;
      lenPlus.disabled = b >= maxBars();
      quantSeg.hidden = b > 0;
      lenHint.textContent = b
        ? 'Raita 1 nauhoittaa tasan tämän pituuden ja sulkeutuu itse.'
        : 'Loop suljetaan napautuksella. Pyöristys tekee siitä kokonaisia tahteja.';
    }
    const firstLoop = h('div', { class: 'stack' },
      h('div', { class: 'row center nowrap' },
        h('span', { class: 'f-ico', html: icons.loop }), h('span', { class: 'f-name' }, 'Pituus'), lenSec,
        h('span', { class: 'grow' }), lenMinus, lenVal, lenPlus),
      lenHint,
      quantSeg,
      segmented([{ value: true, icon: 'countin', name: 'Esilaskenta päällä', label: 'Esilaskenta (1 tahti)' }, { value: false, icon: 'x', name: 'Ei esilaskentaa', label: 'Ei' }],
        settings.met.countIn, (v) => setMet('countIn', v)),
    );
    const firstLocked = h('p', { class: 'hint' }, 'Loop on jo olemassa. Tyhjennä raidat, niin voit määrittää uuden pituuden ja tempon.');
    renderLength();

    // Voimakkuus: otsikko ja prosenttilukema samalla rivillä, säädin alla.
    const volSlider = slider({
      bare: true, name: 'Metronomin voimakkuus', min: 0, max: 1, step: 0.01, value: settings.met.vol,
      format: (v) => Math.round(v * 100) + ' %', onInput: (v) => setMet('vol', v),
    });
    const volHead = section('volume', 'Voimakkuus');
    volHead.append(volSlider.valueEl);

    body.append(
      onSeg,
      h('hr'),
      section('metronome', 'Tempo'),
      freeTempo, loopTempo,
      h('hr'),
      section('grid', 'Tahtilaji'),
      beatsSeg,
      h('hr'),
      section('loop', 'Ensimmäinen loop'),
      firstLoop, firstLocked,
      h('hr'),
      volHead,
      volSlider,
    );

    let locked = null;
    metSheetSync = (m = lastState && lastState.met) => {
      if (!m) return;
      const isLocked = m.nb > 0;
      if (isLocked !== locked) {
        locked = isLocked;
        freeTempo.hidden = isLocked;
        loopTempo.hidden = !isLocked;
        firstLoop.hidden = isLocked;
        firstLocked.hidden = !isLocked;
        if (!isLocked) renderLength();
      }
      if (isLocked) { lockedVal.textContent = formatBpm(m.bpm) + ' BPM'; nbVal.textContent = m.nb; }
      onSeg.querySelectorAll('button').forEach((b) => {
        const on = b.dataset.v === String(metOn);
        b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on));
      });
    };
    metSheetSync(lastState && lastState.met || { nb: 0, bpm: settings.met.bpm });
    sheet.onClose = () => { metSheetSync = null; };
  });
}

// ------------------------------------------------------------- raidan asetukset
function openTrack(i) {
  const tv = tracks[i];
  const p = tv.params;
  const pct = (v) => Math.round(v * 100);
  openSheet('more', `Raita ${i + 1}`, (body) => {
    // Piilotetut kohdat ovat null: suodatetaan pois, ettei "null" näy tekstinä.
    body.append(...[
      slider({ icon: 'layers', label: 'Layers', name: 'Layers – vanhojen kerrosten säilyminen dubatessa', min: 0, max: 1, step: 0.01, value: p.layers, format: (v) => pct(v) + ' %', onInput: (v) => tv.set('layers', v) }),
      slider({ icon: 'volume', label: 'Voimakkuus', name: 'Voimakkuus', min: 0, max: 1, step: 0.01, value: p.vol, format: (v) => pct(v) + ' %', onInput: (v) => tv.set('vol', v) }),
      slider({
        icon: 'pan', label: 'Panorointi', name: 'Panorointi', min: -1, max: 1, step: 0.01, value: p.pan,
        format: (v) => Math.abs(v) < 0.03 ? 'C' : (v < 0 ? 'V ' : 'O ') + pct(Math.abs(v)),
        onInput: (v) => tv.set('pan', Math.abs(v) < 0.03 ? 0 : v),
      }),
      h('hr'),
      i === 0 && engine.state && engine.state.master && engine.state.tracks[0] && engine.state.tracks[0].len
        ? h('div', { class: 'row' },
          iconBtn('trim', 'Trimmaa loopin alku ja loppu', () => { closeSheet(); openTrimmer(engine); }, 'btn icon', 'Trimmaa loop'))
        : null,
      h('div', { class: 'row' },
        holdButton('trash', 'Pidä pohjassa: tyhjennä raita', () => { engine.clear(i); toast('trash', 'Raita tyhjennetty'); }, { label: 'Tyhjennä raita' })),
      tracks.length > 1 ? h('div', { class: 'row' },
        holdButton('x', 'Pidä pohjassa: poista raita', () => { closeSheet(); removeTrack(i); }, { label: 'Poista raita' })) : null,
    ].filter(Boolean));
  });
}

// ------------------------------------------------------------- asetukset
function openSettings() {
  openSheet('gear', 'Asetukset', (body, sheet) => {
    const latSlider = slider({
      bare: true, name: 'Latenssin korjaus (ms)', min: 0, max: 250, step: 1, value: settings.latencyMs,
      format: (v) => v + ' ms',
      onInput: (v) => { settings.latencyMs = v; engine.setLatencySeconds(v / 1000); saveSettings(); },
    });
    const latHead = section('latency', 'Latenssin korjaus');
    latHead.append(latSlider.valueEl);
    const masterSlider = slider({
      bare: true, name: 'Master-voimakkuus', min: 0, max: 1.2, step: 0.01, value: settings.masterVol,
      format: (v) => Math.round(v * 100) + ' %',
      onInput: (v) => { settings.masterVol = v; engine.setGlobal('masterVol', v); saveSettings(); },
    });
    const masterHead = section('master', 'Master');
    masterHead.append(masterSlider.valueEl);
    const calBtn = iconBtn('metronome', 'Kalibroi: soita lyhyt nuotti jokaisen korkean naksun kohdalla', () => {
      calBtn.disabled = true;
      calBtn.classList.add('busy');
      engine.calibrate();
    }, 'btn icon', 'Kalibroi');
    const onCal = (e) => {
      const d = e.detail;
      calBtn.disabled = false;
      calBtn.classList.remove('busy');
      if (!d.ok) { toast('alert', `Kalibrointi epäonnistui (${d.n} osumaa)`, 'warn', 2400); return; }
      const ms = Math.round(d.samples / engine.sampleRate * 1000);
      settings.latencyMs = ms;
      engine.setLatencySeconds(ms / 1000);
      saveSettings();
      latSlider.setValue(ms);
      toast('check', `Latenssi ${ms} ms`, 'ok');
    };
    engine.addEventListener('cal', onCal);
    sheet.onClose = () => engine.removeEventListener('cal', onCal);

    body.append(
      latHead,
      latSlider,
      h('div', { class: 'row center cal-row' }, calBtn,
        h('p', { class: 'hint' }, 'Soita lyhyt nuotti jokaisen korkean naksun kohdalla.')),
      h('hr'),
      masterHead,
      masterSlider,
      h('hr'),
      section('moon', 'Teema'),
      segmented(
        [
          { value: 'dark', icon: 'moon', name: 'Tumma teema', label: 'Tumma' },
          { value: 'light', icon: 'sun', name: 'Vaalea teema', label: 'Vaalea' },
          { value: 'auto', icon: 'auto', name: 'Teema järjestelmän mukaan', label: 'Auto' },
        ],
        settings.theme, (v) => { applyTheme(v); saveSettings(); },
      ),
      h('hr'),
      h('div', { class: 'row' },
        holdButton('trash', 'Pidä pohjassa: tyhjennä kaikki raidat', () => { engine.clearAll(); toast('trash', 'Kaikki raidat tyhjennetty'); }, { label: 'Tyhjennä kaikki raidat' })),
      versionLine(),
    );
  });
}

/** Sovelluksen versio, näkyy Asetusten alareunassa. */
const APP_VERSION = '1.0';
function versionLine() {
  return h('p', { class: 'diag version' }, 'Versio: ' + APP_VERSION);
}

// ------------------------------------------------------------- sessiot
function defaultName() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getDate()}.${d.getMonth() + 1}. ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function hasContent() {
  return !!lastState && lastState.tracks.some((t) => t.len > 0);
}

function openSessions() {
  openSheet('folder', 'Sessiot', (body) => {
    const name = h('input', { type: 'text', class: 'text', value: defaultName(), 'aria-label': 'Session nimi', maxlength: 60 });
    const list = h('div', { class: 'list' });

    const load = async (m) => {
      try {
        const s = await store.loadSession(m.id);
        // tarvittaessa lisää raitoja, jotta kaikki session raidat näkyvät
        const need = Math.min(MAX_TRACKS, Math.max(0, ...s.tracks.map((t) => t.i + 1)));
        while (tracks.length < need) addTrack();
        engine.load(s);
        for (const tv of tracks) tv.applyParams(DEFAULT_PARAMS);
        for (const t of s.tracks) if (tracks[t.i]) tracks[t.i].applyParams(t);
        toast('open', 'Avattu: ' + m.name, 'ok');
      } catch (e) { console.error(e); toast('alert', 'Avaus epäonnistui', 'warn'); }
    };

    const refresh = async () => {
      list.innerHTML = '';
      let items = [];
      try { items = await store.listSessions(); } catch { list.append(h('p', { class: 'hint' }, 'Tallennustila ei ole käytettävissä.')); return; }
      if (!items.length) { list.append(h('p', { class: 'hint' }, 'Ei tallennettuja sessioita.')); return; }
      for (const m of items) {
        const when = new Date(m.updated).toLocaleString('fi-FI', { dateStyle: 'short', timeStyle: 'short' });
        // Avaus korvaa nykyiset raidat: jos niissä on sisältöä, avaus vaatii pitkän painalluksen.
        const openBtn = hasContent()
          ? holdButton('open', 'Pidä pohjassa: avaa (korvaa nykyiset raidat)', () => load(m), { cls: 'btn icon', label: 'Avaa' })
          : iconBtn('open', 'Avaa', () => load(m), 'btn icon', 'Avaa');
        list.append(h('div', { class: 'item' },
          h('div', { class: 'info' }, h('b', {}, m.name), h('small', {}, `${when}  ·  ${(m.master / m.sr || 0).toFixed(2)}`)),
          openBtn,
          holdButton('trash', 'Pidä pohjassa: poista pysyvästi', async () => { await store.deleteSession(m.id); refresh(); }, { cls: 'btn icon ghost hold-danger', label: 'Poista' }),
        ));
      }
    };

    const saveBtn = iconBtn('save', 'Tallenna', async () => {
      if (!hasContent()) { toast('empty', 'Ei tallennettavaa', 'warn'); return; }
      saveBtn.disabled = true;
      try {
        const data = await engine.dump();
        await store.saveSession(data, name.value.trim() || defaultName());
        toast('check', 'Tallennettu', 'ok');
        name.value = defaultName();
        refresh();
      } catch (e) {
        console.error(e);
        toast('alert', 'Tallennus epäonnistui', 'warn');
      } finally { saveBtn.disabled = false; }
    }, 'btn icon primary', 'Tallenna');

    body.append(
      section('save', 'Tallenna nykyinen'),
      h('div', { class: 'row save' }, name, saveBtn),
      h('hr'),
      section('folder', 'Tallennetut sessiot'),
      list,
    );
    refresh();
  });
}

// ------------------------------------------------------------- vienti
function openExport() {
  openSheet('share', 'Vie WAV', (body) => {
    let files = null;
    const prepare = async () => {
      if (files) return files;
      const data = await engine.dump();
      const r = renderSession(data, { masterVol: settings.masterVol });
      const stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '');
      const bits = settings.wavBits === 24 ? 24 : 32;
      files = {
        mix: [new File([encodeWav(r.mix, data.sr, bits)], `groundhog_${stamp}_mix.wav`, { type: 'audio/wav' })],
        stems: r.stems.map((s) => new File([encodeWav([s.l, s.r], data.sr, bits)], `groundhog_${stamp}_${s.i + 1}.wav`, { type: 'audio/wav' })),
      };
      return files;
    };
    // Ensimmäinen napautus valmistelee, toinen jakaa (iOS vaatii jaon suoraan napautuksesta).
    const exportBtn = (kind, iconName, name) => {
      const label = (ready) => `<span class="lbl">${ready ? name + ' – jaa' : name}</span>`;
      const b = h('button', { class: 'btn big-icon', 'aria-label': name, title: name, html: icons[iconName] + label(false) });
      b.addEventListener('click', async () => {
        if (!hasContent()) { toast('empty', 'Ei vietävää', 'warn'); return; }
        if (b.classList.contains('ready')) { shareFiles(files[kind]); return; }
        b.classList.add('busy');
        b.disabled = true;
        try {
          await prepare();
          b.classList.remove('busy');
          b.classList.add('ready');
          b.innerHTML = icons[iconName] + label(true) + `<span class="badge">${icons.share}</span>`;
          b.setAttribute('aria-label', name + ': jaa');
        } catch (e) {
          console.error(e);
          b.classList.remove('busy');
          toast('alert', 'Vienti epäonnistui', 'warn');
        } finally { b.disabled = false; }
      });
      return b;
    };
    const buttons = h('div', { class: 'row export' },
      exportBtn('mix', 'mix', 'Miksaus'),
      exportBtn('stems', 'stems', 'Raidat erikseen'),
    );
    body.append(
      h('p', { class: 'hint' }, 'Ensimmäinen napautus valmistelee tiedoston, toinen avaa jakovalikon.'),
      buttons,
      section('gain', 'Bittisyvyys'),
      segmented([
        { value: 32, label: '32-bit float', name: '32-bit float: häviötön, paras laatu' },
        { value: 24, label: '24-bit', name: '24-bit PCM: yhteensopivin' },
      ], settings.wavBits === 24 ? 24 : 32, (v) => {
        settings.wavBits = v; saveSettings();
        // muoto vaihtui: valmistellut tiedostot tehdään uudelleen
        files = null;
        buttons.replaceChildren(exportBtn('mix', 'mix', 'Miksaus'), exportBtn('stems', 'stems', 'Raidat erikseen'));
      }),
      h('p', { class: 'hint' }, `32-bit float on häviötön: tiedosto on täsmälleen sitä, mitä Groundhog, The Looper nauhoitti. 24-bit sopii, jos vastaanottava sovellus ei avaa float-tiedostoja. Näytetaajuus ${engine.sampleRate / 1000} kHz.`),
    );
  });
}

async function shareFiles(files) {
  try {
    if (navigator.canShare && navigator.canShare({ files })) {
      await navigator.share({ files, title: 'Groundhog, The Looper' });
      return;
    }
  } catch (e) {
    if (e.name === 'AbortError') return;
  }
  for (const f of files) {
    const url = URL.createObjectURL(f);
    const a = h('a', { href: url, download: f.name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}

// ------------------------------------------------------------- pysäytä kaikki
/** Pysäytä kaikki: pidä pohjassa 1 s, ettei pysäytys laukea vahingossa. */
function setupStopAll(b) {
  const MS = 1000;
  b.insertAdjacentHTML('beforeend', '<span class="hold-fill"></span>');
  b.style.setProperty('--hold', MS + 'ms');
  let timer = 0;
  const done = () => {
    b.classList.remove('holding');
    engine.stopAll();
    toast('stop', 'Kaikki pysäytetty');
  };
  const start = (e) => {
    e.preventDefault();
    clearTimeout(timer);
    if (b.setPointerCapture) b.setPointerCapture(e.pointerId);
    b.classList.add('holding');
    timer = setTimeout(done, MS);
  };
  const cancel = () => {
    if (!b.classList.contains('holding')) return;
    clearTimeout(timer);
    b.classList.remove('holding');
    toast('stop', 'Pidä pohjassa 1 s pysäyttääksesi kaikki');
  };
  b.addEventListener('pointerdown', start);
  b.addEventListener('pointerup', cancel);
  b.addEventListener('pointercancel', cancel);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
  b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); done(); } });
}

// ------------------------------------------------------------- näppäimistö
function setupKeyboard() {
  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea')) return;
    if (e.repeat) return;
    const d = parseInt(e.key, 10);
    if (d >= 1 && d <= tracks.length) {
      e.preventDefault();
      if (e.shiftKey) engine.stop(d - 1); else engine.tap(d - 1);
      return;
    }
    const sh = '!"#¤%&/('.indexOf(e.key);
    if (sh >= 0 && sh < tracks.length) { engine.stop(sh); return; }
    if (e.key === 'Escape' || e.key === '0') { engine.stopAll(); return; }
    if (e.key === 'm' || e.key === 'M') { setMetOn(!metOn); return; }
    if (e.code === 'Space') {
      e.preventDefault();
      const playing = lastState && lastState.tracks.some((t) => t.p);
      if (playing) engine.stopAll(); else engine.playAll();
      return;
    }
  });
}

// ------------------------------------------------------------- näyttö hereillä, taustalta paluu
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') await navigator.wakeLock.request('screen');
  } catch { /* ei tukea */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !engine.ctx) return;
  keepAwake();
  if (engine.ctx.state !== 'running') {
    engine.ctx.resume().catch(() => {});
    const once = () => { engine.ctx.resume(); window.removeEventListener('pointerdown', once, true); };
    window.addEventListener('pointerdown', once, true);
  }
});

// ------------------------------------------------------------- PWA
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// Vianetsintää varten selaimen konsolista.
window.__loopper = { engine, tracks };
