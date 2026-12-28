import { dev } from '$app/env';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthStore } from '../store.js';
import type { Channel } from '../../types.js';
import { defaultMessages, type Message, type Messages } from './messages.js';
import { trimSignInId } from './sign-in-ids.js';

/**
 * What the lib needs to know about a user: only its id. How users are found and where messages
 * go (email, phone, …) is up to the app's `users` and `sender`.
 */
export type AuthUser = { id: string };

/** The signed-in session, as `locals.session`. */
export type CurrentSession = { id: string; verifiedAt: Date | null };

/** What `auth.handle` / `auth.authenticate` put into `event.locals`. Add it to `App.Locals`. */
export type AuthLocals<U extends AuthUser> = {
	/** the signed-in user, if any */
	user: U | null;
	/** the session behind the cookie, if valid */
	session: CurrentSession | null;
};

export type AuthConfig<U extends AuthUser> = {
	/** Shown in the passkey dialog (relying party name) and in the messages. */
	appName: string;

	/** `getRequestEvent` from `$app/server`. */
	getRequestEvent: () => RequestEvent;

	/**
	 * The app's URL, e.g. `() => ORIGIN`. Sign-in links point here and passkeys belong to its host
	 * name. Needed in production: the request's origin may come from the Host header, which would
	 * let anyone have sign-in links sent that point to their own site. In development it defaults
	 * to the request's origin.
	 */
	origin?: () => string | undefined;

	store: AuthStore;

	users: {
		/**
		 * The user, or null when there is none or it may not sign in (e.g. disabled): its
		 * sessions then end, and its links and passkeys stop working.
		 */
		byId(id: string): Promise<U | null | undefined>;
		/**
		 * The user a sign-in link is for, by what was typed into the sign-in form (after
		 * `normalize`), e.g. an email address or phone number. Null for a user that may not sign
		 * in, too: no sign-in link goes out then.
		 */
		find(signInId: string): Promise<U | null | undefined>;
		/**
		 * Cleans up what was typed into the sign-in form (e.g. trim and lowercase an email
		 * address), or returns null when it can't be one (the form shows `messages.invalidSignInId`).
		 * Default: trimmed, not empty. For email addresses: `normalizeEmail`.
		 */
		normalize?(input: string): string | null;
		/** How the passkey is labelled on the device and the user in log lines. */
		passkeyName(user: U): { name: string; displayName: string };
		/**
		 * Open sign-up. A sign-in id without a login gets a sign-in link too (sent to the sign-in id
		 * itself), and the login is created when that link is used, so only sign-in ids someone can
		 * receive messages at become logins. Return null to refuse (e.g. sign-up was closed
		 * meanwhile). Leave it out and only existing users get links.
		 */
		create?(signInId: string): Promise<U | null | undefined>;
	};

	sender: {
		/**
		 * Sends a secret (sign-in link, code) or a notice, by any channel, and returns the channel
		 * used. Without a way to send, or when sending fails, print `log` and return `'log'`, so
		 * an admin can always get in. `to` is the user, or a sign-in id: for a sign-up link
		 * (`users.create`) and for the code to a new sign-in id (`sendSignInIdCode`).
		 */
		send(to: U | string, message: Message & { log: string }): Promise<Channel>;
		/**
		 * The channel sign-in links go out on, e.g. `'email'`, or `'log'` without a mail server.
		 * The same for every sign-in id: the sign-in page answers with it at once, before (and
		 * whether or not) anything is sent, so the answer can't tell which addresses have a login.
		 * A function when it can change at runtime.
		 */
		channel: Channel | (() => Channel | Promise<Channel>);
	};

	messages?: Partial<Messages>;

	cookie?: {
		/** Default `session`. */
		name?: string;
		/** Default 30. Sessions are extended when past half their life. */
		ttlDays?: number;
	};

	/** Security changes need a sign-in or confirmation this recent. Default 10. */
	verifiedMinutes?: number;

	routes?: {
		/** The sign-in page. Default `/login`. */
		login?: string;
		/** The page that redeems sign-in links (`?token=`). Default `/login/link`. */
		link?: string;
		/** Where signed-in users go from guest-only pages. Default `/`. */
		home?: string;
	};

	/** Every failed guess and every request for a sign-in link takes this long. Default 500; tests set 0. */
	penaltyMs?: number;
};

export type Context<U extends AuthUser> = {
	config: AuthConfig<U>;
	messages: Messages;
	cookieName: string;
	sessionTtlMs: number;
	verifiedMs: number;
	routes: { login: string; link: string; home: string };
	event: () => RequestEvent;
	locals: (event?: RequestEvent) => AuthLocals<U>;
	origin: (event?: RequestEvent) => string;
	penalty: () => Promise<void>;
	/** The current session id (the cookie's hash), or null. */
	sessionId: () => string | null;
	/** Cookies are `secure` exactly when the app is served over https. */
	secureCookies: (event?: RequestEvent) => boolean;
	/** `users.normalize`, or its default. */
	normalize: (input: string) => string | null;
	/** `sender.channel`, as a function. */
	channel: () => Promise<Channel>;
	/** `sender.send`, falling back to the log when sending fails, so an admin can always get in. */
	send: (to: U | string, message: Message & { log: string }) => Promise<Channel>;
};

export function createContext<U extends AuthUser>(config: AuthConfig<U>): Context<U> {
	const event = config.getRequestEvent;
	const penaltyMs = config.penaltyMs ?? 500;
	const locals = (e = event()) => e.locals as unknown as AuthLocals<U>;
	const origin = (e?: RequestEvent) => {
		const configured = config.origin?.();
		if (!configured && !dev) throw new Error('createAuth: `origin` is needed in production');
		return new URL(configured || (e ?? event()).url.origin).origin;
	};
	const { users, sender } = config;
	return {
		config,
		messages: { ...defaultMessages, ...config.messages },
		cookieName: config.cookie?.name ?? 'session',
		sessionTtlMs: (config.cookie?.ttlDays ?? 30) * 864e5,
		verifiedMs: (config.verifiedMinutes ?? 10) * 60_000,
		routes: {
			login: config.routes?.login ?? '/login',
			link: config.routes?.link ?? '/login/link',
			home: config.routes?.home ?? '/'
		},
		event,
		locals,
		origin,
		penalty: () => new Promise((r) => setTimeout(r, penaltyMs)),
		sessionId: () => locals().session?.id ?? null,
		// explicit: Kit's default would drop cookies on plain-http LAN setups
		secureCookies: (e) => origin(e).startsWith('https:'),
		normalize: (input) => (users.normalize ? users.normalize(input) : trimSignInId(input)),
		channel: async () => (typeof sender.channel === 'function' ? sender.channel() : sender.channel),
		send: (to, message) =>
			sender.send(to, message).catch((e: unknown) => {
				console.error('Sending failed:', e);
				console.log(message.log);
				return 'log' as const;
			})
	};
}
