/** Types the server and client sides share. */

/**
 * Where a secret went, for the page to say where to look: the app's own name for it (e.g.
 * `'email'`, `'sms'`), or `'log'`: into the server log (no way to send, or sending failed).
 */
// `string & {}` keeps the editor suggesting 'log'
export type Channel = 'log' | (string & {});

/** What the server answers with instead of a text, for the client helpers to act on. */
export type AuthErrorCode = 'unknown-passkey' | 'confirm-required';

/** Where a sign-in link or code went, or (`channel: null`) minutes to wait before the next. */
export type SendResult = { wait: 0; channel: Channel } | { wait: number; channel: null };

/** A WebAuthn credential; the public key is base64url. */
export type PasskeyData = {
	publicKey: string;
	/** signature counter, 0 for most synced passkeys */
	counter: number;
	transports?: string[];
	/** synced to other devices (password manager, iCloud Keychain, …) */
	backedUp: boolean;
	name: string;
};

/** A passkey as the account page lists it. */
export type PasskeyInfo = {
	id: string;
	name: string;
	backedUp: boolean;
	createdAt: Date;
	lastUsedAt: Date | null;
};

/** What the browser needs to tidy up its passkey list (WebAuthn signals). */
export type SignalInfo = { rpID: string; userID: string; allAcceptedCredentialIds: string[] };
