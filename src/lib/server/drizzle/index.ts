/**
 * `AuthStore` on drizzle tables, for sqlite (libsql, better-sqlite3) and postgres alike.
 *
 * The tables keep their names and column names; only their TS property names must match:
 *
 * - session: `id`, `userId`, `expiresAt`, `verifiedAt`
 * - loginToken: `id`, `userId`, `next`, `expiresAt`
 * - credential: `id`, `userId`, `key` (WebAuthn credential id), `data` (json), `createdAt`,
 *   `lastUsedAt`, and optionally `type` (then only rows with `type = 'passkey'` are used)
 *
 * Timestamp columns must map to `Date` (sqlite `integer({ mode: 'timestamp' | 'timestamp_ms' })`,
 * pg `timestamp()`), `data` to an object (sqlite `text({ mode: 'json' })`, pg `jsonb()`).
 */
import { and, count, eq, gt, lt, ne, type Column, type SQL, type Table } from 'drizzle-orm';
import type { PasskeyData } from '../../types.js';
import type { AuthStore, PasskeyRecord } from '../store.js';

type TableWith<K extends string> = Table & { [P in K]: Column };

export type AuthTables = {
	session: TableWith<'id' | 'userId' | 'expiresAt' | 'verifiedAt'>;
	loginToken: TableWith<'id' | 'userId' | 'next' | 'expiresAt'>;
	credential: TableWith<'id' | 'userId' | 'key' | 'data' | 'createdAt' | 'lastUsedAt'>;
};

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument --
   the sqlite and pg drizzle database types share no usable base type, so the queries here are untyped;
   the store contract tests run them against both dialects */
/** Any drizzle database (sqlite or postgres). */
export type DrizzleDatabase = {
	select: (...args: any[]) => any;
	insert: (table: any) => any;
	update: (table: any) => any;
	delete: (table: any) => any;
};

export function drizzleStore(database: DrizzleDatabase, tables: AuthTables): AuthStore {
	const db = database as any;
	const { session, loginToken, credential } = tables;
	const typeColumn = (credential as unknown as { type?: Column }).type;
	/** `type = 'passkey'`, when the table has a type column. */
	const passkeysOnly = (...conditions: (SQL | undefined)[]) =>
		and(...conditions, typeColumn ? eq(typeColumn, 'passkey') : undefined);

	type CredentialRow = {
		id: string | number;
		userId: string;
		key: string;
		data: PasskeyData;
		createdAt: Date;
		lastUsedAt: Date | null;
	};
	const toPasskey = (r: CredentialRow): PasskeyRecord => ({
		id: String(r.id),
		userId: String(r.userId),
		credentialId: r.key,
		data: r.data,
		createdAt: r.createdAt,
		lastUsedAt: r.lastUsedAt ?? null
	});

	return {
		sessions: {
			async create(s) {
				await db.insert(session).values(s);
			},
			async get(id) {
				const [row] = await db.select().from(session).where(eq(session.id, id));
				return row
					? {
							id: row.id,
							userId: String(row.userId),
							expiresAt: row.expiresAt,
							verifiedAt: row.verifiedAt ?? null
						}
					: null;
			},
			async update(id, patch) {
				await db.update(session).set(patch).where(eq(session.id, id));
			},
			async delete(id) {
				await db.delete(session).where(eq(session.id, id));
			},
			async deleteForUser(userId, exceptId) {
				await db
					.delete(session)
					.where(and(eq(session.userId, userId), exceptId ? ne(session.id, exceptId) : undefined));
			},
			async deleteExpired(now) {
				await db.delete(session).where(lt(session.expiresAt, now));
			}
		},

		loginTokens: {
			async create(t) {
				await db.insert(loginToken).values(t);
			},
			async take(id, now) {
				const [row] = await db
					.delete(loginToken)
					.where(and(eq(loginToken.id, id), gt(loginToken.expiresAt, now)))
					.returning();
				return row ? { userId: String(row.userId), next: row.next } : null;
			},
			async deleteForUser(userId) {
				await db.delete(loginToken).where(eq(loginToken.userId, userId));
			},
			async deleteExpired(now) {
				await db.delete(loginToken).where(lt(loginToken.expiresAt, now));
			}
		},

		passkeys: {
			async create(p) {
				await db.insert(credential).values({
					// only when the table doesn't generate ids itself
					...(credential.id.hasDefault ? {} : { id: crypto.randomUUID() }),
					...(typeColumn ? { type: 'passkey' } : {}),
					userId: p.userId,
					key: p.credentialId,
					data: p.data,
					createdAt: new Date()
				});
			},
			async byCredentialId(credentialId) {
				const [row] = await db
					.select()
					.from(credential)
					.where(passkeysOnly(eq(credential.key, credentialId)));
				return row ? toPasskey(row) : null;
			},
			async forUser(userId) {
				const rows: CredentialRow[] = await db
					.select()
					.from(credential)
					.where(passkeysOnly(eq(credential.userId, userId)));
				return rows.map(toPasskey);
			},
			async update(id, patch) {
				await db.update(credential).set(patch).where(eq(credential.id, id));
			},
			async delete(userId, id) {
				await db
					.delete(credential)
					.where(passkeysOnly(eq(credential.userId, userId), eq(credential.id, id)));
			},
			async deleteForUser(userId) {
				await db.delete(credential).where(passkeysOnly(eq(credential.userId, userId)));
			},
			async countByUser() {
				const rows: { userId: string; n: number }[] = await db
					.select({ userId: credential.userId, n: count() })
					.from(credential)
					.where(passkeysOnly())
					.groupBy(credential.userId);
				return new Map(rows.map((r) => [String(r.userId), Number(r.n)]));
			}
		}
	};
}
