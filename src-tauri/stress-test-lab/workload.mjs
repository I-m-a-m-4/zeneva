// Standalone synthetic model. Deliberately does not import POS or storage code.
export const LIMITS = Object.freeze({ products: 50_000, operations: 250_000 });

export async function runWorkload({ products, operations, signal, onProgress = () => {} }) {
  for (const [name, value] of Object.entries({ products, operations })) {
    if (!Number.isSafeInteger(value) || value < 1 || value > LIMITS[name]) {
      throw new RangeError(`${name} must be an integer between 1 and ${LIMITS[name]}.`);
    }
  }
  const stock = new Uint32Array(products).fill(100);
  let seed = 42;
  let accepted = 0;
  let rejected = 0;
  let replenished = 0;
  let sold = 0;
  const started = performance.now();
  for (let offset = 0; offset < operations; offset += 1000) {
    signal?.throwIfAborted();
    for (let i = offset; i < Math.min(offset + 1000, operations); i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const index = seed % products;
      if (i % 5 === 0) {
        stock[index] += 4;
        replenished += 4;
        accepted++;
      } else if (stock[index] > 0) {
        stock[index]--;
        sold++;
        accepted++;
      } else {
        rejected++;
      }
    }
    onProgress(Math.min(offset + 1000, operations) / operations);
    // Yield between bounded chunks so the UI can cancel, even at the upper cap.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  signal?.throwIfAborted();
  const remaining = stock.reduce((sum, value) => sum + value, 0);
  if (remaining !== products * 100 + replenished - sold || accepted + rejected !== operations) {
    throw new Error('Synthetic model conservation check failed.');
  }
  return { products, operations, accepted, rejected, replenished, sold, remaining,
    elapsedMs: Math.round((performance.now() - started) * 100) / 100 };
}
