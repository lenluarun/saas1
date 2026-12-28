export interface Bin {
  location: string;
  quantity: number;
}
const units = (n: number) => Math.round(n * 1000);
export function pending(quantity: number, bins: Bin[] = []) {
  return (
    (units(quantity) - bins.reduce((n, b) => n + units(b.quantity), 0)) / 1000
  );
}

export function allocate(
  quantity: number,
  bins: Bin[] = [],
  location: string,
  count: number,
) {
  const name = location.trim().toUpperCase();
  if (!name || name.length > 60 || /[\x00-\x1f]/.test(name))
    throw Error("Enter a shelf or bin");
  if (
    !(count > 0) ||
    units(count) / 1000 !== count ||
    count > pending(quantity, bins)
  )
    throw Error("Check the quantity still awaiting put away");
  if (bins.some((b) => b.location === name))
    return bins.map((b) =>
      b.location === name
        ? {
            location: name,
            quantity: (units(b.quantity) + units(count)) / 1000,
          }
        : b,
    );
  if (bins.length >= 200) throw Error("Too many locations for this batch");
  return [...bins, { location: name, quantity: count }];
}

export function moveStock(quantity: number, bins: Bin[], from: string, to: string, count: number) {
  const source = from.trim().toUpperCase();
  const index = bins.findIndex((bin) => bin.location === source);
  if (index < 0 || source === to.trim().toUpperCase() ||
      !(count > 0) || units(count) / 1000 !== count ||
      units(count) > units(bins[index].quantity))
    throw Error("Check the source shelf, destination and available quantity");
  const reduced = bins.map((bin, i) => i === index
    ? { ...bin, quantity: (units(bin.quantity) - units(count)) / 1000 }
    : bin).filter((bin) => bin.quantity > 0);
  return allocate(quantity, reduced, to, count);
}

// Consume shelved units in placement order before unassigned receiving stock.
export function pick(bins: Bin[], count: number) {
  let remaining = units(count);
  return bins
    .map((b) => {
      const taken = Math.min(units(b.quantity), remaining);
      remaining -= taken;
      return { ...b, quantity: (units(b.quantity) - taken) / 1000 };
    })
    .filter((b) => b.quantity > 0);
}
