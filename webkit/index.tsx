// Runs inside Steam's store web pages (store.steampowered.com).
// Product pages get a "Lowest: <price> (<date>, <store>)" line above the purchase box,
// the wishlist gets a small label under each game's title.
import { callable } from '@steambrew/webkit';

const GetLows = callable<[{ app_ids: string }], string>('GetLows');

const LOG_PREFIX = '[LowestPrice]';
const STYLE_ID = 'lowestprice-styles';
const PRODUCT_ID = 'lowestprice-product';
const LABEL_CLASS = 'lowestprice-label';
const BATCH_SIZE = 100;
const SCAN_DELAY_MS = 250;

interface Low {
  amount: number;
  currency: string;
  shop: string;
  cut?: number;
  timestamp: string;
}

interface LowsResult {
  success: boolean;
  lows?: Record<string, Low | false>;
  error?: string;
}

const known = new Map<number, Low | false>();
const inFlight = new Set<number>();
let lastError: string | null = null;

const CSS = `
#${PRODUCT_ID} {
  margin: 0 0 12px;
  padding: 8px 12px;
  border-radius: 3px;
  background: rgba(103, 193, 245, 0.08);
  border-left: 3px solid #67c1f5;
  color: #c6d4df;
  font-size: 13px;
}
#${PRODUCT_ID} .lowestprice-price { color: #a4d007; font-weight: bold; }
#${PRODUCT_ID} .lowestprice-meta { color: #8f98a0; }
#${PRODUCT_ID} .lowestprice-source { float: right; color: #556772; font-size: 11px; line-height: 18px; }
.${LABEL_CLASS} {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  align-self: flex-start;
  width: fit-content;
  max-width: 100%;
  box-sizing: border-box;
  margin: 6px 0 2px;
  padding: 3px 8px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.06);
  border-left: 2px solid #67c1f5;
  font-size: 12px;
  line-height: 16px;
  color: #8f98a0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.${LABEL_CLASS} .lowestprice-tag { color: #c6d4df; text-transform: uppercase; font-size: 10px; letter-spacing: 0.04em; }
.${LABEL_CLASS} .lowestprice-price { color: #a4d007; font-weight: bold; }
.${LABEL_CLASS} .lowestprice-meta { overflow: hidden; text-overflow: ellipsis; }
`;

function injectStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  (document.head || document.documentElement).appendChild(style);
}

function formatPrice(low: Low): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: low.currency }).format(low.amount);
  } catch {
    return `${low.amount.toFixed(2)} ${low.currency}`;
  }
}

function formatDate(timestamp: string): string {
  const date = new Date(timestamp);
  if (isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function describe(low: Low): string {
  return [formatDate(low.timestamp), low.shop].filter(Boolean).join(', ');
}

function errorMessage(error: string | undefined): string {
  switch (error) {
    case 'no_key':
      return 'Add your IsThereAnyDeal API key in the Lowest Price plugin settings (Millennium).';
    case 'invalid_key':
      return 'IsThereAnyDeal rejected the API key. Check it in the Lowest Price plugin settings.';
    case 'rate_limited':
      return 'IsThereAnyDeal rate limit reached, try again in a few minutes.';
    default:
      return 'Could not load the lowest price right now.';
  }
}

async function fetchLows(appIds: number[]): Promise<void> {
  const ids = appIds.filter((id) => !known.has(id) && !inFlight.has(id));
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const batch = ids.slice(i, i + BATCH_SIZE);
    batch.forEach((id) => inFlight.add(id));
    try {
      const json = await GetLows({ app_ids: batch.join(',') });
      const result: LowsResult = JSON.parse(json);
      if (!result.success) {
        lastError = result.error ?? 'unknown';
        console.warn(LOG_PREFIX, 'Lookup failed:', lastError);
        return;
      }
      lastError = null;
      const lows = result.lows ?? {};
      for (const id of batch) known.set(id, lows[String(id)] ?? false);
    } catch (e) {
      lastError = 'unknown';
      console.error(LOG_PREFIX, 'Lookup error', e);
      return;
    } finally {
      batch.forEach((id) => inFlight.delete(id));
    }
  }
}

function waitForBody(): Promise<void> {
  if (document.body) return Promise.resolve();
  return new Promise((resolve) => document.addEventListener('DOMContentLoaded', () => resolve(), { once: true }));
}

// ---------- Product page ----------

function renderProduct(container: HTMLElement, appId: number): void {
  const low = known.get(appId);
  container.textContent = '';

  if (low === undefined) {
    container.textContent = lastError ? errorMessage(lastError) : 'Lowest price: loading…';
    return;
  }

  const source = document.createElement('span');
  source.className = 'lowestprice-source';
  source.textContent = 'IsThereAnyDeal';
  container.appendChild(source);

  if (low === false) {
    container.appendChild(document.createTextNode('Lowest price: no price history found'));
    return;
  }

  container.appendChild(document.createTextNode('Lowest: '));
  const price = document.createElement('span');
  price.className = 'lowestprice-price';
  price.textContent = formatPrice(low);
  container.appendChild(price);
  const meta = document.createElement('span');
  meta.className = 'lowestprice-meta';
  const details = describe(low);
  meta.textContent = details ? ` (${details})` : '';
  container.appendChild(meta);
  if (low.cut) container.title = `-${low.cut}% off at the time`;
}

async function handleProductPage(appId: number): Promise<void> {
  const purchaseArea = document.getElementById('game_area_purchase');
  if (!purchaseArea || document.getElementById(PRODUCT_ID)) return;

  const container = document.createElement('div');
  container.id = PRODUCT_ID;
  const firstOffer = purchaseArea.querySelector('.game_area_purchase_game_wrapper, .game_area_purchase_game');
  if (firstOffer?.parentElement) {
    firstOffer.parentElement.insertBefore(container, firstOffer);
  } else {
    purchaseArea.insertBefore(container, purchaseArea.firstChild);
  }

  renderProduct(container, appId);
  await fetchLows([appId]);
  renderProduct(container, appId);
}

// ---------- Wishlist ----------

function appIdFromHref(href: string | null): number | null {
  const match = href?.match(/\/app\/(\d+)/);
  return match ? Number(match[1]) : null;
}

function isTitleLink(anchor: HTMLAnchorElement): boolean {
  if (anchor.closest(`.${LABEL_CLASS}`)) return false;
  if (anchor.querySelector('img, picture, video, svg')) return false;
  return (anchor.textContent ?? '').trim().length > 0;
}

function span(className: string, text: string): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = className;
  el.textContent = text;
  return el;
}

