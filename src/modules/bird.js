/**
 * The bird that lives on Odak, on the Today page: its stage, mood, health and how far it has grown.
 *
 * Read with $PET (firmware 2.9.18 or 1.8.0 and later), which answers with 3 or 4 lines:
 *   Pet: young, form -, grown 8 days (born day 20790), 6 to adult
 *   Pet: feel stuffy, mood 120/240 (2 hearts), health 240/240 (4 hearts)        ", SICK" at the end when sick
 *   Pet: bad air taken in 0/240, growth on                                       2.9.24 / 1.8.5 and later
 *   Pet: while growing clean days 5, clean nights 4, actions 2; today …; thanks at 1796740000
 * or "Pet: no egg yet (…)" before the first measurement. What it says and how it looks follow the
 * firmware (pet.cpp, pet_screen.cpp).
 */

import { t } from '../i18n.js';
import { isLite } from './models.js';

const ADULT_DAYS = 14;      // growth days to adulthood
const THANKS_S = 3600;      // it says thanks this long after an Air Coach action
const STAGES = ['egg', 'chick', 'young', 'adult'];

/** A line of the $PET reply. */
export const isPetLine = (line) => line.startsWith('Pet: ');
/** The line that ends the reply. */
export const endsPet = (line) => line.startsWith('Pet: while growing') || line.startsWith('Pet: no egg yet') || line.includes('Unknown command: PET');

/** The bird in the lines of a $PET reply; null when they don't hold one. */
export function parsePet(lines) {
  const text = lines.filter(isPetLine).join('\n');
  if (text.includes('no egg yet')) return { stage: 'none', form: '-', grown: 0, born: 0, feel: 'ok', mood: 4, health: 4, sick: false, paused: false, thanksAt: 0 };
  const life = /Pet: (egg|chick|young|adult), form (-|sun|wind|night), grown (\d+) days \(born day (\d+)\)/.exec(text);
  const now = /Pet: feel (\w+), mood \d+\/\d+ \((\d) hearts\), health \d+\/\d+ \((\d) hearts\)(, SICK)?/.exec(text);
  if (!life || !now) return null;
  const sick = !!now[4];
  return {
    stage: life[1],
    form: life[2],
    grown: Number(life[3]),
    born: Number(life[4]),
    feel: now[1],
    mood: Math.min(4, Number(now[2])),
    health: Math.min(4, Number(now[3])),
    sick,
    paused: /growth (paused|on)/.exec(text) ? /growth paused/.test(text) : sick,   // older firmware: sick = paused
    thanksAt: Number(/thanks at (\d+)/.exec(text)?.[1] || 0),
  };
}

// ─── What it says ───────────────────────────────────────────────────────────
const SAYS = {
  happy: [t('The air is clean!'), t("I'm happy, so I'm singing.")],
  ok: [t('Not bad'), t('A bit cleaner would be great.')],
  stuffy: [t("It's stuffy…"), t("I'm getting sleepy. Open a window?")],
  dusty: [t('Cough cough!'), t('Dusty in here. Purifier, please?')],
  smell: [t('Ugh, that smell!'), t('I feel dizzy. Air the room?')],
  hot: [t('So hot!'), t('My feathers are too hot. Cool it down?')],
  cold: [t("I'm cold!"), t('All puffed up. Warm it up?')],
  dry: [t('So dry!'), t('My beak is dry. Some humidity?')],
  damp: [t('So damp!'), t('My feathers are all wet. Open a window?')],
};
const FORMS = { sun: t('Sun canary'), wind: t('Wind canary'), night: t('Night canary') };
const BY = { sun: t('Sun: grew up with clean days'), wind: t('Wind: grew up with your actions'), night: t('Night: grew up with clean nights') };

/** Seconds since 1970 in local time, as Odak keeps its clock. */
const localNow = () => Math.floor(Date.now() / 1000) - new Date().getTimezoneOffset() * 60;

