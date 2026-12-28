import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';

/** sha256 (hex) of a secret: only this is stored, so a leaked database leaks no sessions or links. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** 32 random bytes, base64url: session cookies, sign-in links, challenge keys. */
export const newToken = () => randomBytes(32).toString('base64url');

/** Constant-time comparison of two hex hashes. */
export function sameHash(a: string, b: string) {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Only paths of this app, so `?to=` can't send anyone elsewhere. Browsers drop tabs and newlines
 * from URLs and read `\` as `/`, so `/<tab>/evil.example` would be another site too.
 */
export const safeNext = (to: string | null | undefined) =>
	// eslint-disable-next-line no-control-regex
	to && /^\/(?!\/)[^\\\x00-\x1f\x7f]*$/.test(to) ? to : '/';

/** `path`, carrying `next` along as `?to=` unless that is just the start page. */
export const withNext = (path: string, next: string) =>
	next === '/' ? path : `${path}?to=${encodeURIComponent(next)}`;

/** The page to return to after signing in; the start page where SvelteKit doesn't tell. */
export function currentPath(event: RequestEvent) {
	if (event.isRemoteRequest) return '/';
	const { method } = event.request;
	try {
		// after a form: the page, not the form action in `?/…`
		const search = method === 'GET' || method === 'HEAD' ? event.url.search : '';
		return event.url.pathname + search;
	} catch {
		// queries that run while a page renders can't read `event.url`
		return '/';
	}
}
