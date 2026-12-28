---
'@bztes/vibes-pwdless': minor
---

`auth.handle()` guards every request to a page, including form actions, whatever its `Accept` header says. Before, signed-out clients that didn't ask for html got the page. A route with both `+page` and `+server` is now guarded too: list it in `public` if its `+server` checks the login itself.
