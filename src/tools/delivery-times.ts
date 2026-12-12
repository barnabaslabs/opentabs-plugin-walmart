import { ToolError, defineTool, sleep } from '@opentabs-dev/plugin-sdk';
import { z } from 'zod';
import { expandCart } from '../cart-dom.js';
import {
  UI_SETTLE_MS,
  blockedError,
  buttons,
  isBlockedPage,
  label,
  waitIn,
  waitInFrame,
  withWalmartFrame,
} from '../page-frame.js';

// Walmart's "Reserve a time" dialog (opened from the cart with "Start a new order" when an
// earlier order is still open, or from checkout otherwise). It has day buttons labelled like
// "Friday 12/11 selected", radio inputs named "Slot List" whose surrounding box reads
// "5pm-7pm\n5pm to 7pm\n$9.95\nwas $9.95 is now\n$0", and a Continue button that goes to checkout.

// In order of preference: the cart shows "Select time" next to "Continue to checkout"
// when no time is held, and "Start a new order" while an earlier order is still open.
const OPENERS = [
  'Select time',
  'Change delivery method or slot',
  'Start a new order',
  'Reserve a time',
  'Change time',
  'Continue to checkout',
];

const slotDialog = (doc: Document): HTMLElement | null =>
  doc.querySelector<HTMLElement>('[role=dialog][aria-label="Reserve a time"]');

/** The picker re-renders as it loads and on each day change, so always look it up fresh. */
const dlgOf = (doc: Document): HTMLElement => {
  const d = slotDialog(doc);
  if (!d) throw ToolError.internal('The "Reserve a time" picker closed unexpectedly.');
  return d;
};

const pickerLoaded = (doc: Document): boolean => {
  const d = slotDialog(doc);
  return !!d && dayButtons(d).length > 0 && d.querySelectorAll('input[name="Slot List"]').length > 0;
};

const dayButtons = (dlg: HTMLElement) => buttons(dlg).filter(b => /^\w+ \d{1,2}\/\d{1,2}\b/.test(label(b).trim()));

const dayOf = (b: HTMLButtonElement) => {
  const l = label(b).trim();
  const m = l.match(/^(\w+) (\d{1,2}\/\d{1,2})/);
  return { day: m?.[1] ?? '', date: m?.[2] ?? '', selected: /\bselected\b/i.test(l) };
};

const slotBox = (input: HTMLInputElement): HTMLElement | null => {
  let p: HTMLElement | null = input.parentElement;
  for (let i = 0; i < 6 && p && !(p.innerText ?? '').trim(); i++) p = p.parentElement;
  return p;
};

const readSlots = (dlg: HTMLElement) =>
  Array.from(dlg.querySelectorAll<HTMLInputElement>('input[name="Slot List"]')).map(input => {
    const lines = (slotBox(input)?.innerText ?? '')
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);
    const prices = lines.filter(l => /^\$\d/.test(l));
    return {
      time: lines[0] ?? '',
      fee: prices[prices.length - 1] ?? '',
      regular_fee: prices.length > 1 ? (prices[0] ?? '') : '',
      available: !input.disabled,
      input,
    };
  });

const ensureDelivery = async (doc: Document, dlg: HTMLElement) => {
  const delivery = buttons(dlg).find(b => /^Delivery(, selected)?$/.test(label(b)));
  if (delivery && !/selected/.test(label(delivery))) {
    delivery.click();
    await sleep(UI_SETTLE_MS);
  }
  if (isBlockedPage(doc)) throw blockedError();
};

const mainText = (doc: Document): string => (doc.querySelector('main') as HTMLElement | null)?.innerText ?? '';

/** Delivery line on the checkout page, e.g. "Delivery from store tomorrow, 5pm-7pm". */
const checkoutDelivery = (doc: Document): string =>
  mainText(doc)
    .split('\n')
    .map(l => l.trim())
    .find(l => /^Delivery from store/i.test(l)) ?? '';

const onCheckout = (doc: Document): boolean => doc.location.pathname.startsWith('/checkout') && !!checkoutDelivery(doc);

