// ── HEARD — Festival-Plakette oben in der Navigation ──
// Zeigt "MODEM 2027" statt "MODEM Festival". Wird es eng, kürzt die Mitte:
// vorne mindestens 5 Zeichen, die Jahreszahl hinten bleibt immer stehen ("Natio…2027").

export function festivalShortName(f) {
  if (!f) return '';
  const year = (f.date_start || '').slice(0, 4) || (String(f.id || '').match(/(\d{4})$/)?.[1] ?? '');
  const name = String(f.name || f.id || '')
    .replace(/\bFestival\b/gi, ' ')
    .replace(/\s*\d{4}\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { name, year };
}

export function renderNavFestival(btn, f) {
  if (!btn) return;
  if (!f) { btn.style.display = 'none'; return; }
  const { name, year } = festivalShortName(f);
  btn.textContent = '';
  const head = document.createElement('span');
  head.className = 'nf-head';
  head.textContent = name;
  // Kurze Namen (MODEM, MOYN) nie kürzen, längere behalten vorne mindestens 5 Zeichen
  if (name.length > 5) head.classList.add('nf-long');
  btn.appendChild(head);
  if (year) {
    const tail = document.createElement('span');
    tail.className = 'nf-year';
    tail.textContent = year;
    btn.appendChild(tail);
  }
  btn.title = year ? `${name} ${year}` : name;
  btn.style.display = '';
}
