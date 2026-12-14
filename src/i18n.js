// Interface language for the main window: English, Turkish or German.
//
// The English text is the key: t('Connected to {path}', { path }) looks the sentence up in
// locales/tr.js, locales/de.js or locales/ja.js and falls back to the English when it has no translation. The static page
// (index.html) is translated once at start-up by translatePage(); text nodes and the title,
// placeholder and aria-label attributes are looked up as they are, and elements marked
// data-i18n-html (sentences with <b> or links inside) are looked up by their whole inner HTML.
// Changing the language reloads the window (see renderer.js), so nothing is re-translated live.

import TR from './locales/tr.js';
import DE from './locales/de.js';
import JA from './locales/ja.js';

const STORAGE_KEY = 'odak.language';
export const LANGUAGES = { en: 'English', tr: 'Türkçe', de: 'Deutsch', ja: '日本語' };
const DICTIONARIES = { tr: TR, de: DE, ja: JA };

function detectLanguage() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved in LANGUAGES) return saved;
  } catch (e) { /* storage blocked: follow the system */ }
  const system = (navigator.language || '').toLowerCase();
  const code = system.slice(0, 2);
  return code in DICTIONARIES ? code : 'en';
}

export const lang = detectLanguage();
/** For toLocaleString() and friends. */
/** Two sentences one after the other: Japanese puts no space after 。 */
export function sentences(...parts) {
  return parts.filter(Boolean).join(lang === 'ja' ? '' : ' ');
}

export const locale = { tr: 'tr-TR', de: 'de-DE', ja: 'ja-JP' }[lang] || 'en-GB';
const DICT = DICTIONARIES[lang] || {};

export function saveLanguage(code) {
  try { localStorage.setItem(STORAGE_KEY, code); } catch (e) { /* ignore */ }
}

const normalize = (text) => text.replace(/\s+/g, ' ').trim();

/** Translate `text` and fill in {name} placeholders from `vars`. */
export function t(text, vars) {
  let out = DICT[text] !== undefined ? DICT[text] : text;
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, key) => (key in vars ? vars[key] : m));
  return out;
}

/** Translate the static text of the page (or of `root`). */
export function translatePage(root = document.body) {
  document.documentElement.lang = lang;
  if (lang === 'en') return;
  document.title = t(document.title);
  for (const el of root.querySelectorAll('[data-i18n-html]')) {
    const html = DICT[normalize(el.innerHTML)];
    if (html !== undefined) el.innerHTML = html;
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement.closest('script, style, [data-i18n-html]')
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const key = normalize(node.nodeValue);
    if (!key || DICT[key] === undefined) continue;
    const lead = /^\s*/.exec(node.nodeValue)[0];
    const trail = /\s*$/.exec(node.nodeValue)[0];
    node.nodeValue = `${lead}${DICT[key]}${trail}`;
  }
  for (const attr of ['title', 'placeholder', 'aria-label']) {
    for (const el of root.querySelectorAll(`[${attr}]`)) {
      const value = DICT[normalize(el.getAttribute(attr))];
      if (value !== undefined) el.setAttribute(attr, value);
    }
  }
}
