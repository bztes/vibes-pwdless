/**
 * One contract for every AuthStore: memory, drizzle on sqlite (libsql) and drizzle on postgres
 * (pglite). The drizzle variants include app-shaped tables: second timestamps (hamn) and a
 * differently named user column (kurir's account_id).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzleLibsql } from 'drizzle-orm/libsql';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { jsonb, pgTable, text as pgText, timestamp, uuid } from 'drizzle-orm/pg-core';
import { memoryStore, type AuthStore, type PasskeyData } from '../lib/server/index.js';
import { drizzleStore } from '../lib/server/drizzle/index.js';

const passkeyData = (name: string): PasskeyData => ({
	publicKey: 'cHVibGlj',
	counter: 0,
	transports: ['internal'],
	backedUp: true,
	name
});

/** Times in whole seconds, so stores that keep seconds (hamn) compare equal. */
const at = (msFromNow: number) => new Date(Math.floor((Date.now() + msFromNow) / 1000) * 1000);

function contract(
	name: string,
	make: () => Promise<{ store: AuthStore; users: [string, string] }>
) {
	describe(name, () => {
		let store: AuthStore;
		let ann: string;
		let bob: string;
		beforeAll(async () => {
			({
				store,
				users: [ann, bob]
			} = await make());
		});

		it('sessions', async () => {
			const s = { id: 's1', userId: ann, expiresAt: at(60_000), verifiedAt: at(0) };
			await store.sessions.create(s);
			await store.sessions.create({
				id: 's2',
				userId: ann,
				expiresAt: at(-60_000),
				verifiedAt: null
			});
			await store.sessions.create({
				id: 's3',
				userId: bob,
				expiresAt: at(60_000),
				verifiedAt: null
			});
			expect(await store.sessions.get('s1')).toEqual(s);
			expect(await store.sessions.get('nope')).toBeNull();

			const later = at(120_000);
			await store.sessions.update('s1', { expiresAt: later });
			expect((await store.sessions.get('s1'))?.expiresAt).toEqual(later);

			await store.sessions.deleteExpired(new Date());
			expect(await store.sessions.get('s2')).toBeNull();

			await store.sessions.create({
				id: 's4',
				userId: ann,
				expiresAt: at(60_000),
				verifiedAt: null
			});
			await store.sessions.deleteForUser(ann, 's1');
			expect(await store.sessions.get('s1')).not.toBeNull();
			expect(await store.sessions.get('s4')).toBeNull();
			expect(await store.sessions.get('s3')).not.toBeNull();

			await store.sessions.delete('s1');
			expect(await store.sessions.get('s1')).toBeNull();
		});

		it('login tokens', async () => {
			await store.loginTokens.create({ id: 't1', userId: ann, next: '/x', expiresAt: at(60_000) });
			await store.loginTokens.create({ id: 't2', userId: ann, next: '/', expiresAt: at(-60_000) });
			expect(await store.loginTokens.take('t2', new Date())).toBeNull();
			expect(await store.loginTokens.take('t1', new Date())).toEqual({ userId: ann, next: '/x' });
			expect(await store.loginTokens.take('t1', new Date())).toBeNull();

			await store.loginTokens.create({ id: 't3', userId: ann, next: '/', expiresAt: at(60_000) });
			await store.loginTokens.deleteForUser(ann);
			expect(await store.loginTokens.take('t3', new Date())).toBeNull();
		});

		it('passkeys', async () => {
			await store.passkeys.create({ userId: ann, credentialId: 'c1', data: passkeyData('Phone') });
			await store.passkeys.create({ userId: ann, credentialId: 'c2', data: passkeyData('Laptop') });
			await store.passkeys.create({ userId: bob, credentialId: 'c3', data: passkeyData('Bob') });

			const found = await store.passkeys.byCredentialId('c1');
			expect(found).toMatchObject({ userId: ann, credentialId: 'c1', data: passkeyData('Phone') });
			expect(found?.createdAt).toBeInstanceOf(Date);
			expect(found?.lastUsedAt).toBeNull();
			expect(await store.passkeys.byCredentialId('nope')).toBeNull();
			expect((await store.passkeys.forUser(ann)).map((p) => p.credentialId).sort()).toEqual([
				'c1',
				'c2'
			]);
			expect(await store.passkeys.countByUser()).toEqual(
				new Map([
					[ann, 2],
					[bob, 1]
				])
			);

			const used = at(0);
			await store.passkeys.update(found!.id, {
				data: { ...found!.data, counter: 5, name: 'Renamed' },
				lastUsedAt: used
			});
			expect(await store.passkeys.byCredentialId('c1')).toMatchObject({
				data: { counter: 5, name: 'Renamed' },
				lastUsedAt: used
			});

			// only your own
			await store.passkeys.delete(bob, found!.id);
			expect(await store.passkeys.byCredentialId('c1')).not.toBeNull();
			await store.passkeys.delete(ann, found!.id);
			expect(await store.passkeys.byCredentialId('c1')).toBeNull();

			await store.passkeys.deleteForUser(ann);
			expect(await store.passkeys.forUser(ann)).toEqual([]);
			expect(await store.passkeys.forUser(bob)).toHaveLength(1);
		});
	});
}

