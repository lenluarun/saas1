# Custom feature pricing

The public [calculator](https://bm.lenlu.me/#custom-pricing) opens from **Get custom pricing** on the home page. Visitors can request a quote even before you publish any prices.

## Publish your rates

1. Sign in as the platform owner. Open [Feature pricing](https://bm.lenlu.me/owner/feature-pricing) in the owner dashboard.
2. Enter your monthly base fee, yearly discount and monthly fees for the features a customer selects. All amounts are in Indian rupees. A zero rate includes that item free of charge.
3. For staff, branches, events, tickets, products and invoices, set the included quantity and price per additional unit.
4. Choose **Add feature** to offer optional services. Leave the unit blank for a fixed monthly fee. Enter a unit name to let customers select a quantity. Set **Feature units included** to give the customer an allowance. Four scanners with one included count as three billable scanners. Both the calculator and the saved quote use the same allowance. The event and billing menus add editable feature names to the draft. Enter the rates and review them before publishing.
5. Choose **Save draft**. Try different combinations in the private preview. Confirm all rates, including zeros, then choose **Publish prices** and confirm. Only the published rates are visible to visitors.
6. To revise prices, save a new draft while the previous rates remain public. **Pause prices** returns the calculator to quote requests and keeps your draft. **Load published prices** copies the public rates into the editor. If another owner saves changes, reload the latest version before editing again.

## Check a quote

The monthly amount includes the base fee, selected features, any extra units above each allowance and optional services. The yearly price applies the yearly discount to twelve months, rounded once to the nearest paisa. Visitors with an older rate version must review updated prices before submitting.

The server calculates the estimate from the published rates. [Owner enquiries](https://bm.lenlu.me/owner/notifications) show the selected features, quantities, breakdown, billing period and customer notes. With public rates paused, enquiries contain the requested configuration for individual review.

Submitting a quote sends no payment and makes no subscription change. After confirming terms privately, use [All businesses](https://bm.lenlu.me/owner/businesses) to manage the agreed business contract and permissions. Standard plans remain under [Subscription plans](https://bm.lenlu.me/owner/subscriptions).

## Verify public pricing

Run `CHROME_PATH="$(which google-chrome)" npm run test:pricing` for the read-only live check. It checks the public rates, signed-out owner access, the calculator and five viewport widths. It never submits a quote. To exercise an isolated BM server, set `BM_PRICING_ORIGIN` to its loopback origin, such as `http://127.0.0.1:3000`. The standard browser tests use local fixtures.
