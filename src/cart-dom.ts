import { ToolError, sleep } from '@opentabs-dev/plugin-sdk';
import { UI_SETTLE_MS, buttons, label, norm, press, waitIn, withWalmartFrame } from './page-frame.js';

// Walmart cart line item steppers carry labels like:
//   "Increase quantity Fresh Banana, Each, Current Quantity 1"
//   "Decrease quantity Fresh Banana, Each, Current Quantity 1"
//   "Remove Fresh Banana, Each"
// Saved-for-later items use "Remove: <name>" and have no stepper, so they are ignored.
const STEPPER_RE = /^Increase quantity (.+), Current Quantity (\d+(?:\.\d+)?)$/;

export interface CartLine {
  name: string;
  quantity: number;
  us_item_id: string;
  price: string;
}

export interface CartState {
  lines: CartLine[];
  /** True when the cart is adding items to an order that was already placed. */
  adding_to_existing_order: boolean;
  /** Fulfillment summary as Walmart shows it, e.g. "Delivery from store · Arrives today, 2pm-4pm". */
  fulfillment: string;
  subtotal: string;
}

const lineContainer = (btn: Element): Element | null => {
  // Walk up until the container also holds this line's product link.
  let el: Element | null = btn.parentElement;
  for (let i = 0; i < 12 && el; i++) {
    if (el.querySelector('a[href*="/ip/"]')) return el;
    el = el.parentElement;
  }
  return null;
};

const textLines = (doc: Document): string[] =>
  ((doc.querySelector('main') as HTMLElement | null)?.innerText ?? '').split('\n').map(s => s.trim());

/** Expand collapsed fulfillment groups so every line item's buttons render. */
export const expandCart = async (doc: Document): Promise<void> => {
  for (const b of buttons(doc)) {
    if (label(b) === 'see details' && b.getAttribute('aria-expanded') === 'false') await press(b);
  }
};

export const readCart = (doc: Document): CartState => {
  const lines: CartLine[] = [];
  for (const b of buttons(doc)) {
    const m = label(b).match(STEPPER_RE);
    if (!m?.[1] || !m[2]) continue;
    const name = m[1];
    const container = lineContainer(b);
    const href = container?.querySelector('a[href*="/ip/"]')?.getAttribute('href') ?? '';
    const id = href.match(/\/(\d{5,})(?:[?#/]|$)/)?.[1] ?? '';
    const priceText = (container as HTMLElement | null)?.innerText.match(/\$\d[\d,]*\.\d{2}/)?.[0] ?? '';
    if (!lines.some(l => l.name === name))
      lines.push({ name, quantity: Number(m[2]), us_item_id: id, price: priceText });
  }

  const text = textLines(doc);
  const all = text.join('\n');
  const adding = /add items to today|left to add to your order|still time left to add to your order/i.test(all);
  const fulfillment = text
    .filter(t => /^(Delivery from store|Pickup from store|Shipping|Arrives |Pickup |Delivery )/i.test(t))
    .slice(0, 3)
    .join(' · ');
  const subIdx = text.findIndex(t => /^Subtotal/i.test(t));
  const subtotal =
    subIdx >= 0
      ? (text
          .slice(subIdx, subIdx + 4)
          .join(' ')
          .match(/\$\d[\d,]*\.\d{2}/)?.[0] ?? '')
      : '';

  return { lines, adding_to_existing_order: adding, fulfillment, subtotal };
};

const cartReady = (doc: Document): boolean => {
  const main = doc.querySelector('main') as HTMLElement | null;
  return !!main && /\bCart\b/.test(main.innerText) && /\(\d+ items?\)/.test(main.innerText);
};

export const withCart = <T>(fn: (doc: Document) => Promise<T>): Promise<T> =>
  withWalmartFrame('/cart', cartReady, async doc => {
    // The cart header renders before line items and order banners; let it settle.
    await sleep(UI_SETTLE_MS);
    await expandCart(doc);
    return fn(doc);
  });

/**
 * Read the cart. With expectName, wait until that item's line has rendered first,
 * so banners that only appear when the cart has items (e.g. adding to an already
 * placed order) are present before reading.
 */
export const loadCartState = (expectName?: string): Promise<CartState> =>
  withCart(async doc => {
    if (expectName) {
      await waitIn(
        doc,
        d => buttons(d).some(b => label(b).startsWith(`Increase quantity ${expectName}, Current Quantity`)),
        `"${expectName}" did not show up in the cart.`,
        15000,
      ).catch(() => undefined);
      await expandCart(doc);
      await sleep(UI_SETTLE_MS);
    }
    return readCart(doc);
  });

export const findLine = (state: CartState, query: { name?: string; us_item_id?: string }): CartLine => {
  const byId = query.us_item_id ? state.lines.find(l => l.us_item_id === query.us_item_id) : undefined;
  if (byId) return byId;
  if (query.name) {
    const q = norm(query.name);
    const exact = state.lines.find(l => norm(l.name) === q);
    if (exact) return exact;
    const partial = state.lines.filter(l => norm(l.name).includes(q));
    if (partial.length === 1 && partial[0]) return partial[0];
    if (partial.length > 1)
      throw ToolError.validation(
        `More than one cart item matches "${query.name}": ${partial.map(l => l.name).join('; ')}`,
      );
  }
  throw ToolError.notFound(
    `Item not in cart (${query.us_item_id ?? query.name ?? '?'}). Items in cart: ${state.lines.map(l => l.name).join('; ') || 'none'}`,
  );
};

const stepper = (doc: Document, dir: 'Increase' | 'Decrease', name: string) =>
  buttons(doc).find(b => label(b).startsWith(`${dir} quantity ${name}, Current Quantity`));

const currentQty = (doc: Document, name: string): number | null => {
  const b = stepper(doc, 'Increase', name);
  const m = b && label(b).match(/Current Quantity (\d+(?:\.\d+)?)$/);
  return m?.[1] ? Number(m[1]) : null;
};

/**
 * Step a line item's quantity up or down with Walmart's own +/- buttons until it
 * reaches the target. Works on the cart page and on a product page after adding.
 */
export const stepTo = async (doc: Document, name: string, target: number): Promise<number> => {
  for (let guard = 0; guard < 60; guard++) {
    const qty = currentQty(doc, name);
    if (qty === null) throw ToolError.internal(`Could not find the quantity buttons for "${name}".`);
    if (qty === target) return qty;
    const btn = stepper(doc, qty < target ? 'Increase' : 'Decrease', name);
    if (!btn || btn.disabled) return qty; // hit a store limit
    btn.click();
    await waitIn(doc, d => currentQty(d, name) !== qty, `Walmart did not update the quantity of "${name}".`);
  }
  return currentQty(doc, name) ?? 0;
};

export const removeLine = async (doc: Document, name: string): Promise<void> => {
  const btn = buttons(doc).find(b => label(b) === `Remove ${name}`);
  if (!btn) throw ToolError.internal(`Could not find the Remove button for "${name}".`);
  btn.click();
  await waitIn(doc, d => !stepper(d, 'Increase', name), `Walmart did not remove "${name}".`);
};
