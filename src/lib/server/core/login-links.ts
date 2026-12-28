/**
 * Sign-in links ("magic links"). The link carries a random token; only its hash is kept. A link
 * works once and expires after 15 minutes.
 *
 * With open sign-up (`users.create`), a sign-in id without a login gets a link too. Its token is
 * kept in memory, like confirm codes, so the store needs no row without a user; the login is
 * created when the link is used.
 */
import type { SendResult } from '../../types.js';
import type { AuthUser, Context } from './context.js';
import { ExpiringMap, Throttle } from './throttle.js';
import { hashToken, newToken } from './tokens.js';

const TTL_MINUTES = 15;

export function loginLinks<U extends AuthUser>(ctx: Context<U>) {
	const { store, users } = ctx.config;
	/** 5 links per sign-in id in a row block it for 15 minutes (no mail bombing). */
	const throttle = new Throttle(5, 15 * 60_000);
	/** Sign-up links: token hash → sign-in id and where to go. */
	const signups = new ExpiringMap<{ signInId: string; next: string }>(TTL_MINUTES * 60_000);

	/**
	 * Sends a sign-in link to the user with this sign-in id (as `users.normalize` returns it).
	 * Answers the same whether there is such a user or not, so nobody can probe for logins:
	 * `channel` is always `sender.channel`, and the penalty hides how long the work took. Without
	 * `users.create`, unknown sign-in ids get nothing. Returns where the link went, or minutes to
	 * wait.
	 */
	async function sendLoginLink(signInId: string, next = '/'): Promise<SendResult> {
		const wait = throttle.attempt(signInId);
		if (wait > 0) return { wait, channel: null };
		const [channel] = await Promise.all([ctx.channel(), send(signInId, next), ctx.penalty()]);
		return { wait: 0, channel };
	}

	async function send(signInId: string, next: string) {
		const origin = ctx.origin();
		const found = await users.find(signInId);
		if (!found && !users.create) return;

		const token = newToken();
		const id = hashToken(token);
		const expiresAt = new Date(Date.now() + TTL_MINUTES * 60_000);
		if (found) await store.loginTokens.create({ id, userId: found.id, next, expiresAt });
		else signups.set(id, { signInId, next });

		const link = `${origin}${ctx.routes.link}?token=${token}`;
		const message = ctx.messages.loginLinkMessage({
			appName: ctx.config.appName,
			link,
			loginUrl: origin + ctx.routes.login,
			minutes: TTL_MINUTES
		});

		// not awaited: a slow sender would tell which sign-in ids have a login
		void ctx.send(found ?? signInId, {
			...message,
			log: `[${ctx.config.appName}] Sign-in link for ${signInId} (valid ${TTL_MINUTES} min): ${link}`
		});
	}

	const allow = (user: U | null | undefined, next: string) => (user ? { user, next } : null);

	/**
	 * Uses up a sign-in link; a sign-up link creates the login first. Returns the user and where
	 * to go, or null (after the penalty).
	 */
	async function redeemLoginLink(token: string): Promise<{ user: U; next: string } | null> {
		const id = hashToken(token);
		const found = await store.loginTokens.take(id, new Date());
		// e.g. disabled since the link went out: `users.byId` decides who may sign in
		const allowed = found ? allow(await users.byId(found.userId), found.next) : await signUp(id);
		if (!allowed) await ctx.penalty();
		return allowed;
	}

	async function signUp(id: string) {
		const pending = signups.take(id);
		if (!pending || !users.create) return null;
		// two sign-up links to one sign-in id: the second one signs in
		const user = (await users.find(pending.signInId)) ?? (await users.create(pending.signInId));
		return allow(user, pending.next);
	}

	/** Invalidates the user's unused links. */
	const revokeLoginLinks = (userId: string) => store.loginTokens.deleteForUser(userId);

	return { sendLoginLink, redeemLoginLink, revokeLoginLinks };
}
