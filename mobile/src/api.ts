export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export type RequestOptions = { method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown; timeoutMs?: number };

function errorMessage(payload: unknown) {
  if (!payload || typeof payload !== 'object') return 'The request could not be completed.';
  const message = 'error' in payload && typeof payload.error === 'string' ? payload.error : 'The request could not be completed.';
  if (!('details' in payload) || !payload.details || typeof payload.details !== 'object'
    || !('fieldErrors' in payload.details) || !payload.details.fieldErrors || typeof payload.details.fieldErrors !== 'object') return message;
  const fields = Object.entries(payload.details.fieldErrors).flatMap(([field, errors]) =>
    Array.isArray(errors) ? errors.filter((error): error is string => typeof error === 'string').map(error => `${field}: ${error}`) : []);
  return [message, ...fields].join('\n');
}

export function createApi(origin: string, transport: typeof fetch = fetch) {
  const parsed = new URL(origin);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    throw new Error('The mobile app requires an HTTPS API origin without credentials or a path.');
  }
  return async function request<Result>(path: string, token?: string, options: RequestOptions = {}): Promise<Result> {
    if (!path.startsWith('/api/')) throw new Error('Invalid API path.');
    const multipart = options.body instanceof FormData ? options.body : null;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 20000);
    try {
      const response = await transport(`${parsed.origin}${path}`, {
        method: options.method || 'GET', signal: controller.signal,
        headers: {
          Accept: 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(options.body === undefined || multipart ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(options.body === undefined ? {} : { body: multipart ?? JSON.stringify(options.body) }),
      });
      if (response.status === 204) return undefined as Result;
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new ApiError(errorMessage(payload), response.status);
      if (payload === null) throw new ApiError('The API returned an invalid response.', 502);
      return payload as Result;
    } finally {
      clearTimeout(timeout);
    }
  };
}

export function isPayable(invoice: { status: string; amountCents: number }) {
  return !['paid', 'void', 'ongoing'].includes(invoice.status) && invoice.amountCents > 0;
}

export function assertStripePaymentUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || !['checkout.stripe.com', 'buy.stripe.com'].includes(url.hostname)) {
    throw new Error('The server did not return a valid Stripe payment link.');
  }
  return url.href;
}