# @bztes/vibes-pwdless

> [!WARNING]
> **A personal project.** I built this for my own apps, largely with an AI assistant. It's public
> mainly because that's convenient for me, so it isn't really intended for use by others: I can't
> offer support, and things may change or break without notice. For a production app, an
> established auth library is probably the better choice.

Passwordless login for SvelteKit apps. People sign in with a **passkey** or a **sign-in link**,
sent by email, SMS or whatever your app uses. Before security changes (adding or removing a
passkey) they **confirm it's them** with a passkey or a sent code.

The lib only knows a user's `id`. What people type to sign in (the **sign-in id**: an email
address, a phone number, …) and where messages go is up to your app: the lib passes the sign-in
id to `users.find`, and the user (or, for a sign-up, the sign-in id) to `sender.send`.

You keep your own users table, your sender and your look. The package handles the rest:
sessions, the WebAuthn ceremonies, one-time links and codes, throttling, and the ready-made
remote functions. On the client it gives you small helper classes with no markup, so every app
keeps its own UI.

## Install

```sh
pnpm add @bztes/vibes-pwdless @simplewebauthn/server @simplewebauthn/browser
```

It needs SvelteKit with remote functions (`kit.experimental.remoteFunctions`).

## Setup

### 1. Tables

Three tables in your own drizzle schema. Only their TS property names matter: table names,
column names and types are yours, so existing tables work as they are.

| Table        | Properties                                                                         |
| ------------ | ---------------------------------------------------------------------------------- |
| `session`    | `id`, `userId`, `expiresAt`, `verifiedAt`                                          |
| `loginToken` | `id`, `userId`, `next`, `expiresAt`                                                |
| `credential` | `id`, `userId`, `key`, `data` (json), `createdAt`, `lastUsedAt`, optionally `type` |

Make `credential.key` unique, so no two logins can have the same passkey.

Timestamps must map to `Date` (sqlite `timestamp` or `timestamp_ms`, pg `timestamp`), `data` to
an object (sqlite `text({ mode: 'json' })`, pg `jsonb()`). With a `type` column only rows with
`type = 'passkey'` are used. A user column named differently (e.g. `account_id`) only needs the
property `userId: uuid('account_id')`.

### 2. `createAuth`

```ts
// src/lib/server/auth.ts
import { getRequestEvent } from '$app/server';
import { ORIGIN } from '$app/env/private';
import { createAuth, normalizeEmail } from '@bztes/vibes-pwdless/server';
import { drizzleStore } from '@bztes/vibes-pwdless/server/drizzle';
import { db } from './db';
import { credential, loginToken, session, user } from './db/schema';

export const auth = createAuth({
	appName: 'Postis',
	getRequestEvent,
	// the app's URL, needed in production. Never fall back to the request's origin there: it may
	// come from the Host header, and sign-in links would point wherever a stranger wants
	origin: () => ORIGIN,
	store: drizzleStore(db, { session, loginToken, credential }),
	users: {
		byId: (id) => db.query.user.findFirst({ where: eq(user.id, id) }),
		// the sign-in id, as `normalize` returns it: here an email address
		find: (email) => db.query.user.findFirst({ where: eq(user.email, email) }),
		// optional: cleans up what was typed, null if invalid. Default: trimmed, not empty
		normalize: normalizeEmail,
		// how the passkey is labelled on the device (and the user in log lines)
		passkeyName: (u) => ({ name: u.email, displayName: u.name || u.email }),
		// optional, open sign-up: the login is created when its first sign-in link is used
		create: async (email) => (await db.insert(user).values({ email }).returning())[0]
	},
	sender: {
		// where sign-in links go, for the page to say where to look: your own name ('email', 'sms',
		// …), or 'log' to print secrets to the server log (no mail server)
		channel: () => (mailServer() ? 'email' : 'log'),
		// `to` is the user, or a sign-in id (sign-up links, codes to a new sign-in id)
		send: (to, { subject, text, log }) =>
			mailSecret(typeof to === 'string' ? to : to.email, subject, text, log)
	}
});

export type SessionUser = typeof auth.$User;
```

Other options: `cookie: { name, ttlDays }` (`session`, 30), `verifiedMinutes` (10),
`routes: { login, link, home }` (`/login`, `/login/link`, `/`), `messages` (see below).

### 3. Hook and locals

```ts
// src/hooks.server.ts
import { auth } from '#lib/server/auth.js';

export const handle = auth.handle();
// first-run page: auth.handle({ setup: { path: '/setup', needed: async () => (await userCount()) === 0 } })
// pages for everyone, with those below them ('/' is only the start page): auth.handle({ public: ['/login/link', '/', '/blog'] })
// only fill locals, no redirects: auth.handle({ guard: false })
```

