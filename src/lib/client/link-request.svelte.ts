import type { Channel } from './types.js';

type LinkForm = { readonly result?: { channel?: Channel | null } | undefined };

/**
 * The "check your inbox" state after asking for a sign-in link. Reads the result of a form
 * remote function that returns `{ channel }` (`requestLoginLink`), so it works with and without
 * JavaScript:
 *
 * ```svelte
 * const link = new LinkRequest(requestLoginLink);
 * {#if link.sent}Check your inbox <button onclick={link.reset}>Use another address</button>
 * {:else}<form {...requestLoginLink}>…</form>{/if}
 * ```
 */
export class LinkRequest {
	#form: LinkForm;
	/** the result the user went back from */
	#hidden = $state.raw<unknown>(null);

	constructor(form: LinkForm) {
		this.#form = form;
	}

	/** Where the last link went, or null (nothing sent, or `reset`). */
	get sent(): Channel | null {
		const result = this.#form.result;
		return result?.channel && result !== this.#hidden ? result.channel : null;
	}

	/** Back to the form, e.g. "use another address". The next submission shows again. */
	reset = () => {
		this.#hidden = this.#form.result;
	};
}