/** The words on the card for a bird at local time `now`. */
export function describe(bird, now = localNow()) {
  const age = bird.born ? Math.floor(now / 86400) - bird.born + 1 : 0;
  const name = { none: t('Egg'), egg: t('Egg'), chick: t('Chick'), young: t('Young canary') }[bird.stage] || FORMS[bird.form] || t('Canary');
  const title = age > 0 ? t('{bird}, day {day}', { bird: name, day: age }) : name;
  const thankful = bird.thanksAt && now >= bird.thanksAt && now - bird.thanksAt < THANKS_S && (bird.feel === 'happy' || bird.feel === 'ok');

  let says = SAYS[bird.feel] || SAYS.ok;
  if (bird.stage === 'none') says = [t('No egg yet'), t('It appears with the first measurement.')];
  else if (bird.stage === 'egg') says = [t('An egg!'), t("It's warming up. A full day hatches it.")];
  else if (bird.sick) says = [t("I'm a bit sick"), t('The air is very bad. Clean air heals me.')];
  else if (thankful) says = [t('Ahh, thank you!'), t('Fresh air at last. I feel great.')];

  const left = Math.max(0, ADULT_DAYS - bird.grown);
  let growth;
  if (bird.stage === 'adult') growth = BY[bird.form] || t('Fully grown!');
  else if (bird.paused && bird.stage !== 'none') growth = t('Growth is paused: it needs cleaner air');
  else if (bird.stage === 'none' || bird.stage === 'egg') growth = t('Hatches after a full day');
  else growth = left === 1 ? t('Adult tomorrow') : t('Adult in {count} days', { count: left });
  return { title, head: says[0], text: says[1], growth, grown: Math.min(1, bird.grown / ADULT_DAYS), thankful: !!thankful };
}

// ─── The drawing (the shapes of pet_screen.cpp, in colour) ──────────────────
const COLORS = {
  plain: { body: '#F6CD4C', wing: '#E3A92F', line: '#5B4312' },
  night: { body: '#53617F', wing: '#F3EBD8', line: '#232B3D' },
};
const n1 = (v) => Math.round(v * 10) / 10;
const path = (points, close = false) => `M${points.map(([x, y]) => `${n1(x)} ${n1(y)}`).join('L')}${close ? 'Z' : ''}`;
const stroke = (d, color, width = 2.4) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const shape = (d, fill, line, width = 2.4) => `<path d="${d}" fill="${fill}" stroke="${line}" stroke-width="${width}" stroke-linejoin="round"/>`;

function eggSvg(faded) {
  const line = '#6B5A35';
  const spot = (x, y, rx) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${rx * 0.7}" fill="#D9C79C"/>`;
  return `<g${faded ? ' opacity="0.45"' : ''}><path d="M66 22C83 22 92 50 92 68C92 85 80 96 66 96C52 96 40 85 40 68C40 50 49 22 66 22Z" fill="#FBF3DC" stroke="${line}" stroke-width="2.6"/>
    ${spot(55, 76, 5)}${spot(79, 55, 4)}${spot(71, 85, 3.5)}${faded ? '' : stroke('M44 58L53 50L60 59L69 48L77 58L88 51', line, 2)}</g>`;
}

