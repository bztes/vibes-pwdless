# @bztes/vibes-pwdless

## 0.2.0

### Minor Changes

- [`d3e3e85`](https://github.com/bztes/vibes-pwdless/commit/d3e3e8578079e9095130c606fce5186a488e8acb) Thanks [@bztes](https://github.com/bztes)! - `auth.handle()` guards every request to a page's route: its data, form actions and a `+server` next to it, whatever the method or `Accept` header. Before, signed-out clients could get the page by not asking for html. If a `+server` next to a page checks the login itself, list the route in `public` and check the login in the page, too.

- [`709ca70`](https://github.com/bztes/vibes-pwdless/commit/709ca708fa74b5faa6ff997db4f631fe07f07d64) Thanks [@bztes](https://github.com/bztes)! - `createAuth` needs `origin` in production and fails without it, instead of using the request's origin, which may come from the Host header. If your app has `origin: () => ORIGIN ?? getRequestEvent().url.origin`, change it to `origin: () => ORIGIN`. Development still defaults to the request's origin.

- [`d3e3e85`](https://github.com/bztes/vibes-pwdless/commit/d3e3e8578079e9095130c606fce5186a488e8acb) Thanks [@bztes](https://github.com/bztes)! - New `auth.sendSignInIdCode` and `auth.checkSignInIdCode` prove that a new sign-in id belongs to the user. Apps that let users change their email or phone number should use them before switching to it, see the README.

- [`709ca70`](https://github.com/bztes/vibes-pwdless/commit/709ca708fa74b5faa6ff997db4f631fe07f07d64) Thanks [@bztes](https://github.com/bztes)! - `/` in `public` and `guestOnly` is only the start page. Before, it matched every page, so `public: ['/']` opened the whole app. For that, use `guard: false`.

### Patch Changes

- [`d3e3e85`](https://github.com/bztes/vibes-pwdless/commit/d3e3e8578079e9095130c606fce5186a488e8acb) Thanks [@bztes](https://github.com/bztes)! - Confirmation codes allow 5 tries even when the guesses are sent at the same time.

- [`709ca70`](https://github.com/bztes/vibes-pwdless/commit/709ca708fa74b5faa6ff997db4f631fe07f07d64) Thanks [@bztes](https://github.com/bztes)! - Asking for a sign-in link takes half a second, so the time doesn't tell whether an address has a login.

- [`852b2f6`](https://github.com/bztes/vibes-pwdless/commit/852b2f6649108ad0010cfcd5083b9bc1750c2da0) Thanks [@bztes](https://github.com/bztes)! - `requireUser` redirects to the sign-in page in queries during rendering instead of failing.

- [`b1017e8`](https://github.com/bztes/vibes-pwdless/commit/b1017e8dbdae748c3e5f2387ef06d5d5037a753c) Thanks [@bztes](https://github.com/bztes)! - `safeNext` rejects paths with control characters or backslashes, which could redirect to another site after signing in.

- [`709ca70`](https://github.com/bztes/vibes-pwdless/commit/709ca708fa74b5faa6ff997db4f631fe07f07d64) Thanks [@bztes](https://github.com/bztes)! - A passkey id that is already registered can't be registered again, which could break the sign-in of the login that has it. Make `credential.key` unique in your schema, too.

- [`8edfcda`](https://github.com/bztes/vibes-pwdless/commit/8edfcda854df9c093eeeae8965d47f7c347ae435) Thanks [@bztes](https://github.com/bztes)! - Update dependencies.

## 0.1.0

### Minor Changes

- [`7eda848`](https://github.com/bztes/vibes-pwdless/commit/7eda84831169b9fa135816794d5ea91641c4b27d) Thanks [@bztes](https://github.com/bztes)! - First release: passkeys, sign-in links and "confirm it's you" for SvelteKit apps, with a drizzle store for sqlite and postgres and headless client helpers.
