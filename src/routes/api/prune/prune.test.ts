import { expect, test, vi } from 'vitest';
import { POST } from './+server.ts';

test('retired prune tells old clients to request a full refresh without reading upstream', async () => {
	const network = vi.fn();
	vi.stubGlobal('fetch', network);
	try {
		const response = await POST({
			url: new URL('http://x/api/prune'),
			platform: { env: { SOMA_TASKS_CONFIG: 'null' } }
		} as never);
		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({ needsFull: true });
		expect(network).not.toHaveBeenCalled();
	} finally {
		vi.unstubAllGlobals();
	}
});
