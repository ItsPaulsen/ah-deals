// Dropdown menu, as Selskap's sort menu (selskap/site/ui.mjs menu(), the design system's
// pattern): a field-styled pill opens a floating list with a check on the selected option.
// Copied as is, with the few helpers and Tabler icons it needs; align added for a menu on the right.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TABLER = {
  chevron: '<path d="M6 9l6 6l6 -6"/>',
  check: '<path d="M5 12l5 5l10 -10"/>',
  clock: '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0"/><path d="M12 7v5l3 3"/>',
  flask: '<path d="M9 3l6 0"/><path d="M10 9l4 0"/><path d="M10 3v6l-4 11a.7 .7 0 0 0 .5 1h11a.7 .7 0 0 0 .5 -1l-4 -11v-6"/>',
};
const tabler = (name, cls) =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TABLER[name]}</svg>`;

// Dropdown menu (design system pattern): a field-styled trigger opens a floating
// list with a check on the selected option. Native popover
// handles show/hide, outside click and Esc; this adds placement and the keyboard.
let menuCount = 0;
// compactIcon: a Tabler icon the trigger shrinks to on small screens (CSS decides when).
// icon: a Tabler icon the trigger always is, with the chevron and no field (the theme picker)
// align: 'end' lines the list up with the trigger's right edge (a menu at a row's far right)
export function menu(root, { label, value, options, onChange, compactIcon, icon, align }) {
  const id = `menu-${++menuCount}`;
  root.innerHTML = `
    <button class="menu__trigger${icon ? ' menu__trigger--icon' : ''}" type="button" popovertarget="${id}" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}" aria-label="${esc(label)}"></button>
    <div class="menu__list" id="${id}" popover role="listbox" aria-label="${esc(label)}">
      ${options.map((o) => `<button class="menu__item" type="button" role="option" tabindex="-1" data-value="${esc(o.value)}"><span>${esc(o.label)}</span>${tabler('check', 'menu__check')}</button>`).join('')}
    </div>`;
  const trigger = root.querySelector('.menu__trigger');
  const list = root.querySelector('.menu__list');
  const items = [...list.querySelectorAll('.menu__item')];

  const select = (v) => {
    value = v;
    const o = options.find((x) => x.value === v) || options[0];
    trigger.innerHTML = icon
      ? `${tabler(icon, 'menu__icon')}${tabler('chevron', 'menu__chevron')}`
      : `${compactIcon ? tabler(compactIcon, 'menu__compact') : ''}<span class="menu__value">${esc(o.label)}</span>${tabler('chevron', 'menu__chevron')}`;
    // The name says what it's for and holds what it shows ("Sorter etter: Parse"), so voice
    // control finds it by the word on screen
    trigger.setAttribute('aria-label', `${label}: ${o.label}`);
    items.forEach((it) => it.setAttribute('aria-selected', String(it.dataset.value === v)));
  };
  // Fix the trigger to its widest option so it doesn't resize (and shift the
  // controls) when the choice changes. Re-measured once the web font has loaded.
  const fitWidth = () => {
    trigger.style.minWidth = '';
    const current = value; // select() updates value, so restore the real choice after measuring
    let widest = 0;
    for (const o of options) { select(o.value); widest = Math.max(widest, trigger.offsetWidth); }
    select(current);
    trigger.style.minWidth = `${Math.ceil(widest)}px`;
  };
  select(value);
  fitWidth();
  document.fonts?.ready.then(fitWidth);
  // Measured while hidden (a tab without lines, or before login) it's 0: fit once it shows
  new ResizeObserver(() => { if (trigger.offsetWidth && !parseFloat(trigger.style.minWidth)) fitWidth(); }).observe(root);

  const place = () => {
    const r = trigger.getBoundingClientRect();
    list.style.minWidth = `${r.width}px`;
    // Measure at the left edge first, so the viewport can't squeeze (and wrap) it
    list.style.left = '0px';
    list.style.top = '0px';
    const w = list.offsetWidth;
    const h = list.offsetHeight;
    // Flip up when there's no room below, and align to the trigger's right edge
    // when there's no room to the right
    const below = r.bottom + 4;
    const top = below + h > innerHeight - 8 && r.top - h - 4 > 0 ? r.top - h - 4 : below;
    const vw = document.documentElement.clientWidth; // excludes the scrollbar, unlike innerWidth
    const start = align === 'end' || r.left + w > vw - 8 ? r.right - w : r.left;
    const left = Math.max(8, Math.min(start, vw - w - 8));
    list.style.top = `${Math.round(top)}px`;
    list.style.left = `${Math.round(left)}px`;
  };
  const close = () => list.matches(':popover-open') && list.hidePopover();

  // popovertarget makes the trigger the native invoker: a click toggles it, and a
  // click on the trigger doesn't count as an outside click (so it closes, not reopens)
  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); list.showPopover(); }
  });
  list.addEventListener('toggle', (e) => {
    const open = e.newState === 'open';
    trigger.setAttribute('aria-expanded', String(open));
    if (open) {
      place();
      (items.find((it) => it.dataset.value === value) || items[0]).focus();
      addEventListener('scroll', close, { passive: true, once: true });
      addEventListener('resize', close, { once: true });
    } else if (!document.activeElement || document.activeElement === document.body || list.contains(document.activeElement)) {
      trigger.focus();
    }
  });
  list.addEventListener('click', (e) => {
    const it = e.target.closest('.menu__item');
    if (!it) return;
    close();
    if (it.dataset.value !== value) { select(it.dataset.value); onChange(value); }
  });
  list.addEventListener('pointermove', (e) => {
    const it = e.target.closest('.menu__item');
    if (it && it !== document.activeElement) it.focus({ preventScroll: true });
  });
  list.addEventListener('keydown', (e) => {
    const i = items.indexOf(document.activeElement);
    const go = (n) => { e.preventDefault(); items[(n + items.length) % items.length].focus(); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Tab') close();
  });
}
