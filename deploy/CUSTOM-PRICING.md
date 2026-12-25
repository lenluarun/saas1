# Public website and custom pricing

| Who | Where | What to expect |
|---|---|---|
| Visitor | [Home](https://bm.lenlu.me/) | Compare events, retail and online order features. Choose Get custom pricing, or go straight to Events for tickets. |
| Visitor | [Build my plan](https://bm.lenlu.me/pricing/custom) | Select tools, capacity and billing period. The lowest priced eligible published plan appears immediately. Request different terms using your business name, email and notes. |
| Platform owner | [Owner → Enquiries](https://bm.lenlu.me/owner/notifications) | Review the requested features, quantities, period, published match and special requirements. Reply privately to the requester. |
| Platform owner | [Owner → All businesses](https://bm.lenlu.me/owner/businesses) | Edit the confirmed business. Select the underlying plan and permissions. Set the contract name, base fee in rupees, monthly or yearly billing and yearly discount. Save and check the business row. |
| Business owner | [Settings → My subscription](https://bm.lenlu.me/settings) | Check the assigned contract, price, yearly savings and any recurring extras. |
| Platform owner | [Subscription plans](https://bm.lenlu.me/owner/subscriptions) | Update published rates, features, discounts and limits. Changes apply to the public comparison. Check existing business terms separately. |

## Calculations and privacy

Prices are stored in paise. The finder uses the published price for the requested billing period. It checks every selected feature and all nonzero capacity requirements. A null limit means unlimited. Missing pricing or incomplete limits do not qualify a plan for an automatic recommendation. Custom is handled by request. An unpriced custom contract is shown as “By quote”. The public request never sets a price, issues a subscription, charges a card or changes an existing contract.

Business-specific annual pricing uses twelve times the agreed monthly base less that business’s annual discount. Growth account extras remain monthly. Use an individual contract for negotiated terms. Plan-wide feature and capacity limits are shared by businesses on that plan.

## Verification

Use an isolated test replica to exercise submissions. The browser suite checks the public entry point, responsive layouts, quote delivery and the subscription screen. The API tests cover incorrect quantities, forged prices, contract privacy and existing user roles. Check live pages without submitting new enquiries or changing customer records.
