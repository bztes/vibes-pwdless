import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashToken, normalizeEmail, safeNext, withNext } from '../lib/server/index.js';
import { Throttle } from '../lib/server/core/throttle.js';
import {
	codeOf,
	createBrowser,
	errorOf,
	newPasskey,
	redirectOf,
	setup,
	signedIn,
	tokenOf,
	wrongCode
} from './helpers.js';

const env = vi.hoisted(() => ({ dev: true, building: false }));
vi.mock('$app/env', () => env);
vi.mock('$app/manifest', () => ({
	routes: [
		...['/', '/x', '/inbox', '/login', '/login/link', '/setup'].map((id) => ({
			id,
			page: true,
			endpoint: false
		})),
		{ id: '/both', page: true, endpoint: true },
		{ id: '/api/x', page: false, endpoint: true }
	]
}));

describe('safeNext', () => {
	it('keeps paths of this app only', () => {
		expect(safeNext('/settings?tab=1')).toBe('/settings?tab=1');
		for (const bad of ['//evil.test', '/\\evil.test', 'https://evil.test', '', null, undefined])
			expect(safeNext(bad)).toBe('/');
	});
	it('rejects control characters and backslashes, which browsers drop or read as a slash', () => {
		for (const bad of [
			'/\t/evil.test',
			'/\n/evil.test',
			'/\r/evil.test',
			'/\t\\evil.test',
			'/a\\b'
		])
			expect(safeNext(bad)).toBe('/');
	});
	it('withNext leaves out the start page', () => {
		expect(withNext('/login', '/')).toBe('/login');
		expect(withNext('/login', '/a?b=1')).toBe('/login?to=%2Fa%3Fb%3D1');
	});
});

describe('Throttle', () => {
	it('blocks a key after 5 hits for the block time', () => {
		const t = new Throttle(5, 15 * 60_000);
		for (let i = 0; i < 5; i++) expect(t.attempt('a')).toBe(0);
		expect(t.attempt('a')).toBe(15);
		expect(t.attempt('b')).toBe(0);
	});
});

