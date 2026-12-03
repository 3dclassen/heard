// ── HEARD — Hell/Dunkel ──
// Klassisches Skript (kein Modul), im <head> geladen, damit das Theme vor dem ersten
// Zeichnen steht und nichts aufblitzt. Drei Stufen: auto (folgt dem Handy), hell, dunkel.
// Der Schalter wird neben DE|EN in die Navigation gesetzt.
(function () {
  var KEY = 'heard_theme';
  var MODES = ['auto', 'light', 'dark'];
  var LABELS = {
    de: { auto: 'Automatisch (wie Handy)', light: 'Tagesmodus', dark: 'Nachtmodus' },
    en: { auto: 'Automatic (follows phone)', light: 'Day mode', dark: 'Night mode' }
  };
  var SVG = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  var ICONS = {
    auto:  SVG + '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/></svg>',
    light: SVG + '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    dark:  SVG + '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>'
  };
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

  function read() {
    try { var v = localStorage.getItem(KEY); return MODES.indexOf(v) >= 0 ? v : 'auto'; }
    catch (e) { return 'auto'; }
  }

  function effective(mode) {
    if (mode !== 'auto') return mode;
    return media && media.matches ? 'light' : 'dark';
  }

  function apply(mode) {
    var root = document.documentElement;
    if (mode === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', mode);
    var meta = document.querySelector('meta[name="theme-color"]');
    // Tagesmodus hat eine dunkelblaue Navigation, daher in beiden Modi dieselbe Leistenfarbe
    if (meta) meta.setAttribute('content', '#0d1738');
    updateButton(mode);
  }

  function lang() {
    try { return localStorage.getItem('heard_lang') === 'en' ? 'en' : 'de'; } catch (e) { return 'de'; }
  }

  function updateButton(mode) {
    var btn = document.getElementById('theme-toggle');
    if (!btn) return;
    var label = LABELS[lang()][mode];
    btn.innerHTML = ICONS[mode];
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.dataset.mode = mode;
    btn.dataset.effective = effective(mode);
  }

  function insertButton() {
    if (document.getElementById('theme-toggle')) return;
    var anchor = document.querySelector('.nav .lang-toggle');
    if (!anchor) return;
    var btn = document.createElement('button');
    btn.id = 'theme-toggle';
    btn.type = 'button';
    btn.className = 'theme-toggle';
    btn.addEventListener('click', function () {
      var next = MODES[(MODES.indexOf(read()) + 1) % MODES.length];
      try { localStorage.setItem(KEY, next); } catch (e) { /* privater Modus */ }
      apply(next);
    });
    anchor.parentNode.insertBefore(btn, anchor);
    updateButton(read());
    // Sprache wechselt per DE|EN: Beschriftung nachziehen
    anchor.addEventListener('click', function () { setTimeout(function () { updateButton(read()); }, 0); });
  }

  apply(read());
  if (media && media.addEventListener) media.addEventListener('change', function () { updateButton(read()); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', insertButton);
  else insertButton();
})();
