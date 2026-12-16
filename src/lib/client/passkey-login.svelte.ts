import { onMount, untrack } from 'svelte';
import {
	WebAuthnAbortService,
	browserSupportsWebAuthn,
	browserSupportsWebAuthnAutofill,
	sendSignal,
	startAuthentication
} from '@simplewebauthn/browser';
import { authError, defaultClientMessages, type ClientMessages } from './errors.js';
import type { PasskeyLoginRemotes } from './types.js';

export type PasskeyLoginOptions = {
	/** Where to go afterwards (`?to=` of the sign-in page); checked on the server. */
	to?: () => string | null | undefined;
	/** Default: `window.location.assign(location)`, a full load with the new session. */
	onsuccess?: (location: string) => void;
	/**
	 * Offer passkeys in the sign-in field's suggestions from the start (conditional mediation),
	 * where the browser supports it. The field needs `autocomplete="username webauthn"`.
	 */
	autofill?: boolean;
	messages?: Partial<ClientMessages>;
};

/**
 * Signing in with a passkey: by button (`login()`) or from the sign-in field's suggestions
 * (`autofill: true`). Create it while a component initialises.
 *
 * ```svelte
 * const passkey = new PasskeyLogin(
 * 	{ startPasskeyLogin, finishPasskeyLogin },
 * 	{ to: () => page.url.searchParams.get('to'), autofill: true }
 * );
 * ```
 */
export class PasskeyLogin {
	/** The browser can do passkeys at all (false during SSR). */
	supported = $state(false);
	/** A sign-in is running (not set while autofill only waits for a pick). */
	pending = $state(false);
	/** What went wrong last, or ''. */
	error = $state('');

	#remotes: PasskeyLoginRemotes;
	#options: PasskeyLoginOptions;
	#messages: ClientMessages;
	#autofilling = false;

	constructor(remotes: PasskeyLoginRemotes, options: PasskeyLoginOptions = {}) {
		this.#remotes = remotes;
		this.#options = options;
		this.#messages = { ...defaultClientMessages, ...options.messages };
		onMount(() => {
			this.supported = browserSupportsWebAuthn();
			if (options.autofill) return this.autofill();
		});
	}

	/** Opens the browser's passkey dialog. */
	login = () => this.#run(false);

	/**
	 * Waits quietly for a passkey to be picked in the sign-in field's suggestions, as with
	 * `autofill: true`, for when the field shows up later. Returns a cleanup that stops waiting:
	 * use it as the return value of `onMount` or `$effect`.
	 */
	autofill = () => {
		let stopped = false;
		untrack(() => {
			void browserSupportsWebAuthnAutofill().then((ok) => {
				if (ok && !stopped) void this.#run(true);
			});
		});
		return () => {
			stopped = true;
			if (this.#autofilling) WebAuthnAbortService.cancelCeremony();
		};
	};

	async #run(autofill: boolean) {
		this.error = '';
		if (!autofill) this.pending = true;
		this.#autofilling = autofill;
		let credentialID: string | undefined;
		try {
			const optionsJSON = await this.#remotes.startPasskeyLogin();
			const response = await startAuthentication({ optionsJSON, useBrowserAutofill: autofill });
			this.#autofilling = false;
			credentialID = response.id;
			this.pending = true;
			const { location } = await this.#remotes.finishPasskeyLogin({
				response,
				to: this.#options.to?.() || undefined
			});
			if (this.#options.onsuccess) {
				this.#options.onsuccess(location);
				this.pending = false;
			} else window.location.assign(location);
		} catch (e) {
			this.#autofilling = false;
			// an autofill request is cancelled whenever the button starts another one, and some
			// browsers refuse it outright: nothing to tell until a passkey was picked
			if (autofill && !credentialID) return;
			const err = authError(e, this.#messages);
			// removed here, but still saved on the device: let the device forget it
			if (err?.code === 'unknown-passkey' && credentialID) forgetPasskey(credentialID);
			if (err) this.error = err.message;
			this.pending = false;
		}
	}
}

/** Tells the password manager that this site no longer knows a passkey (where supported). */
export function forgetPasskey(credentialID: string, rpID = window.location.hostname) {
	void sendSignal({ signalName: 'unknownCredential', rpID, credentialID }).catch(() => {});
}
