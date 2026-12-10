# Recipedia: notes for coding agents

Read HANDOFF.md first, in full: what Recipedia is, hosting, services, decisions and the backlog. Then README.md, and pipeline/README.md before any data work. CHANGELOG.md is the detailed record of what each version did.

## Hard rules

- Everything ships to UAT (`docs/uat/`) first. Only Andrew decides when UAT is promoted to prod (`docs/`). Never promote on your own.
- Work on a branch and open a pull request. Don't push to `main` directly.
- This repo is public and `docs/` is served publicly. Never commit secrets, private notes, contact lists or outreach details. Secrets go in a gitignored `.env`.
- Never copy recipe text, steps or ingredient lists from other sites. Facts in our own words; link out and credit the cook.
- New dishes get their tiles from `pipeline/tiler.py` (rebuilt Dec 10; see pipeline/README.md). Adding dishes is still an editorial job: ask Andrew before adding any.
- Never edit `data.json` by hand. Edit `data/source/` and rebuild with `pipeline/build_data.py`.
- Ask Andrew before anything external or hard to undo: sending email, posting, deploying the MCP server, changing Supabase tables, policies or settings, creating accounts, deleting data.
- In Playwright, block Supabase and PostHog with a predicate route (`page.route(u => /supabase|posthog/.test(u.toString()), r => r.abort())`). A glob once failed to block them and test items landed in the real review queue.
- Model-written data (flavor profiles, links, histories, Worth it, tours) are editorial claims. Bulk jobs get a brief, a fixed format, script checks and a sample review before merge.

## Testing

- Run `node tests/smoke.mjs` after UI changes. Also look at screenshots yourself at a ~390x844 phone viewport and at desktop, light and dark. Andrew reviews on an iPhone and wants the phone screen uncluttered.
- Run `python3 pipeline/build_data.py --check` after data changes, and `python3 pipeline/build_pages.py` so the dish pages match.

## Design rules (full spec: DESIGN.md when it is added)

- The plate is still; only the camera moves (eased `cubic-bezier(.16,1,.3,1)`, crossfade under reduced motion). Spin the plate (v51) is the one deliberate exception.
- Region hues are washes (20% at rest, about 62% lit), never solid fills.
- Soy Ink `#1E1B16` is the only filled control color. No pills, no circular swatches, corners 4 to 8px.
- Fonts: Newsreader (structure), Schibsted Grotesk (dishes, UI), IBM Plex Mono (every count).
- No photos or cards on the plate. Shadows only on floating layers.
- Phone: the panel becomes a bottom sheet (148px / 50% / 88%).

## Writing

Plain, short language in UI copy, commit messages, docs and replies. No em dashes, no marketing words, nothing that sounds AI-written.

## Each version

- Add a CHANGELOG.md entry (newest first): what changed, where the code is, new PostHog events.
- Tell Andrew what to change on his backlog sheet when an item's status moves.
- Commit trailer: `Co-Authored-By: Claude <noreply@anthropic.com>` style, as the session provides.
