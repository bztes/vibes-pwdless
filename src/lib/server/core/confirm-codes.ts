/**
 * "Confirm it's you" by a sent code: a 6-digit code for the current session, for security changes
 * without a passkey at hand. Kept in memory (single process).
 */
import { randomInt } from 'node:crypto';
import type { SendResult } from '../../types.js';
import type { AuthUser, Context } from './context.js';
import { ExpiringMap, Throttle } from './throttle.js';
import { hashToken, sameHash } from './tokens.js';

const TTL_MINUTES = 10;
const MAX_ATTEMPTS = 5;

export function confirmCodes<U extends AuthUser>(ctx: Context<U>) {
	const pending = new ExpiringMap<{ hash: string; attempts: number }>(TTL_MINUTES * 60_000);
	/** 5 codes in a row block a user for 15 minutes (no mail bombing). */
	const throttle = new Throttle(5, 15 * 60_000);

	/**
	 * Mails a new code for this session (replacing an older one). Returns how it was delivered,
	 * or minutes to wait.
	 */
	async function sendConfirmCode(user: U): Promise<SendResult> {
		const id = ctx.sessionId();
		if (!id) return { wait: 0, channel: null };
		const wait = throttle.attempt(user.id);
		if (wait > 0) return { wait, channel: null };

		const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
		pending.set(id, { hash: hashToken(code), attempts: 0 });
		const message = ctx.messages.confirmCodeMessage({
			appName: ctx.config.appName,
			code,
			minutes: TTL_MINUTES
		});
		const log = `[${ctx.config.appName}] Confirmation code for ${ctx.config.users.passkeyName(user).name} (valid ${TTL_MINUTES} min): ${code}`;
		const channel = await ctx.send(user, { ...message, log });
		return { wait: 0, channel };
	}

	/** Checks a code. A code works once; after 5 wrong tries a new one is needed. */
	async function checkConfirmCode(input: string) {
		const id = ctx.sessionId() ?? '';
		const entry = pending.get(id);
		const code = input.replace(/\s/g, '');
		if (entry && /^\d{6}$/.test(code) && sameHash(hashToken(code), entry.hash)) {
			pending.delete(id);
			return true;
		}
		await ctx.penalty();
		if (entry && ++entry.attempts >= MAX_ATTEMPTS) pending.delete(id);
		return false;
	}

	return { sendConfirmCode, checkConfirmCode };
}
