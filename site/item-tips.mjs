// Item tooltips on the row icons, as on Selskap (its item-tips.mjs, trimmed): Wowhead's
// tooltip service for WoW Forever, cleaned and drawn in the site's own panel. Pointing at an
// icon (or tabbing to it) shows the panel beside it; a touch screen shows it on a tap, unless
// the icon is a link (the items' go to Undermine Exchange).

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Class names in a tooltip ("Classes: Shaman"), in the game's class colours. Wowhead tags them c{class ID}
const CLASS_COLOURS = {
  1: '#C69B6D', 2: '#F48CBA', 3: '#AAD372', 4: '#FFF468', 5: '#FFFFFF',
  7: '#2685E2', 8: '#3FC7EB', 9: '#8788EE', 11: '#FF7C0A',
};

// Tooltip lines Wowhead's service has no setting for, stripped when a tooltip is drawn
const TOOLTIP_JUNK = [/<br>Durability \d+ \/ \d+/g, /Requires Level (<!--rlvl-->)?\d+<br>/g];

export const touchOnly = matchMedia('(hover: none)');
const tooltipCache = new Map();

export async function itemTooltip(id) {
  const url = `https://nether.wowhead.com/forever/tooltip/item/${id}?locale=0`;
  if (!tooltipCache.has(url)) {
    tooltipCache.set(url, fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))));
  }
  try {
    return await tooltipCache.get(url);
  } catch (err) {
    tooltipCache.delete(url);
    throw err;
  }
}

