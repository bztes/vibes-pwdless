import { onMount } from 'svelte';
import { browserSupportsWebAuthn, sendSignal, startRegistration } from '@simplewebauthn/browser';
import { guessDeviceName } from './device.js';
import { authError, defaultClientMessages, type ClientMessages } from './errors.js';
import type { PasskeyManagerRemotes } from './types.js';

/**
 * Adding, renaming and removing the signed-in user's passkeys. The list itself comes from the
 * `getPasskeys` query (`await getPasskeys()` in the markup); the remote functions refresh it.
 *
 * Adding and removing need a recent sign-in. When the server asks for it, `confirm` becomes
 * `'ask'`: show a "confirm it's you" step (`ConfirmIdentity`) and call `confirmed()` from its
 * `onconfirmed`. The user then clicks the button again: browsers only open the passkey dialog
 * right after a click, so the retry can't happen on its own.
 *
 * Create it while a component initialises.
 */
export class PasskeyManager {
	/** The browser can do passkeys at all (false during SSR). */
	supported = $state(false);
	/** An action is running. */
	pending = $state(false);
	/** What went wrong last, or ''. */
	error = $state('');
	/** `ask`: confirm it's you first; `done`: confirmed, try again. */
	confirm = $state<'ask' | 'done' | null>(null);

	#remotes: PasskeyManagerRemotes;
	#messages: ClientMessages;

	constructor(
		remotes: PasskeyManagerRemotes,
		options: { messages?: Partial<ClientMessages> } = {}
	) {
		this.#remotes = remotes;
		this.#messages = { ...defaultClientMessages, ...options.messages };
		onMount(() => {
			this.supported = browserSupportsWebAuthn();
		});
	}

	/** A starting point for a new passkey's name, e.g. "Firefox on Linux". */
	defaultName = () => guessDeviceName();

	/** Forget the last error and confirmation state, e.g. when a dialog opens. */
	reset = () => {
		this.error = '';
		this.confirm = null;
	};

	/** Call from the confirm step's `onconfirmed`. */
	confirmed = () => {
		this.confirm = 'done';
		this.error = '';
	};

	/** Creates a passkey on this device and stores it. True when it worked. */
	add = (name: string) =>
		this.#run(async () => {
			const optionsJSON = await this.#remotes.startPasskeyRegistration();
			const response = await startRegistration({ optionsJSON });
			await this.#remotes.finishPasskeyRegistration({ name, response });
		});

	rename = (id: string, name: string) => this.#run(() => this.#remotes.renamePasskey({ id, name }));

	/** Removes a passkey here and asks the password manager to drop it too (where supported). */
	remove = (id: string) =>
		this.#run(async () => {
			const info = await this.#remotes.deletePasskey(id);
			await sendSignal({
				signalName: 'allAcceptedCredentials',
				rpID: info.rpID,
				userID: info.userID,
				allAcceptedCredentialIDs: info.allAcceptedCredentialIds
			}).catch(() => {});
		});

	async #run(action: () => Promise<void>) {
		this.pending = true;
		this.error = '';
		try {
			await action();
			this.confirm = null;
			return true;
		} catch (e) {
			const err = authError(e, this.#messages);
			if (err?.code === 'confirm-required') this.confirm = 'ask';
			else if (err) this.error = err.message;
			return false;
		} finally {
			this.pending = false;
		}
	}
}
