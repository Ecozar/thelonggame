# The Long Game

A workout app for your phone that runs a plan built around you: what to do today, step-by-step timers, and a log of how it's going.

- No account, no ads, no tracking.
- Everything you log stays on your phone. Nothing is sent anywhere.
- Works without signal once it's installed.

## Install it

Open the app's link on your phone, then:

**Android (Chrome):** tap **Install** on the welcome screen. If you don't see it, tap the ⋮ menu, then **Add to Home screen**, then **Install**.

**iPhone (Safari):** tap the Share button, then **Add to Home Screen**, then **Add**. Do this before you set anything up, because the Home screen app keeps its own data.

Open it from the new icon from then on.

## How it works

The app doesn't write workouts. An AI chat assistant does, whichever one you like to use, and the app runs the plan it writes. A short tour explains this the first time you open the app.

1. **Brief your assistant.** Tap **Set up with your assistant**, then **Copy the briefing**, and paste it into a chat with your assistant. The briefing tells it how the app works and what to ask you.
2. **Answer its questions** about your goals, your week, your equipment and anything that hurts.
3. **Paste its plan into the app.** Copy the block of code it writes and paste it into the same screen. The app checks it and tells you in plain words if something needs fixing.

After that, keep the assistant in the loop:

- When you finish a workout, tap **Copy report for your assistant** and paste it into the chat.
- When it sends a new workout or an updated plan, tap **Your assistant** on the Today tab and paste it in.
- Starting a new chat? Copy the briefing again. It carries your plan and recent results, so the new chat picks up where the old one left off.

Just trying it out? The start screen also has a ready-made plan: eight weeks for beginners, with two short strength sessions and three walks a week. It uses a lighter and a heavier pair of dumbbells, or no equipment at all.

## Your data

Your plan and log live only on the phone you use. To move to a new phone, or just to be safe, open Settings (the gear) and tap **Save backup file**. **Restore from backup file** brings it all back.

## A note on health

This is general fitness information, not medical advice. If you have a health condition or an injury, check with a doctor before you start.

## For whoever maintains this

Plain HTML, CSS and JavaScript, with no build step and no dependencies.

| File | What it is |
| --- | --- |
| `index.html`, `styles.css`, `app.js` | The app |
| `plan.json` | The ready-made plan, and the built-in exercise library every plan can use |
| `sw.js` | Offline support |
| `manifest.webmanifest`, `icons/` | What makes it installable |

To release a change, bump `APP_VERSION` in `app.js` and `CACHE` in `sw.js`. Phones pick up the new version the next time the app is opened with signal and then closed and reopened.
