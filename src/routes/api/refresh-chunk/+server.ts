import { fetchSomaChunk, getSomaConfig, hubFetch } from '$lib/server/soma.js';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types.js';

export const POST: RequestHandler = async ({ url, platform }) => {
	const env = platform!.env;
	const config = getSomaConfig(env);
	if (!config) return json({ error: 'Soma task mapping is required' }, { status: 503 });
	const cursor = url.searchParams.get('cursor');
	return json(await fetchSomaChunk(config, cursor, hubFetch(env)));
};
