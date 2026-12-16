import type { AuthErrorCode } from '../types.js';

export type { AuthErrorCode };

/** Texts the client helpers show. Override any of them per class (`{ messages }`), e.g. to translate. */
export type ClientMessages = {
	unknownPasskey: string;
	confirmRequired: string;
	alreadyRegistered: string;
	noUserVerification: string;
	failed: string;
};

export const defaultClientMessages: ClientMessages = {
	unknownPasskey: 'This passkey was removed from your login. Use a sign-in link.',
	confirmRequired: "Confirm it's you first.",
	alreadyRegistered: 'This device already has a passkey for your login.',
	noUserVerification: 'This device cannot check a fingerprint, face or PIN.',
	failed: 'That did not work'
};

/** A failure to show (`message`) and, for some, to act on (`code`). */
export type AuthError = { code: AuthErrorCode | null; message: string };

type ErrorLike = {
	name?: string;
	code?: string;
	message?: string;
	status?: number;
	body?: { message?: string };
};

const codeMessage: Record<AuthErrorCode, keyof ClientMessages> = {
	'unknown-passkey': 'unknownPasskey',
	'confirm-required': 'confirmRequired'
};

const isCode = (s: string): s is AuthErrorCode => s in codeMessage;

/** What went wrong in a passkey ceremony or remote call, or null when the user just cancelled. */
export function authError(
	e: unknown,
	messages: ClientMessages = defaultClientMessages
): AuthError | null {
	const err = (e ?? {}) as ErrorLike;
	const fail = (message: string): AuthError => ({ code: null, message });
	const server = err.body?.message;
	if (server)
		return isCode(server) ? { code: server, message: messages[codeMessage[server]] } : fail(server);
	if (err.name === 'AbortError' || err.code === 'ERROR_CEREMONY_ABORTED') return null;
	// cancelled, timed out, or no passkey picked: the browser can't tell us which
	if (err.name === 'NotAllowedError') return null;
	if (err.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED')
		return fail(messages.alreadyRegistered);
	if (err.code === 'ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT')
		return fail(messages.noUserVerification);
	return fail(err.message || messages.failed);
}
