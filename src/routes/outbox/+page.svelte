<script lang="ts">
	import { getOutbox } from '../../demo/auth.remote.js';

	const mails = $derived(await getOutbox());
	const linkify = (text: string) => text.split(/(https?:\/\/\S+)/);
</script>

<svelte:head><title>Outbox · Pwdless demo</title></svelte:head>

<h1>Outbox</h1>
<button onclick={() => getOutbox().refresh()}>Refresh</button>
{#each mails as mail (mail.sentAt.getTime() + mail.subject)}
	<section class="mail">
		<strong>{mail.subject}</strong>
		<small>to {mail.to}, {mail.sentAt.toLocaleTimeString()}</small>
		<p>
			{#each linkify(mail.text) as part, i (i)}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- full URLs from the mails -->
				{#if part.startsWith('http')}<a href={part}>{part}</a>{:else}{part}{/if}
			{/each}
		</p>
	</section>
{:else}
	<p>Nothing sent yet.</p>
{/each}

<style>
	.mail p {
		white-space: pre-wrap;
		word-break: break-all;
	}
</style>
