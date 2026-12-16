import { auth } from './demo/auth.server.js';

export const handle = auth.handle({ public: ['/login/link', '/outbox'] });
