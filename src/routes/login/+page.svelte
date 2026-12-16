<!-- Reference markup for PasskeyLogin and LinkRequest: copy it into an app and restyle. -->
<script lang="ts">
	import { page } from '$app/state';
	import { LinkRequest, PasskeyLogin } from '#lib/client/index.js';
	import {
		finishPasskeyLogin,
		requestLoginLink,
		startPasskeyLogin
	} from '../../demo/auth.remote.js';

	const to = $derived(page.url.searchParams.get('to') ?? '');
	const f = requestLoginLink.fields;

	// autofill: passkey suggestions in the sign-in field (autocomplete="username webauthn")
	const passkey = new PasskeyLogin(
		{ startPasskeyLogin, finishPasskeyLogin },
		{ to: () => to, autofill: true }
	);
	const link = new LinkRequest(requestLoginLink);
</script>

<svelte:head><title>Sign in · Pwdless demo</title></svelte:head>

<h1>Sign in</h1>

{#if link.sent}
	<section>
		<p>
			{link.sent === 'log'
				? 'No mail server: the sign-in link is in the server log.'
				: 'Check your inbox for a sign-in link.'}
		</p>
		<button onclick={link.reset}>Use another address</button>
	</section>
{:else}
	<!-- one form for both: an address without a login gets one when its link is used -->
	<form {...requestLoginLink}>
		{#each f.allIssues() ?? [] as issue (issue.message)}
			<p class="error">{issue.message}</p>
		{/each}
		<input {...f.to.as('hidden', to)} />
		<label>
			Email
			<input {...f.username.as('email')} autocomplete="username webauthn" required />
		</label>
		<button type="submit" disabled={!!requestLoginLink.pending}>Email me a sign-in link</button>
	</form>

	{#if passkey.supported}
		<section>
			{#if passkey.error}<p class="error">{passkey.error}</p>{/if}
			<button onclick={passkey.login} disabled={passkey.pending}>Sign in with a passkey</button>
		</section>
	{/if}
{/if}