describe('sessions', () => {
	afterEach(() => vi.useRealTimers());

	it('signs in, keeps the cookie httpOnly and stores only its hash', async () => {
		const { auth, ann, browser } = await signedIn();

		const cookie = browser.jar.get('session')!;
		expect(cookie.options).toMatchObject({
			httpOnly: true,
			sameSite: 'lax',
			path: '/',
			secure: false
		});
		const event = browser.request();
		expect(await auth.authenticate(event)).toEqual(ann);
		expect(event.locals).toMatchObject({ user: ann, session: { id: hashToken(cookie.value) } });
	});

	it('sets secure cookies for https origins', async () => {
		const { browser } = await signedIn({ origin: 'https://app.test' }, 'https://app.test');
		expect(browser.jar.get('session')!.options.secure).toBe(true);
	});

	it('extends sessions past half their life, and ends expired ones', async () => {
		vi.useFakeTimers();
		const { auth, ann, browser } = await signedIn();
		const first = browser.jar.get('session')!.options.expires as Date;

		vi.advanceTimersByTime(20 * 864e5);
		expect(await auth.authenticate(browser.request())).toEqual(ann);
		const renewed = browser.jar.get('session')!.options.expires as Date;
		expect(renewed.getTime()).toBeGreaterThan(first.getTime());

		vi.advanceTimersByTime(31 * 864e5);
		expect(await auth.authenticate(browser.request())).toBeNull();
	});

	it('drops sessions of deleted users', async () => {
		const { auth, users, ann, browser } = await signedIn();
		users.delete(ann.id);
		expect(await auth.authenticate(browser.request())).toBeNull();
	});

	it('logs out this browser only, endSessions the others', async () => {
		const { auth, addUser, within } = setup();
		const ann = addUser('ann@example.com');
		const [a, b, c] = [createBrowser(), createBrowser(), createBrowser()];
		for (const x of [a, b, c]) await within(x.request(), () => auth.startLogin(ann));

		await within(a.request(), () => auth.logout());
		expect(a.jar.has('session')).toBe(false);
		expect(await auth.authenticate(b.request())).toEqual(ann);

		await within(b.request(), () => auth.endSessions(ann.id, auth.currentSessionId()!));
		expect(await auth.authenticate(b.request())).toEqual(ann);
		expect(await auth.authenticate(c.request())).toBeNull();
	});

	it('counts as recently verified for 10 minutes after sign-in or markVerified', async () => {
		vi.useFakeTimers();
		const { auth, within, browser } = await signedIn();
		expect(await within(browser.request(), () => auth.isRecentlyVerified())).toBe(true);

		vi.advanceTimersByTime(11 * 60_000);
		expect(await within(browser.request(), () => auth.isRecentlyVerified())).toBe(false);
		expect(
			await errorOf(() => within(browser.request(), () => auth.requireRecentlyVerified()))
		).toEqual({ status: 403, message: 'confirm-required' });

		await within(browser.request(), () => auth.markVerified());
		expect(await within(browser.request(), () => auth.isRecentlyVerified())).toBe(true);
	});

	it('requireUser redirects to the sign-in page inside a query, which has no url', async () => {
		const { auth, within } = setup();
		const event = createBrowser().request('/inbox');
		Object.defineProperty(event, 'url', {
			get() {
				throw new Error('Cannot access `event.url` in a query');
			}
		});
		expect(await redirectOf(() => within(event, () => auth.requireUser()))).toBe('/login');
	});

	it('requireUser redirects back here, requireUserOr401 answers 401', async () => {
		const { auth, within } = setup();
		const browser = createBrowser();
		expect(
			await redirectOf(() => within(browser.request('/inbox?x=1'), () => auth.requireUser()))
		).toBe('/login?to=%2Finbox%3Fx%3D1');
		expect(await errorOf(() => within(browser.request(), () => auth.requireUserOr401()))).toEqual({
			status: 401,
			message: 'Not logged in'
		});
	});
});

