---
'@bztes/vibes-pwdless': patch
---

`safeNext` rejects paths with control characters or backslashes, which could redirect to another site after signing in.