contract('memoryStore', async () => ({ store: memoryStore(), users: ['ann', 'bob'] }));

// --- sqlite ------------------------------------------------------------------------

const sqliteUser = sqliteTable('user', { id: text('id').primaryKey() });

async function libsql(ddl: string) {
	const client = createClient({ url: ':memory:' });
	await client.executeMultiple(
		`PRAGMA foreign_keys = ON; CREATE TABLE user (id text primary key); INSERT INTO user VALUES ('ann'), ('bob'); ${ddl}`
	);
	return drizzleLibsql(client);
}

contract('drizzle sqlite, ms timestamps, generated ids, type column', async () => {
	const db = await libsql(`
		CREATE TABLE session (id text primary key, user_id text not null references user(id) on delete cascade,
			expires_at integer not null, verified_at integer);
		CREATE TABLE login_token (id text primary key, user_id text not null references user(id) on delete cascade,
			next text not null default '/', expires_at integer not null);
		CREATE TABLE credential (id text primary key, user_id text not null references user(id) on delete cascade,
			type text not null, key text not null, data text not null, created_at integer not null, last_used_at integer,
			UNIQUE (type, key));
	`);
	const ms = (n: string) => integer(n, { mode: 'timestamp_ms' });
	const userId = () =>
		text('user_id')
			.notNull()
			.references(() => sqliteUser.id, { onDelete: 'cascade' });
	const session = sqliteTable('session', {
		id: text('id').primaryKey(),
		userId: userId(),
		expiresAt: ms('expires_at').notNull(),
		verifiedAt: ms('verified_at')
	});
	const loginToken = sqliteTable('login_token', {
		id: text('id').primaryKey(),
		userId: userId(),
		next: text('next').notNull().default('/'),
		expiresAt: ms('expires_at').notNull()
	});
	const credential = sqliteTable('credential', {
		id: text('id')
			.primaryKey()
			.$defaultFn(() => crypto.randomUUID()),
		userId: userId(),
		type: text('type', { enum: ['passkey'] }).notNull(),
		key: text('key').notNull(),
		data: text('data', { mode: 'json' }).$type<PasskeyData>().notNull(),
		createdAt: ms('created_at').notNull(),
		lastUsedAt: ms('last_used_at')
	});
	return { store: drizzleStore(db, { session, loginToken, credential }), users: ['ann', 'bob'] };
});

contract('drizzle sqlite, hamn-shaped tables (seconds, no id default)', async () => {
	const db = await libsql(`
		CREATE TABLE session (id text primary key, user_id text not null, expires_at integer not null, verified_at integer);
		CREATE TABLE login_token (id text primary key, user_id text not null, next text not null default '/', expires_at integer not null);
		CREATE TABLE credential (id text primary key, user_id text not null, type text not null, key text,
			data text not null, created_at integer not null, last_used_at integer);
	`);
	const ts = (n: string) => integer(n, { mode: 'timestamp' });
	const session = sqliteTable('session', {
		id: text('id').primaryKey(),
		userId: text('user_id').notNull(),
		expiresAt: ts('expires_at').notNull(),
		verifiedAt: ts('verified_at')
	});
	const loginToken = sqliteTable('login_token', {
		id: text('id').primaryKey(),
		userId: text('user_id').notNull(),
		next: text('next').notNull().default('/'),
		expiresAt: ts('expires_at').notNull()
	});
	const credential = sqliteTable('credential', {
		id: text('id').primaryKey(),
		userId: text('user_id').notNull(),
		type: text('type', { enum: ['passkey'] }).notNull(),
		key: text('key'),
		data: text('data', { mode: 'json' }).$type<PasskeyData>().notNull(),
		createdAt: ts('created_at').notNull(),
		lastUsedAt: ts('last_used_at')
	});
	return { store: drizzleStore(db, { session, loginToken, credential }), users: ['ann', 'bob'] };
});