function fillLabel(label: HTMLElement, low: Low | false): void {
  label.textContent = '';
  label.title = 'Lowest historical price via IsThereAnyDeal';
  label.appendChild(span('lowestprice-tag', 'Lowest'));
  if (low === false) {
    label.appendChild(span('lowestprice-meta', 'no price history'));
    return;
  }
  label.appendChild(span('lowestprice-price', formatPrice(low)));
  const details = describe(low);
  if (details) label.appendChild(span('lowestprice-meta', details));
}

// The title link usually sits in a horizontal row (title ... "Added on" / remove).
// Put the label on its own line right below that row instead of inside it.
function labelAnchorPoint(anchor: HTMLElement): HTMLElement {
  let el: HTMLElement = anchor;
  for (let depth = 0; depth < 4 && el.parentElement && el.parentElement !== document.body; depth++) {
    const parent = el.parentElement;
    const style = getComputedStyle(parent);
    const isRow = style.display.includes('flex') && !style.flexDirection.startsWith('column');
    if (isRow && parent.children.length > 1) return parent;
    el = parent;
  }
  return anchor;
}

function labelledAppId(label: HTMLElement): string | null {
  const prev = label.previousElementSibling as HTMLElement | null;
  if (!prev) return null;
  const link = prev.matches('a[href*="/app/"]') ? prev : prev.querySelector('a[href*="/app/"]');
  const id = link ? appIdFromHref(link.getAttribute('href')) : null;
  return id === null ? null : String(id);
}

function scanWishlist(): void {
  // Drop labels whose row was recycled for another game
  document.querySelectorAll<HTMLElement>(`.${LABEL_CLASS}`).forEach((label) => {
    if (labelledAppId(label) !== label.dataset.app) label.remove();
  });

  const labelled = new Set<string>();
  document.querySelectorAll<HTMLElement>(`.${LABEL_CLASS}`).forEach((l) => labelled.add(l.dataset.app ?? ''));

  const pending: number[] = [];
  document.querySelectorAll<HTMLAnchorElement>('a[href*="/app/"]').forEach((anchor) => {
    const appId = appIdFromHref(anchor.getAttribute('href'));
    if (appId === null || labelled.has(String(appId)) || !isTitleLink(anchor)) return;

    const low = known.get(appId);
    if (low === undefined) {
      pending.push(appId);
      return;
    }

    const label = document.createElement('div');
    label.className = LABEL_CLASS;
    label.dataset.app = String(appId);
    fillLabel(label, low);
    labelAnchorPoint(anchor).insertAdjacentElement('afterend', label);
    labelled.add(String(appId));
  });

  if (pending.length > 0 && !lastError) {
    fetchLows([...new Set(pending)]).then(() => scheduleScan());
  }
}

let scanTimer: number | null = null;
function scheduleScan(): void {
  if (scanTimer !== null) return;
  scanTimer = window.setTimeout(() => {
    scanTimer = null;
    scanWishlist();
  }, SCAN_DELAY_MS);
}

function handleWishlist(): void {
  scanWishlist();
  new MutationObserver((mutations) => {
    // Ignore mutations caused purely by our own labels
    const relevant = mutations.some((m) =>
      [...m.addedNodes, ...m.removedNodes].some(
        (n) => !(n instanceof HTMLElement && n.classList.contains(LABEL_CLASS)) && !(n.parentElement?.closest(`.${LABEL_CLASS}`)),
      ),
    );
    if (relevant) scheduleScan();
  }).observe(document.body, { childList: true, subtree: true });
}

// ---------- Entry ----------

export default async function WebkitMain() {
  if (location.hostname !== 'store.steampowered.com') return;

  const productMatch = location.pathname.match(/^\/app\/(\d+)/);
  const isWishlist = location.pathname.startsWith('/wishlist');
  if (!productMatch && !isWishlist) return;

  await waitForBody();
  injectStyles();

  if (productMatch) {
    const appId = Number(productMatch[1]);
    if (document.getElementById('game_area_purchase')) {
      handleProductPage(appId);
    } else {
      // Purchase area may arrive after the script runs (e.g. age gate passed via reload)
      const observer = new MutationObserver(() => {
        if (document.getElementById('game_area_purchase')) {
          observer.disconnect();
          handleProductPage(appId);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
  } else {
    handleWishlist();
  }
}
