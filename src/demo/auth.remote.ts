import { command, form, query } from '$app/server';
import { invalid } from '@sveltejs/kit';
import * as v from 'valibot';
import { createRemotes, normalizeEmail } from '#lib/server/index.js';
import { auth, outbox, users } from './auth.server.js';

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

export const getOutbox = query(() => outbox);

/**
 * The app's own: changing the email (the lib doesn't know where users keep it). A security change
 * like adding a passkey: it needs a recent sign-in or confirmation, so a stolen session can't
 * redirect the sign-in links, signs out everywhere else and tells the old address.
 * `{ confirm: true }` means: ask to confirm it's them, then submit again.
 */
export const changeEmail = form(
	v.object({
		email: v.pipe(v.string(), v.transform(normalizeEmail), v.string('Enter a valid email address'))
	}),
	async ({ email }, issue) => {
		const me = auth.requireUser();
		if (email === me.email) return { confirm: false, changed: false };
		const other = [...users.values()].find((u) => u.email === email);
		if (other) invalid(issue.email('Another login has this email'));
		if (!auth.isRecentlyVerified()) return { confirm: true, changed: false };

		const old = me.email;
		users.get(me.id)!.email = email;
		await auth.signOutEverywhere(me.id, auth.currentSessionId() ?? undefined);
		outbox.unshift({
			to: old,
			subject: 'Your email address was changed',
			text: `The email address of your Pwdless demo login was changed to ${email}. Sign-in links now go there. If you did not do this, contact your admin.`,
			sentAt: new Date()
		});
		void getMe().refresh();
		return { confirm: false, changed: true };
	}
);
