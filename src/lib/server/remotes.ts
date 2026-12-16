/**
 * The auth remote functions, ready made. In the app's `src/lib/remote/auth.remote.ts`:
 *
 * ```ts
 * import { command, form, query } from '$app/server';
 * import { createRemotes } from '@bztes/vibes-pwdless/server';
 * import { auth } from '#lib/server/auth.js';
 *
 * export const { getMe, requestLoginLink, useLoginLink, logout, … } =
 * 	createRemotes(auth, { command, form, query });
 * ```
 *
 * Export every one of them, from that one file: they refresh each other (e.g. `getPasskeys`
 * after adding one), and SvelteKit only knows the exported ones.
 */
import * as v from 'valibot';
import { error, invalid, redirect } from '@sveltejs/kit';
import type { command, form, query } from '$app/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import type { Auth } from './auth.js';
import type { AuthErrorCode } from '../types.js';
import type { AuthUser } from './core/context.js';
import { safeNext } from './core/tokens.js';

export type KitRemotes = { command: typeof command; form: typeof form; query: typeof query };

/** The browser's WebAuthn answer; @simplewebauthn checks the details. */
const webauthnResponse = <T>() =>
	v.custom<T>((r) => {
		const o = r as { id?: unknown; type?: unknown; response?: unknown } | null;
		return (
			typeof o === 'object' &&
			o !== null &&
			typeof o.id === 'string' &&
			o.type === 'public-key' &&
			typeof o.response === 'object'
		);
	}, 'Invalid passkey response');

export function createRemotes<U extends AuthUser>(
	auth: Auth<U>,
	{ command, form, query }: KitRemotes
) {
	const m = auth.messages;
	/** As `users.normalize` cleans it up; the field is `username` (the autofill convention), whatever the app asks for. */
	const username = v.pipe(
		v.string(),
		v.transform((input) => auth.normalizeSignInId(input)),
		v.string(m.invalidSignInId)
	);
	const passkeyName = v.pipe(
		v.string(),
		v.trim(),
		v.nonEmpty(m.passkeyNameMissing),
		v.maxLength(60, m.passkeyNameTooLong)
	);

	// --- session ------------------------------------------------------------------

	/** The signed-in user, or null. */
	const getMe = query(() => auth.currentUser());

	/** Sends a sign-in link. `channel` tells the page where to look. */
	const requestLoginLink = form(
		v.object({ username, to: v.optional(v.string()) }),
		async ({ username, to }) => {
			const { wait, channel } = await auth.sendLoginLink(username, safeNext(to));
			if (!channel) invalid(m.tooManyLinks(wait));
			return { channel };
		}
	);

	/** Second step of a sign-in link: a button on the link page (mail scanners only GET it). */
	const useLoginLink = form(v.object({ token: v.string() }), async ({ token }) => {
		const found = await auth.redeemLoginLink(token);
		if (!found) invalid(m.linkUsedUp);
		await auth.startLogin(found.user);
		redirect(303, safeNext(found.next));
	});

	const logout = form(async () => {
		await auth.logout();
		redirect(303, auth.routes.login);
	});

	// --- confirm it's you -----------------------------------------------------------

	/** Sends a 6-digit code. */
	const sendConfirmCode = command(async () => {
		const { wait, channel } = await auth.sendConfirmCode(auth.requireUserOr401());
		if (!channel) error(429, m.tooManyCodes(wait));
		return { channel };
	});

	const confirmWithCode = command(v.string(), async (code) => {
		auth.requireUserOr401();
		if (!(await auth.checkConfirmCode(code))) error(400, m.wrongCode);
		await auth.markVerified();
	});

	/** "Confirm it's you" with one of your passkeys, step 1. */
	const startPasskeyConfirm = command(async () =>
		auth.passkeys.authenticationOptions(auth.requireUserOr401().id)
	);

	/** Step 2: the passkey has to be one of yours. */
	const finishPasskeyConfirm = command(
		webauthnResponse<AuthenticationResponseJSON>(),
		async (response) => {
			const me = auth.requireUserOr401();
			const result = await auth.passkeys.finishAuthentication(response, me.id);
			if (!result || result === 'unknown') error(400, m.passkeyNotVerified);
			await auth.markVerified();
		}
	);

	// --- passkeys -------------------------------------------------------------------

	const getPasskeys = query(async () => auth.passkeys.list(auth.requireUser().id));

	/**
	 * Step 1 of adding a passkey. Needs a recent sign-in or confirmation (403
	 * `confirm-required`), so someone at an unattended, signed-in browser can't add their own.
	 */
	const startPasskeyRegistration = command(async () => {
		const me = auth.requireUserOr401();
		auth.requireRecentlyVerified();
		return auth.passkeys.registrationOptions(me);
	});

	/** Step 2: stores the passkey the browser created. */
	const finishPasskeyRegistration = command(
		v.object({ name: passkeyName, response: webauthnResponse<RegistrationResponseJSON>() }),
		async ({ name, response }) => {
			const me = auth.requireUserOr401();
			if (!(await auth.passkeys.finishRegistration(me.id, response, name)))
				error(400, m.passkeyNotAdded);
			void getPasskeys().refresh();
		}
	);

	const renamePasskey = command(
		v.object({ id: v.string(), name: passkeyName }),
		async ({ id, name }) => {
			const me = auth.requireUserOr401();
			await auth.passkeys.rename(me.id, id, name);
			void getPasskeys().refresh();
		}
	);

	/**
	 * Removes a passkey (needs a recent confirmation, like adding). Returns what the browser needs
	 * to forget it too.
	 */
	const deletePasskey = command(v.string(), async (id) => {
		const me = auth.requireUserOr401();
		auth.requireRecentlyVerified();
		await auth.passkeys.remove(me.id, id);
		void getPasskeys().refresh();
		return auth.passkeys.signalInfo(me.id);
	});

	/** Step 1 of signing in with a passkey (works without a login). */
	const startPasskeyLogin = command(async () => auth.passkeys.authenticationOptions());

	/**
	 * Step 2: checks the passkey and starts a session. Returns where to go (commands can't
	 * redirect). 400 `unknown-passkey` tells the browser to forget a passkey this site no longer
	 * knows.
	 */
	const finishPasskeyLogin = command(
		v.object({
			response: webauthnResponse<AuthenticationResponseJSON>(),
			to: v.optional(v.string())
		}),
		async ({ response, to }) => {
			const result = await auth.passkeys.finishAuthentication(response);
			if (result === 'unknown') error(400, 'unknown-passkey' satisfies AuthErrorCode);
			if (!result) error(400, m.passkeyNotVerified);
			await auth.startLogin(result);
			return { location: safeNext(to) };
		}
	);

	return {
		getMe,
		requestLoginLink,
		useLoginLink,
		logout,
		sendConfirmCode,
		confirmWithCode,
		startPasskeyConfirm,
		finishPasskeyConfirm,
		getPasskeys,
		startPasskeyRegistration,
		finishPasskeyRegistration,
		renamePasskey,
		deletePasskey,
		startPasskeyLogin,
		finishPasskeyLogin
	};
}

export type AuthRemotes<U extends AuthUser = AuthUser> = ReturnType<typeof createRemotes<U>>;
