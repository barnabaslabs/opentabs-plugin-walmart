import { ToolError, defineTool } from '@opentabs-dev/plugin-sdk';
import { z } from 'zod';
import { findLine, loadCartState, readCart, removeLine, stepTo, withCart } from '../cart-dom.js';
import { buttons, label, waitIn, withWalmartFrame } from '../page-frame.js';

const resultSchema = z.object({
  us_item_id: z.string().describe('Walmart US item ID'),
  name: z.string().describe('Product name'),
  quantity: z.number().describe('Quantity now in cart (0 if it failed)'),
  ok: z.boolean().describe('Whether the item reached the requested quantity'),
  error: z.string().describe('What went wrong, empty when ok'),
});

const productReady = (doc: Document): boolean => !!doc.querySelector('h1') && buttons(doc).some(isMainAction(doc));

const productName = (doc: Document): string => (doc.querySelector('h1')?.textContent ?? '').trim();

const isMainAction = (doc: Document) => (b: HTMLButtonElement) => {
  const name = productName(doc);
  const l = label(b);
  return (
    (b.getAttribute('data-automation-id') === 'atc' && (l === `Add to cart - ${name}` || !name)) ||
    l.startsWith(`Increase quantity ${name}, Current Quantity`)
  );
};

const addOne = async (usItemId: string, quantity: number) => {
  return withWalmartFrame(`/ip/item/${usItemId}`, productReady, async doc => {
    const name = productName(doc);
    const existing = buttons(doc).find(b => label(b).startsWith(`Increase quantity ${name}, Current Quantity`));
    if (!existing) {
      const atc =
        buttons(doc).find(
          b => b.getAttribute('data-automation-id') === 'atc' && label(b) === `Add to cart - ${name}`,
        ) ?? buttons(doc).find(b => b.getAttribute('data-automation-id') === 'atc');
      if (!atc) throw ToolError.notFound(`No Add to cart button for item ${usItemId} (it may be out of stock).`);
      if (atc.disabled)
        throw ToolError.validation(`Item ${usItemId} can't be added right now (out of stock or unavailable).`);
      atc.click();
      await waitIn(
        doc,
        d => buttons(d).some(b => label(b).startsWith(`Increase quantity ${name}, Current Quantity`)),
        `Walmart did not confirm adding "${name}". It may need a choice on the page (size, weight or fulfillment).`,
        15000,
      );
    }
    const q = await stepTo(doc, name, quantity);
    return {
      us_item_id: usItemId,
      name,
      quantity: q,
      ok: q === quantity,
      error: q === quantity ? '' : 'Walmart stopped at a quantity limit.',
    };
  });
};

export const addToCart = defineTool({
  name: 'add_to_cart',
  displayName: 'Add to Cart',
  description:
    "Add Walmart products to the cart, using Walmart's own Add to cart and quantity buttons. Each item's quantity is the total wanted in the cart (an item already in the cart is set to that quantity). Refuses while the cart is adding to an already placed order, unless allow_existing_order is true. Never places an order.",
  summary: 'Add items to the cart',
  icon: 'shopping-basket',
  group: 'Cart',
  input: z.object({
    items: z
      .array(
        z.object({
          us_item_id: z.string().describe('Walmart US item ID (from search_products or get_product)'),
          quantity: z.number().int().min(1).max(50).default(1).describe('Total quantity wanted in the cart'),
        }),
      )
      .min(1)
      .max(40)
      .describe('Items to add, processed one at a time'),
    allow_existing_order: z
      .boolean()
      .default(false)
      .describe('Allow adding while Walmart is adding cart items to an order already placed (amend window)'),
  }),
  output: z.object({
    results: z.array(resultSchema),
    adding_to_existing_order: z.boolean().describe('Whether the cart is adding to an already placed order'),
  }),
  handle: async params => {
    const cart = await loadCartState();
    if (cart.adding_to_existing_order && !params.allow_existing_order) {
      throw ToolError.validation(
        `The Walmart cart is currently adding items to an order that was already placed (${cart.fulfillment || 'existing order'}). Items added now would go into that order. Ask the user before passing allow_existing_order: true, or wait until that order's edit window closes.`,
      );
    }
    const results: z.infer<typeof resultSchema>[] = [];
    let adding = cart.adding_to_existing_order;
    for (const [i, item] of params.items.entries()) {
      try {
        const r = await addOne(item.us_item_id, item.quantity);
        results.push(r);
        // An empty cart doesn't show the amend banner, so check again after the first add
        // and undo it if the item went into an order that was already placed.
        if (i === 0 && !adding && r.quantity > 0) {
          const after = await loadCartState(r.name);
          adding = after.adding_to_existing_order;
          if (adding && !params.allow_existing_order) {
            await withCart(doc => removeLine(doc, findLine(readCart(doc), { name: r.name }).name));
            throw ToolError.validation(
              `Walmart put "${r.name}" into an order that was already placed (${after.fulfillment || 'existing order'}), so it was removed again. Ask the user before passing allow_existing_order: true, or wait until that order's edit window closes.`,
            );
          }
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/robot or human|already placed/i.test(msg)) throw e;
        results.push({ us_item_id: item.us_item_id, name: '', quantity: 0, ok: false, error: msg });
      }
    }
    return { results, adding_to_existing_order: adding };
  },
});
