import { getSomaConfig, hubFetch, refreshSoma } from '$lib/server/soma.js';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types.js';

export const POST: RequestHandler = async ({ url, platform }) => {
	const env = platform!.env;
	const soma = getSomaConfig(env);
	if (!soma) return json({ error: 'Soma task mapping is required' }, { status: 503 });

	const full = url.searchParams.get('full') === '1';
	const result = await refreshSoma(soma, env.CACHE, hubFetch(env), { full });
	// No hub_at grant: the client runs the chunked batched read instead.
	if (!result) return json({ needsFull: true });
	// Tombstones arrive with the cursor, so there is nothing left to sweep.
	return json({ needsFull: false, ...result, pruned: true });
};