// --- postgres -----------------------------------------------------------------------

const pgDbs: PGlite[] = [];
afterAll(async () => {
	await Promise.all(pgDbs.map((d) => d.close()));
});

async function pglite(ddl: string) {
	const client = new PGlite();
	pgDbs.push(client);
	await client.exec(`CREATE TABLE "user" (id uuid primary key); ${ddl}`);
	const [ann, bob] = [crypto.randomUUID(), crypto.randomUUID()];
	await client.query(`INSERT INTO "user" VALUES ($1), ($2)`, [ann, bob]);
	return { db: drizzlePglite(client), users: [ann, bob] as [string, string] };
}

contract('drizzle pg, uuid ids, type column', async () => {
	const { db, users } = await pglite(`
		CREATE TABLE session (id text primary key, user_id uuid not null references "user"(id) on delete cascade,
			expires_at timestamptz not null, verified_at timestamptz);
		CREATE TABLE login_token (id text primary key, user_id uuid not null references "user"(id) on delete cascade,
			next text not null default '/', expires_at timestamptz not null);
		CREATE TABLE credential (id uuid primary key default gen_random_uuid(),
			user_id uuid not null references "user"(id) on delete cascade, type text not null, key text not null,
			data jsonb not null, created_at timestamptz not null default now(), last_used_at timestamptz,
			UNIQUE (type, key));
	`);
	const pgUser = pgTable('user', { id: uuid('id').primaryKey() });
	const ts = (n: string) => timestamp(n, { withTimezone: true });
	const userId = () =>
		uuid('user_id')
			.notNull()
			.references(() => pgUser.id, { onDelete: 'cascade' });
	const session = pgTable('session', {
		id: pgText('id').primaryKey(),
		userId: userId(),
		expiresAt: ts('expires_at').notNull(),
		verifiedAt: ts('verified_at')
	});
	const loginToken = pgTable('login_token', {
		id: pgText('id').primaryKey(),
		userId: userId(),
		next: pgText('next').notNull().default('/'),
		expiresAt: ts('expires_at').notNull()
	});
	const credential = pgTable('credential', {
		id: uuid('id').primaryKey().defaultRandom(),
		userId: userId(),
		type: pgText('type', { enum: ['passkey'] }).notNull(),
		key: pgText('key').notNull(),
		data: jsonb('data').$type<PasskeyData>().notNull(),
		createdAt: ts('created_at').notNull().defaultNow(),
		lastUsedAt: ts('last_used_at')
	});
	return { store: drizzleStore(db, { session, loginToken, credential }), users };
});

contract('drizzle pg, kurir-shaped tables (account_id, no type column)', async () => {
	const { db, users } = await pglite(`
		CREATE TABLE session (id text primary key, account_id uuid not null, expires_at timestamptz not null, verified_at timestamptz);
		CREATE TABLE login_token (id text primary key, account_id uuid not null, next text not null default '/', expires_at timestamptz not null);
		CREATE TABLE credential (id uuid primary key default gen_random_uuid(), account_id uuid not null, key text not null,
			data jsonb not null, created_at timestamptz not null default now(), last_used_at timestamptz);
	`);
	const ts = (n: string) => timestamp(n, { withTimezone: true });
	const session = pgTable('session', {
		id: pgText('id').primaryKey(),
		userId: uuid('account_id').notNull(),
		expiresAt: ts('expires_at').notNull(),
		verifiedAt: ts('verified_at')
	});
	const loginToken = pgTable('login_token', {
		id: pgText('id').primaryKey(),
		userId: uuid('account_id').notNull(),
		next: pgText('next').notNull().default('/'),
		expiresAt: ts('expires_at').notNull()
	});
	const credential = pgTable('credential', {
		id: uuid('id').primaryKey().defaultRandom(),
		userId: uuid('account_id').notNull(),
		key: pgText('key').notNull(),
		data: jsonb('data').$type<PasskeyData>().notNull(),
		createdAt: ts('created_at').notNull().defaultNow(),
		lastUsedAt: ts('last_used_at')
	});
	return { store: drizzleStore(db, { session, loginToken, credential }), users };
});
