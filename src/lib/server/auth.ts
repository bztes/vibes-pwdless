import { building } from '$app/env';
import { routes } from '$app/manifest';
import { redirect, type RequestEvent } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { confirmCodes } from './core/confirm-codes.js';
import { createContext, type AuthConfig, type AuthUser } from './core/context.js';
import { loginLinks } from './core/login-links.js';
import { passkeys } from './core/passkeys.js';
import { sessions } from './core/sessions.js';
import { currentPath, withNext } from './core/tokens.js';

export type GuardOptions = {
	/** Pages anyone may open, with those below them (`/`: only the start page). Default: the sign-in link page. */
	public?: string[];
	/** Pages for signed-out visitors, matched the same way; signed-in users are sent home. Default: the sign-in page. */
	guestOnly?: string[];
	/**
	 * A first-run page (e.g. `/setup`): while `needed()` is true every signed-out visitor goes
	 * there, afterwards it redirects to the sign-in page.
	 */
	setup?: { path: string; needed: () => boolean | Promise<boolean> };
	/** `false`: only resolve the session into `locals`, never redirect. Default `true`. */
	guard?: boolean;
};

/** A page and those below it; `/` is only the start page, or it would open the whole app. */
const matches = (list: string[], path: string) =>
	list.some((p) => path === p || (p !== '/' && path.startsWith(p.endsWith('/') ? p : `${p}/`)));

/**
 * Passwordless auth for a SvelteKit app: passkeys, sign-in links and "confirm it's you". Create
 * it once in `src/lib/server/auth.ts`.
 */
export function createAuth<U extends AuthUser>(config: AuthConfig<U>) {
	const ctx = createContext(config);
	const s = sessions(ctx);
	const links = loginLinks(ctx);
	const codes = confirmCodes(ctx);
	const pk = passkeys(ctx);
	const { store } = config;

	/** Ends all access of a user: their sessions (except `keepSessionId`) and unused links. */
	async function signOutEverywhere(userId: string, keepSessionId?: string) {
		await Promise.all([s.endSessions(userId, keepSessionId), links.revokeLoginLinks(userId)]);
	}

	/** Removes expired sessions and links. Call it now and then, e.g. hourly. */
	async function cleanup() {
		const now = new Date();
		await Promise.all([store.sessions.deleteExpired(now), store.loginTokens.deleteExpired(now)]);
	}

	/**
	 * The `handle` hook: puts the signed-in user into `locals.user` (and `locals.session`), and
	 * by default sends signed-out visitors of other pages to the sign-in page (with `?to=`).
	 * This covers every request to a page's route: its data, form actions and a `+server` next to
	 * it. Remote functions and other API routes check the login themselves.
	 */
	function handle(options: GuardOptions = {}): Handle {
		const publicPaths = options.public ?? [ctx.routes.link];
		const guestOnly = options.guestOnly ?? [ctx.routes.login];
		const setup = options.setup;

		return async ({ event, resolve }) => {
			const user = await s.authenticate(event);
			if (options.guard === false || !isPageRequest(event)) return resolve(event);

			const path = event.url.pathname;
			if (matches(publicPaths, path)) return resolve(event);
			const isSetup = !!setup && matches([setup.path], path);

			if (user) {
				// a form sent from the sign-in page (e.g. in a second tab) still runs
				const isForm = event.request.method === 'POST';
				if (isSetup || (!isForm && matches(guestOnly, path))) redirect(303, ctx.routes.home);
			} else {
				if (setup) {
					const needed = await setup.needed();
					if (needed && !isSetup) redirect(303, setup.path);
					if (!needed && isSetup) redirect(303, ctx.routes.login);
				}
				if (!isSetup && !matches(guestOnly, path))
					redirect(303, withNext(ctx.routes.login, currentPath(event)));
			}
			return resolve(event);
		};
	}

	return {
		/** The resolved settings (routes, cookie name, …). */
		routes: ctx.routes,
		cookieName: ctx.cookieName,
		/** For messages the app shows itself. */
		messages: ctx.messages,
		/** The app's origin, as configured. */
		origin: ctx.origin,

		handle,
		cleanup,
		...s,
		...links,
		...codes,
		signOutEverywhere,
		/** What was typed into the sign-in form, cleaned up (`users.normalize`), or null. */
		normalizeSignInId: ctx.normalize,
		passkeys: pk,
		/** Only for typing: `type SessionUser = typeof auth.$User`. */
		$User: undefined as unknown as U
	};
}

export type Auth<U extends AuthUser = AuthUser> = ReturnType<typeof createAuth<U>>;

/**
 * Whether the request is for a page's route. Never goes by the method or the `Accept` header: the
 * client picks them, and SvelteKit answers e.g. `OPTIONS …/__data.json` with the page's data.
 */
function isPageRequest(event: RequestEvent) {
	// prerendered pages are public files, no one is signed in while they are made
	if (building || event.isRemoteRequest) return false;
	if (event.isDataRequest) return true;
	const { id } = event.route;
	// a route the list doesn't know counts as a page
	if (id !== null) return !routes.some((route) => route.id === id && !route.page);
	// no such page, nothing to protect: people get the sign-in page, missing files stay a 404
	const { method, headers } = event.request;
	return method === 'GET' && !!headers.get('accept')?.includes('text/html');
}
