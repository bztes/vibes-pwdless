/**
 * 6-digit codes for the current session, kept in memory (single process):
 * - "confirm it's you", for security changes without a passkey at hand
 * - proof that a new sign-in id (email, phone, …) is the user's, before the app switches to it
 */
import { randomInt } from 'node:crypto';
import type { SendResult } from '../../types.js';
import type { AuthUser, Context } from './context.js';
import type { Messages } from './messages.js';
import { ExpiringMap, Throttle } from './throttle.js';
import { hashToken, sameHash } from './tokens.js';

const TTL_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const BLOCK_MS = 15 * 60_000;

/** `sentTo`: the user's name, or the new sign-in id. */
type Pending = { hash: string; attempts: number; sentTo: string };

export function confirmCodes<U extends AuthUser>(ctx: Context<U>) {
	const confirming = new ExpiringMap<Pending>(TTL_MINUTES * 60_000);
	const verifying = new ExpiringMap<Pending>(TTL_MINUTES * 60_000);
	/** 5 codes in a row block a user for 15 minutes (no mail bombing). */
	const throttle = new Throttle(5, BLOCK_MS);
	/** The same for codes to new sign-in ids: per user, and per sign-in id whoever asks. */
	const verifyThrottle = new Throttle(5, BLOCK_MS);
	const signInIdThrottle = new Throttle(5, BLOCK_MS);

	/** Sends a new code for the session `id`, replacing an older one. */
	async function send(
		pending: ExpiringMap<Pending>,
		id: string,
		to: U | string,
		sentTo: string,
		message: Messages['confirmCodeMessage']
	): Promise<SendResult> {
		const { appName } = ctx.config;
		const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
		pending.set(id, { hash: hashToken(code), attempts: 0, sentTo });
		const channel = await ctx.send(to, {
			...message({ appName, code, minutes: TTL_MINUTES }),
			log: `[${appName}] Confirmation code for ${sentTo} (valid ${TTL_MINUTES} min): ${code}`
		});
		return { wait: 0, channel };
	}

	/** Uses up this session's code if `input` is it; null (after the penalty) if not. */
	async function take(pending: ExpiringMap<Pending>, input: string) {
		const id = ctx.sessionId() ?? '';
		const entry = pending.get(id);
		const code = input.replace(/\s/g, '');
		if (entry && /^\d{6}$/.test(code) && sameHash(hashToken(code), entry.hash)) {
			pending.delete(id);
			return entry;
		}
		// counted before waiting, or guesses sent at the same time would all get a try
		if (entry && ++entry.attempts >= MAX_ATTEMPTS) pending.delete(id);
		await ctx.penalty();
		return null;
	}

	/**
	 * Mails a new code for this session (replacing an older one). Returns how it was delivered,
	 * or minutes to wait.
	 */
	async function sendConfirmCode(user: U): Promise<SendResult> {
		const id = ctx.sessionId();
		if (!id) return { wait: 0, channel: null };
		const wait = throttle.attempt(user.id);
		if (wait > 0) return { wait, channel: null };

		const { name } = ctx.config.users.passkeyName(user);
		return send(confirming, id, user, name, ctx.messages.confirmCodeMessage);
	}

	/** Checks a code. A code works once; after 5 wrong tries a new one is needed. */
	const checkConfirmCode = async (input: string) => !!(await take(confirming, input));

	/**
	 * Sends a code to a new sign-in id (as `users.normalize` returns it) that the signed-in user
	 * wants to switch to. Only switch once `checkSignInIdCode` returns it: otherwise someone could
	 * put another person's address on their own login, and that person would sign in to it.
	 */
	async function sendSignInIdCode(signInId: string): Promise<SendResult> {
		const id = ctx.sessionId();
		const user = ctx.locals().user;
		if (!id || !user) return { wait: 0, channel: null };
		const wait = verifyThrottle.attempt(user.id) || signInIdThrottle.attempt(signInId);
		if (wait > 0) return { wait, channel: null };

		return send(verifying, id, signInId, signInId, ctx.messages.signInIdCodeMessage);
	}

	/** The sign-in id this session's code was sent to, now proven to be the user's, or null. */
	const checkSignInIdCode = async (input: string) => (await take(verifying, input))?.sentTo ?? null;

	return { sendConfirmCode, checkConfirmCode, sendSignInIdCode, checkSignInIdCode };
}