```ts
// src/app.d.ts
import type { AuthLocals } from '@bztes/vibes-pwdless/server';
import type { SessionUser } from '#lib/server/auth.js';

declare global {
	namespace App {
		interface Locals extends AuthLocals<SessionUser> {}
	}
}
```

The hook sends signed-out visitors to the sign-in page (and back afterwards, with `?to=`), and
signed-in ones away from it. It guards everything on a page's route: its data, form actions
and a `+server` next to it. Remote functions and other API routes check the login themselves with
`auth.requireUser()` or `auth.requireUserOr401()`. A remote function that creates the first user has
to check that setup is still needed, too.

### 4. Remote functions

Export them all, from one file:

```ts
// src/lib/remote/auth.remote.ts
import { command, form, query } from '$app/server';
import { createRemotes } from '@bztes/vibes-pwdless/server';
import { auth } from '#lib/server/auth.js';

export const {
	getMe,
	requestLoginLink,
	useLoginLink,
	logout,
	sendConfirmCode,
	confirmWithCode,
	startPasskeyConfirm,
	finishPasskeyConfirm,
	getPasskeys,
	startPasskeyRegistration,
	finishPasskeyRegistration,
	renamePasskey,
	deletePasskey,
	startPasskeyLogin,
	finishPasskeyLogin
} = createRemotes(auth, { command, form, query });
```

Who may sign up is up to the app. For open sign-up, give `users.create`: a sign-in id without a
login then gets a sign-in link too (sent to the sign-in id itself), and `create(signInId)` runs
when that link is used, so only sign-in ids someone can receive messages at become logins (return
null to refuse). The sign-in form is the
sign-up form. Without it, the app creates users itself, e.g. the first admin, then
`auth.startLogin(user)`.

### 5. Pages

The demo app in [src/routes](src/routes) has plain reference markup to copy and restyle:
[the sign-in page](src/routes/login/+page.svelte), [the link page](src/routes/login/link/+page.svelte)
and [the account page](src/routes/+page.svelte). In short:

```svelte
<!-- src/routes/login/+page.svelte -->
<script lang="ts">
	import { page } from '$app/state';
	import { LinkRequest, PasskeyLogin } from '@bztes/vibes-pwdless/client';
	import {
		finishPasskeyLogin,
		requestLoginLink,
		startPasskeyLogin
	} from '#lib/remote/auth.remote.js';

	const to = $derived(page.url.searchParams.get('to') ?? '');
	// autofill: passkeys offered in the sign-in field's suggestions
	const passkey = new PasskeyLogin(
		{ startPasskeyLogin, finishPasskeyLogin },
		{ to: () => to, autofill: true }
	);
	const link = new LinkRequest(requestLoginLink);
</script>

{#if link.sent}
	<p>Check your inbox.</p>
{:else}
	<form {...requestLoginLink}>
		<input {...requestLoginLink.fields.to.as('hidden', to)} />
		<input {...requestLoginLink.fields.username.as('email')} autocomplete="username webauthn" />
		<button>Email me a sign-in link</button>
	</form>
	{#if passkey.supported}
		<button onclick={passkey.login} disabled={passkey.pending}>Sign in with a passkey</button>
		{#if passkey.error}<p>{passkey.error}</p>{/if}
	{/if}
{/if}
```

The sign-in field is always `username`, the name password managers and autofill expect; its type
(`email`, `tel`, `text`) is up to you.

The link page shows a button that submits `useLoginLink` with the `token` from the URL, rather
than signing in right away, because mail scanners open links too.

### 6. Changing the sign-in id (optional)

The lib doesn't know where you keep it (or whether there are several, like email and phone), so
the form is your own. Treat it like adding a passkey: needs a recent sign-in or confirmation, so a
stolen session can't redirect the sign-in links, then signs out everywhere else and tells the old
address.

**Always prove the new address first**, with a code sent there. Otherwise someone could put another
person's address on their own login, and that person would later sign in to it. Make the column
unique as well. The demo's
[`changeEmail` and `confirmNewEmail`](src/demo/auth.remote.ts) do it like this:

```ts
const me = auth.requireUser();
if (!auth.isRecentlyVerified()) return { confirm: true }; // show ConfirmIdentity, then retry
const { wait, channel } = await auth.sendSignInIdCode(newEmail);
if (!channel) invalid(auth.messages.tooManyCodes(wait));

// step 2, a second form with the code
const me = auth.requireUser();
const email = await auth.checkSignInIdCode(code); // the address the code went to, or null
if (!email) invalid(auth.messages.wrongCode);
if (await emailTaken(email)) invalid('Another login has this email');
await setEmail(me.id, email);
await auth.signOutEverywhere(me.id, auth.currentSessionId() ?? undefined);
await tellOldAddress(me.email, email);
```

