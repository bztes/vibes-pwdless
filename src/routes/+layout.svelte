<script lang="ts">
	import { resolve } from '$app/paths';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<main>
	{@render children()}
	<p class="foot"><a href={resolve('/outbox')} target="_blank">Outbox</a> (the demo's "emails")</p>
</main>

<style>
	:global(body) {
		font-family: system-ui, sans-serif;
		margin: 0;
		background: #f6f6f4;
		color: #222;
	}
	main {
		max-width: 32rem;
		margin: 3rem auto;
		padding: 0 1rem;
	}
	:global(form),
	:global(section) {
		display: grid;
		gap: 0.75rem;
		margin: 1rem 0;
		padding: 1rem;
		background: white;
		border: 1px solid #ddd;
		border-radius: 0.5rem;
	}
	:global(.error) {
		color: #b00020;
	}
	.foot {
		margin-top: 3rem;
		font-size: 0.875rem;
		color: #666;
	}
</style>
