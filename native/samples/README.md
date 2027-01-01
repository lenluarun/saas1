# Inventory import examples

In Inventory choose **Import items** and then **Choose file**. Select one of the two JSON files below, review the rows and use **Import products** only when ready. The Basic JSON and Detailed JSON buttons also save fresh copies. Saving a sample file changes no records.

| File | Contents |
| --- | --- |
| [products-basic.json](products-basic.json) | Three products with name, SKU, barcode, selling price and stock. Barcodes retain leading zeros. |
| [products-detailed.json](products-detailed.json) | Five products with categories, unit, regular price, example tax percentage, stock and reorder levels. Includes fractional quantities in kilograms. |

Prices are in rupees. Use strings for SKU and barcode. Stock uses whole numbers for `ea` and up to three decimal places for `kg`. The two files use different demo identifiers. Reusing an existing SKU or barcode may cause a conflict. The example tax percentages are fictional.
