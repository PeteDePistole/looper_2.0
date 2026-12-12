/*
 * Groundhog, The Looper – äänimoottori (AudioWorklet, äänisäie).
 *
 * Aikakäsitteet:
 *  - kello c = currentFrame + näyte lohkossa. Toisto lasketaan kellosta.
 *  - musiikillinen aika m = c - latency. Sisääntulo, joka saapuu kellolla c,
 *    kuuluu hetkeen m (soittaja soitti sen kuulemansa toiston tahtiin).
 *    Kaikki kirjoitus (nauhoitus, dubbaus) tehdään musiikillisessa ajassa.
 *
 * Raidan toistoindeksi: idx = mod(c - start, len).
 * Tahdissa olevan raidan pituus on master-jakson kerrannainen, joten se pysyy
 * tahdissa vaikka nauhoitus alkaisi keskeltä jaksoa.
 *
 * Metronomi soi kellossa c (soittaja kuulee sen samaan aikaan kuin toiston).
 * Ennen ensimmäistä looppia tempo tulee asetuksesta; kun loop on olemassa,
 * iskut jaetaan tasan loopin pituudelle, jolloin naksu ei koskaan ajelehdi.
 * Naksu menee vain ulostuloon: sitä ei nauhoiteta eikä viedä.
 */

const DEFAULT_TRACKS = 2;   // raitamäärä tulee pääsäikeeltä (processorOptions.tracks)
const MAX_SEC = 40;          // pisin yksittäinen nauhoitus
const XFADE_SEC = 0.008;     // loop-sauman ristihäivytys
const RAMP_SEC = 0.006;      // äänenvoimakkuus- ja dubbausrampit
const UNDO_MAX = 3;
const SPARE_MAX = 1;
const BINS = 192;            // aaltomuodon resoluutio
const PEAK_STEP = 32768;     // näytettä / lohko huippujen laskennassa
const DUMP_STEP = 262144;    // näytettä / lohko viennissä

const GLIDE_SEC = 0.12;       // Smooth Speed: nauhan hitaus (nopeuden liukuma)
const GRAIN_SEC = 0.08;       // Stretcher: rakeen pituus (kaksi limittäistä raetta, Hann-ikkuna)
const HIST = 32768;          // nauhakellon historia dubbausta varten (> suurin latenssi)
const HM = HIST - 1;

const ST = { EMPTY: 0, REC: 1, CLOSING: 2, PLAY: 3, DUB: 4, STOP: 5 };
const TRACK_PARAMS = new Set(['vol', 'pan', 'mute', 'solo', 'layers', 'sync', 'hold']);
const GLOBAL_PARAMS = new Set(['monitor', 'inGain', 'latency', 'masterVol', 'speed', 'filter', 'dropper', 'tape', 'stretch']);
const MET_PARAMS = new Set(['on', 'bpm', 'beats', 'vol', 'countIn', 'quant', 'bars']);

const mod = (a, n) => { const r = a % n; return r < 0 ? r + n : r; };

// Master Dropper: kuvion tiheys (lohkoa per isku) määrän mukaan, jyrkän katkon häivytys ~1,5 ms.
const DROP_SUBS = [1, 2, 4, 8, 16, 32];
const DROP_K_FAST = 1 - Math.exp(-1 / (0.0015 * sampleRate));
/** Kokonaisluvun sekoitus (toistuva kuvio: sama lohko → sama katko joka kierros). */
function hash32(x) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}
/** Kuvion lohkon j satunnaisluku i, [0, 1). */
function dropU(j, sub, i) {
  return hash32(j * 7919 + sub * 104729 + i * 15485863) / 4294967296;
}

// Master Tape: viivelinjan koko (2^n) ja huojunnan / värinän suurin poikkeama sekunteina.
const TAPE_BUF = 4096;
const TAPE_WOW = 0.009, TAPE_FLUTTER = 0.0009;

// Master Filter: säätö -1…1 → rajataajuus. Sama kaava on käyttöliittymässä (js/ui/master.js).
const FILTER_Q = 0.9;
const LP_MIN = 120, HP_MAX = 6000, F_TOP = 20000, F_BOTTOM = 20;
function filterHz(f, kind) {
  const top = Math.min(F_TOP, 0.45 * sampleRate);
  if (kind === 'lp') return f < 0 ? top * Math.pow(LP_MIN / top, -f) : top;
  return f > 0 ? F_BOTTOM * Math.pow(HP_MAX / F_BOTTOM, f) : F_BOTTOM;
}

function softClip(x) {
  const a = x < 0 ? -x : x;
  if (a <= 0.8) return x;
  const y = 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2);
  return x < 0 ? -y : y;
}

class Track {
  constructor(i) {
    this.i = i;
    this.vol = 0.8; this.pan = 0; this.mute = false; this.solo = false;
    this.hold = false; // aaltoa painetaan: vain painetut raidat kuuluvat (ei tallenneta)
    this.layers = 0.92; this.sync = true;
    this.g = 0;
    this.peaks = new Float32Array(BINS);
    this.reset();
  }
  reset() {
    this.state = ST.EMPTY;
    this.l = null; this.r = null; this.len = 0; this.start = 0;
    this.playing = false; this.playFrom = 0;
    this.rec = null;
    this.dubFrom = Infinity; this.dubUntil = Infinity; this.dubG = 0; this.lastW = -1;
    this.undo = []; this.redo = []; this.spares = [];
    this.allocPending = 0;
    this.peaks.fill(0); this.peakBin = -1; this.peakJob = null; this.peaksDirty = true;
  }
}

class LooperProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    const numTracks = Math.max(1, Math.min(16, opts.tracks || DEFAULT_TRACKS));
    this.maxLen = Math.floor(MAX_SEC * sampleRate);
    this.xN = Math.max(64, Math.floor(XFADE_SEC * sampleRate));
    this.rampK = 1 - Math.exp(-1 / (RAMP_SEC * sampleRate));
    this.glideK = 1 - Math.exp(-1 / (GLIDE_SEC * sampleRate));
    // Master Smooth Speed: yhteinen nauhakello v kulkee nopeudella rt (tavoite speed, -2…2,
    // negatiivinen = taaksepäin). Kaikki raidat luetaan kellosta v, joten ne pysyvät
    // tahdissa keskenään. vs = muuttuva nopeus käytössä; muuten v = c.
    // hist: v kellon hetkellä c (dubbaus kirjoittaa siihen kohtaan, joka kuultiin).
    this.speed = 1; this.rt = 1; this.vs = false; this.v = 0; this.spEff = 1;
    this.vArr = new Float64Array(128);
    // Master Stretcher: stretch = -1…1 → kerroin 4^stretch (¼× … 4×). Kello v etenee nopeudella
    // rt · stN, mutta ääni luetaan kahdesta limittäisestä rakeesta nopeudella rt, joten tempo
    // muuttuu ilman sävelkorkeuden muutosta. gran = rakeet käytössä; gA/gB = rakeiden lukukohta (v-asteikolla) ja vaihe.
    this.stretch = 0; this.stN = 1; this.sxEff = 1; this.gran = false; this.gIdle = 0;
    this.gA = { p: 0, ph: 0 }; this.gB = { p: 0, ph: 0.5 };
    this.gPA = new Float64Array(128); this.gPB = new Float64Array(128); this.gW = new Float32Array(128);
    // Master Filter: filter = -1…1 (negatiivinen = low-pass, positiivinen = high-pass, 0 = ohi).
    // fNow liukuu tavoitteeseen, jotta säätö ei naksu. Tilat: [lp ic1, lp ic2, hp ic1, hp ic2] / kanava.
    this.filter = 0; this.fNow = 0;
    this.fsL = new Float64Array(4); this.fsR = new Float64Array(4);
    this.fK = 1 - Math.exp(-1 / (0.02 * sampleRate));
    this.busL = new Float32Array(128); this.busR = new Float32Array(128);
    // Master Dropper: dropper = -1…1 (negatiivinen = satunnainen, positiivinen = kuvio, 0 = ohi).
    // dG = katkon vahvistus (1 = ääni kulkee). drop = meneillään oleva satunnainen katko.
    this.dropper = 0; this.dG = 1; this.drop = null; this.dropNext = 0; this.rng = 0x9e3779b9;
    // Master Tape: tape = 0…1 (0 = ehjä). Viivelinja huojunnalle ja värinälle, tilat muille häiriöille.
    this.tape = 0; this.tNow = 0;
    this.tBufL = new Float32Array(TAPE_BUF); this.tBufR = new Float32Array(TAPE_BUF); this.tW = 0;
    this.tWowPh = 0; this.tFlPh = 0; this.tFl2Ph = 0;
    this.tWr = { v: 0, tgt: 0, left: 0 }; this.tAm = { v: 0, tgt: 0, left: 0 };
    this.tLpL = 0; this.tLpR = 0; this.tHsL = 0; this.tHsR = 0;
    this.hist = new Float64Array(HIST);
    this.histC = new Float64Array(HIST).fill(-1);
    // Stretcherin rakeiden historia (nauhoitus kirjoittaa samoihin kohtiin, joita rakeet soittivat)
    this.hA = new Float64Array(HIST); this.hB = new Float64Array(HIST); this.hW = new Float32Array(HIST).fill(-1);
    this.scratch = [0, 1].map(() => ({
      l: new Float32Array(this.maxLen), r: new Float32Array(this.maxLen), busy: false,
    }));
    this.tracks = Array.from({ length: numTracks }, (_, i) => new Track(i));
    this.master = 0; this.masterTrack = -1;
    this.latency = Math.round(0.02 * sampleRate);
    this.monitor = 1; this.monG = 1; this.inGain = 1; this.masterVol = 0.9;
    this.inPeak = 0; this.outPeak = 0;
    this.postEvery = Math.floor(sampleRate / 30); this.postAcc = 0;
    this.tmpL = new Float32Array(128); this.tmpR = new Float32Array(128);
    this.cal = null; this.dump = null;
    // metronomi: origin = iskun 1 kello ennen looppia; gridStart/loopBeats loopin aikana
    // bars > 0: ensimmäisen loopin pituus on kiinteä (tahteina), nauhoitus sulkeutuu itse
    this.met = { on: false, bpm: 120, beats: 4, vol: 0.6, countIn: true, quant: true, bars: 0, origin: 0 };
    this.gridStart = 0; this.loopBeats = 0;
    // halted: master-stop pysäytti kellon; seuraava toisto/nauhoitus alkaa loopin alusta
    this.halted = false;
    this.port.onmessage = (e) => this.onMessage(e.data);
  }

  // ---------------------------------------------------------------- viestit
  onMessage(d) {
    const c = currentFrame;
    const t = d.track != null ? this.tracks[d.track] : null;
    switch (d.type) {
      case 'tap': if (t) this.tap(t, c); break;
      case 'stop': if (t) this.stopTrack(t, c); break;
      case 'play': if (t && t.state === ST.STOP) { this.resume(c); this.playTrack(t, c); } break;
      case 'clear': if (t) this.clearTrack(t); break;
      case 'remove': if (t) this.removeTrack(t); break;
      case 'retrim': this.retrim(d, c); break;
      case 'undo': if (t) this.undoTrack(t); break;
      case 'redo': if (t) this.redoTrack(t); break;
      case 'param': if (t && TRACK_PARAMS.has(d.key)) t[d.key] = d.value; break;
      case 'global':
        if (GLOBAL_PARAMS.has(d.key)) {
          const v = +d.value || 0;
          this[d.key] = d.key === 'speed' ? Math.max(-2, Math.min(2, v))
            : (d.key === 'filter' || d.key === 'dropper' || d.key === 'stretch') ? Math.max(-1, Math.min(1, v))
            : d.key === 'tape' ? Math.max(0, Math.min(1, v)) : d.value;
        }
        break;
      case 'met': this.setMet(d.key, d.value, c); break;
      case 'stopAll':
        for (const x of this.tracks) {
          if (x.state === ST.PLAY || x.state === ST.DUB || x.state === ST.REC || x.state === ST.CLOSING) this.stopTrack(x, c);
        }
        if (this.master) this.halted = true;
        break;
      case 'playAll':
        this.resume(c);
        for (const x of this.tracks) if (x.state === ST.STOP) this.playTrack(x, c);
        break;
      case 'clearAll': for (const x of this.tracks) this.clearTrack(x); break;
      case 'buffers': if (t) this.receiveBuffers(t, d); break;
      case 'load': this.load(d); break;
      case 'dump': this.startDump(d.id); break;
      case 'calibrate': this.startCal(c); break;
    }
    this.postAcc = this.postEvery; // päivitä käyttöliittymä heti
  }

  notice(code) { this.port.postMessage({ type: 'notice', code }); }

  isSynced(t) { return t.sync || t.i === this.masterTrack; }

  /** Nauhakello hetkellä c (viestit saapuvat lohkon rajalla): v, jos nopeus on muutettu. */
  clock(c) { return this.vs ? this.v : c; }

  // ------------------------------------------------------- raidan tilakone
  tap(t, c) {
    switch (t.state) {
      case ST.EMPTY: this.resume(c); this.startRec(t, c); break;
      case ST.REC: if (!t.rec || !t.rec.fixedLen) this.closeRec(t, c, false); break;  // kiinteä pituus sulkeutuu itse
      case ST.CLOSING: break;
      case ST.PLAY: if (!t.rec) this.startDub(t, c); break;
      case ST.DUB: this.stopDub(t, c); break;
      case ST.STOP: this.resume(c); this.playTrack(t, c); break;
    }
  }

  stopOtherWriters(except, c) {
    for (const x of this.tracks) {
      if (x === except) continue;
      if (x.state === ST.REC) this.closeRec(x, c, true);
      else if (x.state === ST.DUB) this.stopDub(x, c);
      else if (x.state === ST.CLOSING && x.rec) this.cutExtension(x, c);
    }
  }

  startRec(t, c) {
    // Ensimmäinen raita määrittää loopin pituuden: muut odottavat sitä.
    if (!this.master && t.i !== 0 && this.tracks[0].state !== ST.REC) { this.notice('first'); return; }
    const sc = this.scratch.find((s) => !s.busy);
    if (!sc) { this.notice('busy'); return; }
    this.stopOtherWriters(t, c);
    sc.busy = true;
    t.reset();
    if (this.master && (this.vs || this.speed !== 1 || this.stretch !== 0)) {
      // Muutettu nopeus (Speed / Stretcher): nauhoitetaan "nauhalle". Ääni kirjoitetaan siihen
      // loopin kohtaan, jota nauhakello soittaa (kuten dubbaus), joten uusi loop on heti tahdissa.
      // Valmis, kun nauha on kulkenut yhden kierroksen (kumpaan suuntaan tahansa).
      const L = this.master;
      sc.l.fill(0, 0, L); sc.r.fill(0, 0, L);
      t.len = L;
      t.start = Math.round(this.clock(c));
      t.rec = { sc, vari: true, start: c, end: Infinity, stopIdx: Infinity, written: 0, done: false,
        fixedLen: L, trav: 0, last: -1 };
      t.state = ST.REC;
      this.requestBuffers(t, 2);
      return;
    }
    let start = c, fixedLen = 0;
    if (!this.master) {
      // Ensimmäinen loop: isku 1 osuu napautukseen,
      // esilaskennassa nauhoitus alkaa vasta yhden tahdin päästä.
      this.met.origin = c;
      if (this.met.on && this.met.countIn) start = c + Math.round(this.barLen());
      fixedLen = this.fixedLen();
    } else {
      // Muut raidat nauhoittavat tasan yhden kierroksen ja pysähtyvät itse.
      fixedLen = this.master;
    }
    t.rec = { sc, start, end: Infinity, stopIdx: Infinity, written: 0, done: false, fixedLen };
    t.state = ST.REC;
  }

  // ------------------------------------------------------------ metronomi
  beatLen() { return 60 / this.met.bpm * sampleRate; }
  barLen() { return this.beatLen() * this.met.beats; }

  /** Kiinteä pituus näytteinä (0 = vapaa). Tahteja vähennetään, jos ei mahdu. */
  maxBars() { return Math.max(1, Math.floor((this.maxLen - this.xN - this.latency - 2048) / this.barLen())); }
  fixedLen() {
    if (!this.met.bars) return 0;
    const k = Math.min(this.met.bars, this.maxBars());
    return Math.max(8, Math.round(k * this.barLen() / 8) * 8);
  }

  /** Iskut loopissa: tallennettu luku tai lähin tempoon sopiva. */
  gridBeats() {
    return this.loopBeats || Math.max(1, Math.round(this.master / this.beatLen()));
  }

  setMet(key, v, c) {
    const m = this.met;
    if (key === 'loopBeats') {
      if (this.master) this.loopBeats = Math.max(1, Math.min(128, Math.round(v)));
      return;
    }
    if (!MET_PARAMS.has(key)) return;
    if (key === 'bpm') {
      v = Math.max(30, Math.min(300, v));
      // säilytä iskun vaihe, ettei naksu hyppää tempoa säädettäessä
      const pos = (c - m.origin) / this.beatLen();
      m.bpm = v;
      m.origin = c - pos * this.beatLen();
      return;
    }
    if (key === 'beats') v = Math.max(1, Math.min(12, Math.round(v)));
    if (key === 'bars') v = Math.max(0, Math.min(64, Math.round(v)));
    if (key === 'on' && v && !m.on) m.origin = c;
    m[key] = v;
  }

  renderClick(out, c0, n) {
    const m = this.met;
    const len = Math.round(0.03 * sampleRate);
    const dec = 0.0045 * sampleRate;
    let P, L = 0, ref;
    if (this.master) { L = this.master; P = L / this.gridBeats(); ref = this.gridStart; }
    else { P = this.beatLen(); ref = m.origin; }
    for (let s = 0; s < n; s++) {
      let rel = c0 + s - ref;
      if (L) rel = mod(rel, L); else if (rel < 0) continue;
      const b = Math.floor(rel / P);
      const ph = rel - b * P;
      if (ph >= len) continue;
      const acc = b % m.beats === 0;
      const f = acc ? 1760 : 1175;
      const v = Math.sin(2 * Math.PI * f * ph / sampleRate) * Math.exp(-ph / dec) * m.vol * (acc ? 0.5 : 0.32);
      out[s] += v;
    }
  }

  metState(c) {
    const m = this.met;
    let bpm = m.bpm, beat = -1, ci = 0;
    if (this.master) {
      const nb = this.gridBeats();
      bpm = 60 * sampleRate * nb / this.master;
      if (!this.halted) beat = Math.floor(mod(this.clock(c) - this.gridStart, this.master) / (this.master / nb)) % m.beats;
    } else if (m.on && c >= m.origin) {
      beat = Math.floor((c - m.origin) / this.beatLen()) % m.beats;
    }
    const t0 = this.tracks[0];
    if (t0.state === ST.REC && t0.rec && t0.rec.start > c) ci = Math.ceil((t0.rec.start - c) / this.beatLen());
    return {
      on: m.on, bpm, beats: m.beats, beat, ci, nb: this.master ? this.gridBeats() : 0, fixed: !!this.loopBeats,
      bars: m.bars ? Math.min(m.bars, this.maxBars()) : 0, maxBars: this.maxBars(),
    };
  }

  chooseLength(t, R) {
    const X = this.xN;
    if (!this.master) {                          // ensimmäinen raita = master
      this.pendingBeats = 0;
      const F = t.rec && t.rec.fixedLen;
      if (F) {                                   // kiinteä pituus
        this.pendingBeats = Math.round(F / this.beatLen());
        return F;
      }
      if (this.met.on && this.met.quant) {
        // pyöristys kokonaisiin tahteihin
        const bar = this.barLen();
        let k = Math.max(1, Math.round(R / bar));
        while (k > 1 && k * bar + X >= this.maxLen) k--;
        this.pendingBeats = k * this.met.beats;
        return Math.max(8, Math.round(k * bar / 8) * 8);
      }
      return R - (R % 8);
    }
    // Kaikki loopit ovat yhtä pitkiä: ensimmäinen loop määrää pituuden.
    // Lyhyempi nauhoitus jatkuu jakson loppuun, pidempi taitetaan alkuun kerroksiksi.
    return this.master;
  }

  closeRec(t, c, byOther) {
    const r = t.rec;
    if (!r) return;
    if (r.vari) {                              // nauhalle-nauhoitus: se mitä ehdittiin, loput hiljaa
      if (r.done) return;
      if (r.trav < 0.15 * sampleRate) { r.sc.busy = false; t.reset(); this.updateMaster(); return; }
      r.done = true;
      return;
    }
    const R = c - r.start;
    if (R < 0.15 * sampleRate) {               // liian lyhyt: hylätään
      r.sc.busy = false;
      t.reset();
      this.updateMaster();
      return;
    }
    const X = this.xN;
    const L = this.chooseLength(t, R);
    t.len = L;
    t.start = r.start;
    t.playing = true;
    if (L > R && !byOther) {
      // nauhoitus jatkuu automaattisesti jakson loppuun
      r.end = r.start + L;
      t.playFrom = r.start + L;
      t.state = ST.CLOSING;
    } else {
      // lähes osuma → tarkka sauma ristihäivytyksellä
      r.end = (R >= L && R - L < 2 * X) ? r.start + L : c;
      t.playFrom = c;
      t.state = ST.PLAY;
    }
    r.stopIdx = (r.end - r.start) + X;
    if (!this.master) {
      this.master = L; this.masterTrack = t.i;
      this.gridStart = r.start; this.loopBeats = this.pendingBeats || 0;
    }
    this.requestBuffers(t, 2);
  }

  cutExtension(t, c) {
    const r = t.rec;
    const E = c - r.start;
    if (E < t.len) {
      r.end = c;
      r.stopIdx = Math.max(r.written, E + this.xN);
    }
  }

  startDub(t, c) {
    if (!t.l || t.rec) return;
    this.stopOtherWriters(t, c);
    // tilannekuva kumoamista varten
    const snap = t.spares.pop() || { l: new Float32Array(t.len), r: new Float32Array(t.len) };
    snap.l.set(t.l); snap.r.set(t.r);
    t.undo.push(snap);
    if (t.undo.length > UNDO_MAX) this.recycle(t, t.undo.shift());
    while (t.redo.length) this.recycle(t, t.redo.pop());
    if (t.spares.length < SPARE_MAX) this.requestBuffers(t, 1);
    t.dubFrom = c; t.dubUntil = Infinity; t.lastW = -1;
    t.state = ST.DUB;
  }

  stopDub(t, c) {
    if (t.state !== ST.DUB) return;
    t.dubUntil = c;
    t.state = ST.PLAY;
  }

  stopTrack(t, c) {
    if (t.state === ST.REC) this.closeRec(t, c, true);
    if (t.state === ST.EMPTY) return;
    if (t.state === ST.DUB) this.stopDub(t, c);
    if (t.state === ST.CLOSING && t.rec) this.cutExtension(t, c);
    t.playing = false;
    t.state = ST.STOP;
  }

  // Master-stopin jälkeen kello käynnistyy uudelleen hetkestä c: loopin alku osuu
  // hetkeen c ja jokainen raita säilyttää oman vaiheensa suhteessa masteriin.
  resume(c) {
    if (!this.halted) return;
    this.halted = false;
    const L = this.master, g = this.gridStart;
    if (!L) return;
    for (const x of this.tracks) {
      if (!x.len || x.rec) continue;
      x.start = this.isSynced(x) ? c + mod(x.start - g, L) - L : c;
    }
    this.gridStart = c;
    this.v = c;                              // nauhakello jatkaa samasta kohdasta
  }

  playTrack(t, c) {
    if (!t.len) return;
    if (!this.isSynced(t)) t.start = this.clock(c);   // vapaa raita alkaa alusta
    t.playing = true;
    t.playFrom = c;
    t.state = ST.PLAY;
  }

  clearTrack(t) {
    if (t.rec) t.rec.sc.busy = false;
    t.reset();
    if (t.i === this.masterTrack) this.masterTrack = -1;
    this.updateMaster();
  }

  /**
   * Trimmaus: pääsäie laskee uudet (lyhyemmät) puskurit kaikille raidoille,
   * jotka alkavat samasta kohdasta. shift = uuden puskurin indeksin 0 sijainti
   * nykyisessä master-puskurissa; toisto jatkuu samasta musiikillisesta kohdasta.
   */
  retrim(d, c) {
    if (this.vs || this.tracks.some((x) => x.rec || x.state === ST.DUB)) { this.notice('busy'); return; }
    const N = d.len;
    const ref = this.tracks[this.masterTrack] && this.tracks[this.masterTrack].len
      ? this.tracks[this.masterTrack] : this.tracks.find((x) => x.len);
    if (!ref || !N) return;
    let q = mod(c - ref.start, ref.len) - d.shift;
    if (q < 0 || q >= N) q = 0;               // toistopää jäi pois: aloita ikkunan alusta
    const start = c - q;
    for (const tr of d.tracks) {
      const t = this.tracks[tr.i];
      if (!t || !t.len) continue;
      t.l = tr.l; t.r = tr.r; t.len = N; t.start = start;
      t.undo = []; t.redo = []; t.spares = []; t.allocPending = 0;
      this.requestBuffers(t, 1);
      this.startPeakJob(t);
    }
    this.master = N;
    this.gridStart = start;
    this.loopBeats = 0;                        // metronomi sovittaa iskut uuteen pituuteen
  }

  /** Poista raita: tyhjennä se, siirrä seuraavat raidat yhden ylemmäs ja lisää tyhjä loppuun. */
  removeTrack(t) {
    this.clearTrack(t);
    const k = t.i;
    this.tracks.splice(k, 1);
    this.tracks.push(new Track(0));
    this.tracks.forEach((x, j) => { x.i = j; });
    if (this.masterTrack > k) this.masterTrack--;
    // matkalla olevat puskurit osoittavat vanhoihin indekseihin: pyydetään uudet
    for (const x of this.tracks) {
      x.allocPending = 0;
      if (x.len && !x.spares.length) this.requestBuffers(x, x.rec ? 2 : 1);
    }
    this.updateMaster();
  }

  updateMaster() {
    if (this.master && this.tracks.every((x) => x.state === ST.EMPTY)) {
      this.master = 0; this.masterTrack = -1; this.loopBeats = 0;
      this.speed = 1; this.rt = 1; this.vs = false;   // uusi loop alkaa normaalinopeudella
      this.stretch = 0; this.stN = 1; this.gran = false;
      this.halted = false;
      this.met.origin = currentFrame;
    }
  }

  undoTrack(t) {
    if (t.rec || !t.l) return;
    if (t.state === ST.DUB) { t.dubFrom = Infinity; t.dubG = 0; t.state = ST.PLAY; }
    const prev = t.undo.pop();
    if (!prev) return;
    t.redo.push({ l: t.l, r: t.r });
    t.l = prev.l; t.r = prev.r;
    this.startPeakJob(t);
  }

  redoTrack(t) {
    if (t.rec || !t.l || t.state === ST.DUB) return;
    const next = t.redo.pop();
    if (!next) return;
    t.undo.push({ l: t.l, r: t.r });
    t.l = next.l; t.r = next.r;
    this.startPeakJob(t);
  }

  recycle(t, buf) {
    if (buf && buf.l.length === t.len && t.spares.length < SPARE_MAX) t.spares.push(buf);
  }

  // ------------------------------------------- puskurit pääsäikeeltä
  requestBuffers(t, n) {
    if (t.allocPending > 0) return;
    t.allocPending = n;
    this.port.postMessage({ type: 'alloc', track: t.i, len: t.len, n });
  }

  receiveBuffers(t, d) {
    t.allocPending = 0;
    if (d.len !== t.len) return;
    for (const b of d.bufs) t.spares.push(b);
  }

  finalize(t) {
    const r = t.rec;
    const buf = t.spares.pop();
    if (!buf) return false;
    if (r.vari) {
      const L = t.len, sc = r.sc;
      buf.l.set(sc.l.subarray(0, L)); buf.r.set(sc.r.subarray(0, L));
      t.l = buf.l; t.r = buf.r;
      sc.busy = false;
      t.rec = null;
      if (t.state === ST.REC) { t.state = ST.PLAY; t.playing = true; t.playFrom = currentFrame; }
      this.startPeakJob(t);
      if (t.spares.length < SPARE_MAX) this.requestBuffers(t, 1);
      return true;
    }
    const L = t.len, X = this.xN, sc = r.sc;
    const E = r.end - r.start;
    const W = r.written;
    const head = Math.min(L, E, W);
    buf.l.set(sc.l.subarray(0, head)); buf.r.set(sc.r.subarray(0, head));
    if (head < L) { buf.l.fill(0, head); buf.r.fill(0, head); }
    // jakson yli mennyt soitto taitetaan alkuun
    for (let j = L, end = Math.min(E, W); j < end; j++) {
      const k = j % L;
      buf.l[k] += sc.l[j]; buf.r[k] += sc.r[j];
    }
    // häntä: ristihäivytys sauman yli
    for (let j = E, end = Math.min(E + X, W); j < end; j++) {
      const p = (j - E) / X;
      const fo = Math.cos(p * Math.PI * 0.5);
      const k = j % L;
      if (E === L) {
        const fi = Math.sin(p * Math.PI * 0.5);
        buf.l[k] = buf.l[k] * fi + sc.l[j] * fo;
        buf.r[k] = buf.r[k] * fi + sc.r[j] * fo;
      } else {
        buf.l[k] += sc.l[j] * fo;
        buf.r[k] += sc.r[j] * fo;
      }
    }
    t.l = buf.l; t.r = buf.r;
    sc.busy = false;
    t.rec = null;
    this.startPeakJob(t);
    if (t.spares.length < SPARE_MAX) this.requestBuffers(t, 1);
    return true;
  }

  // ---------------------------------------------------------- aaltomuoto
  startPeakJob(t) { t.peakJob = { pos: 0, bin: -1 }; }

  stepPeakJob(t) {
    const j = t.peakJob, L = t.len;
    if (!t.l || !L) { t.peakJob = null; return; }
    const end = Math.min(L, j.pos + PEAK_STEP);
    const pk = t.peaks, l = t.l, r = t.r;
    for (let x = j.pos; x < end; x++) {
      const b = (x * BINS / L) | 0;
      if (b !== j.bin) { j.bin = b; pk[b] = 0; }
      const a = Math.max(Math.abs(l[x]), Math.abs(r[x]));
      if (a > pk[b]) pk[b] = a;
    }
    j.pos = end;
    t.peaksDirty = true;
    if (end >= L) t.peakJob = null;
  }

  // ------------------------------------------------------ tallennus/lataus
  load(d) {
    this.vs = false; this.rt = 1; this.stN = 1; this.gran = false;   // ladattu sessio alkaa normaalinopeudella
    for (const x of this.tracks) this.clearTrack(x);
    const c = currentFrame;
    for (const tr of d.tracks) {
      const t = this.tracks[tr.i];
      if (!t) continue;
      t.l = tr.l; t.r = tr.r; t.len = tr.len;
      t.start = c - tr.phase;
      t.state = ST.STOP; t.playing = false;
      for (const k of TRACK_PARAMS) if (tr[k] !== undefined) t[k] = tr[k];
      this.startPeakJob(t);
      this.requestBuffers(t, 1);
    }
    this.master = d.master || 0;
    this.masterTrack = d.masterTrack != null ? d.masterTrack : -1;
    const ref = this.tracks[this.masterTrack] && this.tracks[this.masterTrack].len
      ? this.tracks[this.masterTrack] : this.tracks.find((x) => x.len);
    this.gridStart = ref ? ref.start : c;
    this.loopBeats = d.loopBeats || 0;
    this.halted = !!this.master;   // ladattu sessio on pysähdyksissä, toisto alkaa alusta
    this.updateMaster();
  }

  startDump(id) {
    const c = currentFrame;
    const list = [];
    const tracks = [];
    for (const t of this.tracks) {
      if (!t.l || t.rec || !t.len) continue;
      list.push(t.i);
      tracks.push({
        i: t.i, len: t.len, phase: mod(this.clock(c) - t.start, t.len),
        vol: t.vol, pan: t.pan, mute: t.mute, solo: t.solo, layers: t.layers, sync: t.sync,
      });
    }
    this.port.postMessage({
      type: 'dumpStart', id, sr: sampleRate, master: this.master, masterTrack: this.masterTrack,
      loopBeats: this.loopBeats, tracks,
    });
    this.dump = { id, list, ti: 0, pos: 0 };
    if (!list.length) this.finishDump();
  }

  stepDump() {
    const dmp = this.dump;
    const t = this.tracks[dmp.list[dmp.ti]];
    if (!t.l) { this.port.postMessage({ type: 'dumpError', id: dmp.id }); this.dump = null; return; }
    const end = Math.min(t.len, dmp.pos + DUMP_STEP);
    const l = t.l.slice(dmp.pos, end), r = t.r.slice(dmp.pos, end);
    this.port.postMessage({ type: 'dumpChunk', id: dmp.id, track: t.i, pos: dmp.pos, l, r }, [l.buffer, r.buffer]);
    dmp.pos = end;
    if (end >= t.len) { dmp.ti++; dmp.pos = 0; }
    if (dmp.ti >= dmp.list.length) this.finishDump();
  }

  finishDump() {
    this.port.postMessage({ type: 'dumpEnd', id: this.dump.id });
    this.dump = null;
  }

  // ------------------------------------------------------------ kalibrointi
  startCal(c) {
    const I = Math.round(0.5 * sampleRate);
    this.cal = {
      start: c + Math.round(0.5 * sampleRate), interval: I, count: 10, skip: 2,
      onsets: [], hold: 0,
    };
  }

  processCal(oL, oR, iL, iR, c0, n) {
    const cal = this.cal;
    const clickLen = Math.round(0.03 * sampleRate);
    const thr = 0.06;
    for (let s = 0; s < n; s++) {
      const c = c0 + s;
      const rel = c - cal.start;
      if (rel >= 0) {
        const k = Math.floor(rel / cal.interval);
        const ph = rel - k * cal.interval;
        if (k < cal.count && ph < clickLen) {
          const f = k < cal.skip ? 1000 : 1500;
          const v = Math.sin(2 * Math.PI * f * ph / sampleRate) * Math.exp(-ph / (0.005 * sampleRate)) * 0.6;
          oL[s] += v; oR[s] += v;
        }
      }
      if (cal.hold > 0) { cal.hold--; continue; }
      const a = Math.max(Math.abs(iL[s]), Math.abs(iR[s]));
      if (a > thr && rel > -0.1 * sampleRate) {
        cal.onsets.push(c);
        cal.hold = Math.round(0.3 * sampleRate);
      }
    }
    const endAt = cal.start + cal.count * cal.interval + Math.round(0.4 * sampleRate);
    if (c0 + n >= endAt) this.finishCal();
  }

  finishCal() {
    const cal = this.cal;
    this.cal = null;
    const I = cal.interval;
    const offs = [];
    for (const o of cal.onsets) {
      const k = Math.floor((o - cal.start + 0.2 * I) / I);
      if (k < cal.skip || k >= cal.count) continue;
      offs.push(o - (cal.start + k * I));
    }
    offs.sort((a, b) => a - b);
    const ok = offs.length >= 4;
    const med = ok ? offs[offs.length >> 1] : 0;
    const spread = ok ? offs[offs.length - 1 - (offs.length >> 2)] - offs[offs.length >> 2] : 0;
    this.port.postMessage({
      type: 'cal', ok, samples: Math.max(0, med), n: offs.length,
      spreadMs: spread / sampleRate * 1000,
    });
  }

  // -------------------------------------------------------------- toisto
  renderTrack(t, oL, oR, c0, n, anySolo, anyHold) {
    const L = t.len;
    if (!L || (t.rec && t.rec.vari)) return;      // nauhalle-nauhoitus soi vasta valmiina
    const audible = t.playing && (anyHold ? t.hold : !t.mute && (!anySolo || t.solo));
    const target = audible ? t.vol : 0;
    if (this.vs && !t.rec && t.l) { this.renderVari(t, oL, oR, c0, n, target); return; }
    if (target === 0 && t.g < 1e-5) { t.g = 0; return; }
    const src = t.rec ? t.rec.sc : t;
    const valid = t.rec ? t.rec.written : L;
    const sl = src.l, sr = src.r;
    if (!sl) return;
    const gl = t.pan > 0 ? 1 - t.pan : 1;
    const gr = t.pan < 0 ? 1 + t.pan : 1;
    const k = this.rampK;
    let idx = mod(c0 - t.start, L);
    let g = t.g;
    for (let s = 0; s < n; s++, idx++) {
      if (idx >= L) idx -= L;
      if (c0 + s < t.playFrom) continue;
      g += (target - g) * k;
      if (idx < valid) {
        oL[s] += sl[idx] * g * gl;
        oR[s] += sr[idx] * g * gr;
      }
    }
    t.g = g;
  }

  /**
   * Master Smooth Speed: nauhakello v etenee nopeudella rt (negatiivinen = taaksepäin)
   * ja liukuu kohti asetettua nopeutta kuin nauhurissa, joten sävelkorkeus ja tempo
   * muuttuvat yhdessä. Nauhoituksen aikana nopeus pysyy 1:ssä.
   * Kun nopeus palaa tasan 1:een, kaikki raidat ja metronomi jatkavat samasta kohdasta.
   *
   * Master Stretcher: kello etenee nopeudella rt · stN, mutta rakeet lukevat ääntä
   * nopeudella rt. Uusi rae alkaa aina kellon kohdasta, joten loopin kohta seuraa kelloa
   * (tempo muuttuu) ja sävelkorkeus pysyy. Rakeet ovat yhteiset kaikille raidoille.
   */
  stepClock(c0, n) {
    const rec = this.tracks.some((x) => x.rec && !x.rec.vari);   // tavallinen nauhoitus kulkee 1×:llä
    const sp = this.master && !rec ? this.speed : 1;
    const sx = this.master && !rec ? Math.pow(4, this.stretch) : 1;
    this.spEff = sp; this.sxEff = sx;
    if (!this.vs) {
      if (sp === 1 && this.rt === 1 && sx === 1 && this.stN === 1) return;
      this.vs = true; this.v = c0;
    }
    if (this.vArr.length !== n) {
      this.vArr = new Float64Array(n);
      this.gPA = new Float64Array(n); this.gPB = new Float64Array(n); this.gW = new Float32Array(n);
    }
    if (!this.gran && (sx !== 1 || this.stN !== 1)) {
      // rakeet käyntiin: B soi täysillä kellon kohdasta, A alkaa hiljaa → ei hyppäystä
      this.gran = true; this.gIdle = 0;
      this.gA.p = this.v; this.gA.ph = 0; this.gB.p = this.v; this.gB.ph = 0.5;
    }
    const va = this.vArr, hist = this.hist, histC = this.histC, gk = this.glideK;
    const gran = this.gran, pa = this.gPA, pb = this.gPB, gw = this.gW, gA = this.gA, gB = this.gB;
    const dph = 1 / (GRAIN_SEC * sampleRate);
    let v = this.v, rt = this.rt, sn = this.stN;
    for (let s = 0; s < n; s++) {
      const c = c0 + s;
      va[s] = v; hist[c & HM] = v; histC[c & HM] = c;
      if (!gran) this.hW[c & HM] = -1;
      if (gran) {
        pa[s] = gA.p; pb[s] = gB.p;
        const w = Math.sin(Math.PI * gA.ph); gw[s] = w * w;   // A: sin², B: cos² → summa 1
        const hc = c & HM; this.hA[hc] = gA.p; this.hB[hc] = gB.p; this.hW[hc] = gw[s];
      }
      if (!this.halted) {
        rt += (sp - rt) * gk; sn += (sx - sn) * gk; v += rt * sn;
        if (gran) {
          gA.p += rt; gB.p += rt;
          if ((gA.ph += dph) >= 1) { gA.ph -= 1; gA.p = v; }
          if ((gB.ph += dph) >= 1) { gB.ph -= 1; gB.p = v; }
        }
      }
    }
    if (Math.abs(sp - rt) < 1e-5) rt = sp;
    if (Math.abs(sx - sn) < 1e-5) sn = sx;
    this.v = v; this.rt = rt; this.stN = sn;
    // Rakeet pois, kun venytys on ollut 1× kokonaisen rakeen ajan: silloin molemmat
    // rakeet ovat alkaneet kellon kohdasta ja lukevat täsmälleen samaa kuin kello.
    if (gran) {
      this.gIdle = sn === 1 ? this.gIdle + n : 0;
      if (this.gIdle > GRAIN_SEC * sampleRate + n) this.gran = false;
    }
  }

  /** Paluu normaaliin: siirretään raitojen alut niin, että mikään ei hyppää. */
  endClock(cEnd) {
    if (!this.vs || this.rt !== 1 || this.spEff !== 1 || this.gran || this.stN !== 1 || this.sxEff !== 1) return;
    const D = Math.round(cEnd - this.v);
    for (const x of this.tracks) if (x.len && (!x.rec || x.rec.vari)) x.start += D;
    this.gridStart += D;
    this.met.origin += D;
    this.vs = false;
  }

  /** Satunnainen liukuma: uusi tavoite välein [minS, maxS] s, siirtymä aikavakiolla k.
   *  dip > 0: tällä todennäköisyydellä tavoitteeksi tulee syvä notkahdus (3). */
  walk(w, minS, maxS, k, dip = 0) {
    if (--w.left <= 0) {
      w.tgt = dip && this.rand() < dip ? 3 : this.rand() * 2 - 1;
      w.left = Math.round((minS + (maxS - minS) * this.rand()) * sampleRate);
    }
    w.v += (w.tgt - w.v) * k;
    return w.v;
  }

  /**
   * Master Tape: kulunut nauhuri. Kaikki häiriöt kasvavat määrän mukana:
   *  - huojunta (wow): hidas sävelkorkeuden heilunta, siniaalto + satunnainen liukuma
   *  - värinä (flutter): nopea, pieni sävelkorkeuden väreily
   *  - diskantin katoaminen (low-pass 16 kHz → 2,4 kHz) ja saturaatio
   *  - tason heittely ja suuremmilla arvoilla nauhan irtoamisen kaltaiset notkahdukset
   *  - kohina (vain kun loopit soivat)
   * Huojunta ja värinä tehdään moduloidulla viivelinjalla; viive on 0 ms ehjällä ja
   * enintään ~10 ms täysillä, joten ajoitus ei käytännössä muutu.
   */
  tapeBus(bL, bR, n) {
    const tgt = this.tape;
    if (tgt === 0 && this.tNow < 1e-4) { this.tNow = 0; this.tOn = false; return; }
    if (!this.tOn) {                                   // käynnistys: ei vanhaa ääntä puskurissa
      this.tOn = true; this.tBufL.fill(0); this.tBufR.fill(0);
      this.tLpL = this.tLpR = this.tHsL = this.tHsR = 0;
    }
    const sr = sampleRate, M = TAPE_BUF - 1, TAU = 2 * Math.PI;
    let a = this.tNow;
    a += (tgt - a) * (1 - Math.pow(1 - this.fK, n));
    if (Math.abs(tgt - a) < 1e-4) a = tgt;
    this.tNow = a;
    const wowD = TAPE_WOW * sr * Math.pow(a, 1.1);
    const flD = TAPE_FLUTTER * sr * Math.pow(a, 1.2);
    const D0 = wowD + flD + 2;
    const drive = 1 + 3.5 * a;
    const lpK = 1 - Math.exp(-TAU * 16000 * Math.pow(2400 / 16000, a) / sr);
    const hissAmp = this.master && !this.halted ? 0.0015 * a * a : 0;   // kohina hillitty: täysillä ~ -65 dBFS
    const wob = 0.5 * Math.pow(a, 1.5);
    const dipP = 0.22 * Math.pow(a, 1.5);            // nauhan irtoamisen todennäköisyys / heilahdus
    const kWow = 1 - Math.exp(-1 / (0.25 * sr)), kAm = 1 - Math.exp(-1 / (0.03 * sr));
    const wInc = TAU * 0.6 / sr, fInc = TAU * 8.7 / sr, f2Inc = TAU * 13.1 / sr;
    const bfL = this.tBufL, bfR = this.tBufR;
    let w = this.tW, wp = this.tWowPh, fp = this.tFlPh, f2p = this.tFl2Ph;
    let lpL = this.tLpL, lpR = this.tLpR, hsL = this.tHsL, hsR = this.tHsR;
    for (let s = 0; s < n; s++) {
      const wr = this.walk(this.tWr, 0.3, 1.2, kWow);
      const am = this.walk(this.tAm, 0.04, 0.25, kAm, dipP);
      wp += wInc; if (wp > TAU) wp -= TAU;
      fp += fInc; if (fp > TAU) fp -= TAU;
      f2p += f2Inc; if (f2p > TAU) f2p -= TAU;
      const wow = 0.6 * Math.sin(wp) + 0.4 * wr;
      const fl = 0.7 * Math.sin(fp) + 0.3 * Math.sin(f2p);
      bfL[w] = bL[s]; bfR[w] = bR[s];
      const rp = w - (D0 + wowD * wow + flD * fl);
      const i0 = Math.floor(rp), fr = rp - i0;
      const j0 = i0 & M, j1 = (i0 + 1) & M;
      const xl = bfL[j0] + (bfL[j1] - bfL[j0]) * fr;
      const xr = bfR[j0] + (bfR[j1] - bfR[j0]) * fr;
      lpL += (xl - lpL) * lpK; lpR += (xr - lpR) * lpK;
      const g = 1 - wob * (0.5 + 0.5 * am);
      let nl = 0, nr = 0;
      if (hissAmp) {                                   // kohina: valkoinen kohina, kirkkaampi pää
        const r1 = this.rand() * 2 - 1, r2 = this.rand() * 2 - 1;
        nl = (r1 - hsL) * 0.5; hsL = r1; nr = (r2 - hsR) * 0.5; hsR = r2;
      }
      bL[s] = Math.tanh(lpL * drive) / drive * g + nl * hissAmp;
      bR[s] = Math.tanh(lpR * drive) / drive * g + nr * hissAmp;
      w = (w + 1) & M;
    }
    this.tW = w; this.tWowPh = wp; this.tFlPh = fp; this.tFl2Ph = f2p;
    this.tLpL = lpL; this.tLpR = lpR; this.tHsL = hsL; this.tHsR = hsR;
  }

  /** Satunnaisluku [0, 1) (xorshift32, ei muistinvarauksia äänisäikeessä). */
  rand() {
    let x = this.rng;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.rng = x >>> 0;
    return this.rng / 4294967296;
  }

  /**
   * Master Dropper: lyhyitä hiljaisuuksia, kuin toisto takkuaisi. Katko on joskus pehmeä
   * (hidas häivytys), joskus jyrkkä ja syvä.
   *  - negatiivinen: satunnainen virta katkoja; määrä lisää tiheyttä ja lyhentää katkoja
   *  - positiivinen: kuvio, joka on lukittu loopin iskuihin ja toistuu samana joka kierros
   *    (kulkee nauhakellon mukana, joten se seuraa myös Smooth Speediä)
   *  - ääripäissä katkot ovat niin tiheitä ja lyhyitä, että ääni murenee rakeiseksi
   */
  dropBus(bL, bR, c0, n) {
    const d = this.dropper;
    if (d === 0 && !this.drop && this.dG > 0.9999) { this.dG = 1; return; }
    const a = d < 0 ? -d : d;
    const kFast = DROP_K_FAST;
    let g = this.dG;
    const L = this.master;
    if (d > 0 && L) {
      // kuvio: loopissa nb iskua × sub lohkoa; jokaisen lohkon katko määräytyy sen numerosta
      const sub = DROP_SUBS[Math.min(DROP_SUBS.length - 1, Math.floor(a * DROP_SUBS.length))];
      const S = this.gridBeats() * sub, slot = L / S, p = 0.3 + 0.5 * a;
      let lastJ = -1, hit = false, depth = 1, duty = 0.5, k = kFast;
      for (let s = 0; s < n; s++) {
        const x = mod((this.vs ? this.vArr[s] : c0 + s) - this.gridStart, L);
        const j = Math.min(S - 1, Math.floor(x / slot));
        if (j !== lastJ) {
          lastJ = j;
          hit = dropU(j, sub, 1) < p;
          duty = 0.3 + 0.45 * dropU(j, sub, 2);
          depth = dropU(j, sub, 3) < 0.5 + 0.5 * a ? 1 : 0.55 + 0.45 * dropU(j, sub, 4);   // syvenee määrän mukana
          k = dropU(j, sub, 5) < 0.5 ? kFast : 1 - Math.exp(-1 / Math.max(48, 0.3 * duty * slot));   // pehmeä / jyrkkä
        }
        const inDrop = hit && x - j * slot < duty * slot;
        g += ((inDrop ? 1 - depth : 1) - g) * k;
        bL[s] *= g; bR[s] *= g;
      }
      this.drop = null;
    } else {
      // satunnainen virta (tai paluu ohitukseen, kun säädin on nollassa tai kuviossa ilman looppia)
      for (let s = 0; s < n; s++) {
        const c = c0 + s;
        if (d < 0 && !this.drop && c >= this.dropNext) {
          const dur = Math.max(32, sampleRate * (0.22 + (0.01 - 0.22) * a) * (0.4 + 1.2 * this.rand()));
          const smooth = this.rand() < 0.5;
          this.drop = {
            end: c + dur,
            depth: this.rand() < 0.45 + 0.5 * a ? 1 : 0.5 + 0.5 * this.rand(),   // syvenee määrän mukana
            k: smooth ? 1 - Math.exp(-1 / Math.max(48, 0.3 * dur)) : kFast,
          };
          const rate = 0.7 * Math.pow(80, a);                       // katkoa sekunnissa (0,7…56)
          const gap = -Math.log(1 - this.rand()) / rate * sampleRate;
          this.dropNext = c + dur + Math.max(0.006 * sampleRate, gap);
        }
        const dr = this.drop;
        let tgt = 1, k = this.dropRelK || kFast;
        if (dr) {
          tgt = 1 - dr.depth; k = dr.k;
          if (c >= dr.end) { this.dropRelK = dr.k; this.drop = null; tgt = 1; }
        }
        g += (tgt - g) * k;
        bL[s] *= g; bR[s] *= g;
      }
    }
    this.dG = g;
  }

  /**
   * Master Filter: low-pass ja high-pass sarjassa (2-napaiset tilamuuttujasuotimet,
   * lievä resonanssi). Keskellä molemmat ovat täysin auki, joten säätö kulkee nollan
   * läpi ilman hyppyä. Kertoimet päivitetään 16 näytteen välein, kun säätö liukuu.
   */
  filterBus(bL, bR, n) {
    const tgt = this.filter;
    if (tgt === 0 && Math.abs(this.fNow) < 1e-4) {
      if (this.fNow !== 0) { this.fNow = 0; this.fsL.fill(0); this.fsR.fill(0); }
      return;
    }
    const k = 1 / FILTER_Q, sL = this.fsL, sR = this.fsR, fk = this.fK;
    let f = this.fNow;
    let la1 = 0, la2 = 0, la3 = 0, ha1 = 0, ha2 = 0, ha3 = 0;
    for (let s = 0; s < n; s++) {
      if ((s & 15) === 0) {
        f += (tgt - f) * (1 - Math.pow(1 - fk, 16));
        if (Math.abs(tgt - f) < 1e-4) f = tgt;
        const lg = Math.tan(Math.PI * filterHz(f, 'lp') / sampleRate);
        const hg = Math.tan(Math.PI * filterHz(f, 'hp') / sampleRate);
        la1 = 1 / (1 + lg * (lg + k)); la2 = lg * la1; la3 = lg * la2;
        ha1 = 1 / (1 + hg * (hg + k)); ha2 = hg * ha1; ha3 = hg * ha2;
      }
      for (let ch = 0; ch < 2; ch++) {
        const st = ch ? sR : sL, b = ch ? bR : bL;
        // low-pass
        let v0 = b[s];
        let v3 = v0 - st[1];
        let v1 = la1 * st[0] + la2 * v3;
        let v2 = st[1] + la2 * st[0] + la3 * v3;
        st[0] = 2 * v1 - st[0]; st[1] = 2 * v2 - st[1];
        v0 = v2;
        // high-pass
        v3 = v0 - st[3];
        v1 = ha1 * st[2] + ha2 * v3;
        v2 = st[3] + ha2 * st[2] + ha3 * v3;
        st[2] = 2 * v1 - st[2]; st[3] = 2 * v2 - st[3];
        b[s] = v0 - k * v1 - v2;
      }
    }
    this.fNow = f;
  }

  renderVari(t, oL, oR, c0, n, target) {
    const L = t.len, l = t.l, r = t.r, va = this.vArr, st = t.start;
    const gl = t.pan > 0 ? 1 - t.pan : 1;
    const gr = t.pan < 0 ? 1 + t.pan : 1;
    const k = this.rampK;
    let g = t.g;
    if (target === 0 && g < 1e-5) { t.g = 0; return; }
    if (this.gran) {                                 // Stretcher: kaksi limittäistä raetta
      const pa = this.gPA, pb = this.gPB, gw = this.gW;
      for (let s = 0; s < n; s++) {
        if (c0 + s < t.playFrom) continue;
        g += (target - g) * k;
        const wa = gw[s], wb = 1 - wa;
        let p = (pa[s] - st) % L; if (p < 0) p += L;
        let i0 = p | 0, fr = p - i0, i1 = i0 + 1 >= L ? 0 : i0 + 1;
        let xl = (l[i0] + (l[i1] - l[i0]) * fr) * wa, xr = (r[i0] + (r[i1] - r[i0]) * fr) * wa;
        p = (pb[s] - st) % L; if (p < 0) p += L;
        i0 = p | 0; fr = p - i0; i1 = i0 + 1 >= L ? 0 : i0 + 1;
        xl += (l[i0] + (l[i1] - l[i0]) * fr) * wb; xr += (r[i0] + (r[i1] - r[i0]) * fr) * wb;
        oL[s] += xl * g * gl; oR[s] += xr * g * gr;
      }
      t.g = g;
      return;
    }
    for (let s = 0; s < n; s++) {
      if (c0 + s < t.playFrom) continue;
      g += (target - g) * k;
      let p = (va[s] - st) % L;
      if (p < 0) p += L;
      const i0 = p | 0, fr = p - i0;
      const i1 = i0 + 1 >= L ? 0 : i0 + 1;
      oL[s] += (l[i0] + (l[i1] - l[i0]) * fr) * g * gl;
      oR[s] += (r[i0] + (r[i1] - r[i0]) * fr) * g * gr;
    }
    t.g = g;
  }

  // ----------------------------------------------- nauhoitus ja dubbaus
  /**
   * Nauhalle-nauhoitus muutetulla nopeudella: hetken m sisääntulo kirjoitetaan nauhakellon
   * kohtaan (historiasta), kuten dubbaus. Hitaalla nopeudella samaa kohtaa ei kirjoiteta
   * kahdesti, nopealla väliin jäävät kohdat täytetään. Alkuun ja loppuun lyhyet häivytykset.
   */
  writeVariRec(t, r, iL, iR, c0, n, D) {
    const L = t.len, sl = r.sc.l, sr = r.sc.r, X = this.xN;
    for (let s = 0; s < n; s++) {
      const m = c0 + s - D;
      if (m < r.start) continue;
      const hm = m & HM;
      const pos = this.histC[hm] === m ? this.hist[hm] : m;
      const idx = mod(Math.round(pos) - t.start, L);
      const gw = this.histC[hm] === m ? this.hW[hm] : -1;   // ≥ 0: Stretcherin rakeet käytössä
      let steps = 1, dir = 1;
      if (r.last >= 0) {
        let dd = idx - r.last;
        if (dd > L / 2) dd -= L; else if (dd < -L / 2) dd += L;
        if (dd === 0 && gw < 0) continue;      // rakeilla jokainen näyte kirjoitetaan
        dir = dd < 0 ? -1 : 1;
        const ad = dd < 0 ? -dd : dd;
        if (ad <= 4) steps = ad;
        r.trav += ad;
      }
      r.last = idx;
      // häivytys alussa ja kierroksen lopussa, ettei sauma naksu
      const fade = Math.min(1, (r.trav + 1) / X, Math.max(0, (L - r.trav) / X));
      const xl = iL[s] * fade, xr = iR[s] * fade;
      if (gw >= 0) {
        // Stretcher: kirjoitetaan rakeisiin, joita toisto soitti hetkellä m (ikkunan painolla
        // sekoittaen), joten venytetty toisto toistaa soiton samalla sävelkorkeudella.
        this.grainWrite(sl, sr, L, this.hA[hm] - t.start, gw, xl, xr);
        this.grainWrite(sl, sr, L, this.hB[hm] - t.start, 1 - gw, xl, xr);
        if (r.trav >= L) { r.done = true; r.written = L; break; }
        r.written = Math.max(r.written, Math.min(L, r.trav));
        continue;
      }
      for (let j = steps - 1; j >= 0; j--) {
        const w = j ? mod(idx - dir * j, L) : idx;
        sl[w] += xl; sr[w] += xr;
      }
      if (r.trav >= L) { r.done = true; r.written = L; break; }
      r.written = Math.max(r.written, Math.min(L, r.trav));
    }
  }

  /** Rakeen kirjoitus kohtaan p (murto-osainen): uusi arvo sekoitetaan painolla w. */
  grainWrite(sl, sr, L, p, w, xl, xr) {
    if (w <= 1e-4) return;
    p %= L; if (p < 0) p += L;
    const i0 = p | 0, fr = p - i0, i1 = i0 + 1 >= L ? 0 : i0 + 1;
    const w0 = w * (1 - fr), w1 = w * fr;
    sl[i0] += (xl - sl[i0]) * w0; sr[i0] += (xr - sr[i0]) * w0;
    sl[i1] += (xl - sl[i1]) * w1; sr[i1] += (xr - sr[i1]) * w1;
  }

  writeTrack(t, iL, iR, c0, n) {
    const D = this.latency;
    const r = t.rec;
    if (r && r.vari) {
      if (!r.done) this.writeVariRec(t, r, iL, iR, c0, n, D);
      return;
    }
    if (r && !r.done) {
      const sl = r.sc.l, sr = r.sc.r;
      for (let s = 0; s < n; s++) {
        const idx = c0 + s - D - r.start;
        if (idx < 0) continue;
        if (idx >= r.stopIdx || idx >= this.maxLen) { r.done = true; break; }
        sl[idx] = iL[s]; sr[idx] = iR[s];
        r.written = idx + 1;
      }
    }
    if (t.dubFrom !== Infinity && t.l && !r) {
      const L = t.len, fb = t.layers, k = this.rampK;
      const l = t.l, rr = t.r, pk = t.peaks;
      let g = t.dubG;
      let finished = false;
      for (let s = 0; s < n; s++) {
        const m = c0 + s - D;
        const active = m >= t.dubFrom && m < t.dubUntil;
        g += ((active ? 1 : 0) - g) * k;
        if (!active && g < 1e-4) {
          if (m >= t.dubUntil) { finished = true; break; }
          continue;
        }
        // Kirjoitetaan siihen kohtaan, jota toistopää soitti hetkellä m.
        // Muuttuvalla nopeudella paikka luetaan nauhakellon historiasta: hitaalla nopeudella
        // samaan kohtaan ei kirjoiteta kahdesti, nopealla väliin jäävät kohdat täytetään.
        const hm = m & HM;
        const vari = this.histC[hm] === m;
        const idx = mod((vari ? Math.round(this.hist[hm]) : m) - t.start, L);
        let steps = 1, dir = 1;
        if (vari && t.lastW >= 0) {
          let dd = idx - t.lastW;
          if (dd > L / 2) dd -= L; else if (dd < -L / 2) dd += L;
          if (dd === 0) continue;
          dir = dd < 0 ? -1 : 1;
          const ad = dd < 0 ? -dd : dd;
          if (ad <= 4) steps = ad;
        }
        t.lastW = idx;
        const keep = 1 - g * (1 - fb);
        const xl = iL[s] * g, xr = iR[s] * g;
        for (let j = steps - 1; j >= 0; j--) {
          const w = j ? mod(idx - dir * j, L) : idx;
          const vl = l[w] * keep + xl;
          const vr = rr[w] * keep + xr;
          l[w] = vl; rr[w] = vr;
          const b = (w * BINS / L) | 0;
          if (b !== t.peakBin) { t.peakBin = b; pk[b] = 0; }
          const a = Math.max(Math.abs(vl), Math.abs(vr));
          if (a > pk[b]) pk[b] = a;
        }
      }
      t.dubG = finished ? 0 : g;
      if (finished) { t.dubFrom = Infinity; t.dubUntil = Infinity; t.peakBin = -1; t.lastW = -1; }
      t.peaksDirty = true;
    }
  }

  // ------------------------------------------------------------- process
  process(inputs, outputs) {
    const out = outputs[0];
    const oL = out[0], oR = out[1] || out[0];
    const n = oL.length;
    const c0 = currentFrame;
    if (this.tmpL.length !== n) { this.tmpL = new Float32Array(n); this.tmpR = new Float32Array(n); }
    const iL = this.tmpL, iR = this.tmpR;
    const inp = inputs[0];
    const srcL = inp && inp.length ? inp[0] : null;
    const srcR = inp && inp.length > 1 ? inp[1] : srcL;
    const ig = this.inGain;
    let pk = 0;
    for (let s = 0; s < n; s++) {
      const l = srcL ? srcL[s] * ig : 0;
      const r = srcR ? srcR[s] * ig : 0;
      iL[s] = l; iR[s] = r;
      const a = Math.max(Math.abs(l), Math.abs(r));
      if (a > pk) pk = a;
    }
    if (pk > this.inPeak) this.inPeak = pk;

    oL.fill(0); if (oR !== oL) oR.fill(0);

    // monitorointi
    const mt = this.monitor ? 1 : 0, k = this.rampK;
    let mg = this.monG;
    if (mt || mg > 1e-5) {
      for (let s = 0; s < n; s++) {
        mg += (mt - mg) * k;
        oL[s] += iL[s] * mg; oR[s] += iR[s] * mg;
      }
    } else mg = 0;
    this.monG = mg;

    let anySolo = false;
    for (const t of this.tracks) if (t.solo && t.len) { anySolo = true; break; }
    let anyHold = false;
    for (const t of this.tracks) if (t.hold && t.len) { anyHold = true; break; }

    // kiinteän pituuden nauhoitus sulkeutuu itse, näytteen tarkkuudella ennen toistoa
    for (const t of this.tracks) {
      const r = t.rec;
      if (t.state === ST.REC && r && r.fixedLen && !r.vari && c0 + n > r.start + r.fixedLen) {
        this.closeRec(t, r.start + r.fixedLen, false);
      }
    }

    // Loopit omalle väylälle: master-modifierit (Filter) käsittelevät vain loopit, eivät monitorointia.
    if (this.busL.length !== n) { this.busL = new Float32Array(n); this.busR = new Float32Array(n); }
    const bL = this.busL, bR = this.busR;
    bL.fill(0); bR.fill(0);
    this.stepClock(c0, n);
    for (const t of this.tracks) {
      this.renderTrack(t, bL, bR, c0, n, anySolo, anyHold);
      this.writeTrack(t, iL, iR, c0, n);
    }
    this.dropBus(bL, bR, c0, n);     // ennen suodinta: suodin pehmentää jyrkät katkot
    this.tapeBus(bL, bR, n);
    this.filterBus(bL, bR, n);
    for (let s = 0; s < n; s++) { oL[s] += bL[s]; oR[s] += bR[s]; }

    if (this.cal) this.processCal(oL, oR, iL, iR, c0, n);

    // naksu omaan puskuriin: master-voimakkuus ei vaikuta siihen
    const cl = this.clk && this.clk.length === n ? this.clk : (this.clk = new Float32Array(n));
    cl.fill(0);
    // muutetulla nopeudella naksu vaikenee (iskut eivät enää osu tasaisin välein)
    if (this.met.on && !this.cal && !this.halted && !this.vs) this.renderClick(cl, c0, n);

    const mv = this.masterVol;
    let op = 0;
    for (let s = 0; s < n; s++) {
      const l = softClip(oL[s] * mv + cl[s]);
      const r = softClip(oR[s] * mv + cl[s]);
      oL[s] = l; if (oR !== oL) oR[s] = r;
      const a = Math.max(Math.abs(l), Math.abs(r));
      if (a > op) op = a;
    }
    if (op > this.outPeak) this.outPeak = op;

    // ylläpito
    const cEnd = c0 + n;
    this.endClock(cEnd);
    const recLimit = this.maxLen - this.xN - this.latency - 1024;
    let peakBudget = 1;
    for (const t of this.tracks) {
      if (t.state === ST.CLOSING && cEnd > t.playFrom) t.state = ST.PLAY;
      if (t.state === ST.REC && t.rec && cEnd - t.rec.start > recLimit) {
        this.closeRec(t, cEnd, false);
        this.notice('maxlen');
      }
      if (t.rec && t.rec.done) this.finalize(t);
      if (t.peakJob && peakBudget > 0) { this.stepPeakJob(t); peakBudget--; }
    }
    if (this.dump) this.stepDump();

    this.postAcc += n;
    if (this.postAcc >= this.postEvery) { this.postAcc = 0; this.postState(cEnd); }
    return true;
  }

  postState(c) {
    const tracks = new Array(this.tracks.length);
    let peaks = null;
    for (const t of this.tracks) {
      tracks[t.i] = {
        s: t.state,
        len: t.len,
        // pysäytettynä näytetään kohta, josta toisto jatkuu
        pos: !t.len ? 0 : this.halted && !t.rec
          ? (this.isSynced(t) ? mod(this.gridStart - t.start, t.len) : 0)
          : mod(Math.floor(this.clock(c)) - t.start, t.len),
        rl: t.state === ST.REC && t.rec ? (t.rec.vari ? t.rec.trav : Math.max(0, c - t.rec.start)) : 0,
        u: t.undo.length,
        r: t.redo.length,
        p: t.playing,
        fx: !!(t.rec && t.rec.fixedLen && t.state === ST.REC),
      };
      if (t.peaksDirty) {
        t.peaksDirty = false;
        if (!peaks) peaks = {};
        peaks[t.i] = t.len ? t.peaks.slice() : null;
      }
    }
    this.port.postMessage({
      type: 'state', frame: c, sr: sampleRate, master: this.master, mt: this.masterTrack, halted: this.halted,
      // master Smooth Speed (now = sävelkorkeus) ja Stretcher (str); pos = kellon todellinen nopeus
      spd: { set: this.speed, now: this.rt, str: this.stN, pos: this.halted ? 0 : this.rt * this.stN },
      maxLen: this.maxLen, inPeak: this.inPeak, outPeak: this.outPeak, tracks, peaks,
      met: this.metState(c),
    });
    this.inPeak = 0; this.outPeak = 0;
  }
}

registerProcessor('looper', LooperProcessor);
