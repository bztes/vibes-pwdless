---
'@bztes/vibes-pwdless': patch
---

A passkey id that is already registered can't be registered again, which could break the sign-in of the login that has it. Make `credential.key` unique in your schema, too.
