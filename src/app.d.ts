// See https://svelte.dev/docs/kit/types#app.d.ts
import type { AuthLocals } from '#lib/server/index.js';
import type { DemoUser } from './demo/auth.server.js';

declare global {
	namespace App {
		// `user` and `session`, set by auth.handle
		// eslint-disable-next-line @typescript-eslint/no-empty-object-type
		interface Locals extends AuthLocals<DemoUser> {}
	}
}

export {};
