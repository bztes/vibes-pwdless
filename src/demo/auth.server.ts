/**
 * The demo app's auth setup: users and mail in memory, sign-in links and codes in an outbox page
 * instead of real email. A real app passes its drizzle tables to `drizzleStore` and its sender.
 */
import { getRequestEvent } from '$app/server';
import { createAuth, memoryStore, normalizeEmail } from '#lib/server/index.js';

export type DemoUser = { id: string; email: string; name: string };

export const users = new Map<string, DemoUser>();

/** What would have been emailed, newest first. */
export const outbox: { to: string; subject: string; text: string; sentAt: Date }[] = [];

export const auth = createAuth<DemoUser>({
	appName: 'Pwdless demo',
	getRequestEvent,
	// the end-to-end test shortens it, to get to "confirm it's you" quickly
	verifiedMinutes: Number(process.env.DEMO_VERIFIED_MINUTES) || 10,
	store: memoryStore(),
	users: {
		byId: async (id) => users.get(id),
		// the demo signs in with email addresses; the lib only passes the sign-in id on
		find: async (email) => [...users.values()].find((u) => u.email === email),
		normalize: normalizeEmail,
		passkeyName: (u) => ({ name: u.email, displayName: u.name || u.email }),
		// open sign-up: the login is created when its first sign-in link is used
		create: async (email) => addUser(email, '')
	},
	sender: {
		channel: 'email',
		send: async (to, message) => {
			const { subject, text, log } = message;
			outbox.unshift({
				to: typeof to === 'string' ? to : to.email,
				subject,
				text,
				sentAt: new Date()
			});
			console.log(log);
			return 'email';
		}
	}
});

export function addUser(email: string, name: string) {
	const user = { id: crypto.randomUUID(), email, name };
	users.set(user.id, user);
	return user;
}
