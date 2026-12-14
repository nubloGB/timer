# Poranny stoper dla dzieci

Static one-page morning timer (UI in Polish). Pure HTML + CSS + ES modules: **no build step, no runtime dependencies** - drop the folder on GitHub Pages as is (`.nojekyll` included).

```
index.html        markup skeleton + settings sheet
styles.css        palette/type/animations from Marek's mockups, rem-based responsive grid
js/timer.js       pure state/math (wall-clock timestamps, rollover rule, splits, day name)
js/storage.js     settings schema, validation, localStorage load/save (injectable storage)
js/art.js         GENERATED: Marek's SVG scenes/icons verbatim (tools/extract_art.py)
art/routine/      source SVGs for the tidy step (bed, hair, backpack)
js/app.js         DOM wiring, settings sheet, chime, wake lock
tests/timer.test.mjs   unit tests:  node --test tests/timer.test.mjs
tests/e2e_smoke.py     Playwright smoke test (needs: python3 -m http.server 8765)
tools/screenshots.py   renders screenshots/ ; tools/extract_art.py regenerates js/art.js
```

Run locally: `python3 -m http.server 8080` and open http://localhost:8080.

Default step order (30 min): Ubieranie się (6) → Śniadanie (8) → Mycie zębów (3) → Łóżko, włosy, plecak (8) → Kurtka i czapka (5). Quick totals are 25, 30, 35 and 40 minutes. The tidy step is one countdown; the bear crossfades through `tidy_bed`, `tidy_hair` and `tidy_backpack` at each third of that step's planned time (no animation when `prefers-reduced-motion` is set). The visible name is `TIDY_LABEL` in `js/timer.js`.

The day pill shows the weekday and the device-local clock (`HH:MM`), updating on the minute. A finished station pill shows how long that step actually ran (`M:SS`), including any bonus time that was used.

Saved-time rule (see header of `js/timer.js`): unused seconds of each step carry into the next as bonus. The pool is the latest carry (not a sum), so nothing is counted twice. Finishing the step before the last one — whichever step that is — opens a confetti celebration: time saved on the steps so far, how long each of them took, and how much is now available for the last step (its base duration plus that bonus). The last step only counts down until "Wychodzimy!". Finishing it opens a second confetti screen (`Wychodzimy! Miłego dnia!`, the bear in jacket and hat, every step's time and the morning total). Leftover time on the last step is not added to the saved pool.

While a morning is in progress, settings can reorder only the steps that have not started. Completed steps and the current step stay put, and applying that reorder does not reset the clock, the carry, or the recorded durations.

Settings schema v3. Schema 1 renames `dressing` to `dress` and, when the saved order is still the old default (`breakfast`, `teeth`, `dress`, `jacket`), switches it to `dress`, `breakfast`, `teeth`, `jacket`. Schema 2 and anything older then insert `tidy` immediately before the last step, with tidy's default duration when the save has none. Custom orders, durations, and the target time are kept.

To replace the tidy art, edit `art/routine/bed.svg`, `hair.svg` and `backpack.svg` (viewBox `0 0 358 500`) and regenerate with `tools/extract_art.py`, or replace `SCENES.tidy_bed`, `SCENES.tidy_hair` and `SCENES.tidy_backpack` in `js/art.js`. `SCENE_WINDOW_Y` for all three is 150.
