import { afterEach, expect, test, vi } from 'vitest';
import { POST } from './+server.ts';
import { CACHE_KEY } from '$lib/server/cache.js';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

test.each(['', 'null'])(
	'missing Soma mapping (%s) fails without upstream access',
	async (mapping) => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const response = await POST(somaEvent({ SOMA_TASKS_CONFIG: mapping }));
		expect(response.status).toBe(503);
		expect(fetchMock).not.toHaveBeenCalled();
	}
);

const somaEnv = {
	SOMA_TASKS_CONFIG: JSON.stringify({
		table: 'tasks',
		projects: { table: 'projects', title: 'title' },
		columns: {
			created: 'created_at',
			completed: 'completed_date',
			dueDate: 'due_date',
			status: 'status',
			tags: 'tags',
			priority: 'priority',
			projectIds: 'project_ids',
			aiCompleted: 'ai_completed'
		}
	}),
	SOMA_HUB_URL: 'https://hub.test',
	SOMA_HUB_TOKEN: 'test-only'
};
function somaBucket() {
	const store = new Map<string, { value: string; etag: string }>();
	let n = 0;
	const object = (key: string) => {
		const v = store.get(key);
		return v ? { etag: v.etag, json: async () => JSON.parse(v.value) } : null;
	};
	return {
		get: async (key: string) => object(key),
		head: async (key: string) => object(key),
		put: async (key: string, value: string) => {
			store.set(key, { value, etag: `e${++n}` });
			return { etag: `e${n}` };
		}
	};
}
const hubReply = (grant: boolean) =>
	vi.fn(async (url: string, init: RequestInit) => {
		const path = new URL(url).pathname;
		if (path === '/v1/cursor')
			return grant
				? Response.json({
						tables: { tasks: '', projects: '' },
						at_mark: {},
						pull_batch: { items: 50, rows: 5000 }
					})
				: new Response('{"error":"insufficient scope"}', { status: 403 });
		if (path === '/v1/catalog/projection')
			return Response.json({
				table: 'tasks',
				properties: [{ column: 'tags', options: [{ v: 'Chore', color: 'purple' }] }]
			});
		const { batch } = JSON.parse(String(init.body));
		return Response.json({ batch: batch.map(() => ({ rows: [], next_cursor: null })) });
	});
const somaEvent = (platformEnv: object, search = '') =>
	({
		url: new URL(`http://x/api/refresh${search}`),
		platform: { env: { CACHE: somaBucket(), ...somaEnv, ...platformEnv } }
	}) as never;

test('Soma refreshes incrementally through the configured public URL and reports deletions as applied', async () => {
	vi.stubEnv('DEV', false);
	const network = hubReply(true);
	vi.stubGlobal('fetch', network);
	const hub = { fetch: vi.fn() };
	const body = await (await POST(somaEvent({ SOMA_HUB: hub }))).json();
	expect(body).toMatchObject({ needsFull: false, freshCount: 0, pruned: true });
	expect(network.mock.calls.map((c) => new URL(c[0]).pathname)).toEqual([
		'/v1/cursor',
		'/v1/rows/pull',
		'/v1/catalog/projection'
	]);
	expect(hub.fetch).not.toHaveBeenCalled();
	expect(network.mock.calls.every(([url]) => url.startsWith('https://hub.test/'))).toBe(true);
});

test('?full=1 re-reads every Soma row even with a held cursor', async () => {
	vi.stubEnv('DEV', false);
	const hub = { fetch: hubReply(true) };
	vi.stubGlobal('fetch', hub.fetch);
	const bucket = somaBucket();
	const event = (search = '') =>
		({
			url: new URL(`http://x/api/refresh${search}`),
			platform: { env: { CACHE: bucket, ...somaEnv, SOMA_HUB: hub } }
		}) as never;
	await POST(event());
	hub.fetch.mockClear();
	await POST(event());
	expect(hub.fetch).toHaveBeenCalledTimes(1);
	hub.fetch.mockClear();
	await POST(event('?full=1'));
	expect(hub.fetch).toHaveBeenCalledTimes(3);
	const cache = await (await bucket.get(CACHE_KEY))!.json();
	expect(cache.tagColors).toEqual({ Chore: 'purple', '(Untagged)': 'default' });
});

test('without the hub_at grant Soma asks the client for the chunked full read', async () => {
	vi.stubGlobal('fetch', hubReply(false));
	const body = await (await POST(somaEvent({}))).json();
	expect(body).toEqual({ needsFull: true });
});

test('an upstream failure leaves the cache unchanged and the retry uses Soma', async () => {
	const bucket = somaBucket();
	const network = hubReply(true);
	const event = () => somaEvent({ CACHE: bucket });
	vi.stubGlobal('fetch', network);
	await POST(event());
	const held = (await bucket.head(CACHE_KEY))?.etag;
	network.mockResolvedValueOnce(new Response('', { status: 503 }));
	await expect(POST(event())).rejects.toThrow();
	expect((await bucket.head(CACHE_KEY))?.etag).toBe(held);

	const response = await POST(event());
	expect(response.status).toBe(200);
	expect(network.mock.calls.every(([url]) => url.startsWith('https://hub.test/'))).toBe(true);
});
