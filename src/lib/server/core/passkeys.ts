/**
 * Passkeys (WebAuthn). A passkey is a whole login on its own: the device proves possession and
 * asks for a fingerprint, face or PIN (user verification).
 */
import {
	generateAuthenticationOptions,
	generateRegistrationOptions,
	verifyAuthenticationResponse,
	verifyRegistrationResponse,
	type AuthenticationResponseJSON,
	type AuthenticatorTransport,
	type RegistrationResponseJSON
} from '@simplewebauthn/server';
import { isoBase64URL, isoUint8Array } from '@simplewebauthn/server/helpers';
import type { PasskeyInfo, SignalInfo } from '../../types.js';
import type { AuthUser, Context } from './context.js';
import { ExpiringMap } from './throttle.js';
import { newToken } from './tokens.js';

const CHALLENGE_COOKIE = 'passkey_challenge';
const CHALLENGE_TTL = 5 * 60_000;

export function passkeys<U extends AuthUser>(ctx: Context<U>) {
	const { store } = ctx.config;

	/** The site the passkeys belong to. */
	function relyingParty() {
		const origin = ctx.origin();
		return { rpID: new URL(origin).hostname, origin };
	}

	/** WebAuthn user handle: the user id, so a device keeps one passkey per user. */
	const userIdBytes = (userId: string) => isoUint8Array.fromUTF8String(userId);
	const userHandle = (userId: string) => isoBase64URL.fromBuffer(userIdBytes(userId));

	// --- challenges -------------------------------------------------------------
	// Kept on the server (single process), the browser only gets a random key to it.
	// Each challenge works once, and only for the user (or the anonymous sign-in) it was made for.

	const pending = new ExpiringMap<{ challenge: string; userId: string | null }>(CHALLENGE_TTL);

	function saveChallenge(challenge: string, userId: string | null) {
		const { cookies } = ctx.event();
		// a new ceremony replaces this browser's earlier one (e.g. the autofill request)
		const old = cookies.get(CHALLENGE_COOKIE);
		if (old) pending.delete(old);
		const key = newToken();
		pending.set(key, { challenge, userId });
		cookies.set(CHALLENGE_COOKIE, key, {
			path: '/',
			httpOnly: true,
			sameSite: 'strict',
			secure: ctx.secureCookies(),
			maxAge: CHALLENGE_TTL / 1000
		});
	}

	function takeChallenge(userId: string | null) {
		const { cookies } = ctx.event();
		const key = cookies.get(CHALLENGE_COOKIE);
		cookies.delete(CHALLENGE_COOKIE, { path: '/' });
		const p = key ? pending.take(key) : undefined;
		return p && p.userId === userId ? p.challenge : null;
	}

	// --- managing ---------------------------------------------------------------

	const descriptorsOf = async (userId: string) =>
		(await store.passkeys.forUser(userId)).map((r) => ({
			id: r.credentialId,
			transports: r.data.transports as AuthenticatorTransport[] | undefined
		}));

	/** The user's passkeys, oldest first. */
	async function list(userId: string): Promise<PasskeyInfo[]> {
		return (await store.passkeys.forUser(userId))
			.map((r) => ({
				id: r.id,
				name: r.data.name,
				backedUp: r.data.backedUp,
				createdAt: r.createdAt,
				lastUsedAt: r.lastUsedAt
			}))
			.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
	}

	async function rename(userId: string, id: string, name: string) {
		const row = (await store.passkeys.forUser(userId)).find((r) => r.id === id);
		if (row) await store.passkeys.update(id, { data: { ...row.data, name } });
	}

	const remove = (userId: string, id: string) => store.passkeys.delete(userId, id);

	/** For users who lost their devices: removes all their passkeys. */
	const removeAll = (userId: string) => store.passkeys.deleteForUser(userId);

	/** Number of passkeys per user id. */
	const counts = () => store.passkeys.countByUser();

	/** What the browser needs to forget removed passkeys. */
	async function signalInfo(userId: string): Promise<SignalInfo> {
		return {
			rpID: relyingParty().rpID,
			userID: userHandle(userId),
			allAcceptedCredentialIds: (await store.passkeys.forUser(userId)).map((r) => r.credentialId)
		};
	}

	// --- registering ------------------------------------------------------------

	async function registrationOptions(user: U) {
		const { rpID } = relyingParty();
		const label = ctx.config.users.passkeyName(user);
		const options = await generateRegistrationOptions({
			rpName: ctx.config.appName,
			rpID,
			userID: userIdBytes(user.id),
			userName: label.name,
			userDisplayName: label.displayName,
			attestationType: 'none',
			// the same device can't be added twice
			excludeCredentials: await descriptorsOf(user.id),
			authenticatorSelection: { residentKey: 'required', userVerification: 'required' }
		});
		saveChallenge(options.challenge, user.id);
		return options;
	}

	/** Stores the new passkey if the browser's answer checks out. Returns false otherwise. */
	async function finishRegistration(
		userId: string,
		response: RegistrationResponseJSON,
		name: string
	) {
		const challenge = takeChallenge(userId);
		if (!challenge) return false;
		const { rpID, origin } = relyingParty();
		const result = await verifyRegistrationResponse({
			response,
			expectedChallenge: challenge,
			expectedOrigin: origin,
			expectedRPID: rpID,
			requireUserVerification: true
		}).catch(() => null);
		if (!result?.verified) return false;

		const { credential, credentialBackedUp } = result.registrationInfo;
		// the browser picks the id: a copy of someone else's would break their sign-in
		if (await store.passkeys.byCredentialId(credential.id)) return false;
		await store.passkeys.create({
			userId,
			credentialId: credential.id,
			data: {
				publicKey: isoBase64URL.fromBuffer(credential.publicKey),
				counter: credential.counter,
				transports: credential.transports,
				backedUp: credentialBackedUp,
				name
			}
		});
		return true;
	}

	// --- signing in -------------------------------------------------------------

	/**
	 * Options for signing in: "pick any passkey of this site", as no user is known yet. With a
	 * user (confirming it's them) only that user's passkeys.
	 */
	async function authenticationOptions(userId: string | null = null) {
		const { rpID } = relyingParty();
		const options = await generateAuthenticationOptions({
			rpID,
			userVerification: 'required',
			allowCredentials: userId ? await descriptorsOf(userId) : undefined
		});
		saveChallenge(options.challenge, userId);
		return options;
	}

	/**
	 * Checks a passkey sign-in (or, with `userId`, that user confirming it's them). Returns the
	 * user, `unknown` when the passkey isn't (or no longer) registered here, or null when the
	 * check failed. Failures wait out the penalty.
	 */
	async function finishAuthentication(
		response: AuthenticationResponseJSON,
		userId: string | null = null
	) {
		const result = await checkAuthentication(response, userId);
		if (result === null || result === 'unknown') await ctx.penalty();
		return result;
	}

	async function checkAuthentication(response: AuthenticationResponseJSON, userId: string | null) {
		const challenge = takeChallenge(userId);
		if (!challenge) return null;
		const row = await store.passkeys.byCredentialId(response.id);
		if (!row) return 'unknown' as const;
		if (userId && row.userId !== userId) return null;
		// e.g. a disabled login: `users.byId` decides who may sign in
		const user = await ctx.config.users.byId(row.userId);
		if (!user) return null;
		const { data } = row;

		const { rpID, origin } = relyingParty();
		const result = await verifyAuthenticationResponse({
			response,
			expectedChallenge: challenge,
			expectedOrigin: origin,
			expectedRPID: rpID,
			requireUserVerification: true,
			credential: {
				id: row.credentialId,
				publicKey: isoBase64URL.toBuffer(data.publicKey),
				counter: data.counter,
				transports: data.transports
			}
		}).catch(() => null);
		if (!result?.verified) return null;

		const { newCounter, credentialBackedUp } = result.authenticationInfo;
		await store.passkeys.update(row.id, {
			data: { ...data, counter: newCounter, backedUp: credentialBackedUp },
			lastUsedAt: new Date()
		});
		return user;
	}

	return {
		relyingParty,
		userHandle,
		list,
		rename,
		remove,
		removeAll,
		counts,
		signalInfo,
		registrationOptions,
		finishRegistration,
		authenticationOptions,
		finishAuthentication
	};
}
