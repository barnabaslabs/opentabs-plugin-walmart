# Walmart

OpenTabs plugin for Walmart — gives AI agents access to Walmart through your authenticated browser session.

This is a fork of the official plugin in [opentabs-dev/opentabs](https://github.com/opentabs-dev/opentabs/tree/main/plugins/walmart). It adds tools to fill the cart and reserve a delivery time, so an agent can build a grocery order. It never places an order: you review the cart and press **Place order** yourself.

## Install (local plugin)

```bash
git clone https://github.com/barnabaslabs/opentabs-plugin-walmart.git
cd opentabs-plugin-walmart
npm install
npm run build
```

Add the folder's path to `localPlugins` in `~/.opentabs/config.json`, uninstall the stock `walmart` plugin if you have it, and approve the new version in the OpenTabs side panel. Bump `version` in `package.json` and rebuild after each code change.

## Setup

1. Open [walmart.com](https://www.walmart.com) in Chrome and log in
2. Open the OpenTabs side panel — the Walmart plugin should appear as **ready**

## Tools (16)

### Account (1)

| Tool | Description | Type |
|---|---|---|
| `get_current_user` | Get the authenticated Walmart user profile | Read |

### Products (5)

| Tool | Description | Type |
|---|---|---|
| `search_products` | Search for products on Walmart | Read |
| `get_product` | Get product details by item ID | Read |
| `get_product_reviews` | Get product reviews by item ID | Read |
| `navigate_to_product` | Open a product page in the browser | Write |
| `navigate_to_search` | Open search results in the browser | Write |

### Stores (1)

| Tool | Description | Type |
|---|---|---|
| `get_store` | Get store details by store number | Read |

### Orders (1)

| Tool | Description | Type |
|---|---|---|
| `list_orders` | List recent purchase history | Read |

### Cart (2)

| Tool | Description | Type |
|---|---|---|
| `get_cart` | View cart items, quantities, subtotal, delivery line, and whether items are joining an already placed order | Read |
| `add_to_cart` | Add items by item ID and quantity (refuses to add to a placed order unless `allow_existing_order` is set) | Write |
| `add_list_to_cart` | Add a whole list at once through Walmart's add-to-cart link (adds on top of current quantities) | Write |
| `update_cart_item` | Set an item's quantity (0 removes it) | Write |
| `remove_from_cart` | Remove an item from the cart | Write |
| `navigate_to_checkout` | Navigate to checkout page | Write |

### Delivery (2)

| Tool | Description | Type |
|---|---|---|
| `list_delivery_times` | List delivery days and time slots with fees (cart must have items) | Read |
| `reserve_delivery_time` | Reserve a delivery slot by date (M/D) and time | Write |

## How It Works

This plugin runs inside your Walmart tab through the [OpenTabs](https://opentabs.dev) Chrome extension. It uses your existing browser session — no API tokens or OAuth apps required. All operations happen as you, with your permissions.

The cart and delivery tools press Walmart's own buttons inside a hidden page frame instead of calling Walmart's cart API, because scripted API calls trip Walmart's bot check. If Walmart shows a "Robot or human?" check, clear it in the browser and retry.

Notes:
- While a placed order is still open for changes, new cart items join that order. `get_cart` reports this as `adding_to_existing_order`.
- If a delivery time is already held, the picker opens through "Change delivery method or slot".

## License

MIT. Based on the Walmart plugin from [opentabs-dev/opentabs](https://github.com/opentabs-dev/opentabs); see [LICENSE](LICENSE).
