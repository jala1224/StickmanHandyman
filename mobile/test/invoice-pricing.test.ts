import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const editors = readFileSync(new URL('../src/admin-editors.tsx', import.meta.url), 'utf8');
const start = editors.indexOf('  let pricingDraft: string | null');
const end = editors.indexOf('  return <>', start);
assert.ok(start > 0 && end > start);
const source = ts.transpileModule(`function render() {
  ${editors.slice(start, end)}
  return { pricing, checking, pricingError, saveBody };
}`, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;

function harness() {
  let cleanup: (() => void) | undefined;
  let dependencies: unknown[] | undefined;
  let nextTimer = 0;
  const timers = new Map<number, () => void>();
  type PricingBody = { invoiceId?: string; contractorHours: { hours: number }[]; amountCents?: number };
  const calls: { body: PricingBody; resolve: (value: unknown) => void; reject: (error: Error) => void }[] = [];
  const context = vm.createContext({
    Error,
    invoice: { id: 'existing-invoice' },
    locked: false,
    draft: { accountId: 'client', contractorHours: [{ contractorId: 'worker', hours: 1 }] },
    preview: null,
    inputError: '',
    body() {
      if (context.inputError) throw new Error(context.inputError);
      return context.draft;
    },
    props: { request(_path: string, options: { body: PricingBody }) {
      return new Promise((resolve, reject) => calls.push({ body: options.body, resolve, reject }));
    } },
    setPreview(value: unknown) { context.preview = value; },
    useEffectEvent: (callback: unknown) => callback,
    useEffect(callback: () => (() => void) | undefined, next: unknown[]) {
      if (dependencies && next.every((value, index) => Object.is(value, dependencies?.[index]))) return;
      cleanup?.();
      dependencies = next;
      cleanup = callback();
    },
    setTimeout(callback: () => void, delay: number) {
      assert.equal(delay, 250);
      timers.set(++nextTimer, callback);
      return nextTimer;
    },
    clearTimeout(id: number) { timers.delete(id); },
  });
  vm.runInContext(source, context);
  return {
    context, calls, timers,
    render: () => vm.runInContext('render()', context),
    flush() { for (const [id, callback] of timers) { timers.delete(id); callback(); } },
    unmount() { cleanup?.(); },
  };
}

test('automatic pricing debounces edits, posts the saved invoice ID and ignores stale responses', async () => {
  const form = harness();
  assert.equal(form.render().checking, true);
  assert.equal(form.calls.length, 0);
  form.context.draft.contractorHours[0].hours = 2;
  form.render();
  assert.equal(form.timers.size, 1);
  form.flush();
  assert.equal(form.calls.length, 1);
  assert.equal(form.calls[0].body.invoiceId, 'existing-invoice');
  assert.equal(form.calls[0].body.contractorHours[0].hours, 2);
  assert.equal('amountCents' in form.calls[0].body, false);
  form.context.draft.contractorHours[0].hours = 3;
  assert.equal(form.render().pricing, undefined);
  form.flush();
  form.calls[1].resolve({ pricing: { amountCents: 24000, subtotalCents: 24000 } });
  await Promise.resolve();
  form.calls[0].resolve({ pricing: { amountCents: 16000, subtotalCents: 16000 } });
  await Promise.resolve();
  assert.equal(form.render().pricing.amountCents, 24000);
  assert.equal(form.render().checking, false);
  form.unmount();
});

test('invalid inputs and API failures are explicit, block saving and never retain old totals', async () => {
  const form = harness();
  form.render();
  form.flush();
  form.calls[0].resolve({ pricing: { amountCents: 8000, subtotalCents: 8000 } });
  await Promise.resolve();
  assert.equal(form.render().pricing.amountCents, 8000);
  form.context.inputError = 'Select a client.';
  const invalid = form.render();
  assert.equal(invalid.pricing, undefined);
  assert.equal(invalid.pricingError, 'Select a client.');
  assert.equal(form.timers.size, 0);
  assert.throws(invalid.saveBody, /Wait for a valid invoice total/);
  form.context.inputError = '';
  form.context.draft.contractorHours[0].hours = 2;
  form.render();
  form.flush();
  form.calls[1].reject(new Error('Pricing is unavailable.'));
  await Promise.resolve();
  const failed = form.render();
  assert.equal(failed.pricingError, 'Pricing is unavailable.');
  assert.equal(failed.pricing, undefined);
  assert.equal(failed.checking, false);
  assert.throws(failed.saveBody, /Wait for a valid invoice total/);
  form.unmount();
});

test('closing the form cancels pending timers and ignores in-flight pricing', async () => {
  const form = harness();
  form.render();
  form.unmount();
  form.flush();
  assert.equal(form.calls.length, 0);
  form.context.draft.contractorHours[0].hours = 2;
  form.render();
  form.flush();
  form.unmount();
  form.calls[0].resolve({ pricing: { amountCents: 16000, subtotalCents: 16000 } });
  await Promise.resolve();
  assert.equal(form.context.preview, null);
});

test('locking cancels invoice pricing and unlock retries without changing the draft', async () => {
  const form = harness();
  form.render();
  form.flush();
  assert.equal(form.calls.length, 1);
  form.context.locked = true;
  form.render();
  form.calls[0].resolve({ pricing: { amountCents: 8000, subtotalCents: 8000 } });
  await Promise.resolve();
  assert.equal(form.context.preview, null);
  form.flush();
  assert.equal(form.calls.length, 1);
  form.context.locked = false;
  form.render();
  form.flush();
  assert.equal(form.calls.length, 2);
  form.calls[1].resolve({ pricing: { amountCents: 9000, subtotalCents: 9000 } });
  await Promise.resolve();
  assert.equal(form.render().pricing.amountCents, 9000);
  form.unmount();
});
