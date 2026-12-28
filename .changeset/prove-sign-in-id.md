---
'@bztes/vibes-pwdless': minor
---

New `auth.sendSignInIdCode` and `auth.checkSignInIdCode` prove that a new sign-in id belongs to the user. Apps that let users change their email or phone number should use them before switching to it, see the README.
