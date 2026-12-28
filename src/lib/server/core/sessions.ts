/**
 * Sessions: a random cookie value, stored as its sha256 so a leaked database doesn't leak
 * sessions. Every login method ends in `startLogin` once the user is identified.
 */
import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import type { AuthErrorCode } from '../../types.js';
import type { AuthUser, Context } from './context.js';
import { hashToken, newToken, withNext } from './tokens.js';

export function sessions<U extends AuthUser>(ctx: Context<U>) {
	const { store } = ctx.config;

	function setCookie(event: RequestEvent, token: string, expiresAt: Date) {
		event.cookies.set(ctx.cookieName, token, {
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure: ctx.secureCookies(event),
			expires: expiresAt
		});
	}

	/** The signed-in user of this request, or null. */
	const currentUser = (): U | null => ctx.locals().user ?? null;

	/** Starts a session for an identified user (sign-in link, passkey, first setup, …). */
	async function startLogin(user: U) {
		const event = ctx.event();
		const token = newToken();
		const now = new Date();
		const expiresAt = new Date(now.getTime() + ctx.sessionTtlMs);
		const id = hashToken(token);
		await store.sessions.create({ id, userId: user.id, expiresAt, verifiedAt: now });
		setCookie(event, token, expiresAt);
		const locals = ctx.locals(event);
		locals.session = { id, verifiedAt: now };
		locals.user = user;
	}

	/**
	 * Resolves the session cookie into `locals.user` and `locals.session`. Extends sessions that
	 * are past half their life. Returns the user.
	 */
	async function authenticate(event: RequestEvent): Promise<U | null> {
		const locals = ctx.locals(event);
		locals.user = null;
		locals.session = null;
		const token = event.cookies.get(ctx.cookieName);
		if (!token) return null;

		const id = hashToken(token);
		const row = await store.sessions.get(id);
		if (!row) return null;
		const now = Date.now();
		const user = row.expiresAt.getTime() >= now ? await ctx.config.users.byId(row.userId) : null;
		if (!user) {
			await store.sessions.delete(id);
			return null;
		}
		// sliding expiration (the cookie too, or it still ends after the first ttl)
		if (row.expiresAt.getTime() - now < ctx.sessionTtlMs / 2) {
			const expiresAt = new Date(now + ctx.sessionTtlMs);
			await store.sessions.update(id, { expiresAt });
			setCookie(event, token, expiresAt);
		}
		locals.user = user;
		locals.session = { id, verifiedAt: row.verifiedAt };
		return user;
	}

	/** Signs out this browser. */
	async function logout() {
		const event = ctx.event();
		const id = ctx.sessionId();
		if (id) await store.sessions.delete(id);
		event.cookies.delete(ctx.cookieName, { path: '/' });
		const locals = ctx.locals(event);
		locals.user = null;
		locals.session = null;
	}

	/** Signs the user out on every device, except the session `keepId`. */
	const endSessions = (userId: string, keepId?: string) =>
		store.sessions.deleteForUser(userId, keepId);

	/** True when the user signed in or confirmed it's them within the last few minutes. */
	function isRecentlyVerified() {
		const verifiedAt = ctx.locals().session?.verifiedAt;
		return !!verifiedAt && Date.now() - verifiedAt.getTime() < ctx.verifiedMs;
	}

	/** For security changes: 403 `confirm-required` until the user confirms it's them. */
	function requireRecentlyVerified() {
		if (!isRecentlyVerified()) error(403, 'confirm-required' satisfies AuthErrorCode);
	}

	/** After "confirm it's you" (passkey or sent code). */
	async function markVerified() {
		const current = ctx.locals().session;
		if (!current) return;
		current.verifiedAt = new Date();
		await store.sessions.update(current.id, { verifiedAt: current.verifiedAt });
	}

	/** The page to return to after signing in; the start page where SvelteKit doesn't tell. */
	function currentPath(event: RequestEvent) {
		if (event.isRemoteRequest) return '/';
		try {
			return event.url.pathname + event.url.search;
		} catch {
			// queries that run while a page renders can't read `event.url`
			return '/';
		}
	}

	/** For pages, queries and forms: redirects to the sign-in page when not signed in. */
	function requireUser(): U {
		const event = ctx.event();
		const { user } = ctx.locals(event);
		if (!user) {
			redirect(303, withNext(ctx.routes.login, currentPath(event)));
		}
		return user;
	}

	/** For commands (which can't redirect): 401 when not signed in. */
	function requireUserOr401(): U {
		const { user } = ctx.locals();
		if (!user) error(401, ctx.messages.notLoggedIn);
		return user;
	}

	return {
		currentUser,
		currentSessionId: ctx.sessionId,
		startLogin,
		authenticate,
		logout,
		endSessions,
		isRecentlyVerified,
		requireRecentlyVerified,
		markVerified,
		requireUser,
		requireUserOr401
	};
}