// The tooltip's body: no name (the panel draws its own), durability, level requirement, sell
// price, drop source or flavour text, and no links inside (they'd go nowhere here).
// Returns { html, tag, short }: tag is the grey label Wowhead puts on the name's line, or null;
// short when there's no slot table (gear always has one): a crafting material and the like
export function tooltipBody(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = TOOLTIP_JUNK.reduce((h, re) => h.replace(re, ''), html);
  const root = tpl.content;
  const name = root.querySelector('b[class^="q"]');
  const nameTable = name?.closest('table[style*="inline-table"]');
  const tag = nameTable?.querySelector('th')?.textContent.trim() || null;
  (nameTable || name)?.remove();
  root.querySelectorAll('.whtt-sellprice, .whtt-extra').forEach((el) => el.remove());
  root.querySelectorAll('span.q').forEach((el) => {
    if (!/^\s*"/.test(el.textContent)) return;
    if (el.previousSibling?.nodeName === 'BR') el.previousSibling.remove();
    el.remove();
  });
  root.querySelectorAll('a').forEach((a) => {
    const span = document.createElement('span');
    span.className = a.className;
    span.append(...a.childNodes);
    a.replaceWith(span);
  });
  root.querySelectorAll('span[class^="c"]').forEach((el) => {
    const colour = CLASS_COLOURS[el.className.match(/^c(\d+)$/)?.[1]];
    if (colour) el.style.color = colour;
  });
  dropLeadingBreaks(root);
  // Wowhead spaces sections with a whole empty line; a set gap instead (.item-tip__gap)
  root.querySelectorAll('br').forEach((br) => {
    let prev = br.previousSibling;
    while (prev && (prev.nodeType === Node.COMMENT_NODE || (prev.nodeType === Node.TEXT_NODE && !prev.data.trim()))) prev = prev.previousSibling;
    if (prev?.nodeName !== 'BR' && prev?.nodeName !== 'DIV') return;
    const gap = document.createElement('span');
    gap.className = 'item-tip__gap';
    br.replaceWith(gap);
  });
  const short = !root.querySelector('table');
  const out = document.createElement('div');
  out.append(root);
  return { html: out.innerHTML, tag, short };
}

// Removes the <br>s in node before its first text; true once that text is reached
function dropLeadingBreaks(node) {
  for (let n = node.firstChild; n;) {
    const next = n.nextSibling;
    if (n.nodeType === Node.TEXT_NODE && n.data.trim()) return true;
    if (n.nodeName === 'BR') n.remove();
    else if (n.nodeType === Node.ELEMENT_NODE && dropLeadingBreaks(n)) return true;
    n = next;
  }
  return false;
}

// Shows the panel (a Popover) beside the icon pointed at, on the preferred side, flipped when
// there's no room and kept in the viewport. As Wowhead's, it goes the moment the pointer
// leaves the icon, and the pointer passes through it; scrolling or Esc dismisses it too.
// root: where the icons are; pop: the panel; target(event): the icon an event is on;
// content(icon): a promise of { quality, name, html, tag }; side(icon): 'right', 'left' or 'below'
export function itemTips({ root, pop, target, content, side }) {
  const PAD = 8;
  const GAP = 8;
  const body = pop.querySelector('.item-tip');
  let current = null;

  const place = (icon) => {
    const t = icon.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const clampX = (x) => Math.round(Math.max(PAD, Math.min(x, vw - w - PAD)));
    const clampY = (y) => Math.round(Math.max(PAD, Math.min(y, vh - h - PAD)));
    let at = side(icon);
    // No room on either side (a phone): under the icon instead, so the panel never covers it
    if (at !== 'below' && t.right + GAP + w > vw - PAD && t.left - GAP - w < PAD) at = 'below';
    if (at === 'below') {
      const below = t.bottom + GAP + h <= vh - PAD;
      pop.style.left = `${clampX(t.left + w <= vw - PAD ? t.left : t.right - w)}px`;
      pop.style.top = `${clampY(below ? t.bottom + GAP : t.top - GAP - h)}px`;
      return;
    }
    if (at === 'right' && t.right + GAP + w > vw - PAD) at = 'left';
    else if (at === 'left' && t.left - GAP - w < PAD) at = 'right';
    pop.style.left = `${clampX(at === 'right' ? t.right + GAP : t.left - GAP - w)}px`;
    pop.style.top = `${clampY(t.top)}px`;
  };
  const hide = () => {
    current?.removeAttribute('aria-describedby');
    current = null;
    if (pop.matches(':popover-open')) pop.hidePopover();
  };
  const show = async (icon) => {
    if (icon === current) return;
    current?.removeAttribute('aria-describedby');
    current = icon;
    const res = await content(icon);
    if (current !== icon || !icon.isConnected) return;
    const tag = res.tag ? `<span class="item-pop__tag">${esc(res.tag)}</span>` : '';
    // No name: no heading, the lines alone (the raid kit's info, beside a name already on screen)
    const head = res.name ? `<div class="item-pop__head"><b class="item-pop__name q-${esc(res.quality)}">${esc(res.name)}</b>${tag}</div>` : '';
    body.innerHTML = `${head}${res.html}`;
    pop.dataset.quality = res.quality;
    // Gear at the one width, so its tooltips line up; a short one as wide as its text
    pop.classList.toggle('is-short', !!res.short);
    icon.setAttribute('aria-describedby', pop.id);
    if (!pop.matches(':popover-open')) pop.showPopover();
    place(icon);
  };

  root.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse' || touchOnly.matches) return;
    const icon = target(e);
    if (icon) show(icon);
  });
  root.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'mouse' && target(e)) hide();
  });
  root.addEventListener('focusin', (e) => {
    const icon = target(e);
    if (icon && e.target.matches(':focus-visible')) show(icon);
  });
  root.addEventListener('focusout', (e) => {
    if (target(e)) hide();
  });
  // Touch screens have no hover: a tap shows it (a tap anywhere else sends it away, below), but
  // not on a link: the tap opens that
  root.addEventListener('click', (e) => {
    const icon = touchOnly.matches && target(e);
    if (icon && !icon.href) show(icon);
  });
  addEventListener('scroll', () => current && hide(), { capture: true, passive: true });
  addEventListener('pointerdown', (e) => current && !current.contains(e.target) && hide(), true);
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && current) hide(); }, true);
}
