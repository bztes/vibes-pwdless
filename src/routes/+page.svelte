<!--
	Reference markup for PasskeyManager and ConfirmIdentity (the account page): copy it into an
	app and restyle with its ui kit.
-->
<script lang="ts">
	import { ConfirmIdentity, PasskeyManager } from '#lib/client/index.js';
	import {
		changeEmail,
		confirmNewEmail,
		confirmWithCode,
		deletePasskey,
		finishPasskeyConfirm,
		finishPasskeyRegistration,
		getMe,
		getPasskeys,
		logout,
		renamePasskey,
		sendConfirmCode,
		startPasskeyConfirm,
		startPasskeyRegistration
	} from '../demo/auth.remote.js';

	const me = $derived(await getMe());
	const passkeys = $derived(await getPasskeys());

	const manager = new PasskeyManager({
		startPasskeyRegistration,
		finishPasskeyRegistration,
		renamePasskey,
		deletePasskey
	});
	const confirm = new ConfirmIdentity(
		{ startPasskeyConfirm, finishPasskeyConfirm, sendConfirmCode, confirmWithCode },
		{
			onconfirmed: () => {
				manager.confirmed();
				emailConfirm = false;
			}
		}
	);

	let newName = $state(manager.defaultName());
	let renaming = $state<string | null>(null);
	let renameTo = $state('');
	/** the email form asked to confirm it's you first */
	let emailConfirm = $state(false);

	const date = (d: Date) => d.toLocaleDateString(undefined, { dateStyle: 'medium' });
</script>

<svelte:head><title>Account · Pwdless demo</title></svelte:head>

<h1>Hello {me?.name || me?.email}</h1>
<form {...logout}><button type="submit">Sign out</button></form>

<section>
	<h2>Passkeys</h2>
	{#if !manager.supported}<p>This browser does not support passkeys.</p>{/if}
	<ul>
		{#each passkeys as passkey (passkey.id)}
			<li>
				{#if renaming === passkey.id}
					<input bind:value={renameTo} maxlength={60} />
					<button
						onclick={async () => {
							if (await manager.rename(passkey.id, renameTo)) renaming = null;
						}}
					>
						Save
					</button>
				{:else}
					<strong>{passkey.name}</strong>
					{#if passkey.backedUp}(synced){/if}
					<small>
						added {date(passkey.createdAt)},
						{passkey.lastUsedAt ? `last used ${date(passkey.lastUsedAt)}` : 'not used yet'}
					</small>
					<button
						onclick={() => {
							renaming = passkey.id;
							renameTo = passkey.name;
						}}
					>
						Rename
					</button>
					<button onclick={() => manager.remove(passkey.id)} disabled={manager.pending}>
						Remove
					</button>
				{/if}
			</li>
		{:else}
			<li>No passkeys yet.</li>
		{/each}
	</ul>

	{#if manager.supported}
		<label>Name of the new passkey <input bind:value={newName} maxlength={60} /></label>
		<button onclick={() => manager.add(newName)} disabled={manager.pending}>Add passkey</button>
	{/if}
	{#if manager.confirm === 'done'}<p>Confirmed. Now try again.</p>{/if}
	{#if manager.error}<p class="error">{manager.error}</p>{/if}
</section>

{#if manager.confirm === 'ask' || emailConfirm}
	<section>
		<h2>Confirm it's you</h2>
		<p>For your safety, confirm it's you first. You won't be asked again for 10 minutes.</p>
		{#if confirm.sentOn}
			<form onsubmit={confirm.submitCode}>
				<label>
					Code ({confirm.sentOn === 'log' ? 'see the server log' : 'we emailed it'})
					<input
						bind:value={confirm.code}
						autocomplete="one-time-code"
						inputmode="numeric"
						maxlength={7}
						required
					/>
				</label>
				<button type="submit" disabled={confirm.pending === 'code'}>Confirm</button>
				<button type="button" onclick={confirm.sendCode} disabled={confirm.pending === 'send'}>
					Send a new code
				</button>
			</form>
		{:else}
			{#if passkeys.length}
				<button onclick={confirm.withPasskey} disabled={confirm.pending === 'passkey'}>
					Use a passkey
				</button>
			{/if}
			<button onclick={confirm.sendCode} disabled={confirm.pending === 'send'}>
				Email me a code
			</button>
		{/if}
		{#if confirm.error}<p class="error">{confirm.error}</p>{/if}
	</section>
{/if}

{#if me}
	{const f = $derived(changeEmail.fields)}
	<form
		{...changeEmail.enhance(async (form) => {
			await form.submit();
			emailConfirm = !!form.result?.confirm;
		})}
	>
		<h2>Email</h2>
		<label>
			Sign-in links go to
			<input {...f.email.as('email', me.email)} required />
		</label>
		{#each f.email.issues() ?? [] as issue (issue.message)}
			<p class="error">{issue.message}</p>
		{/each}
		{#if emailConfirm}<p>Confirm it's you above, then save again.</p>{/if}
		<button type="submit" disabled={!!changeEmail.pending}>Save</button>
	</form>
	{#if changeEmail.result?.sentTo && changeEmail.result.sentTo !== me.email}
		<form {...confirmNewEmail}>
			<label>
				Code sent to the new address
				<input
					{...confirmNewEmail.fields.code.as('text')}
					autocomplete="one-time-code"
					inputmode="numeric"
					maxlength={7}
					required
				/>
			</label>
			{#each confirmNewEmail.fields.allIssues() ?? [] as issue (issue.message)}
				<p class="error">{issue.message}</p>
			{/each}
			<button type="submit" disabled={!!confirmNewEmail.pending}>Confirm new email</button>
		</form>
	{:else if confirmNewEmail.result?.changed}
		<p>Saved. You were signed out everywhere else.</p>
	{/if}
{/if}
