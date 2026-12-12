import { defineTool } from '@opentabs-dev/plugin-sdk';
import { z } from 'zod';

const AFFIL_ADD_TO_CART = 'https://affil.walmart.com/cart/addToCart';

export const addListToCart = defineTool({
  name: 'add_list_to_cart',
  displayName: 'Add List to Cart',
  description:
    "Add a whole shopping list to the Walmart cart at once by opening Walmart's own add-to-cart link (affil.walmart.com/cart/addToCart) in this tab. Quantities are added on top of anything already in the cart. If an already placed order is still open for additions, Walmart puts the items into that order. The tab navigates away, so call get_cart a few seconds later to confirm what landed. Never places an order.",
  summary: 'Add a whole list to the cart in one step',
  icon: 'list-plus',
  group: 'Cart',
  input: z.object({
    items: z
      .array(
        z.object({
          us_item_id: z
            .string()
            .regex(/^\d+$/, 'Numeric Walmart US item ID')
            .describe('Walmart US item ID (from search_products or get_product)'),
          quantity: z.number().int().min(1).max(50).default(1).describe('Quantity to add'),
        }),
      )
      .min(1)
      .max(100)
      .describe('Items to add'),
  }),
  output: z.object({
    url: z.string().describe('The add-to-cart link that was opened'),
    item_count: z.number().int().describe('Number of distinct items in the link'),
  }),
  handle: async params => {
    // Merge duplicate IDs so each item appears once in the link.
    const merged = new Map<string, number>();
    for (const i of params.items) merged.set(i.us_item_id, (merged.get(i.us_item_id) ?? 0) + i.quantity);
    const items = [...merged].map(([id, qty]) => `${id}|${qty}`).join(',');
    const url = `${AFFIL_ADD_TO_CART}?items=${items}`;
    // Navigate after returning so the tool result reaches the caller before the page unloads.
    setTimeout(() => {
      window.location.href = url;
    }, 100);
    return { url, item_count: merged.size };
  },
});
