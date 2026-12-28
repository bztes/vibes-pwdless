---
'@bztes/vibes-pwdless': minor
---

`createAuth` needs `origin` in production and fails without it, instead of using the request's origin, which may come from the Host header. If your app has `origin: () => ORIGIN ?? getRequestEvent().url.origin`, change it to `origin: () => ORIGIN`. Development still defaults to the request's origin.
