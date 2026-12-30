import { afterEach, expect, test, vi } from 'vitest';
import { toast } from 'sonner';
import { withFeedback } from './operation-feedback';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), loading: vi.fn(() => 42), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
afterEach(() => vi.clearAllMocks());

test('only confirms a change after the request resolves', async () => {
  const response = { ok: true };
  const pending = withFeedback('PUT', '/budgets', async () => response);
  expect(toast.success).not.toHaveBeenCalled();
  expect(await pending).toBe(response);
  expect(toast.success).toHaveBeenCalledExactlyOnceWith('Budget saved', { id: undefined });
});

test('failed writes still reach the form without showing a success message', async () => {
  const error = new Error('unavailable');
  await expect(withFeedback('PATCH', '/goals/2', () => Promise.reject(error))).rejects.toBe(error);
  expect(toast.error).toHaveBeenCalledOnce();
  expect(toast.success).not.toHaveBeenCalled();
});

test('partial pulls update the existing notification with a warning', async () => {
  await withFeedback('POST', '/sources/pull', async () => ({ results: [{status: 'ready'}, {status: 'error'}] }));
  expect(toast.loading).toHaveBeenCalledOnce();
  expect(toast.warning).toHaveBeenCalledWith('Some sources need attention', { id: 42 });
  expect(toast.success).not.toHaveBeenCalled();
});

test.each(['/networth/balances', '/networth/accounts/2/snapshot', '/intake/commit'])(
  '%s leaves the precise confirmation to the editor', async path => {
    const request = vi.fn(async () => ({ ok: true }));
    await withFeedback('POST', path, request);
    expect(request).toHaveBeenCalledOnce();
    expect(toast.success).not.toHaveBeenCalled();
  },
);
