import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types.js';

// Older clients recover through a full refresh. Soma incremental reads process tombstones.
export const POST: RequestHandler = () => json({ needsFull: true }, { status: 409 });
