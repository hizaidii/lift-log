# Lift Log

A small web app for logging gym sessions: sets, reps and weight for each exercise. When you open an exercise it shows what you did last time.

- **Workout**: today's exercises from your weekly plan. Each one shows your last session. Tap one to log it; the sets come pre-filled from last time, so you only change what's different. Use ‹ › or "Change date" to log a past day.
- **Plan**: name each weekday (e.g. "Chest & Triceps") and pick its exercises.
- **Exercises**: your library, with how-to notes, reference photos, short videos or YouTube/Instagram links, plus full history and a chart of your heaviest set.
- **Settings**: lbs/kg, cloud sync, backup export/import.

It works on phone and desktop. On iPhone, open it in Safari, tap **Share → Add to Home Screen**, and it opens full-screen like an app. It keeps working offline at the gym and syncs once you have signal again.

## Where your data lives

- **On the device**: always. Everything is saved in the browser first.
- **In a private GitHub repo** (optional, recommended): turn on sync to back up your data and share it between phone and computer. The app's code can sit in a public repo for GitHub Pages while your workout data lives in a separate **private** repo that only your token can read.

## Turn on sync (one time, about 2 minutes)

1. **Make a private repo for the data.** On GitHub: **New repository** → name it `lift-log-data` → choose **Private** → tick **Add a README** → Create.
2. **Make a token that can only touch that repo.** Go to GitHub **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   - Repository access: **Only select repositories** → `lift-log-data`
   - Permissions → Repository permissions → **Contents: Read and write**
   - Pick an expiration (you'll paste a new token when it runs out), then generate and copy it.
3. **Connect each device.** In the app open **Settings → Cloud sync**, enter your GitHub username, `lift-log-data`, the token, and optionally a PIN. With a PIN, the token is stored encrypted on the device and you enter the PIN when you open the app.

Do step 3 on your phone and your computer. Edits from either merge record by record, so logging on your phone and editing the plan on your laptop doesn't overwrite anything.

The app refuses to sync to a public repo. The token is only ever sent to `api.github.com`.

## Hosting on GitHub Pages

The app is plain HTML/CSS/JS with no build step.

1. Push this folder to a repo (e.g. `lift-log`). GitHub Pages on a free account needs the repo to be **public**. That's fine because the code holds no data or secrets.
2. Repo **Settings → Pages** → Source: **Deploy from a branch** → `main` / `(root)` → Save.
3. After a minute it's live at `https://<username>.github.io/lift-log/`.

## Run locally

```bash
python3 -m http.server 8643 --bind 127.0.0.1
```

Then open http://127.0.0.1:8643/.

## Files

- `index.html`, `css/app.css`: page shell and styles
- `js/app.js`: screens and navigation
- `js/store.js`: local data, record merging, date helpers
- `js/sync.js`: GitHub sync and PIN encryption
- `js/media.js`: photo/video storage (on the device in IndexedDB, uploaded to `media/` in the data repo)
- `sw.js`, `manifest.webmanifest`, `icons/`: offline support and home-screen install

If you change app files after publishing, bump `CACHE` in `sw.js` (e.g. `liftlog-v2`) so phones pick up the new version promptly.
