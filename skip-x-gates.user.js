// ==UserScript==
// @name         Skip X Gates
// @namespace    local.skip-x-gates
// @version      2.16.0
// @description  On a "paste the X post link to continue" gate, jump straight to the content it's hiding. Known gate sites unlock automatically; run it from the menu on any other.
// @author       fahimscirex
// @homepageURL  https://github.com/fahimscirex/skip-x-gates
// @updateURL    https://raw.githubusercontent.com/fahimscirex/skip-x-gates/main/skip-x-gates.user.js
// @downloadURL  https://raw.githubusercontent.com/fahimscirex/skip-x-gates/main/skip-x-gates.user.js
// @match        *://*/*
// @run-at       document-idle
// @grant        GM_registerMenuCommand
// ==/UserScript==

/*
 * Why this is on-demand (a menu command), not automatic
 * -----------------------------------------------------
 * These gates live on many domains and look different, so auto-running on every
 * page would mean parsing all JS everywhere and risking a wrong redirect on a
 * real site. Instead you click "Unlock this gate" from your userscript manager's
 * menu ONLY when you're looking at a gate. It then tries, in order, the three
 * things these gates actually do with the content they pretend to protect.
 *
 * Observed patterns (all are client-side theater - the content is already
 * reachable; the "paste your post / follow me" step guards nothing real):
 *   1. Fixed redirect baked in the JS        -> location.assign("https://…")  or  var u="…";location.replace(u)
 *   2. Files served openly at a listed path  -> /resources/<slug>/ , /res/<id>/guide , download links
 *   3. Gate unlocks in-page after any valid   -> submit a synthetic post link using the creator handle
 *      post link from the creator's handle       shown on the page, let the site reveal it itself
 *
 * If none works (e.g. a backend that checks a specific real post id and hides
 * its file path), it prints what it found to the console so you can finish by hand.
 */

