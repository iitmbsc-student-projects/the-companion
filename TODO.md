# To do

Things decided or discussed but not done yet. Newest at the top.

## Hide the source code but keep the site public

GitHub Pages on the Free plan only publishes from a public repo.

Checked on 29 Nov 2026 from vikashrammahuri60's account:
- The org `iitmbsc-student-projects` belongs to an enterprise (the People page lists 2 enterprise owners),
  which means GitHub Enterprise Cloud. Pages from a private repo is included, so Option A needs no payment.
- vikashrammahuri60 is a member, not an org owner (org billing page is not visible), but has admin on
  `the-companion`: Settings > Danger Zone shows "Change repository visibility".
- Org members cannot delete or transfer repos here.
- Still confirm with the org owners that a private repo is fine under their rules, and that the enterprise
  allows publicly published Pages from private repos (Enterprise can force Pages to private-only).

Option A (likely, no cost here): make `the-companion` private; the org is on Enterprise Cloud.
Pages then works from the private repo and the site stays public.

Option B (free): two repos.
- New private repo for the source: `data/`, `tools/`, `supabase/`, templates, `assets/`.
- Keep `the-companion` public, holding only the built site, so the URL does not change.
- A GitHub Action in the private repo runs `tools/generate.py` and pushes the output to the public repo.
- Copy `google00f89ce9b1a08b22.html` into the public repo, or Search Console loses verification.

Either way, check:
- The `approve-suggestion` Edge Function: point its `GITHUB_REPO` secret at the private repo.
- Give `beindian05` and other teammates access to the private repo.
- Keep Issues open on the public repo; the site's "open a GitHub issue" links point there.
- `link-check.yml` and its "Link health" issue move to the private repo.
- Everything the browser loads (HTML, JS, CSS, `assets/config.js`) stays public anyway.

## Build into an output folder

Have `generate.py` write the site into `_site/` and make `static.yml` deploy only that folder.
URLs stay the same and the repo root only holds source. Fits well with Option B above.
Needs: `account.html`, `courses.html`, `links.html`, `moderate.html` turned into templates (or copied),
and path updates in `generate.py`, `check.py`, `static.yml` and the Flask dashboard.

## Open items

- Run `supabase/migrations/0006_degree_terms.sql` in Supabase (project `fyryeekwkvropkqfshea`, needs owner access).
  Until then terms, the joined term and per-term NPTEL credits stay in each browser.
- Run `supabase/migrations/0007_course_reviews.sql` the same way (course Reviews tab; until it is run the tab shows "Could not load reviews right now").
- Bring `main` and `Beta` in step: `Beta` has `c4c7a4d` (deploy only after the artifact is ready) that `main` lacks,
  and `main` is ahead of `Beta`. Both deploy the same site, so the last deploy wins.
- Search Console: check that `sitemap.xml` shows "Success" and look at Indexing > Pages.
- Links page footer: add the Discourse thread URL in `data/links.json` (`intro_links`).
- Phones: "My current courses" makes the top bar scroll at 390 px and below ("More" is cut off).
- Planner: CS3021, CS4032, DA6004, MA3001, MA3015 have no BP/BD/HM tag in the handbook table, so they do not count
  toward the BS stream rule. Add tags if the handbook lists them later.
- Planner: some degree electives also count as PG Diploma electives. Decide if they should count in both places.
- January 2027 term dates are missing in `data/dates.json`.
- 21 courses still have no grading formula in `data/grading.json`.
- Run `python3 tools/check.py --external` on a machine with internet and review the "Link health" issue.
