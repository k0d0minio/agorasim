# The checktest config of agorasim

The BAXTER checktest reads this folder (`checktest_engine.py`, `checktest_auth.py` of
BAXTER). A file here wins over a copy in BAXTER's data folder.

- `checktest.json`: the config of the repo.
  - `server`: the dev server of a local run (`pnpm dev`, port 3000).
  - `targets.uat`: the UAT host, `https://uat.agorasim.pt`. The engine refuses production.
  - `sandboxes`: the Stripe hosts. Only they get a request that changes data on UAT.
  - `ignore`: the video of the home page, the Stripe frames (their CSP, their hCaptcha)
    and the Vercel toolbar are not
    faults. The CSP of the site blocks the script of the Vercel toolbar on UAT.
  - `auth`: the sign-in of a storyboard with `role`. It signs in on `/admin/login` and
    expects « Áreas » on `/admin`. There is no one-time code and no sign-up: the admin
    console has no sign-up.
- `site-pt.json`, `site-en.json`: the public site in each language. The home page, the
  page of Rural Saloia, and the booking up to Stripe Checkout in test mode. The scene
  does not pay. It makes a checkout hold on UAT, and the hold lapses by the clock.
- `admin.json`: the role `admin`. The dashboard, the calendar and the request button.
  The scene opens the request form and closes it. It sends no request.

The admin account is `test+agorasim-admin@jamienisbet.com`, an owner on UAT. Jamie
created it on 2026-12-01. Its password is in BAXTER's data, never in this repo.

The first scene of `admin.json` starts on `/pt`, a public page. The player opens that page
before it signs in.

The storyboards have `"draft": true`: a session wrote them from the code, and no run
examined them yet. Remove the key after the first run that passes on UAT.