describe('sign-in links', () => {
	it('work once and go to the requested page', async () => {
		const { auth, addUser, within, nextMail } = setup();
		const ann = addUser('ann@example.com');
		const browser = createBrowser();
		await within(browser.request(), async () => {
			expect(await auth.sendLoginLink('ann@example.com', '/settings')).toEqual({
				wait: 0,
				channel: 'email'
			});
		});
		const mail = await nextMail();
		expect(mail.to).toBe('ann@example.com');
		expect(mail.text).toContain('http://app.test/login/link?token=');
		const token = tokenOf(mail.text);

		await within(browser.request(), async () => {
			expect(await auth.redeemLoginLink(token)).toEqual({ user: ann, next: '/settings' });
			expect(await auth.redeemLoginLink(token)).toBeNull();
			expect(await auth.redeemLoginLink('made-up')).toBeNull();
		});
	});

	it('answer the same for unknown addresses, without sending anything', async () => {
		const { auth, within, outbox, sender } = setup();
		await within(createBrowser().request(), async () => {
			expect(await auth.sendLoginLink('nobody@example.com')).toEqual({ wait: 0, channel: 'email' });
			sender.channel = 'log';
			expect(await auth.sendLoginLink('nobody2@example.com')).toEqual({ wait: 0, channel: 'log' });
		});
		await new Promise((r) => setTimeout(r, 5));
		expect(outbox).toEqual([]);
	});

	it('take as long for unknown addresses as for known ones', async () => {
		const { auth, addUser, within } = setup({ penaltyMs: 50 });
		addUser('ann@example.com');
		for (const address of ['ann@example.com', 'nobody@example.com']) {
			const start = performance.now();
			await within(createBrowser().request(), () => auth.sendLoginLink(address));
			// timers may fire a little early
			expect(performance.now() - start).toBeGreaterThan(45);
		}
	});

	it('never take the origin from the request in production', async () => {
		const ask = async (origin?: string) => {
			const t = setup({ origin });
			t.addUser('ann@example.com');
			const spoofed = createBrowser('http://evil.test').request();
			await t.within(spoofed, () => t.auth.sendLoginLink('ann@example.com'));
			return (await t.nextMail()).text;
		};
		env.dev = false;
		try {
			await expect(ask()).rejects.toThrow('`origin` is needed in production');
			expect(await ask('https://app.test')).toContain('https://app.test/login/link?token=');
		} finally {
			env.dev = true;
		}
	});

	it('with open sign-up, create the login when the link is used', async () => {
		const { auth, users, within, nextMail } = setup({ signup: true });
		await within(createBrowser().request(), async () => {
			expect(await auth.sendLoginLink('new@example.com', '/settings')).toEqual({
				wait: 0,
				channel: 'email'
			});
		});
		// nothing is created for an address until someone reads its mail
		expect(users.size).toBe(0);
		const mail = await nextMail();
		expect(mail.to).toBe('new@example.com');
		const token = tokenOf(mail.text);

		await within(createBrowser().request(), async () => {
			const found = await auth.redeemLoginLink(token);
			const [user] = [...users.values()];
			expect(user.email).toBe('new@example.com');
			expect(found).toEqual({ user, next: '/settings' });
			expect(await auth.redeemLoginLink(token)).toBeNull();
		});
	});

	it('with open sign-up, sign in when two sign-up links were sent to one address', async () => {
		const { auth, users, within, nextMail } = setup({ signup: true });
		const browser = createBrowser();
		await within(browser.request(), () => auth.sendLoginLink('new@example.com'));
		await within(browser.request(), () => auth.sendLoginLink('new@example.com'));
		const [first, second] = [tokenOf((await nextMail()).text), tokenOf((await nextMail()).text)];
		const a = await within(browser.request(), () => auth.redeemLoginLink(first));
		const b = await within(browser.request(), () => auth.redeemLoginLink(second));
		expect(users.size).toBe(1);
		expect(b?.user.id).toBe(a?.user.id);
	});

	it('expire after 15 minutes', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			const { auth, addUser, within, nextMail } = setup();
			addUser('ann@example.com');
			await within(createBrowser().request(), () => auth.sendLoginLink('ann@example.com'));
			const token = tokenOf((await nextMail()).text);
			vi.setSystemTime(Date.now() + 16 * 60_000);
			expect(await within(createBrowser().request(), () => auth.redeemLoginLink(token))).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it('stop working when users.byId no longer returns the user (e.g. disabled)', async () => {
		const { auth, users, addUser, within, nextMail } = setup();
		const ann = addUser('ann@example.com');
		await within(createBrowser().request(), () => auth.sendLoginLink('ann@example.com'));
		const token = tokenOf((await nextMail()).text);
		users.delete(ann.id);
		expect(await within(createBrowser().request(), () => auth.redeemLoginLink(token))).toBeNull();
	});

	it('are throttled per address', async () => {
		const { auth, within } = setup();
		await within(createBrowser().request(), async () => {
			for (let i = 0; i < 5; i++) await auth.sendLoginLink('x@example.com');
			expect(await auth.sendLoginLink('x@example.com')).toEqual({ wait: 15, channel: null });
		});
	});

	it('signOutEverywhere revokes links and other sessions', async () => {
		const { auth, addUser, within, nextMail } = setup();
		const ann = addUser('ann@example.com');
		const [a, b] = [createBrowser(), createBrowser()];
		await within(a.request(), () => auth.startLogin(ann));
		await within(b.request(), () => auth.startLogin(ann));
		await within(a.request(), () => auth.sendLoginLink('ann@example.com'));
		const token = tokenOf((await nextMail()).text);

		await within(a.request(), () => auth.signOutEverywhere(ann.id, auth.currentSessionId()!));
		expect(await auth.authenticate(a.request())).toEqual(ann);
		expect(await auth.authenticate(b.request())).toBeNull();
		expect(await within(a.request(), () => auth.redeemLoginLink(token))).toBeNull();
	});
});

describe('confirm codes', () => {
	async function codes() {
		const t = await signedIn();
		const { ann, browser } = t;
		const send = () => t.within(browser.request(), () => t.auth.sendConfirmCode(ann));
		const check = (code: string) =>
			t.within(browser.request(), () => t.auth.checkConfirmCode(code));
		const code = async () => codeOf((await t.nextMail()).text);
		return { ...t, send, check, code };
	}

	it('works once', async () => {
		const { send, check, code, outbox } = await codes();
		expect(await send()).toEqual({ wait: 0, channel: 'email' });
		expect(outbox[0].log).toMatch(/Confirmation code for ann@example.com/);
		const c = await code();
		expect(await check(` ${c.slice(0, 3)} ${c.slice(3)} `)).toBe(true);
		expect(await check(c)).toBe(false);
	});

	it('is gone after 5 wrong tries', async () => {
		const { send, check, code } = await codes();
		await send();
		const c = await code();
		const wrong = wrongCode(c);
		for (let i = 0; i < 5; i++) expect(await check(wrong)).toBe(false);
		expect(await check(c)).toBe(false);
	});

	it('allows no more tries when they come all at once', async () => {
		const { auth, browser, within, send, code } = await codes();
		await send();
		const c = await code();
		const wrong = wrongCode(c);
		const results = await within(browser.request(), () =>
			Promise.all([...Array<string>(5).fill(wrong), c].map((x) => auth.checkConfirmCode(x)))
		);
		expect(results).toEqual(Array(6).fill(false));
	});

	it('proves a new sign-in id with a code sent there', async () => {
		const { auth, browser, within, nextMail, check, code } = await codes();
		const inSession = <T>(fn: () => Promise<T>) => within(browser.request(), fn);
		const sendTo = (id: string) => inSession(() => auth.sendSignInIdCode(id));
		const checkNew = (x: string) => inSession(() => auth.checkSignInIdCode(x));

		expect(await sendTo('new@example.com')).toEqual({ wait: 0, channel: 'email' });
		const mail = await nextMail();
		expect(mail.to).toBe('new@example.com');
		const c = codeOf(mail.text);
		// it doesn't confirm it's you
		expect(await check(c)).toBe(false);
		// only in the session that asked
		expect(await within(createBrowser().request(), () => auth.checkSignInIdCode(c))).toBeNull();
		expect(await checkNew(c)).toBe('new@example.com');
		expect(await checkNew(c)).toBeNull();

		// 5 wrong tries, all at once
		await sendTo('new@example.com');
		const c2 = await code();
		const wrong = wrongCode(c2);
		await inSession(() =>
			Promise.all(Array.from({ length: 5 }, () => auth.checkSignInIdCode(wrong)))
		);
		expect(await checkNew(c2)).toBeNull();

		for (let i = 0; i < 3; i++) await sendTo('new@example.com');
		expect(await sendTo('other@example.com')).toEqual({ wait: 15, channel: null });
	});

	it('belongs to the session it was sent for', async () => {
		const { auth, ann, send, code, within } = await codes();
		await send();
		const c = await code();
		const other = createBrowser();
		await within(other.request(), () => auth.startLogin(ann));
		expect(await within(other.request(), () => auth.checkConfirmCode(c))).toBe(false);
	});

	it('is throttled per user', async () => {
		const { send } = await codes();
		for (let i = 0; i < 5; i++) await send();
		expect(await send()).toEqual({ wait: 15, channel: null });
	});
});

describe('sign-in ids', () => {
	it('are trimmed by default, and normalizeEmail checks email addresses', () => {
		const { auth } = setup();
		expect(auth.normalizeSignInId('  +49 170 1234  ')).toBe('+49 170 1234');
		expect(auth.normalizeSignInId('   ')).toBeNull();
		expect(normalizeEmail(' Ann@Example.COM ')).toBe('ann@example.com');
		expect(normalizeEmail('not an email')).toBeNull();
	});
});

describe('passkey challenges', () => {
	const fakeResponse = (id: string) =>
		({ id, rawId: id, type: 'public-key', response: {}, clientExtensionResults: {} }) as never;

	it('fail without a challenge, and tell unknown passkeys apart', async () => {
		const { auth, within } = setup();
		const browser = createBrowser();
		expect(
			await within(browser.request(), () => auth.passkeys.finishAuthentication(fakeResponse('x')))
		).toBeNull();

		const options = await within(browser.request(), () => auth.passkeys.authenticationOptions());
		expect(options.rpId).toBe('app.test');
		expect(options.userVerification).toBe('required');
		expect(browser.jar.get('passkey_challenge')!.options).toMatchObject({
			httpOnly: true,
			sameSite: 'strict'
		});
		expect(
			await within(browser.request(), () => auth.passkeys.finishAuthentication(fakeResponse('x')))
		).toBe('unknown');
		// used up
		expect(
			await within(browser.request(), () => auth.passkeys.finishAuthentication(fakeResponse('x')))
		).toBeNull();
	});

	it("a user's challenge doesn't work for signing in", async () => {
		const { auth, addUser, within } = setup();
		const ann = addUser('ann@example.com');
		const browser = createBrowser();
		await within(browser.request(), () => auth.passkeys.authenticationOptions(ann.id));
		expect(
			await within(browser.request(), () => auth.passkeys.finishAuthentication(fakeResponse('x')))
		).toBeNull();
	});

	it('a passkey id can only be registered once', async () => {
		const { auth, addUser, within } = setup();
		const register = async (email: string, id: string) => {
			const user = addUser(email);
			const browser = createBrowser();
			const options = await within(browser.request(), () =>
				auth.passkeys.registrationOptions(user)
			);
			return within(browser.request(), () =>
				auth.passkeys.finishRegistration(user.id, newPasskey(id, options.challenge), 'Key')
			);
		};
		expect(await register('ann@example.com', 'YW5ucy1wYXNza2V5')).toBe(true);
		expect(await register('eve@example.com', 'YW5ucy1wYXNza2V5')).toBe(false);
		expect(await register('bob@example.com', 'Ym9icy1wYXNza2V5')).toBe(true);
	});

	it('registration options require a resident key and user verification', async () => {
		const { auth, addUser, within } = setup();
		const ann = addUser('ann@example.com', 'Ann');
		const options = await within(createBrowser().request(), () =>
			auth.passkeys.registrationOptions(ann)
		);
		expect(options.rp).toEqual({ name: 'Testapp', id: 'app.test' });
		expect(options.user.name).toBe('ann@example.com');
		expect(options.authenticatorSelection).toMatchObject({
			residentKey: 'required',
			userVerification: 'required'
		});
	});
});

describe('handle', () => {
	const run = async (
		t: ReturnType<typeof setup>,
		event: ReturnType<ReturnType<typeof createBrowser>['request']>,
		options?: Parameters<ReturnType<typeof setup>['auth']['handle']>[0]
	) => {
		const resolve = vi.fn(async () => new Response('ok'));
		try {
			await t.auth.handle(options)({ event, resolve });
			return 'resolved';
		} catch (e) {
			// anything but a redirect fails the test
			const { location } = e as { location?: string };
			if (location) return location;
			throw e;
		}
	};

	it('sends signed-out visitors to the sign-in page, and back afterwards', async () => {
		const t = setup();
		const browser = createBrowser();
		expect(await run(t, browser.request('/inbox?x=1'))).toBe('/login?to=%2Finbox%3Fx%3D1');
		expect(await run(t, browser.request('/'))).toBe('/login');
		expect(await run(t, browser.request('/login'))).toBe('resolved');
		expect(await run(t, browser.request('/login/link?token=x'))).toBe('resolved');
		expect(await run(t, browser.request('/api/x', { accept: 'application/json' }))).toBe(
			'resolved'
		);
		expect(await run(t, browser.request('/x', { isRemoteRequest: true }))).toBe('resolved');
		expect(await run(t, browser.request('/x'), { guard: false })).toBe('resolved');
	});

	it('guards pages whatever the client says it accepts', async () => {
		const t = setup();
		const { request } = createBrowser();
		for (const accept of ['*/*', 'application/json', ''])
			for (const path of ['/inbox', '/both'])
				expect(await run(t, request(path, { accept }))).toBe(`/login?to=%2F${path.slice(1)}`);
		expect(await run(t, request('/inbox', { method: 'HEAD', accept: '*/*' }))).toMatch('/login');
		expect(await run(t, request('/inbox', { isDataRequest: true, accept: '*/*' }))).toMatch(
			'/login'
		);
	});

	it('opens public pages with those below them, but `/` alone', async () => {
		const t = setup();
		const { request } = createBrowser();
		const options = { public: ['/', '/blog'] };
		expect(await run(t, request('/'), options)).toBe('resolved');
		expect(await run(t, request('/blog/post'), options)).toBe('resolved');
		expect(await run(t, request('/blogs'), options)).toMatch('/login');
		expect(await run(t, request('/inbox'), options)).toMatch('/login');
	});

	it('guards pages whatever the method', async () => {
		const t = setup();
		const { request } = createBrowser();
		for (const method of ['HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE']) {
			// SvelteKit answers these with the page's data
			expect(await run(t, request('/inbox', { method, isDataRequest: true }))).toMatch('/login');
			// a `+server` next to the page
			expect(await run(t, request('/both', { method }))).toMatch('/login');
		}
	});

	it('guards form actions like their page', async () => {
		const t = setup();
		const { request } = createBrowser();
		const post = { method: 'POST', accept: '*/*' };
		expect(await run(t, request('/inbox?/delete', post))).toBe('/login?to=%2Finbox');
		expect(await run(t, request('/login', post))).toBe('resolved');
		expect(await run(t, request('/login/link', post))).toBe('resolved');
	});

	it('leaves API routes alone, and only sends people away from missing pages', async () => {
		const t = setup();
		const { request } = createBrowser();
		for (const method of ['GET', 'POST', 'DELETE'])
			expect(await run(t, request('/api/x', { method }))).toBe('resolved');
		// a route the list doesn't know counts as a page
		expect(await run(t, request('/unlisted', { accept: '*/*' }))).toBe('/login?to=%2Funlisted');
		const missing = { route: { id: null } } as const;
		expect(await run(t, request('/nope', missing))).toBe('/login?to=%2Fnope');
		expect(await run(t, request('/nope.png', { ...missing, accept: 'image/*' }))).toBe('resolved');
	});

	it('sends signed-in users away from guest-only pages', async () => {
		const t = await signedIn();
		const { browser } = t;
		expect(await run(t, browser.request('/login'))).toBe('/');
		expect(await run(t, browser.request('/inbox'))).toBe('resolved');
		expect(await run(t, browser.request('/login', { method: 'POST' }))).toBe('resolved');
		const options = { setup: { path: '/setup', needed: () => false } };
		expect(await run(t, browser.request('/setup', { method: 'POST' }), options)).toBe('/');
	});

	it('goes to the setup page while it is needed', async () => {
		const t = setup();
		let needed = true;
		const options = { setup: { path: '/setup', needed: () => needed } };
		const browser = createBrowser();
		expect(await run(t, browser.request('/login'), options)).toBe('/setup');
		expect(await run(t, browser.request('/setup'), options)).toBe('resolved');
		needed = false;
		expect(await run(t, browser.request('/setup'), options)).toBe('/login');
	});
});
