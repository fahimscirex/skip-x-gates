# Skip X Gates

Skips "paste the X post link to unlock" (and "follow me to unlock") pages and drops
you straight onto the content they're hiding.

**TL;DR** - Known gate sites unlock on their own. On any other gate, one click.
Userscript + browser extension. No paywall or login is defeated; these gates are fake.

---

## Install

### Userscript (fastest)

1. Install **Tampermonkey** or **Violentmonkey**.
2. **[Install Skip X Gates](https://raw.githubusercontent.com/fahimscirex/skip-x-gates/main/skip-x-gates.user.js)** → click **Install** when your userscript manager opens.
3. Done. Known sites unlock on load. Elsewhere: userscript menu → **Unlock this gate**.

### Extension

1. `chrome://extensions` → turn on **Developer mode**.
2. **Load unpacked** → pick the `extension/` folder.
3. Done. Known sites unlock on load. Elsewhere: click the toolbar button.

Firefox extension: `about:debugging` → **Load Temporary Add-on** → pick `extension/manifest.json`.

---

## Known sites (unlock automatically)

- whatshouldipost.net
- tivollem.com
- pamelys.com
- itsmarinasid.pages.dev
- damkit.pages.dev
- linkedin-outbound-playbook.lovable.app
- lp.localrank.so
- cratox-workkit.pages.dev
- freeaivault.pages.dev
- *.cf.metaaiusercontent.com (Muse share links, e.g. muse.ai/s/…)
- agentchad.io
- leon-ugc-kit.pages.dev
- manga-vault.surge.sh
- web3righteousness.com
- atlasscales.app
- freedom-from-porn.vercel.app
- fck-bloomberg.pages.dev
- …plus any page using the "colle" overlay engine.

Everywhere else it waits for your click.

---

## How it skips the gate

It tries these in order and stops at the first that works:

1. **Redirect** - the destination URL is sitting in the page's own JS. Go there.
2. **Open file/page** - the "locked" file is served at a normal path. Open it.
3. **Colle overlay** - ping the gate's own API with a dummy link, drop the overlay.
4. **File list** - the page ships a list of files. Show them all to download.
5. **Satisfy the steps** - fake the "paste link" + "follow" flags the page checks.
6. **Report** - if nothing works, log what it found to the console.

---

## Why this works

The content is **already in your browser** - a redirect URL in the script, a static
file at a guessable path, or a local flag. The "paste your post / follow me" step
guards nothing. It's a growth trick, not a lock.

### The shapes it has seen

| Shape | What the gate really is | Example |
|---|---|---|
| Fixed redirect | A URL in the JS; any link triggers it | whatshouldipost.net |
| Variable redirect | Same, URL held in a variable | tivollem.com |
| Server post lookup, open bundles | Exact post checked server-side, but each resource ZIP is served openly | itsmarinasid.pages.dev |
| Colle overlay | `#colle` + an API that waves any valid link through | pamelys.com |
| File catalog | A client-side list of open files | damkit.pages.dev |
| localStorage flags | React state behind two unverified flags | the Lovable playbook |
| Server check, open files | Real post check, but files still served openly | lp.localrank.so |
| Client-side regex check | Any post link from the creator's handle passes | cratox-workkit.pages.dev |
| Follow-to-unlock flag | Follow click sets a local flag; Enter button writes localStorage | freeaivault.pages.dev |
| Two-step client flags + `UNLOCK_URL` | Exact post id + Join TG set local flags; target URL is a JS constant | muse.ai/s/… (Muse embed) |
| Honour-system regex gate | Any post link from the handle passes; Follow just starts a 600ms timer | agentchad.io |
| localStorage steps + timer | Post regex, Follow timer (2.5s), then Open reveals the in-page kit | leon-ugc-kit.pages.dev |
| Two-step localStorage flags | Follow card sets a flag; any post link from the handle + Enter writes localStorage | manga-vault.surge.sh |
| Three client-side steps | Post regex, Follow + Telegram link clicks and confirm toggles; one localStorage object per guide | web3righteousness.com |
| Server post lookup + honor-system follow-click | Exact post checked at `/api/find`, but the Follow click itself POSTs `/api/unlock` with no follow verification; `?post=` prefill carries the real link | atlasscales.app |
| Multi-step wizard flags | Paste-link regex, Register click timestamp, any 8-9 char UID and Follow click set local flags; final Next reveals the Open link | freedom-from-porn.vercel.app |
| Server-checked link + manual follow pass | Post id must be the launch post or any creator post at/after a FLOOR id, re-checked at a cookie-setting `/api/pass`; too-fast follow returns surface an "I followed, continue" manual pass | fck-bloomberg.pages.dev |

---

## Add a new site

- **Userscript:** add the host to `KNOWN_HOSTS`.
- **Extension:** add the host to `KNOWN_HOSTS` **and** to `content_scripts.matches` in `manifest.json`.

For a one-off you don't want to add, just use the menu command / toolbar button on it.

---

## Limits

- A gate that checks your **specific** post server-side **and** hides the file with no
  open path can't be bypassed from the browser. It falls back to the console report.
- The follow-step handling only flips **unverified** local flags. It follows no one and
  beats no real server check.

---

## Files

- `skip-x-gates.user.js` - the userscript (auto-unlock on known hosts + menu command).
- `extension/manifest.json`, `extension/background.js`, `extension/unlock.js` - the extension.

The userscript and `extension/unlock.js` hold the same logic, kept in sync by hand.
