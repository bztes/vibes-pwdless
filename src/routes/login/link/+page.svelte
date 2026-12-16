<!-- A button instead of signing in right away: mail scanners open links too. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { useLoginLink } from '../../../demo/auth.remote.js';

	const token = $derived(page.url.searchParams.get('token') ?? '');
</script>

<svelte:head><title>Sign in · Pwdless demo</title></svelte:head>

<h1>Sign in</h1>
<form {...useLoginLink}>
	{#each useLoginLink.fields.allIssues() ?? [] as issue (issue.message)}
		<p class="error">{issue.message}</p>
	{/each}
	<input {...useLoginLink.fields.token.as('hidden', token)} />
	<button type="submit" disabled={!!useLoginLink.pending}>Sign in</button>
</form>
<p><a href={resolve('/login')}>Ask for a new link</a></p>
