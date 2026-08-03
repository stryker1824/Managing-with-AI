# Deploying 60K and More to Render

This repo includes a `render.yaml` Blueprint, so Render can pick up almost
all of this automatically. Steps you need to do yourself (account creation,
clicking "Deploy" — nothing here can be done on your behalf):

## 1. Push this repo to GitHub

```bash
git add .
git commit -m "Add SQLite-backed flights, deployment config"
git push
```

## 2. Create a Render account

Go to [render.com](https://render.com) and sign up (free) — signing in with
your GitHub account makes step 3 a single click.

## 3. Deploy the Blueprint

- In the Render dashboard: **New +** → **Blueprint**
- Connect your GitHub account if you haven't, then select this repo
- Render reads `render.yaml` at the repo root and configures the service
  automatically (root directory `flight-booking-app`, build command
  `pip install -r requirements.txt`, start command `gunicorn server:app`)
- Click **Apply** — first deploy takes a couple of minutes

You'll get a public URL like `https://60k-and-more.onrender.com`.

## 4. About the database persisting

Render's free-tier filesystem is **ephemeral** — every redeploy or restart
resets `60kmore.db` back to the seeded state (airports/airlines/flights are
fine since they're just re-seeded; any bookings made in the meantime are
lost). For bookings to survive restarts:

- Upgrade the web service to a paid instance type
- Uncomment the `disk:` block in `render.yaml` (mounts a small persistent
  volume at the app's directory) and redeploy

For a class demo where you seed data, show the flow live, and don't need
bookings to outlive a restart, the free tier is fine as-is.

## 5. Verify

Open the live URL, run a search (e.g. JFK → LHR to see the seeded flights
including Zuza's A380), complete a booking, and check **My Trips** shows it.

---

### Alternative: manual Web Service (no Blueprint)

If you'd rather configure by hand instead of using `render.yaml`:
- **New +** → **Web Service** → connect the repo
- **Root Directory**: `flight-booking-app`
- **Build Command**: `pip install -r requirements.txt`
- **Start Command**: `gunicorn server:app`
