/**
 * The whole flow in a real browser against the demo app, with a virtual authenticator (Chrome
 * DevTools WebAuthn domain) standing in for the fingerprint reader.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
	chromium,
	type Browser,
	type BrowserContext,
	type CDPSession,
	type Page
} from 'playwright';

const PORT = 5299;
const ORIGIN = `http://localhost:${PORT}`;
/** 6 seconds: "confirm it's you" comes up quickly */
const VERIFIED_SECONDS = 6;

let server: ChildProcess;
let browser: Browser;
let context: BrowserContext;
let page: Page;
let cdp: CDPSession;
let authenticatorId: string;
const browserLog: string[] = [];

async function waitForServer() {
	for (let i = 0; i < 100; i++) {
		try {
			const res = await fetch(`${ORIGIN}/login`);
			if (res.ok) return;
		} catch {
			// not up yet
		}
		await new Promise((r) => setTimeout(r, 200));
	}
	throw new Error('dev server did not start');
}

beforeAll(async () => {
	// node itself (not the .bin shell wrapper), so kill() really stops the server
	server = spawn(
		process.execPath,
		[
			'node_modules/vite/bin/vite.js',
			'dev',
			'--port',
			String(PORT),
			'--strictPort',
			'--bypass-lock'
		],
		{
			env: { ...process.env, DEMO_VERIFIED_MINUTES: String(VERIFIED_SECONDS / 60) },
			stdio: 'pipe'
		}
	);
	let output = '';
	server.stdout?.on('data', (d) => (output += d));
	server.stderr?.on('data', (d) => (output += d));
	await waitForServer().catch((e: Error) => {
		throw new Error(`${e.message}:\n${output}`);
	});
	browser = await chromium.launch();
	context = await browser.newContext({ baseURL: ORIGIN });
	page = await context.newPage();
	page.on('console', (m) => browserLog.push(`${m.type()}: ${m.text()}`));
	page.on('pageerror', (e) => browserLog.push(`pageerror: ${e.message}`));
	cdp = await context.newCDPSession(page);
	await cdp.send('WebAuthn.enable');
	({ authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
		options: {
			protocol: 'ctap2',
			transport: 'internal',
			hasResidentKey: true,
			hasUserVerification: true,
			isUserVerified: true,
			automaticPresenceSimulation: true
		}
	}));
}, 60_000);

