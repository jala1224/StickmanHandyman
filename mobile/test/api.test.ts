import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, assertStripePaymentUrl, createApi, isPayable } from '../src/api.ts';

test('mobile requests keep bearer credentials in HTTPS headers and handle logout', async () => {
  const calls: { url: string; options?: RequestInit }[] = [];
  const api = createApi('https://api.example.test', async (input, options) => {
    calls.push({ url: String(input), options });
    return new Response(null, { status: 204 });
  });
  assert.equal(await api('/api/auth/logout', 'private-token', { method: 'POST' }), undefined);
  assert.equal(calls[0].url, 'https://api.example.test/api/auth/logout');
  assert.equal((calls[0].options?.headers as Record<string, string>).Authorization, 'Bearer private-token');
  assert.equal(calls[0].url.includes('private-token'), false);
  assert.throws(() => createApi('http://api.example.test'));
  assert.throws(() => createApi('https://user:password@api.example.test'));
  await assert.rejects(() => api('https://other.example.test/api/invoices', 'private-token'));
});

test('mobile requests expose expired sessions without retrying writes', async () => {
  let calls = 0;
  const api = createApi('https://api.example.test', async () => {
    calls += 1;
    return Response.json({ error: 'Session expired' }, { status: 401 });
  });
  await assert.rejects(() => api('/api/clients', 'expired', { method: 'POST', body: { name: 'Client' } }),
    (error: unknown) => error instanceof ApiError && error.status === 401);
  assert.equal(calls, 1);
});

test('gallery multipart requests preserve photo bodies and let the transport set their boundary', async () => {
  const body = new FormData();
  body.append('preview', '/api/gallery/assets/old/preview.jpg');
  body.append('order', '["new:0"]');
  body.append('photos', new Blob(['photo'], { type: 'image/jpeg' }), 'photo.jpg');
  let calls = 0;
  const api = createApi('https://api.example.test', async (_input, options) => {
    calls += 1;
    assert.equal(options?.method, 'PUT');
    assert.equal(options?.body, body);
    assert.equal((options?.headers as Record<string, string>)['Content-Type'], undefined);
    assert.equal((options?.headers as Record<string, string>).Authorization, 'Bearer admin-token');
    return Response.json({ error: 'This project changed. Reload before saving.' }, { status: 409 });
  });
  await assert.rejects(() => api('/api/gallery/projects/original', 'admin-token', { method: 'PUT', body, timeoutMs: 120000 }),
    (error: unknown) => error instanceof ApiError && error.status === 409 && error.message.includes('Reload'));
  assert.equal(calls, 1);
});

test('mobile forms surface server field validation details without hiding the original error', async () => {
  const api = createApi('https://api.example.test', async () => Response.json({
    error: 'Invalid contract payload.', details: { fieldErrors: { laborFixedAmountCents: ['Must be positive.'] } },
  }, { status: 400 }));
  await assert.rejects(() => api('/api/contracts', 'token', { method: 'POST', body: {} }),
    (error: unknown) => error instanceof ApiError && error.status === 400
      && error.message.includes('Invalid contract payload.') && error.message.includes('laborFixedAmountCents: Must be positive.'));
});

test('only payable invoices and trusted Stripe links enter the payment workflow', () => {
  assert.equal(isPayable({ status: 'sent', amountCents: 5000 }), true);
  for (const status of ['paid', 'void', 'ongoing']) assert.equal(isPayable({ status, amountCents: 5000 }), false);
  assert.equal(isPayable({ status: 'sent', amountCents: 0 }), false);
  assert.equal(assertStripePaymentUrl('https://checkout.stripe.com/c/pay/test'), 'https://checkout.stripe.com/c/pay/test');
  assert.throws(() => assertStripePaymentUrl('https://checkout.stripe.com.evil.test/pay'));
  assert.throws(() => assertStripePaymentUrl('http://checkout.stripe.com/pay'));
});