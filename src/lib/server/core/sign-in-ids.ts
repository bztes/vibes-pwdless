/** The sign-in id: what users type into the sign-in form (email, phone, …). The lib only passes it on to `users.find`. */
import * as v from 'valibot';

const emailSchema = v.pipe(v.string(), v.rfcEmail(), v.maxLength(254));

/** Default `users.normalize`: trimmed, not empty. */
export function trimSignInId(input: string) {
	return input.trim() || null;
}

/** A `users.normalize` for email addresses: trimmed and lowercased, or null if it isn't one. */
export function normalizeEmail(input: string) {
	const email = input.trim().toLowerCase();
	return v.is(emailSchema, email) ? email : null;
}
