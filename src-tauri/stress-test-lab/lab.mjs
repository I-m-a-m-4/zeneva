import { runWorkload } from './workload.mjs';

const products = document.querySelector('#products');
const operations = document.querySelector('#operations');
const run = document.querySelector('#run');
const stop = document.querySelector('#stop');
const result = document.querySelector('#result');
const progress = document.querySelector('#progress');
let controller;

run.addEventListener('click', async () => {
  if (controller) return;
  controller = new AbortController();
  run.disabled = products.disabled = operations.disabled = true;
  stop.disabled = false;
  progress.value = 0;
  result.textContent = 'Running synthetic data only…';
  try {
    const report = await runWorkload({
      products: Number(products.value),
      operations: Number(operations.value),
      signal: controller.signal,
      onProgress: (value) => { progress.value = value; },
    });
    result.textContent = `Synthetic run complete (not a POS benchmark).\n${JSON.stringify(report, null, 2)}`;
  } catch (error) {
    result.textContent = error.name === 'AbortError' ? 'Stopped. No data was persisted.' : `Run failed: ${error.message}`;
  } finally {
    controller = undefined;
    run.disabled = products.disabled = operations.disabled = false;
    stop.disabled = true;
  }
});

stop.addEventListener('click', () => controller?.abort());
