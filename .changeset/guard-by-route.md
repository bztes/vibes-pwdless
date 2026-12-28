---
'@bztes/vibes-pwdless': minor
---

`auth.handle()` guards every request to a page's route: its data, form actions and a `+server` next to it, whatever the method or `Accept` header. Before, signed-out clients could get the page by not asking for html. If a `+server` next to a page checks the login itself, list the route in `public` and check the login in the page, too.