/** The passkeys saved on the (virtual) device. */
const deviceCredentials = async () =>
	(await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials;

/** Saves a passkey on the device that the site has never seen (e.g. removed elsewhere). */
async function plantForeignPasskey() {
	const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
	await cdp.send('WebAuthn.addCredential', {
		authenticatorId,
		credential: {
			credentialId: randomBytes(16).toString('base64'),
			isResidentCredential: true,
			rpId: 'localhost',
			privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
			userHandle: Buffer.from(crypto.randomUUID()).toString('base64'),
			signCount: 0
		}
	});
}

// on failure: where the page was and what it showed
afterEach(async ({ task }) => {
	if (task.result?.state === 'fail') {
		const text = await page
			.locator('main')
			.innerText()
			.catch(() => '');
		console.log(`URL ${page.url()}\n${text}\n--- browser log\n${browserLog.join('\n')}`);
	}
	browserLog.length = 0;
});

afterAll(async () => {
	await browser?.close();
	server?.kill();
});

/** The newest mail in the demo's outbox, read in a second tab. */
async function lastMail() {
	const outbox = await context.newPage();
	await outbox.goto('/outbox');
	const text = await outbox.locator('.mail p').first().innerText();
	await outbox.close();
	return text;
}

/** Waits until the page is interactive: these buttons only appear once it has hydrated. */
const hydrated = () =>
	page
		.getByRole('button', { name: /Sign in with a passkey|Add passkey/ })
		.first()
		.waitFor();

async function openLogin() {
	await page.goto('/login');
	await hydrated();
}

async function signInWithLink(email: string) {
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
	await page.getByText('Check your inbox').waitFor();
	await page.goto((await lastMail()).match(/http\S+/)![0]);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await page.getByText('Hello ann@example.com').waitFor();
	await hydrated();
}

/** The answer to the next passkey sign-in (from autofill or the button). */
const passkeyLoginResponse = () =>
	page.waitForResponse((r) => r.url().includes('finishPasskeyLogin'));

const waitOutVerification = () => new Promise((r) => setTimeout(r, VERIFIED_SECONDS * 1000 + 500));

describe('sign-in flow', () => {
	it('sends signed-out visitors to the sign-in page', async () => {
		await page.goto('/?x=1');
		await expect.poll(() => new URL(page.url()).pathname).toBe('/login');
		expect(new URL(page.url()).searchParams.get('to')).toBe('/?x=1');
	});

	it('guards pages from clients that do not ask for html', async () => {
		const requests: RequestInit[] = [
			{ headers: { accept: '*/*' } },
			{
				method: 'POST',
				headers: { accept: 'text/html', origin: ORIGIN },
				body: new URLSearchParams({ a: '1' })
			}
		];
		for (const init of requests) {
			const res = await fetch(`${ORIGIN}/`, { ...init, redirect: 'manual' });
			expect(res.status).toBe(303);
			expect(res.headers.get('location')).toBe('/login');
		}
	});

	it('signs up and signs in with an emailed link', async () => {
		// an address without a login: it gets one when the link is used
		await openLogin();
		await page.getByLabel('Email').fill('Ann@Example.com');
		await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
		await page.getByText('Check your inbox').waitFor();

		const link = (await lastMail()).match(/http\S+/)![0];
		expect(link).toMatch(`${ORIGIN}/login/link?token=`);
		await page.goto(link);
		await page.getByRole('button', { name: 'Sign in' }).click();
		await page.getByText('Hello ann@example.com').waitFor();
		await hydrated();

		// the link works once
		await page.context().clearCookies();
		await page.goto(link);
		await page.getByRole('button', { name: 'Sign in' }).click();
		await page.getByText('This link is used up or expired').waitFor();
	});

	it('adds a passkey right after signing in, and signs in with it from autofill', async () => {
		await openLogin();
		await signInWithLink('ann@example.com');

		await page.getByLabel('Name of the new passkey').fill('Test key');
		await page.getByRole('button', { name: 'Add passkey' }).click();
		await page.getByText('Test key').waitFor();

		// the sign-in page starts a conditional (autofill) request, which the virtual
		// authenticator answers right away: like picking the passkey in the email field
		const login = passkeyLoginResponse();
		await page.getByRole('button', { name: 'Sign out' }).click();
		await login;
		await page.waitForURL((url) => url.pathname === '/');
		await hydrated();
		await page.getByText(/last used/).waitFor();
		expect(await page.getByRole('heading', { level: 1 }).innerText()).toBe('Hello ann@example.com');
	});

	it('asks to confirm with the passkey before removing it, then forgets it', async () => {
		await waitOutVerification();
		await page.getByRole('button', { name: 'Remove' }).click();
		await page.getByText("Confirm it's you").first().waitFor();
		await page.getByRole('button', { name: 'Use a passkey' }).click();
		await page.getByText('Confirmed. Now try again.').waitFor();
		await page.getByRole('button', { name: 'Remove' }).click();
		await page.getByText('No passkeys yet.').waitFor();

		// the signal told the device to forget it too
		await expect.poll(deviceCredentials).toHaveLength(0);

		// a passkey the site doesn't know (removed elsewhere): autofill offers it, the server
		// answers unknown-passkey, and the device is told to forget it
		await plantForeignPasskey();
		const login = passkeyLoginResponse();
		await page.getByRole('button', { name: 'Sign out' }).click();
		await login;
		await page.getByText('This passkey was removed from your login').waitFor();
		await expect.poll(deviceCredentials).toHaveLength(0);
	});

	it('changes the email after confirming with an emailed code', async () => {
		await signInWithLink('ann@example.com');
		await waitOutVerification();

		await page.getByLabel('Sign-in links go to').fill('ann@new.example');
		await page.getByRole('button', { name: 'Save' }).click();
		await page.getByText("Confirm it's you above").waitFor();
		await page.getByRole('button', { name: 'Email me a code' }).click();
		const code = (await lastMail()).match(/\b\d{6}\b/)![0];
		await page.getByLabel(/Code/).fill(code);
		await page.getByRole('button', { name: 'Confirm', exact: true }).click();
		await expect.poll(() => page.getByText("Confirm it's you above").count()).toBe(0);

		await page.getByRole('button', { name: 'Save' }).click();
		// nothing changes until the new address is proven
		const newEmailCode = page.getByLabel('Code sent to the new address');
		await newEmailCode.waitFor();
		await page.getByText('Hello ann@example.com').waitFor();
		const newCode = (await lastMail()).match(/\b\d{6}\b/)![0];
		await newEmailCode.fill(newCode);
		await page.getByRole('button', { name: 'Confirm new email' }).click();
		await page.getByText('Saved. You were signed out everywhere else.').waitFor();
		expect(await lastMail()).toContain('changed to ann@new.example');
	});
});