(function () {
  'use strict';

  const abs = (u) => { try { return new URL(u, location.href).href; } catch { return null; } };
  const FRAMED = window.top !== window;
  // Sandboxed embeds (e.g. Muse share pages) cannot navigate top themselves; ask the top frame to relay.
  function openContent(url) {
    if (!FRAMED) { location.href = url; return; }
    try { window.top.postMessage({ __skipXGates: true, url }, '*'); } catch {}
  }
  if (!FRAMED && /(^|\.)muse\.ai$/.test(location.hostname)) {
    window.addEventListener('message', (ev) => {
      const d = ev.data;
      if (!d || d.__skipXGates !== true || typeof d.url !== 'string' || !/^https?:\/\//.test(d.url)) return;
      location.href = d.url;
    });
  }

  // Collect same-origin script text, following relative ES-module imports (so data modules
  // like drops.js, which hold the content paths, are included).
  async function gatherScripts() {
    const seen = new Set();
    const parts = [];
    async function pull(url) {
      if (seen.has(url) || seen.size > 40) return;
      seen.add(url);
      let text;
      try { if (new URL(url).origin !== location.origin) return; text = await fetch(url).then((r) => r.text()); } catch { return; }
      parts.push(text);
      for (const m of [...text.matchAll(/(?:from|import)\s*["'`](\.[^"'`]+)["'`]|import\(\s*["'`](\.[^"'`]+)["'`]\s*\)/g)].slice(0, 20)) {
        try { await pull(new URL(m[1] || m[2], url).href); } catch {}
      }
    }
    for (const s of document.querySelectorAll('script:not([src])')) parts.push(s.textContent || '');
    for (const s of document.querySelectorAll('script[src]')) { try { if (new URL(s.src).origin === location.origin) await pull(s.src); } catch {} }
    return parts.join('\n');
  }

  // Pattern 1: find where the gate redirects you - literal or via a string variable.
  function findRedirect(text) {
    let m =
      text.match(/location\s*\.\s*(?:assign|replace)\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/) ||
      text.match(/location\s*\.\s*href\s*=\s*["'`]([^"'`]+)["'`]/);
    if (m) return abs(m[1]);

    const vm =
      text.match(/location\s*\.\s*(?:assign|replace)\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/) ||
      text.match(/location\s*\.\s*href\s*=\s*([A-Za-z_$][\w$]*)\b/);
    if (vm) {
      const around = text.slice(Math.max(0, vm.index - 1200), vm.index + 1200);
      const def = around.match(new RegExp('\\b' + vm[1] + '\\s*=\\s*["\'`]([^"\'`]+)["\'`]'));
      if (def) return abs(def[1]);
    }
    const named = text.match(/\b(?:UNLOCK_URL|unlockUrl|REDIRECT_URL|redirectUrl|DESTINATION_URL|destinationUrl|TARGET_URL|targetUrl|LINK_URL|linkUrl|CONTENT_URL|contentUrl)\b\s*=\s*["'`](https?:\/\/[^"'`]+)["'`]/i);
    if (named) return abs(named[1]);
    return null;
  }

  const GATE_TEXT = /paste the link|paste a post link|post brought you here|unlock the file|unlock the vault|follow to unlock|the link is ready|which post|get the resources|get your resource|get the file|2-step access gate|complete both steps|finish the steps to unlock/i;

  // Is this URL actually the hidden content (not a gate page, API stub, or 404)?
  // Cross-origin can't be CORS-checked, so an external redirect is taken at face value
  // (that's the genuine destination for fixed-redirect gates like endless.app/radar).
  async function isContent(url) {
    let o; try { o = new URL(url); } catch { return false; }
    if (!/^https?:$/.test(o.protocol)) return false;
    if (o.origin !== location.origin) return true;
    try {
      const r = await fetch(url);
      if (r.status !== 200) return false;
      if ((r.headers.get('content-type') || '').includes('text/html')) return !GATE_TEXT.test(await r.text());
      return true;
    } catch { return false; }
  }

  // A real download file: served 200 and NOT html (an SPA catch-all returns its page as html for any path).
  async function isFile(url) {
    try { const r = await fetch(url); return r.status === 200 && !(r.headers.get('content-type') || '').includes('text/html'); } catch { return false; }
  }

  // Pattern 2: candidate openly-served content paths, from the JS and the DOM.
  function candidatePaths(text) {
    const c = new Set();
    for (const m of text.matchAll(/slug\s*[:=]\s*["'`]([a-z0-9][a-z0-9-]+)["'`]/gi)) c.add('/resources/' + m[1] + '/');
    for (const m of text.matchAll(/["'`](\/(?:resources?|files?|downloads?|guide|dl|material)\/[^"'`\s)<>]+)["'`]/gi)) c.add(m[1]);
    for (const a of document.querySelectorAll('a[href]')) {
      const h = a.getAttribute('href') || '';
      if (/\.(pdf|zip|mp4|mov|epub|csv|glb|png|jpe?g)(\?|#|$)/i.test(h) || /\/(resources?|files?|downloads?|guide)\//i.test(h)) c.add(h);
    }
    return [...c].map(abs).filter((u) => u && new URL(u).origin === location.origin && u !== location.href).slice(0, 20);
  }

  async function firstOpenPath(text) {
    for (const u of candidatePaths(text)) if (await isContent(u)) return u;
    return null;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Pattern 2b: a client-side catalog of openly-served download files (e.g. damkit's DROPS map):
  // file:"name.ext" values served at the site root, or bundled per resource under /resources/<slug>/
  // (slide/video/resource catalogs). We can't tell which post you came from, so list them all.
  async function catalogFiles(text) {
    const set = new Set();
    const add = (u) => { const a = abs(u); try { if (a && new URL(a).origin === location.origin) set.add(a); } catch {} };
    for (const m of text.matchAll(/["'`]([^"'`]+?\.(?:pdf|zip|md|mp4|mov|epub|glb|docx|pptx|xlsx|key))["'`]/gi)) add(m[1]);
    const slugRe = /\bslug\s*[:=]\s*["'`]([a-z0-9][a-z0-9-]+)["'`]/gi;
    const slugs = [...text.matchAll(slugRe)];
    slugs.forEach((m, i) => {
      const chunk = text.slice(m.index, slugs[i + 1] ? slugs[i + 1].index : text.length);
      for (const f of chunk.matchAll(/["'`]((?!https?:|\/|media:|data:|#)[^"'`\s]+?\.(?:pdf|zip|md|mp4|mov|epub|glb|docx|pptx|xlsx|key))["'`]/gi)) {
        add('/resources/' + m[1] + '/' + f[1]);
      }
    });
    // Ignore the page's own background/hero media - it's not a downloadable catalog file.
    const media = new Set();
    for (const el of document.querySelectorAll('video[src], audio[src], video source[src], audio source[src]')) {
      const u = abs(el.getAttribute('src') || ''); if (u) media.add(u);
    }
    const isArchive = (u) => /\.(?:zip|pdf|epub|docx|pptx|xlsx|key)(?:[?#]|$)/i.test(u);
    const list = [...set].sort((a, b) => (isArchive(b) ? 1 : 0) - (isArchive(a) ? 1 : 0));
    const out = [];
    for (const u of list.slice(0, 30)) if (!media.has(u) && await isFile(u)) out.push(u);
    return out;
  }

  function showFileList(files) {
    const name = (u) => { try { return decodeURIComponent(u.split('/').pop().split('?')[0]); } catch { return u; } };
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#111;color:#eee;font:16px/1.6 system-ui,sans-serif;padding:28px;overflow:auto';
    box.innerHTML = '<h2 style="margin:0 0 6px">Unlocked files (' + files.length + ')</h2>' +
      '<p style="opacity:.65;margin:0 0 18px">The content was not tied to one post, so here is everything.</p>';
    for (const u of files) {
      const a = document.createElement('a');
      a.href = u; a.setAttribute('download', name(u)); a.textContent = '⬇  ' + name(u);
      a.style.cssText = 'display:block;color:#7cc4ff;margin:8px 0;text-decoration:none';
      box.append(a);
    }
    const close = document.createElement('button');
    close.textContent = 'Close';
    close.style.cssText = 'position:fixed;top:18px;right:18px;padding:6px 14px;cursor:pointer';
    close.onclick = () => box.remove();
    box.append(close);
    document.documentElement.append(box);
  }

  // Pattern 3 + 5: satisfy the gate's own steps. Submit a synthetic valid post link for the
  // creator handle shown on the page, and flip a "Follow me" step by clicking it with the X tab
  // suppressed and simulating the return visit. Nothing is actually followed - these are
  // unverified client flags. Returns true if it acted.
  async function satisfyGate(scriptText) {
    let acted = false;
    let submitBtn = null;
    const input = document.querySelector('input[type="url"]') || document.querySelector('form input') ||
      [...document.querySelectorAll('input')].find((i) => /x\.com|twitter|\/status\/|post link/i.test((i.placeholder || '') + '|' + (i.getAttribute('aria-label') || '') + '|' + (i.name || '')));
    if (input) {
      const a = document.querySelector('a[href*="x.com/"], a[href*="twitter.com/"]');
      const hint = (input.placeholder || '') + '|' + (input.getAttribute('aria-label') || '');
      const handle = (hint.match(/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})/) || [])[1] ||
                     (a && a.href.match(/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})/) || [])[1] ||
                     (document.body.innerText.match(/@([A-Za-z0-9_]{1,15})/) || [])[1] || 'i';
      const postId = ((scriptText || '').match(/\bPOST_ID\b\s*[:=]\s*["'`]?(\d{8,})/i) || [])[1];
      // Some gates accept any creator post at/after a FLOOR timestamp id (checked again server-side), so the floor id itself parses.
      const floorId = ((scriptText || '').match(/\bFLOOR\b\s*[:=]\s*["'`]?(\d{8,})/i) || [])[1];
      // A real link already in the field beats a synthetic one: some gates prefill it
      // (?post= param) and check it server-side against mapped post ids (atlasscales.app /api/find).
      const isRealPostLink = (v) => /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]+\/status\/\d{5,}(?:\/(?:photo|video)\/\d+)?\/?$/i.test(v || '') && !/\/status\/0+(?:\/(?:photo|video)\/\d+)?\/?$/i.test(v || '');
      const urlPost = (new URLSearchParams(location.search).get('post') || '').trim();
      const existing = isRealPostLink(urlPost) ? urlPost : (input.value || '').trim();
      const link = isRealPostLink(existing) ? existing : 'https://x.com/' + handle + '/status/' + (postId || floorId || '1950000000000000000');
      if (link !== existing) {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, link);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const form = input.closest('form');
      if (form) (form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      else {
        const btn = [...document.querySelectorAll('button, [role="button"]')].find((b) => !b.disabled && /^(get|unlock|continue|next|submit|open|go|verify|check)\b/i.test((b.textContent || '').trim())) ||
          (input.parentElement && input.parentElement.querySelector('button'));
        if (btn) { submitBtn = btn; btn.click(); }
      }
      acted = true;
      await sleep(400);
    }
    const followLike = (b) => {
      const t = (b.textContent || '').trim();
      return /^(follow\b|join\b|already joined|mark .*done)/i.test(t) ||
        [...b.querySelectorAll('span, div')].some((s) => /^follow$/i.test((s.textContent || '').trim()));
    };
    const clickNoNav = (el) => {
      const orig = window.open;
      const stopNav = (e) => { if (e.target && e.target.closest && e.target.closest('a')) e.preventDefault(); };
      window.open = () => ({ closed: false, focus() {}, close() {}, blur() {} }); // don't actually open X/Telegram
      window.addEventListener('click', stopNav, true);
      try { el.click(); } finally { window.removeEventListener('click', stopNav, true); window.open = orig; }
    };
    // Confirmation checkboxes ("I followed @…", "I joined the channel") enable after the link click.
    const confirmToggles = () => [...document.querySelectorAll('[role="checkbox"], input[type="checkbox"]')].filter((b) => {
      if (b.disabled || b.getAttribute('aria-disabled') === 'true') return false;
      if (b.checked || b.getAttribute('aria-checked') === 'true') return false;
      const id = (b.id || '').replace(/["\\]/g, '\\$&');
      const label = (id && document.querySelector('label[for="' + id + '"]')) || b.closest('label');
      const text = ((label && label.textContent) || b.getAttribute('aria-label') || '').trim();
      return /follow|join/i.test(text);
    });
    // freedom-from-porn.vercel.app wizard (ids reg/uid/submituid/next): Register click only
    // sets a timestamp, and any 8-9 char UID passes - both steps are unverified client flags.
    const wizReg = document.getElementById('reg');
    const wizUid = document.getElementById('uid');
    const wizNext = document.getElementById('next');
    const isWizard = !!(wizReg && wizUid && document.getElementById('submituid') && wizNext);
    if (isWizard) {
      clickNoNav(wizReg);
      await sleep(150);
      wizNext.click();
      await sleep(150);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(wizUid), 'value').set.call(wizUid, '12345678');
      wizUid.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('submituid').click();
      acted = true;
      await sleep(150);
      wizNext.click();
      await sleep(150);
    }
    let socialActed = false;
    const seen = new Set();
    for (let n = 0; n < 4; n++) {
      const link = [...document.querySelectorAll('button, a')].find((b) => {
        if (!followLike(b)) return false;
        const key = (b.getAttribute('href') || '') + '|' + (b.textContent || '').trim();
        return !seen.has(key);
      });
      if (!link) break;
      seen.add((link.getAttribute('href') || '') + '|' + (link.textContent || '').trim());
      clickNoNav(link);
      socialActed = true;
      for (const vis of ['hidden', 'visible']) { // simulate leaving to X and returning
        try { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis }); } catch {}
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event(vis === 'hidden' ? 'blur' : 'focus'));
      }
      await sleep(150);
      for (const cb of confirmToggles()) { cb.click(); await sleep(100); }
      // Manual escape hatch ("I followed, continue") shown after too-fast simulated returns:
      // clicking it passes the step, then the page itself fetches its pass cookie and navigates - wait for that instead of racing its Open anchor.
      const manual = [...document.querySelectorAll('button, a')].find((b) => !b.disabled && !b.hidden && b.getAttribute('aria-disabled') !== 'true' && /^(i (?:followed|already followed)|already followed|done following)\b/i.test((b.textContent || '').trim()));
      if (manual) { manual.click(); socialActed = true; await sleep(3500); }
      await sleep(150);
    }
    if (isWizard && socialActed) {
      wizNext.click();
      await sleep(150);
      const origOpen = window.open;
      window.open = () => ({ closed: false, focus() {}, close() {}, blur() {} });
      try { wizNext.click(); } finally { window.open = origOpen; }
      await sleep(200);
    }
    acted = acted || socialActed;
    if (socialActed) {
      // Some follow gates then require clicking an enabled "Enter" / "Open" button (after a timer or once all steps are checked).
      for (let i = 0; i < 8; i++) {
        await sleep(500);
        const toggles = confirmToggles();
        if (toggles.length) { toggles[0].click(); continue; }
        const caps = [...document.querySelectorAll('button, a, [role="button"]')].filter((b) =>
          b !== submitBtn && (b.tagName !== 'BUTTON' || !b.disabled) && b.getAttribute('aria-disabled') !== 'true' &&
          !(b.tagName === 'A' && /^https?:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com(?:\/|$)|^https?:\/\/(?:t\.me|telegram\.(?:me|org))(?:\/|$)/i.test(b.href || '')) &&
          /^(enter|open|unlock|continue|get|download)\b/i.test((b.textContent || '').trim()));
        const enterBtn = caps.find((b) => /^(enter|open|download)\b/i.test((b.textContent || '').trim())) || caps[0];
        if (enterBtn) {
          if (enterBtn.tagName === 'A' && enterBtn.href && enterBtn.hasAttribute('download')) enterBtn.click();
          else if (enterBtn.tagName === 'A' && enterBtn.href) openContent(enterBtn.href);
          else { enterBtn.click(); await sleep(400); }
          break;
        }
      }
    }
    return acted;
  }

  // Pattern 4: the "colle" overlay engine (powers tivollem.com, pamelys.com and siblings):
  // a #colle overlay with data-fid, validated by POST /api/r/<fid>/colle. Any well-formed
  // post link returns {ok:true}; "open" just removes the overlay (revealing/redirecting to the
  // content), and the "follow me" step is honor-system telemetry. So: clear step 1, drop overlay.
  async function colleEngineUnlock(scriptText) {
    const P = document.getElementById('colle');
    const fid = P && P.getAttribute('data-fid');
    if (!P || !fid) return false;
    // The API base differs per deployment (/api/r/ vs /espace/api/r/) - read it from the page's own fetch call.
    const m = scriptText.match(/fetch\(\s*["'`](\/[^"'`]*?\/)["'`]\s*\+\s*encodeURIComponent\(\s*fid/);
    const base = m ? m[1] : '/api/r/';
    const body = JSON.stringify({ lien: 'https://x.com/i/status/1950000000000000000', src: P.getAttribute('data-src') || '', apercu: false });
    try {
      const r = await fetch(base + encodeURIComponent(fid) + '/colle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body });
      const j = await r.json().catch(() => ({}));
      if (!j.ok && r.status < 500) return false; // server rejected the link
    } catch {}
    P.remove();
    document.documentElement.classList.remove('colle-on');
    return true;
  }

  function report(text, auto) {
    const urls = [...new Set((text.match(/https?:\/\/[^"'`\s)<>]+/g) || []).filter((u) => !/w3\.org|schema\.org|react|googleapis|gstatic|fonts\.|_next|\.js(\?|$)|\.css/.test(u)))];
    console.log('[unlock-gate] no automatic unlock found. Candidates:', { openPaths: candidatePaths(text), externalUrls: urls.slice(0, 30) });
    if (!auto) alert("Couldn't auto-unlock this one. Candidate links were logged to the console (open DevTools → Console).");
  }

  async function unlock(auto) {
    const text = await gatherScripts();

    const redirect = findRedirect(text);
    if (redirect && redirect !== location.href && await isContent(redirect)) { openContent(redirect); return; }

    const open = await firstOpenPath(text);
    if (open) { openContent(open); return; }

    if (await colleEngineUnlock(text)) return;

    // atlasscales.app: the shared bundle ships other routes' open zips, which would hijack
    // the ladder here; its gated resource only comes from the /api/find + follow-click flow.
    const files = /(^|\.)atlasscales\.app$/.test(location.hostname) ? [] : await catalogFiles(text);
    if (files.length === 1) { openContent(files[0]); return; }
    if (files.length > 1) { showFileList(files); return; }

    if (await satisfyGate(text)) {
      setTimeout(() => { if (GATE_TEXT.test(document.body.innerText) || /\blocked\b/i.test(document.body.innerText)) report(text, auto); }, 2500);
      return;
    }
    report(text, auto);
  }

  // Known gate sites that should unlock without a click.
  const KNOWN_HOSTS = ['whatshouldipost.net', 'tivollem.com', 'pamelys.com', 'itsmarinasid.pages.dev', 'damkit.pages.dev', 'linkedin-outbound-playbook.lovable.app', 'lp.localrank.so', 'cratox-workkit.pages.dev', 'freeaivault.pages.dev', 'cf.metaaiusercontent.com', 'agentchad.io', 'leon-ugc-kit.pages.dev', 'manga-vault.surge.sh', 'web3righteousness.com', 'atlasscales.app', 'freedom-from-porn.vercel.app', 'fck-bloomberg.pages.dev'];
  const isKnownHost = () => KNOWN_HOSTS.some((h) => location.hostname === h || location.hostname.endsWith('.' + h));
  // Does this page actually show the gate (so we don't auto-fire on the content page afterwards)?
  function gateInput() {
    return document.querySelector('#colle[data-fid]') ||
      document.querySelector('input[type="url"]') ||
      [...document.querySelectorAll('input')].find((i) => /x\.com|twitter|\/status\/|post link/i.test((i.placeholder || '') + '|' + (i.getAttribute('aria-label') || '') + '|' + (i.name || ''))) ||
      [...document.querySelectorAll('a, button')].find((b) => /^(follow\b|join\b|already joined)/i.test((b.textContent || '').trim()));
  }

  // Manual trigger, available on every top-level page.
  if (window.top === window) {
    if (typeof GM_registerMenuCommand === 'function') GM_registerMenuCommand('🔓 Unlock this gate', () => unlock(false));
    else window.__unlockGate = () => unlock(false); // no menu API: call window.__unlockGate() from the console
  }

  // Automatic: on a known gate host (or any page running the "colle" engine), unlock on load.
  if (isKnownHost() || document.querySelector('#colle[data-fid]')) {
    let tries = 0;
    const run = async () => {
      while (tries++ < 5) {
        if (gateInput()) {
          await unlock(true);
          if (!gateInput()) return;
        }
        await sleep(tries === 1 ? 250 : 800); // wait for late-hydrating SPAs; retry if hydration swallowed the events
      }
    };
    run();
  }
})();
