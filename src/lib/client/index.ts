export { PasskeyLogin, forgetPasskey, type PasskeyLoginOptions } from './passkey-login.svelte.js';
export { PasskeyManager } from './passkey-manager.svelte.js';
export { ConfirmIdentity } from './confirm-identity.svelte.js';
export { LinkRequest } from './link-request.svelte.js';
export {
	authError,
	defaultClientMessages,
	type AuthError,
	type AuthErrorCode,
	type ClientMessages
} from './errors.js';
export { guessDeviceName } from './device.js';
export type {
	ConfirmIdentityRemotes,
	Channel,
	PasskeyLoginRemotes,
	PasskeyManagerRemotes
} from './types.js';