## Texts

Every text can be replaced, e.g. to translate it. On the server through
`createAuth({ messages })`, on the client through `{ messages }` on each helper. Each one is a
string or a function, so `` t`…` `` from vibes-t0n works too:

```ts
createAuth({
	// …
	messages: {
		loginLinkMessage: ({ appName, link }) => ({
			subject: t`Your sign-in link`,
			text: t`Open this link to sign in to ${appName}: ${link}`
		}),
		tooManyLinks: (minutes) => t`Too many sign-in links. Try again in ${minutes} min.`
	}
});
```

## Good to know

- Session cookies, link tokens and codes are random. Only their SHA-256 is stored.
- A sign-in link works once and expires after 15 minutes. A code expires after 10 minutes and
  allows 5 tries.
- Asking for a link answers the same, and after the same half second, whether the sign-in id has a
  login or not, so nobody can probe for accounts.
- With open sign-up, nothing is created for a sign-in id until its link is used, so a typed-in
  sign-in id never becomes a login by itself.
- 5 links or codes in a row block that sign-in id or user for 15 minutes. Every wrong guess waits
  half a second.
- Passkeys require user verification (fingerprint, face or PIN) and are discoverable, so signing
  in needs no username.
- Adding or removing a passkey needs a sign-in or confirmation within the
  last 10 minutes. When it's older, the call fails with `confirm-required`, and
  `PasskeyManager.confirm` becomes `'ask'`.
- After a passkey is removed, the browser is told to forget it too (WebAuthn signals, where
  supported).
- Challenges, codes, sign-up links and throttles are kept in memory: one server process per app.
  A restart drops pending sign-up links (ask for a new one).
- Call `auth.cleanup()` now and then (e.g. hourly) to delete expired sessions and links.

## Reference

| Import from                           | What                                                                                                                |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `@bztes/vibes-pwdless/server`         | `createAuth`, `createRemotes`, `memoryStore`, `defaultMessages`, `normalizeEmail`, `safeNext`, `withNext`, types    |
| `@bztes/vibes-pwdless/server/drizzle` | `drizzleStore(db, tables)`                                                                                          |
| `@bztes/vibes-pwdless/client`         | `PasskeyLogin`, `PasskeyManager`, `ConfirmIdentity`, `LinkRequest`, `authError`, `guessDeviceName`, `forgetPasskey` |

`auth` (from `createAuth`):

| Group    | Functions                                                                                                                                                              |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hook     | `handle(options)`, `authenticate(event)`, `cleanup()`                                                                                                                  |
| Sessions | `startLogin`, `logout`, `currentUser`, `currentSessionId`, `endSessions`, `signOutEverywhere`                                                                          |
| Guards   | `requireUser`, `requireUserOr401`, `isRecentlyVerified`, `requireRecentlyVerified`, `markVerified`                                                                     |
| Links    | `sendLoginLink(signInId, next)`, `redeemLoginLink(token)`, `revokeLoginLinks(userId)`                                                                                  |
| Codes    | `sendConfirmCode(user)`, `checkConfirmCode(code)`, `sendSignInIdCode(signInId)`, `checkSignInIdCode(code)` → the proven sign-in id or null                             |
| Sign-in  | `normalizeSignInId(input)` → the cleaned sign-in id or null (`users.normalize`)                                                                                        |
| Passkeys | `passkeys.list`, `rename`, `remove`, `removeAll`, `counts`, `registrationOptions`, `finishRegistration`, `authenticationOptions`, `finishAuthentication`, `signalInfo` |

Client helpers (create them while a component initialises):

| Class             | State                                      | Actions                                                                                  |
| ----------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `PasskeyLogin`    | `supported`, `pending`, `error`            | `login()`; option `autofill: true`, or `autofill()` later (returns a cleanup)            |
| `PasskeyManager`  | `supported`, `pending`, `error`, `confirm` | `add(name)`, `rename(id, name)`, `remove(id)`, `confirmed()`, `reset()`, `defaultName()` |
| `ConfirmIdentity` | `pending`, `error`, `sentOn`, `code`       | `withPasskey()`, `sendCode()`, `submitCode()`                                            |
| `LinkRequest`     | `sent`                                     | `reset()`                                                                                |

## Development

```sh
pnpm install
pnpm dev        # the demo app; sign-in links and codes show up at /outbox
pnpm test       # unit tests, and the stores against sqlite and postgres (pglite)
pnpm test:e2e   # the demo in Chromium with a virtual passkey authenticator
```

To try a local checkout in an app, use `"@bztes/vibes-pwdless": "link:../path/to/vibes-pwdless"`
(don't commit that).
