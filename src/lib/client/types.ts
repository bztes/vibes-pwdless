import type {
	AuthenticationResponseJSON,
	PublicKeyCredentialCreationOptionsJSON,
	PublicKeyCredentialRequestOptionsJSON,
	RegistrationResponseJSON
} from '@simplewebauthn/browser';
import type { Channel, SignalInfo } from '../types.js';

export type { Channel };

/**
 * The remote functions the helpers call: pass the ones the app exported from
 * `createRemotes(…)`. Typed loosely, so plain functions work too (e.g. in tests).
 */
type Call<In, Out> = (arg: In) => Promise<Out>;
type Call0<Out> = () => Promise<Out>;

export type PasskeyLoginRemotes = {
	startPasskeyLogin: Call0<PublicKeyCredentialRequestOptionsJSON>;
	finishPasskeyLogin: Call<
		{ response: AuthenticationResponseJSON; to?: string },
		{ location: string }
	>;
};

export type PasskeyManagerRemotes = {
	startPasskeyRegistration: Call0<PublicKeyCredentialCreationOptionsJSON>;
	finishPasskeyRegistration: Call<{ name: string; response: RegistrationResponseJSON }, void>;
	renamePasskey: Call<{ id: string; name: string }, void>;
	deletePasskey: Call<string, SignalInfo>;
};

export type ConfirmIdentityRemotes = {
	startPasskeyConfirm: Call0<PublicKeyCredentialRequestOptionsJSON>;
	finishPasskeyConfirm: Call<AuthenticationResponseJSON, void>;
	sendConfirmCode: Call0<{ channel: Channel }>;
	confirmWithCode: Call<string, void>;
};