/** Thrown when Walmart skips the picker because a time is already held for this cart. */
const alreadyReserved = (doc: Document) =>
  ToolError.validation(
    `Walmart already holds a delivery time for this cart (${checkoutDelivery(doc)}), so it skips the time picker and goes straight to checkout. That hold must expire, or the user can change it on walmart.com, before another time can be picked.`,
    'ALREADY_RESERVED',
  );

/**
 * Open the Reserve a time dialog inside a cart frame. Walmart may first show a
 * "Get it faster!" express upsell (answered with "No thanks"), and when a time is
 * already held it goes straight to checkout instead.
 */
const openPicker = async (start: Document, currentDoc: () => Document | null): Promise<Document> => {
  let doc = start;
  if (!slotDialog(doc)) {
    await expandCart(doc);
    const all = buttons(doc);
    const opener = OPENERS.map(t =>
      all.find(b => (b.innerText ?? '').trim().toLowerCase() === t.toLowerCase() || label(b).trim() === t),
    ).find(Boolean);
    if (!opener) {
      const empty = /Your cart is empty/i.test(mainText(doc));
      throw ToolError.validation(
        empty
          ? 'Walmart only offers delivery times when the cart has items. Add items first.'
          : 'Could not find the button that opens Walmart\'s "Reserve a time" picker.',
      );
    }
    opener.click();
  }
  const upsell = (d: Document) =>
    Array.from(d.querySelectorAll<HTMLElement>('[role=dialog]')).find(x => /Get it faster/i.test(x.innerText ?? ''));
  doc = await waitInFrame(
    currentDoc,
    d => pickerLoaded(d) || !!upsell(d) || onCheckout(d),
    'Walmart did not open the "Reserve a time" picker.',
    20000,
  );
  const up = upsell(doc);
  if (up && !pickerLoaded(doc)) {
    const no = buttons(up).find(b => (b.innerText ?? '').trim() === 'No thanks');
    if (!no) throw ToolError.internal("Could not dismiss Walmart's express delivery offer.");
    no.click();
    doc = await waitInFrame(
      currentDoc,
      d => pickerLoaded(d) || onCheckout(d),
      'Walmart did not open the "Reserve a time" picker.',
      20000,
    );
  }
  if (!pickerLoaded(doc) && onCheckout(doc)) throw alreadyReserved(doc);
  await ensureDelivery(doc, dlgOf(doc));
  await waitIn(doc, pickerLoaded, "Walmart's delivery times did not load.", 15000);
  return doc;
};

const selectDay = async (doc: Document, date: string) => {
  const find = () => dayButtons(dlgOf(doc)).find(b => dayOf(b).date === date);
  const btn = find();
  if (!btn) {
    const offered = dayButtons(dlgOf(doc))
      .map(b => dayOf(b).date)
      .join(', ');
    throw ToolError.notFound(`Walmart doesn't offer ${date}. Days offered: ${offered}`);
  }
  if (!dayOf(btn).selected) {
    btn.click();
    await waitIn(
      doc,
      d => {
        const b = slotDialog(d) && find();
        return !!b && dayOf(b).selected && pickerLoaded(d);
      },
      `Walmart did not switch to ${date}.`,
    );
    await sleep(UI_SETTLE_MS);
  }
};

const cartReadyForPicker = (doc: Document) => {
  const main = doc.querySelector('main') as HTMLElement | null;
  return !!slotDialog(doc) || (!!main && /\(\d+ items?\)/.test(main.innerText)) || onCheckout(doc);
};

const dateSchema = z
  .string()
  .regex(/^\d{1,2}\/\d{1,2}$/, 'Use M/D, e.g. 12/11')
  .describe('Day as Walmart shows it, M/D (e.g. "12/11")');

const slotSchema = z.object({
  time: z.string().describe('Time window, e.g. "5pm-7pm" or "Express"'),
  fee: z.string().describe('Fee you would pay, e.g. "$0"'),
  regular_fee: z.string().describe('Regular fee before Walmart+ discount, if shown'),
  available: z.boolean().describe('Whether the time can be chosen'),
});

