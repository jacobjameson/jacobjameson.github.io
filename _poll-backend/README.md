# ED poll response service

This is Jacob’s own Cloudflare Worker and D1 database. GitHub Pages hosts the participant, projected, and presenter pages in `ed-poll/`. No OpenAI services or ChatGPT accounts are used.

## Live deployment

Audience: https://jacobjameson.com/ed-poll/

Presenter: https://jacobjameson.com/ed-poll/presenter.html

Projected view: https://jacobjameson.com/ed-poll/display.html

Response service: https://jacob-ed-poll.jacobjameson.workers.dev

The configured D1 database already exists and its initial migration is applied. For updates, run `npm test` and `npx wrangler deploy`; do not recreate the database. The private presenter passcode is stored locally at `~/.config/jacob-ed-poll/presenter-passcode.txt`, never in this repository.

## First deployment (new account only)

1. Run `npm install`, then `npx wrangler login` in this directory and approve Cloudflare’s browser prompt.
2. Run `npx wrangler d1 create jacob-ed-poll`; replace the placeholder `database_id` in `wrangler.jsonc` with its returned ID.
3. Run `npx wrangler d1 migrations apply DB --remote`.
4. Set a strong private presenter passcode with `npx wrangler secret put ADMIN_PASSWORD`. Never place it in frontend files, Git, or `wrangler.jsonc`.
5. Run `npx wrangler deploy`. Put the returned `https://…workers.dev` origin into `ed-poll/config.js` as `apiBase`.
6. Render/copy `ed-poll/` to `docs/ed-poll/`, then commit and push the website changes.

## Presenter workflow

Open `https://jacobjameson.com/ed-poll/presenter.html` and enter the private passcode. Start a named session; the QR code always opens the newest session. Open its projected view in a separate tab. Close voting to display the distribution, then reveal the estimate at Main results. CSV downloads include prediction percent and submission time, without respondent names or emails. Starting a session retains previous sessions and their responses.

The audience requires no account. A random browser identifier supports one response per browser per session, with updates while open. It is not identity verification; another browser or device can vote again. Presenter credentials are kept only in session storage on the presenter’s browser tab and sent to the backend via HTTPS.

## Local verification

Apply migration locally with `npx wrangler d1 migrations apply DB --local`. Put a temporary `ADMIN_PASSWORD` and `ALLOWED_ORIGINS=http://127.0.0.1:8765` into ignored `.dev.vars`. Run `npm run dev -- --port 8787` and `python3 -m http.server 8765 --bind 127.0.0.1` from the website root. Open `/ed-poll/presenter.html?api=http://127.0.0.1:8787`. The API override is accepted only on localhost.

`npm test` exercises the actual Worker handler against SQLite: anonymous submissions, deduplication, input validation, passcode protection, closed voting, hidden results, reveal transitions, export, CORS, and session preservation. Applied migrations are immutable.

## Paper grounding

Mayo descriptive ED stay is median 225 [IQR 154–308] minutes, N=49,497. It is context, not the IV standard-care baseline. The reveal is round(100*(exp(0.565)-1)) = +76%, the 2SLS effect on LOS for patients whose imaging strategy changes with the assigned physician. The backend sends no estimate while voting is open or closed; only the explicit reveal returns it.