/** The bird as an SVG picture, 132 × 112. */
export function birdSvg(bird, thankful = false) {
  const wrap = (inner) => `<svg viewBox="0 0 132 112" aria-hidden="true">
    <path d="M6 104H126" stroke="#CFCBBF" stroke-width="2" stroke-linecap="round"/>${inner}</svg>`;
  if (bird.stage === 'none' || bird.stage === 'egg') return wrap(`<g transform="translate(0 7)">${eggSvg(bird.stage === 'none')}</g>`);

  const chick = bird.stage === 'chick';
  const adult = bird.stage === 'adult';
  const form = adult ? bird.form : '-';
  const c = form === 'night' ? COLORS.night : COLORS.plain;
  const r = chick ? 27 : adult ? 33 : 31;
  const cx = form === 'wind' ? 72 : adult ? 63 : 60; const cy = chick ? 74 : adult ? 63 : 65;
  const hx = cx + (chick ? 0.2 : 0.35) * r; const hy = cy - (chick ? 0.3 : 0.45) * r; const hr = (chick ? 0.62 : 0.58) * r;
  const bx = cx - (chick ? 0.02 : 0.05) * r; const by = cy + (chick ? 0.14 : 0.18) * r;
  const brx = (chick ? 0.8 : 0.95) * r; const bry = 0.72 * r; const tilt = chick ? 0 : -8.6;

  const feel = bird.sick ? 'sick' : thankful ? 'thanks' : bird.feel;
  const eye = { happy: 'happy', thanks: 'happy', stuffy: 'sleepy', smell: 'wide', dry: 'open', ok: 'open' }[feel] || 'sad';
  const beakOpen = ['happy', 'thanks', 'stuffy', 'dusty', 'hot', 'dry'].includes(feel);
  const out = [];

  // Tail
  if (!chick) {
    const tl = r * (adult ? 0.8 : 0.55) * (form === 'wind' ? 1.5 : 1);
    out.push(shape(path([[bx - 0.7 * r, by - 0.2 * r], [bx - 0.72 * r - tl, by - 0.55 * r], [bx - 0.78 * r - tl * 0.9, by], [bx - 0.55 * r, by + 0.4 * r]], true), c.wing === '#F3EBD8' ? c.body : c.wing, c.line));
  }
  // Legs
  for (const i of [0, 1]) {
    const lx = bx - 0.12 * r + i * 0.3 * r; const ly = by + bry - 3;
    out.push(stroke(`${path([[lx, ly], [lx, 103]])}${path([[lx - 3, 103.5], [lx + 5, 103.5]])}`, '#B5672A', 2.2));
  }
  // Head and body as one outline: both shapes with a line, then both again without
  const round = (extra) => `<circle cx="${n1(hx)}" cy="${n1(hy)}" r="${n1(hr)}" ${extra}/><ellipse cx="${n1(bx)}" cy="${n1(by)}" rx="${n1(brx)}" ry="${n1(bry)}" transform="rotate(${tilt} ${n1(bx)} ${n1(by)})" ${extra}/>`;
  // Crest: rays for the Sun, three feathers for the others
  const tx = hx - 0.05 * hr; const ty = hy - hr + 1;
  if (form === 'sun') {
    out.push(stroke([-150, -120, -90, -60, -30].map((a) => [Math.cos(a * Math.PI / 180), Math.sin(a * Math.PI / 180)])
      .map(([x, y]) => path([[tx + x * 3, ty + 2 + y * 3], [tx + x * hr * 0.75, ty + 2 + y * hr * 0.75]])).join(''), '#E08A2B', 3));
  } else {
    const k = chick ? 0.7 : adult ? 1.25 : 1;
    out.push(stroke(`${path([[tx - 3, ty + 1], [tx - 7 * k, ty - 6 * k]])}${path([[tx + 1, ty], [tx + k, ty - 9 * k]])}${chick ? '' : path([[tx + 5, ty + 2], [tx + 9 * k, ty - 5 * k]])}`, c.line));
  }
  // The beak sits behind the edge of the head
  const px = hx + hr * 0.86; const py = hy + 0.1 * hr; const pl = hr * 0.62;
  out.push(beakOpen
    ? shape(path([[px - 3, py - 0.32 * hr], [px + pl, py - 0.16 * hr], [px - 2, py + 0.04 * hr]], true), '#E8833A', c.line, 1.6)
      + shape(path([[px - 3, py + 0.1 * hr], [px + pl * 0.75, py + 0.36 * hr], [px - 4, py + 0.4 * hr]], true), '#D16F2A', c.line, 1.6)
    : shape(path([[px - 3, py - 0.3 * hr], [px + pl, py + 0.02 * hr], [px - 3, py + 0.3 * hr]], true), '#E8833A', c.line, 1.6));
  out.push(round(`fill="${c.body}" stroke="${c.line}" stroke-width="5"`), round(`fill="${c.body}"`));
  if (form === 'night') {
    out.push(`<ellipse cx="${n1(bx + 0.3 * r)}" cy="${n1(by + 0.14 * r)}" rx="${n1(0.5 * r)}" ry="${n1(0.4 * r)}" fill="#F3EBD8"/><circle cx="${n1(hx + 0.36 * hr)}" cy="${n1(hy)}" r="${n1(0.46 * hr)}" fill="#F3EBD8"/>`);
  }
  // Scarf
  if (feel === 'cold') {
    out.push(stroke(path([[hx - hr * 0.9, hy + hr * 0.72], [hx, hy + hr * 0.98], [hx + hr * 0.82, hy + hr * 0.72]]), '#C9534A', hr * 0.42)
      + stroke(path([[hx - hr * 0.42, hy + hr * 0.95], [hx - hr * 0.62, hy + hr * 1.7]]), '#B2443C', hr * 0.36));
  }
  // Wing
  const up = feel === 'thanks' && !chick;
  const wx = bx - (chick ? 0.25 : up ? 0.42 : 0.15) * r; const wy = by + (chick ? 0.05 : up ? -0.5 : -0.02) * r;
  const angle = chick ? -23 : up ? 57 : -20;
  out.push(`<ellipse cx="${n1(wx)}" cy="${n1(wy)}" rx="${n1((chick ? 0.32 : 0.54) * r)}" ry="${n1((chick ? 0.2 : 0.29) * r)}" transform="rotate(${angle} ${n1(wx)} ${n1(wy)})" fill="${c.wing}" stroke="${c.line}" stroke-width="2"/>`);
  // Face
  const ex = hx + 0.4 * hr; const ey = hy - 0.08 * hr; const e = Math.max(2, (chick ? 0.2 : 0.17) * hr);
  const shades = form === 'sun' && (eye === 'happy' || eye === 'open');
  const ink = '#2A2010';
  if (shades) {
    out.push(`<rect x="${n1(ex - e * 2)}" y="${n1(ey - e * 1.5)}" width="${n1(e * 4.2)}" height="${n1(e * 2.9)}" rx="${n1(e)}" fill="${ink}"/>${stroke(path([[ex - e * 2, ey - e * 0.6], [hx - hr * 0.75, hy - hr * 0.35]]), ink, 2)}`);
  } else if (eye === 'happy') out.push(stroke(path([[ex - e * 1.4, ey + e * 0.7], [ex, ey - e * 0.9], [ex + e * 1.4, ey + e * 0.7]]), ink, 2.2));
  else if (eye === 'sleepy') out.push(stroke(`${path([[ex - e * 1.6, ey + 1], [ex + e * 1.5, ey]])}${path([[ex - e * 0.9, ey + e * 1.2], [ex + e * 0.8, ey + e]])}`, ink, 2));
  else {
    const size = eye === 'wide' ? e * 1.5 : e * 1.1;
    out.push(`<circle cx="${n1(ex)}" cy="${n1(ey)}" r="${n1(size)}" fill="${ink}"/><circle cx="${n1(ex + size * 0.35)}" cy="${n1(ey - size * 0.35)}" r="${n1(size * 0.32)}" fill="#FFF"/>`);
    if (eye === 'sad') out.push(stroke(path([[ex - e * 1.7, ey - e * 1.6], [ex + e * 1.2, ey - e * 2.7]]), ink, 2));
  }
  if (!shades) out.push(`<ellipse cx="${n1(ex - 0.05 * hr)}" cy="${n1(ey + 0.54 * hr)}" rx="${n1(0.2 * hr)}" ry="${n1(0.12 * hr)}" fill="#EE8F6A" opacity="0.75"/>`);

  // Around it
  const gray = '#8C8A83';
  if (feel === 'happy') {
    out.push(...[[106, 34], [118, 22]].map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="3.4" ry="2.5" transform="rotate(-20 ${x} ${y})" fill="#2C5944"/>${stroke(`M${x + 2.8} ${y - 0.5}V${y - 11}L${x + 6.5} ${y - 7.5}`, '#2C5944', 1.8)}`));
  } else if (feel === 'stuffy') {
    out.push(`<g fill="${gray}" font-weight="700"><text x="98" y="36" font-size="15">z</text><text x="108" y="26" font-size="12">z</text><text x="116" y="18" font-size="9">z</text></g>`);
  } else if (feel === 'dusty') {
    out.push(`<g fill="#A89B7C">${[[14, 30], [24, 46], [34, 22], [48, 14], [66, 12], [94, 20], [106, 34], [118, 24], [114, 52], [122, 66], [108, 78], [10, 62], [20, 78]].map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i % 3 ? 1.4 : 2.2}"/>`).join('')}</g>`);
  } else if (feel === 'smell') {
    out.push(stroke([104, 112, 120].map((x, i) => `M${x} ${48 - (i % 2) * 6}q4 -4 0 -8t0 -8`).join(''), '#7E9A3C', 2));
  } else if (feel === 'hot' || feel === 'damp') {
    const drop = (x, y) => `<path d="M${x} ${y - 6}C${x + 4} ${y} ${x + 3} ${y + 4} ${x} ${y + 4}C${x - 3} ${y + 4} ${x - 4} ${y} ${x} ${y - 6}Z" fill="#6FA8D6"/>`;
    out.push((feel === 'hot' ? [[hx - hr - 5, hy - hr * 0.4], [hx + hr * 0.7, hy - hr - 3]] : [[20, 34], [40, 20], [100, 24], [116, 40], [112, 66]]).map(([x, y]) => drop(n1(x), n1(y))).join(''));
  } else if (feel === 'cold') {
    out.push(stroke([0, 1, 2].map((i) => `M${n1(cx - r * 0.95)} ${n1(cy - r - 3 + i * 9)}l-3 3l3 3`).join(''), '#6FA8D6', 2));
  } else if (feel === 'sick') {
    out.push(`<g stroke-linecap="round"><path d="M${n1(px + pl * 0.3)} ${n1(py + 2)}l11 8" stroke="${c.line}" stroke-width="5"/><path d="M${n1(px + pl * 0.3)} ${n1(py + 2)}l11 8" stroke="#FFF" stroke-width="2.8"/><path d="M${n1(px + pl * 0.3)} ${n1(py + 2)}l5 3.6" stroke="#C9534A" stroke-width="1.8"/></g>`);
  } else if (feel === 'thanks') {
    out.push(...[[104, 34, 1], [118, 24, 0.8], [98, 18, 0.65]].map(([x, y, s]) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 5C-9 -2 -5 -9 0 -4C5 -9 9 -2 0 5Z" fill="#C9534A"/>`));
  }
  return wrap(out.join(''));
}

const HEART = '<svg width="15" height="14" viewBox="-9 -9 18 16" aria-hidden="true"><path d="M0 6C-10 -1 -6 -10 0 -4.5C6 -10 10 -1 0 6Z"/></svg>';

export class BirdView {
  constructor(root) {
    this.root = root;
    this.bird = null;
    this.model = null;
  }

  /** The bird of an Odak Lite has a mood but no health: that comes from dust and TVOC. */
  setModel(model) {
    this.model = model;
    this.render();
  }

  /** Show a bird; null hides the card (older firmware, or not read yet). */
  show(bird) {
    this.bird = bird;
    this.render();
  }

  render() {
    const { root, bird } = this;
    root.classList.toggle('d-none', !bird);
    if (!bird) return;
    const words = describe(bird);
    root.querySelector('#bird-title').textContent = words.title;
    root.querySelector('#bird-art').innerHTML = birdSvg(bird, words.thankful);
    root.querySelector('#bird-head').textContent = words.head;
    root.querySelector('#bird-text').textContent = words.text;
    root.querySelector('#bird-growth').textContent = words.growth;
    root.querySelector('#bird-bar').style.width = `${Math.round(words.grown * 100)}%`;
    const alive = STAGES.indexOf(bird.stage) > 0;   // an egg feels nothing yet
    root.querySelector('#bird-hearts').classList.toggle('d-none', !alive);
    for (const [id, label, count] of [['bird-mood', t('Mood'), bird.mood], ['bird-health', t('Health'), bird.health]]) {
      const el = root.querySelector(`#${id}`);
      const hidden = id === 'bird-health' && isLite(this.model);
      el.classList.toggle('d-none', hidden);
      el.previousElementSibling.classList.toggle('d-none', hidden);   // its name
      el.setAttribute('aria-label', t('{label}: {count} of 4', { label, count }));
      el.innerHTML = [0, 1, 2, 3].map((i) => `<span class="heart${i < count ? ' on' : ''}">${HEART}</span>`).join('');
    }
  }
}
