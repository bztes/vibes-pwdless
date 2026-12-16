export { createAuth, type Auth, type GuardOptions } from './auth.js';
export { createRemotes, type AuthRemotes, type KitRemotes } from './remotes.js';
export {
	memoryStore,
	type AuthStore,
	type LoginTokenRecord,
	type PasskeyRecord,
	type SessionRecord
} from './store.js';
export type { AuthConfig, AuthLocals, AuthUser, CurrentSession } from './core/context.js';
export type { Channel, PasskeyData, PasskeyInfo, SendResult, SignalInfo } from '../types.js';
export { defaultMessages, type Message, type Messages } from './core/messages.js';
export { normalizeEmail, trimSignInId } from './core/sign-in-ids.js';
export { hashToken, newToken, safeNext, withNext } from './core/tokens.js';
export { ExpiringMap, Throttle } from './core/throttle.js';
