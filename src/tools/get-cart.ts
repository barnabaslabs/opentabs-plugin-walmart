import { defineTool } from '@opentabs-dev/plugin-sdk';
import { z } from 'zod';
import { loadCartState } from '../cart-dom.js';

export const cartLineSchema = z.object({
  name: z.string().describe('Product name as shown in the cart'),
  us_item_id: z.string().describe('Walmart US item ID (empty if the cart page did not link it)'),
  quantity: z.number().describe('Quantity in cart'),
  price: z.string().describe('Line price as shown'),
});

export const cartStateSchema = {
  item_count: z.number().int().describe('Number of distinct items in the cart'),
  items: z.array(cartLineSchema),
  subtotal: z.string().describe('Cart subtotal as shown'),
  fulfillment: z.string().describe('Fulfillment summary, e.g. delivery from store and the reserved time'),
  adding_to_existing_order: z
    .boolean()
    .describe('True when Walmart is adding cart items to an order that was already placed (amend window)'),
};

export const getCart = defineTool({
  name: 'get_cart',
  displayName: 'Get Cart',
  description:
    'View the current Walmart cart: items, quantities, prices, subtotal, the delivery or pickup time shown, and whether the cart is adding to an already placed order. Saved-for-later items are not included.',
  summary: 'View current cart contents',
  icon: 'shopping-cart',
  group: 'Cart',
  input: z.object({}),
  output: z.object(cartStateSchema),
  handle: async () => {
    const s = await loadCartState();
    return {
      item_count: s.lines.length,
      items: s.lines,
      subtotal: s.subtotal,
      fulfillment: s.fulfillment,
      adding_to_existing_order: s.adding_to_existing_order,
    };
  },
});
