/**
 * Where the auth data lives. `drizzleStore` (in `@bztes/vibes-pwdless/server/drizzle`) works with
 * the apps' existing sqlite and postgres tables; `memoryStore` is for tests and demos.
 */

import type { PasskeyData } from '../types.js';

export type SessionRecord = {
	/** sha256 of the cookie value */
	id: string;
	userId: string;
	expiresAt: Date;
	/** last sign-in or "confirm it's you" */
	verifiedAt: Date | null;
};

export type LoginTokenRecord = {
	/** sha256 of the token in the link */
	id: string;
	userId: string;
	/** where to go after signing in */
	next: string;
	expiresAt: Date;
};

export type PasskeyRecord = {
	/** the row id */
	id: string;
	userId: string;
	/** the WebAuthn credential id (base64url) */
	credentialId: string;
	data: PasskeyData;
	createdAt: Date;
	lastUsedAt: Date | null;
};

export interface AuthStore {
	sessions: {
		create(session: SessionRecord): Promise<void>;
		get(id: string): Promise<SessionRecord | null>;
		update(id: string, patch: { expiresAt?: Date; verifiedAt?: Date }): Promise<void>;
		delete(id: string): Promise<void>;
		/** Every session of the user, except `exceptId`. */
		deleteForUser(userId: string, exceptId?: string): Promise<void>;
		deleteExpired(now: Date): Promise<void>;
	};
	loginTokens: {
		create(token: LoginTokenRecord): Promise<void>;
		/** Deletes the token and returns it, if it hasn't expired at `now`. Must be atomic. */
		take(id: string, now: Date): Promise<{ userId: string; next: string } | null>;
		deleteForUser(userId: string): Promise<void>;
		deleteExpired(now: Date): Promise<void>;
	};
	passkeys: {
		create(passkey: { userId: string; credentialId: string; data: PasskeyData }): Promise<void>;
		byCredentialId(credentialId: string): Promise<PasskeyRecord | null>;
		forUser(userId: string): Promise<PasskeyRecord[]>;
		update(id: string, patch: { data: PasskeyData; lastUsedAt?: Date }): Promise<void>;
		/** Only when the passkey belongs to `userId`. */
		delete(userId: string, id: string): Promise<void>;
		deleteForUser(userId: string): Promise<void>;
		/** Number of passkeys per user id (users without any are left out). */
		countByUser(): Promise<Map<string, number>>;
	};
}

/** Everything in memory: for tests and demos. Lost on restart. */
export function memoryStore(): AuthStore {
	const sessions = new Map<string, SessionRecord>();
	const tokens = new Map<string, LoginTokenRecord>();
	const passkeys = new Map<string, PasskeyRecord>();
	const deleteWhere = <T>(map: Map<string, T>, test: (v: T) => boolean) => {
		for (const [k, v] of map) if (test(v)) map.delete(k);
	};
	const copy = <T extends object>(v: T): T => structuredClone(v);

	return {
		sessions: {
			async create(s) {
				sessions.set(s.id, copy(s));
			},
			async get(id) {
				const s = sessions.get(id);
				return s ? copy(s) : null;
			},
			async update(id, patch) {
				const s = sessions.get(id);
				if (s) Object.assign(s, patch);
			},
			async delete(id) {
				sessions.delete(id);
			},
			async deleteForUser(userId, exceptId) {
				deleteWhere(sessions, (s) => s.userId === userId && s.id !== exceptId);
			},
			async deleteExpired(now) {
				deleteWhere(sessions, (s) => s.expiresAt < now);
			}
		},
		loginTokens: {
			async create(t) {
				tokens.set(t.id, copy(t));
			},
			async take(id, now) {
				const t = tokens.get(id);
				if (!t || t.expiresAt <= now) return null;
				tokens.delete(id);
				return { userId: t.userId, next: t.next };
			},
			async deleteForUser(userId) {
				deleteWhere(tokens, (t) => t.userId === userId);
			},
			async deleteExpired(now) {
				deleteWhere(tokens, (t) => t.expiresAt < now);
			}
		},
		passkeys: {
			async create(p) {
				const id = crypto.randomUUID();
				passkeys.set(id, { id, ...copy(p), createdAt: new Date(), lastUsedAt: null });
			},
			async byCredentialId(credentialId) {
				for (const p of passkeys.values()) if (p.credentialId === credentialId) return copy(p);
				return null;
			},
			async forUser(userId) {
				return [...passkeys.values()].filter((p) => p.userId === userId).map(copy);
			},
			async update(id, patch) {
				const p = passkeys.get(id);
				if (p) Object.assign(p, copy(patch));
			},
			async delete(userId, id) {
				if (passkeys.get(id)?.userId === userId) passkeys.delete(id);
			},
			async deleteForUser(userId) {
				deleteWhere(passkeys, (p) => p.userId === userId);
			},
			async countByUser() {
				const counts = new Map<string, number>();
				for (const p of passkeys.values()) counts.set(p.userId, (counts.get(p.userId) ?? 0) + 1);
				return counts;
			}
		}
	};
}
