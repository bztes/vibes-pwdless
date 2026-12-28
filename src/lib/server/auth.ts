import { building } from '$app/env';
import { routes } from '$app/manifest';
import { redirect, type RequestEvent } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { confirmCodes } from './core/confirm-codes.js';
import { createContext, type AuthConfig, type AuthUser } from './core/context.js';
import { loginLinks } from './core/login-links.js';
import { passkeys } from './core/passkeys.js';
import { sessions } from './core/sessions.js';
import { withNext } from './core/tokens.js';

export type GuardOptions = {
	/** Pages anyone may open (prefix match). Default: the sign-in link page. */
	public?: string[];
	/** Pages for signed-out visitors (prefix match); signed-in users are sent home. Default: the sign-in page. */
	guestOnly?: string[];
	/**
	 * A first-run page (e.g. `/setup`): while `needed()` is true every signed-out visitor goes
	 * there, afterwards it redirects to the sign-in page.
	 */
	setup?: { path: string; needed: () => boolean | Promise<boolean> };
	/** `false`: only resolve the session into `locals`, never redirect. Default `true`. */
	guard?: boolean;
};

const matches = (list: string[], path: string) =>
	list.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`));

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
	 * Form actions are guarded like the page they belong to. Remote functions and API routes
	 * (`+server` without a `+page` next to it) check the login themselves.
	 */
	function handle(options: GuardOptions = {}): Handle {
		const publicPaths = options.public ?? [ctx.routes.link];
		const guestOnly = options.guestOnly ?? [ctx.routes.login];
		const setup = options.setup;

		return async ({ event, resolve }) => {
			const user = await s.authenticate(event);
			if (options.guard === false || !isPageRequest(event)) return resolve(event);

			const path = event.url.pathname;
			const isPost = event.request.method === 'POST';
			if (matches(publicPaths, path)) return resolve(event);
			const isSetup = !!setup && matches([setup.path], path);

			if (user) {
				if (!isPost && (isSetup || matches(guestOnly, path))) redirect(303, ctx.routes.home);
			} else {
				if (setup) {
					const needed = await setup.needed();
					if (needed && !isSetup) redirect(303, setup.path);
					if (!needed && isSetup) redirect(303, ctx.routes.login);
				}
				// come back here after signing in (to the page, not the form action in `?/…`)
				if (!isSetup && !matches(guestOnly, path))
					redirect(303, withNext(ctx.routes.login, path + (isPost ? '' : event.url.search)));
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
 * Whether SvelteKit may answer with a page: its data, its html or its form actions. Goes by the
 * route, never by the `Accept` header, which the client is free to leave out. A route with both
 * `+page` and `+server` counts as a page, as either may answer.
 */
function isPageRequest(event: RequestEvent) {
	// prerendered pages are public files, no one is signed in while they are made
	if (building || event.isRemoteRequest) return false;
	const { method, headers } = event.request;
	if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') return false;
	if (event.isDataRequest) return true;
	const { id } = event.route;
	if (id !== null) return !routes.some((route) => route.id === id && !route.page);
	// no such page, nothing to protect: people get the sign-in page, missing files stay a 404
	return (
		method === 'GET' &&
		!event.url.pathname.startsWith('/_app/') &&
		!!headers.get('accept')?.includes('text/html')
	);
}
