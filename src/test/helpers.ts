import { createHash, generateKeyPairSync } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import type { RequestEvent } from '@sveltejs/kit';
import { createAuth, memoryStore, type AuthStore, type Channel } from '../lib/server/index.js';

export type TestUser = { id: string; email: string; name: string };

type Cookie = { value: string; options: Record<string, unknown> };

/** A request event that keeps cookies like a browser would between requests. */
export function createBrowser(origin = 'http://app.test') {
	const jar = new Map<string, Cookie>();
	function request(
		path = '/',
		init: Partial<RequestEvent> & { accept?: string; method?: string } = {}
	) {
		const url = new URL(path, origin);
		const event = {
			url,
			locals: {},
			route: { id: url.pathname },
			isRemoteRequest: false,
			isDataRequest: false,
			request: new Request(url, {
				method: init.method ?? 'GET',
				headers: { accept: init.accept ?? 'text/html' }
			}),
			cookies: {
				get: (name: string) => jar.get(name)?.value,
				getAll: () => [...jar].map(([name, c]) => ({ name, value: c.value })),
				set: (name: string, value: string, options: Record<string, unknown>) => {
					jar.set(name, { value, options });
				},
				delete: (name: string) => {
					jar.delete(name);
				},
				serialize: () => ''
			},
			...init
		} as unknown as RequestEvent;
		return event;
	}
	return { jar, request };
}

/** createAuth with in-memory users and a mailbox, plus a way to run code "inside" a request. */
export function setup(
	options: { store?: AuthStore; origin?: string; signup?: boolean; penaltyMs?: number } = {}
) {
	const users = new Map<string, TestUser>();
	const outbox: { to: string; subject: string; text: string; log: string }[] = [];
	const sender = { channel: 'email' as Channel };
	let current: RequestEvent | null = null;

	const auth = createAuth<TestUser>({
		appName: 'Testapp',
		getRequestEvent: () => {
			if (!current) throw new Error('no request');
			return current;
		},
		origin: options.origin ? () => options.origin! : undefined,
		store: options.store ?? memoryStore(),
		users: {
			byId: async (id) => users.get(id) ?? null,
			find: async (email) => [...users.values()].find((u) => u.email === email) ?? null,
			passkeyName: (u) => ({ name: u.email, displayName: u.name || u.email }),
			create: options.signup ? async (email) => addUser(email) : undefined
		},
		sender: {
			channel: () => sender.channel,
			send: async (to, m) => {
				outbox.push({ to: typeof to === 'string' ? to : to.email, ...m });
				return sender.channel;
			}
		},
		penaltyMs: options.penaltyMs ?? 0
	});

	function addUser(email: string, name = '') {
		const user = { id: crypto.randomUUID(), email, name };
		users.set(user.id, user);
		return user;
	}

	/** Runs `fn` as if handling `event` (after the auth hook ran). */
	async function within<T>(event: RequestEvent, fn: () => T | Promise<T>): Promise<T> {
		current = event;
		try {
			await auth.authenticate(event);
			return await fn();
		} finally {
			current = null;
		}
	}

	/** Waits for the mail that is sent in the background. */
	async function nextMail() {
		for (let i = 0; i < 50 && outbox.length === 0; i++) await new Promise((r) => setTimeout(r, 1));
		const m = outbox.shift();
		if (!m) throw new Error('no mail');
		return m;
	}

	return { auth, users, outbox, sender, addUser, within, nextMail };
}

/** `setup()` with ann signed in on `browser`. */
export async function signedIn(options: Parameters<typeof setup>[0] = {}, origin?: string) {
	const t = setup(options);
	const ann = t.addUser('ann@example.com');
	const browser = createBrowser(origin);
	await t.within(browser.request(), () => t.auth.startLogin(ann));
	return { ...t, ann, browser };
}

export const tokenOf = (text: string) =>
	new URL(text.match(/http\S+/)![0]).searchParams.get('token')!;

/** Runs `fn`, expecting a SvelteKit redirect; returns its location. */
export async function redirectOf(fn: () => unknown) {
	try {
		await fn();
	} catch (e) {
		const r = e as { status?: number; location?: string };
		if (r.location) return r.location;
		throw e;
	}
	throw new Error('expected a redirect');
}

/** Runs `fn`, expecting a SvelteKit error; returns its status and message. */
export async function errorOf(fn: () => unknown) {
	try {
		await fn();
	} catch (e) {
		const r = e as { status?: number; body?: { message?: string } };
		if (r.status && r.body) return { status: r.status, message: r.body.message };
		throw e;
	}
	throw new Error('expected an error');
}

export const codeOf = (text: string) => text.match(/\b\d{6}\b/)![0];

/** Any code but this one. */
export const wrongCode = (code: string) => (code === '000000' ? '111111' : '000000');

/** What a browser answers when it creates a passkey, with a credential id of our choice. */
export function newPasskey(id: string, challenge: string): RegistrationResponseJSON {
	const { x, y } = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({
		format: 'jwk'
	});
	const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));
	const rawId = bytes(id);
	const publicKey = isoCBOR.encode(
		new Map<number, number | Uint8Array>([
			[1, 2], // EC key
			[3, -7], // ES256
			[-1, 1], // P-256
			[-2, bytes(x!)],
			[-3, bytes(y!)]
		])
	);
	const authData = Buffer.concat([
		createHash('sha256').update('app.test').digest(),
		Buffer.from([0x45, 0, 0, 0, 0]), // user present and verified, has a key; counter 0
		Buffer.alloc(16), // no device model
		Buffer.from([0, rawId.length]),
		rawId,
		publicKey
	]);
	const attestation = new Map<string, unknown>([
		['fmt', 'none'],
		['attStmt', new Map()],
		['authData', new Uint8Array(authData)]
	]);
	const clientData = { type: 'webauthn.create', challenge, origin: 'http://app.test' };
	return {
		id,
		rawId: id,
		type: 'public-key',
		clientExtensionResults: {},
		response: {
			clientDataJSON: Buffer.from(JSON.stringify(clientData)).toString('base64url'),
			attestationObject: Buffer.from(isoCBOR.encode(attestation as never)).toString('base64url')
		}
	};
}
