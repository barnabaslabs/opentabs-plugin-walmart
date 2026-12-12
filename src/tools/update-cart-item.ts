import { ToolError, defineTool } from '@opentabs-dev/plugin-sdk';
import { z } from 'zod';
import { findLine, readCart, removeLine, stepTo, withCart } from '../cart-dom.js';
import { cartStateSchema } from './get-cart.js';

const target = {
  us_item_id: z.string().optional().describe('Walmart US item ID of the cart item'),
  name: z.string().optional().describe('Cart item name, or a unique part of it (from get_cart)'),
};

const summarize = (doc: Document) => {
  const s = readCart(doc);
  return {
    item_count: s.lines.length,
    items: s.lines,
    subtotal: s.subtotal,
    fulfillment: s.fulfillment,
    adding_to_existing_order: s.adding_to_existing_order,
  };
};

const requireTarget = (p: { us_item_id?: string; name?: string }) => {
  if (!p.us_item_id && !p.name) throw ToolError.validation('Give us_item_id or name.');
};

export const updateCartItem = defineTool({
  name: 'update_cart_item',
  displayName: 'Update Cart Item',
  description:
    "Set the quantity of an item already in the Walmart cart, using Walmart's own quantity buttons. Quantity 0 removes it. Returns the cart afterwards.",
  summary: 'Change an item quantity in the cart',
  icon: 'list-ordered',
  group: 'Cart',
  input: z.object({ ...target, quantity: z.number().int().min(0).max(50).describe('New quantity; 0 removes') }),
  output: z.object({ quantity: z.number().describe('Quantity now in cart'), cart: z.object(cartStateSchema) }),
  handle: async params => {
    requireTarget(params);
    return withCart(async doc => {
      const line = findLine(readCart(doc), params);
      let q = 0;
      if (params.quantity === 0) await removeLine(doc, line.name);
      else q = await stepTo(doc, line.name, params.quantity);
      return { quantity: q, cart: summarize(doc) };
    });
  },
});

export const removeFromCart = defineTool({
  name: 'remove_from_cart',
  displayName: 'Remove from Cart',
  description: "Remove an item from the Walmart cart with Walmart's own Remove button. Returns the cart afterwards.",
  summary: 'Remove an item from the cart',
  icon: 'trash-2',
  group: 'Cart',
  input: z.object(target),
  output: z.object({ removed: z.string().describe('Name of the removed item'), cart: z.object(cartStateSchema) }),
  handle: async params => {
    requireTarget(params);
    return withCart(async doc => {
      const line = findLine(readCart(doc), params);
      await removeLine(doc, line.name);
      return { removed: line.name, cart: summarize(doc) };
    });
  },
});
