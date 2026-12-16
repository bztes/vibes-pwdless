import { startAuthentication } from '@simplewebauthn/browser';
import { authError, defaultClientMessages, type ClientMessages } from './errors.js';
import type { Channel, ConfirmIdentityRemotes } from './types.js';

/**
 * "Confirm it's you" before a security change: with one of the user's passkeys, or a 6-digit
 * code sent to them. Afterwards the session counts as confirmed for a while (default 10 min).
 */
export class ConfirmIdentity {
	/** Which step is running. */
	pending = $state<'passkey' | 'send' | 'code' | null>(null);
	/** What went wrong last, or ''. */
	error = $state('');
	/** Where the last code went (`'log'`: the server log), null before one was sent. */
	sentOn = $state<Channel | null>(null);
	/** The code input; `bind:value={confirm.code}`. */
	code = $state('');

	#remotes: ConfirmIdentityRemotes;
	#onconfirmed: () => void;
	#messages: ClientMessages;

	constructor(
		remotes: ConfirmIdentityRemotes,
		options: { onconfirmed: () => void; messages?: Partial<ClientMessages> }
	) {
		this.#remotes = remotes;
		this.#onconfirmed = options.onconfirmed;
		this.#messages = { ...defaultClientMessages, ...options.messages };
	}

	withPasskey = () =>
		this.#run('passkey', async () => {
			const optionsJSON = await this.#remotes.startPasskeyConfirm();
			const response = await startAuthentication({ optionsJSON });
			await this.#remotes.finishPasskeyConfirm(response);
			this.#onconfirmed();
		});

	/** Mails a (new) code. */
	sendCode = () =>
		this.#run('send', async () => {
			this.sentOn = (await this.#remotes.sendConfirmCode()).channel;
			this.code = '';
		});

	/** Checks `code`. Use as a form's submit handler or call directly. */
	submitCode = (e?: Event) => {
		e?.preventDefault();
		return this.#run('code', async () => {
			await this.#remotes.confirmWithCode(this.code);
			this.#onconfirmed();
		});
	};

	async #run(kind: NonNullable<ConfirmIdentity['pending']>, action: () => Promise<void>) {
		this.pending = kind;
		this.error = '';
		try {
			await action();
		} catch (e) {
			this.error = authError(e, this.#messages)?.message ?? '';
		} finally {
			this.pending = null;
		}
	}
}