export const listDeliveryTimes = defineTool({
  name: 'list_delivery_times',
  displayName: 'List Delivery Times',
  description:
    'List the delivery times Walmart offers for the current cart, by day, from Walmart\'s own "Reserve a time" picker. Read only: nothing is reserved. The cart must have items. Days are M/D strings; omit dates to get only the first day shown.',
  summary: 'List open delivery times',
  icon: 'calendar-clock',
  group: 'Delivery',
  input: z.object({
    dates: z.array(dateSchema).max(7).optional().describe('Days to list (default: the first day shown)'),
  }),
  output: z.object({
    days_offered: z.array(z.object({ day: z.string(), date: z.string() })),
    days: z.array(z.object({ date: z.string(), slots: z.array(slotSchema) })),
  }),
  handle: async params =>
    withWalmartFrame('/cart', cartReadyForPicker, async (start, currentDoc) => {
      const doc = await openPicker(start, currentDoc);
      const offered = dayButtons(dlgOf(doc)).map(dayOf);
      const dates = params.dates?.length ? params.dates : offered.slice(0, 1).map(d => d.date);
      const days = [];
      for (const date of dates) {
        await selectDay(doc, date);
        days.push({ date, slots: readSlots(dlgOf(doc)).map(({ input: _i, ...s }) => s) });
      }
      return { days_offered: offered.map(({ day, date }) => ({ day, date })), days };
    }),
});

export const reserveDeliveryTime = defineTool({
  name: 'reserve_delivery_time',
  displayName: 'Reserve Delivery Time',
  description:
    'Reserve a Walmart delivery time for the current cart with Walmart\'s own "Reserve a time" picker, then open the cart (or checkout) in this tab so the user can review, continue to checkout and press Place order. Never places an order. If Walmart shows a "Robot or human?" check, the user must clear it on the page. Use list_delivery_times first to see what is open.',
  summary: 'Reserve a delivery time',
  icon: 'calendar-check',
  group: 'Delivery',
  input: z.object({
    date: dateSchema,
    time: z.string().min(2).describe('Time window exactly as listed, e.g. "5pm-7pm"'),
  }),
  output: z.object({
    reserved: z
      .string()
      .describe('Reserved delivery as Walmart shows it, e.g. "Delivery from store tomorrow, 5pm-7pm"'),
    page_url: z.string().describe('Page now opening in this tab (the cart or checkout) for the user to review'),
  }),
  handle: async params => {
    const result = await withWalmartFrame('/cart', cartReadyForPicker, async (start, currentDoc) => {
      const doc = await openPicker(start, currentDoc);
      await selectDay(doc, params.date);
      const dlg = dlgOf(doc);
      const want = params.time.toLowerCase().replace(/\s+/g, '');
      const slot = readSlots(dlg).find(s => s.time.toLowerCase().replace(/\s+/g, '') === want);
      if (!slot) {
        const open = readSlots(dlg)
          .filter(s => s.available)
          .map(s => s.time)
          .join(', ');
        throw ToolError.notFound(`No ${params.time} on ${params.date}. Open times: ${open || 'none'}`);
      }
      if (!slot.available) throw ToolError.validation(`${params.time} on ${params.date} is full.`);
      // A radio's own click() checks it and fires the events React listens to; fall back
      // to its label and the surrounding box if the page ignores that.
      const targets = [slot.input, slot.input.closest('label'), slotBox(slot.input)].filter(
        (t): t is HTMLElement => !!t,
      );
      for (const t of targets) {
        t.click();
        await sleep(UI_SETTLE_MS);
        if (slot.input.checked) break;
      }
      await waitIn(doc, () => slot.input.checked, `Walmart did not select ${params.time}.`);
      // "Reserve" in a plain cart; "Continue" (straight to checkout) when starting a new order.
      const cont = buttons(dlgOf(doc)).find(b => /^(Reserve|Continue)$/.test((b.innerText ?? '').trim()));
      if (!cont) throw ToolError.internal('No Reserve or Continue button in the picker.');
      cont.click();
      const out = await waitInFrame(
        currentDoc,
        d => onCheckout(d) || (!slotDialog(d) && !!checkoutDelivery(d)),
        'Walmart did not confirm the reserved time.',
        20000,
      );
      return { reserved: checkoutDelivery(out), page_url: out.location.href };
    });
    setTimeout(() => {
      window.location.href = result.page_url;
    }, 100);
    return result;
  },
});
