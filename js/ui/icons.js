// Kuvakkeet (24×24, ohut viiva, currentColor). Sovellus ei käytä näkyvää tekstiä,
// joten jokaisen kuvakkeen merkitys on oltava yksiselitteinen.
const s = (body) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const fill = 'fill="currentColor" stroke="none"';

export const icons = {
  // Sanamerkki LOOP!: väri seuraa teemaa (currentColor), aksentti CSS:stä (--rec)
  logo: '<svg class="logo-mark" viewBox="46 188 498 136" role="img" aria-label="Loopper"><g fill="none" stroke="currentColor" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"><path d="M66 208V304H114"/><circle cx="198" cy="256" r="48"/><circle cx="336" cy="256" r="48"/><path d="M426 304V208H452a30 30 0 0 1 0 60H426"/><path class="lm-acc" d="M522 208V272"/><circle class="lm-dot" cx="522" cy="302" r="12.4"/><circle class="lm-dot" cx="369.9" cy="222.1" r="12.4"/></g></svg>',

  // kuljetus ja tilat
  rec: s(`<circle cx="12" cy="12" r="6.5" ${fill}/>`),
  play: s(`<path d="M8 5.8v12.4a.8.8 0 0 0 1.2.7l9.6-6.2a.8.8 0 0 0 0-1.4L9.2 5.1A.8.8 0 0 0 8 5.8z" ${fill}/>`),
  stop: s(`<rect x="6.5" y="6.5" width="11" height="11" rx="1.5" ${fill}/>`),
  check: s('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  wait: s('<path d="M7 3.5h10M7 20.5h10"/><path d="M8 3.5c0 4 8 5 8 8.5s-8 4.5-8 8.5"/><path d="M16 3.5c0 4-8 5-8 8.5s8 4.5 8 8.5"/>'),
  dub: s('<path d="M3.5 9l8.5-4.5L20.5 9 12 13.5z"/><path d="M3.5 13.5L12 18l8.5-4.5"/><path d="M18.5 16.5v5M16 19h5"/>'),
  empty: s('<circle cx="12" cy="12" r="6.5" stroke-dasharray="2.2 2.6"/>'),
  lock: s('<rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>'),
  loop: s('<path d="M17 3.5l3 3-3 3"/><path d="M4 11.5v-1a4 4 0 0 1 4-4h12"/><path d="M7 20.5l-3-3 3-3"/><path d="M20 12.5v1a4 4 0 0 1-4 4H4"/>'),

  // modifierit: Smooth Speed = nopeusmittari
  speed: s('<path d="M3.5 17a8.5 8.5 0 1 1 17 0"/><path d="M12 17l4.5-5.5"/><circle cx="12" cy="17" r="1.2" fill="currentColor" stroke="none"/>'),

  // Filter: kaksi suodinkäyrää (low-pass vasemmalla, high-pass oikealla)
  filter: s('<path d="M2.5 9h4.5c2.2 0 2.8 1.5 3.6 4.5S12 19 13.5 19"/><path d="M21.5 9H17c-2.2 0-2.8 1.5-3.6 4.5"/><path d="M2.5 19h19" opacity=".35"/>'),

  // Dropper: aalto, josta puuttuu paloja
  dropper: s('<path d="M2.5 12c.9-3.5 2.1-3.5 3 0"/><path d="M9 12c.9 3.5 2.1 3.5 3 0"/><path d="M15.5 12c.9-3.5 2.1-3.5 3 0"/><path d="M6.5 12h1.5M13 12h1.5M19.5 12h2" opacity=".35"/>'),

  // Tape: kasetti
  tape: s('<rect x="2.5" y="5.5" width="19" height="13" rx="2"/><circle cx="8" cy="11" r="2"/><circle cx="16" cy="11" r="2"/><path d="M10 11h4M6.5 18.5l1.5-3h8l1.5 3"/>'),

  // Stretcher: nuolet ulospäin
  stretch: s('<path d="M2.5 12h19M6 8.5 2.5 12 6 15.5M18 8.5l3.5 3.5-3.5 3.5M9.5 5v14M14.5 5v14"/>'),

  // raidan työkalut
  undo: s('<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  redo: s('<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
  mute: s('<path d="M4 9.5h3l4.5-4v13l-4.5-4H4z"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/>'),
  solo: s(`<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" ${fill}/>`),
  volume: s('<path d="M4 9.5h3l4.5-4v13l-4.5-4H4z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>'),
  more: s(`<circle cx="6" cy="12" r="1.4" ${fill}/><circle cx="12" cy="12" r="1.4" ${fill}/><circle cx="18" cy="12" r="1.4" ${fill}/>`),
  trash: s('<path d="M4.5 7h15M10 11v6M14 11v6M6.5 7l.8 11.5a2 2 0 0 0 2 1.5h5.4a2 2 0 0 0 2-1.5L17.5 7M9.5 7V4.5h5V7"/>'),

  // yläpalkki ja valikot
  // äänen sisääntulo: nuoli liitäntään (ääni tulee sisään)
  input: s(`<circle cx="16.5" cy="12" r="5"/><circle cx="16.5" cy="12" r="1.6" ${fill}/><path d="M2.5 12h7.5M7 9l3 3-3 3"/>`),
  phones: s('<path d="M4 15v-2.5a8 8 0 0 1 16 0V15"/><rect x="3.5" y="14" width="4" height="6.5" rx="1.6"/><rect x="16.5" y="14" width="4" height="6.5" rx="1.6"/>'),
  keys: s('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 5v8.5M12 5v8.5M16 5v8.5"/>'),
  folder: s('<path d="M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5V17a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17z"/>'),
  open: s('<path d="M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h7a1.5 1.5 0 0 1 1.5 1.5v1"/><path d="M3.5 17V9.5M3.5 18.5l2.6-7a1.5 1.5 0 0 1 1.4-1h12.4l-2.8 8z"/>'),
  share: s('<path d="M12 15V3.5M7.5 8L12 3.5 16.5 8"/><path d="M5 12v6.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V12"/>'),
  gear: s('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>'),
  x: s('<path d="M6 6l12 12M18 6L6 18"/>'),
  save: s('<path d="M5 3.5h11l3.5 3.5v12a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5z"/><path d="M8 3.5v5h7v-5M8 20.5v-6h8v6"/>'),

  // teema
  moon: s('<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z"/>'),
  sun: s('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>'),
  auto: s(`<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" ${fill}/>`),

  // asetukset
  layers: s('<path d="M3.5 8L12 3.5 20.5 8 12 12.5z"/><path d="M3.5 12L12 16.5 20.5 12" opacity=".7"/><path d="M3.5 16L12 20.5 20.5 16" opacity=".4"/>'),
  pan: s('<path d="M7 8l-4 4 4 4M17 8l4 4-4 4M3 12h18"/>'),
  latency: s('<circle cx="12" cy="13.5" r="7"/><path d="M12 13.5V10M9.5 2.5h5M12 2.5v4"/>'),
  trim: s('<circle cx="6" cy="7" r="2.6"/><circle cx="6" cy="17" r="2.6"/><path d="M8.3 8.6L20 17M8.3 15.4L20 7"/>'),
  zero: s('<path d="M2.5 12h19" opacity=".45"/><path d="M3 12c2.2-6 5-6 7.5 0s5.3 6 7.5 0"/><circle cx="10.5" cy="12" r="1.6" fill="currentColor" stroke="none"/>'),
  zoomIn: s('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20.5 20.5M7.5 10.5h6M10.5 7.5v6"/>'),
  zoomOut: s('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20.5 20.5M7.5 10.5h6"/>'),
  tap: s('<circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="9.5" opacity=".4"/>'),
  countin: s('<path d="M3.5 12h11"/><path d="M11 8l4 4-4 4"/><path d="M19.5 5v14"/>'),
  grid: s('<rect x="3.5" y="6" width="17" height="12" rx="1.5"/><path d="M9.2 6v12M14.8 6v12"/>'),
  minus: s('<path d="M6 12h12"/>'),
  plus: s('<path d="M6 12h12M12 6v12"/>'),
  metronome: s('<path d="M9 3.5h6l3.5 17h-13z"/><path d="M12 16l5-8.5"/><path d="M7.5 15.5h9"/>'),
  refresh: s('<path d="M20 11a8 8 0 0 0-14.3-4.5L4 8.5"/><path d="M4 3.5v5h5"/><path d="M4 13a8 8 0 0 0 14.3 4.5l1.7-2"/><path d="M20 20.5v-5h-5"/>'),
  gain: s('<path d="M4 18h16"/><path d="M6 18v-3M10 18v-6M14 18v-9M18 18v-12"/>'),
  master: s('<path d="M4 9.5h3l4.5-4v13l-4.5-4H4z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>'),
  mix: s('<path d="M3 12h2l2-5 3 10 3-12 3 9 2-2h3"/>'),
  stems: s('<path d="M3 7h3l2-2.5 2 5 2-3 2 1.5h7"/><path d="M3 17h3l2-2.5 2 5 2-3 2 1.5h7" opacity=".6"/>'),
  alert: s('<path d="M12 4l9 16H3z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.3" r=".6" fill="currentColor"/>'),
  spinner: s('<path d="M12 3.5a8.5 8.5 0 1 1-8.5 8.5" />'),
  all: s('<rect x="3.5" y="5" width="17" height="5" rx="1.5"/><rect x="3.5" y="14" width="17" height="5" rx="1.5"/>'),
};

export function icon(name, cls = '') {
  return `<span class="i ${cls}">${icons[name] || ''}</span>`;
}
