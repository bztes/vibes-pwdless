/**
 * Every text the server side sends or shows. Override any of them in `createAuth({ messages })`,
 * e.g. to translate them.
 */

export type Message = { subject: string; text: string };

export type Messages = {
	loginLinkMessage: (p: {
		appName: string;
		link: string;
		loginUrl: string;
		minutes: number;
	}) => Message;
	confirmCodeMessage: (p: { appName: string; code: string; minutes: number }) => Message;
	/** Goes to a new sign-in id, maybe someone else's, before the user can switch to it. */
	signInIdCodeMessage: (p: { appName: string; code: string; minutes: number }) => Message;

	tooManyLinks: (minutes: number) => string;
	tooManyCodes: (minutes: number) => string;
	linkUsedUp: string;
	wrongCode: string;
	passkeyNotVerified: string;
	passkeyNotAdded: string;
	notLoggedIn: string;
	invalidSignInId: string;
	passkeyNameMissing: string;
	passkeyNameTooLong: string;
};

export const defaultMessages: Messages = {
	loginLinkMessage: ({ appName, link, loginUrl, minutes }) => ({
		subject: 'Your sign-in link',
		text: `Open this link to sign in to ${appName}:\n\n${link}\n\nIt works once and expires in ${minutes} minutes. For a new one, go to ${loginUrl}. If you did not ask for it, ignore this message.`
	}),
	confirmCodeMessage: ({ appName, code, minutes }) => ({
		subject: `Your confirmation code: ${code}`,
		text: `Your code to confirm it's you in ${appName} is:\n\n${code}\n\nIt expires in ${minutes} minutes. If you did not ask for it, someone may be using your session: sign out on that device.`
	}),
	signInIdCodeMessage: ({ appName, code, minutes }) => ({
		subject: `Your confirmation code: ${code}`,
		text: `Your code to sign in to ${appName} with this address from now on is:\n\n${code}\n\nIt expires in ${minutes} minutes. If you did not ask for it, ignore this message and give the code to no one.`
	}),

	tooManyLinks: (m) => `Too many sign-in links. Try again in ${m} min.`,
	tooManyCodes: (m) => `Too many codes. Try again in ${m} min.`,
	linkUsedUp: 'This link is used up or expired. Ask for a new one.',
	wrongCode: 'Wrong or expired code',
	passkeyNotVerified: 'The passkey could not be verified',
	passkeyNotAdded: 'The passkey could not be verified. Try again.',
	notLoggedIn: 'Not logged in',
	invalidSignInId: 'Check what you entered',
	passkeyNameMissing: 'Give the passkey a name',
	passkeyNameTooLong: 'At most 60 characters'
};
