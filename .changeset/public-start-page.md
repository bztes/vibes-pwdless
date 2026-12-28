---
'@bztes/vibes-pwdless': minor
---

`/` in `public` and `guestOnly` is only the start page. Before, it matched every page, so `public: ['/']` opened the whole app. For that, use `guard: false`.
