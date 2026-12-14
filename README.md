# Poranny stoper dla dzieci

Static one-page morning timer (UI in Polish). Pure HTML + CSS + ES modules: **no build step, no runtime dependencies** - drop the folder on GitHub Pages as is (`.nojekyll` included).

```
index.html        markup skeleton + settings sheet
styles.css        palette/type/animations from Marek's mockups, rem-based responsive grid
js/timer.js       pure state/math (wall-clock timestamps, play-time bank, splits, day name)
js/storage.js     settings schema, validation, localStorage load/save (injectable storage)
js/art.js         GENERATED: Marek's SVG scenes/icons verbatim (tools/extract_art.py)
art/routine/      source SVGs for the tidy step (bed, hair, backpack)
js/app.js         DOM wiring, settings sheet, chime, wake lock
tests/timer.test.mjs   unit tests:  node --test tests/timer.test.mjs
tests/e2e_smoke.py     Playwright smoke test (needs: python3 -m http.server 8765)
tools/screenshots.py   renders screenshots/ ; tools/extract_art.py regenerates js/art.js
```

Run locally: `python3 -m http.server 8080` and open http://localhost:8080.

Default step order (29 min): Ubieranie się (6) → Śniadanie (8) → Mycie zębów (3) → Łóżko, włosy, plecak (8) → Kurtka i czapka (4). Quick totals are 25, 30, 35 and 40 minutes. An automatic split (a quick total, or "Do godziny") keeps Kurtka i czapka at 4 minutes and shares the rest by weight. The tidy step is one countdown; the bear crossfades through `tidy_bed`, `tidy_hair` and `tidy_backpack` at each third of that step's own planned time (no animation when `prefers-reduced-motion` is set). The visible name is `TIDY_LABEL` in `js/timer.js`.

The day pill shows the weekday and the device-local clock (`HH:MM`), updating on the minute. A finished station pill shows how long that step actually ran (`M:SS`).

Play time (see header of `js/timer.js`): each step counts only its own planned duration. Seconds left when a step is finished are added to **Czas na zabawę** and are not given to the next step. The bank is the sum of those leftovers, shown on the step screen and on both confetti screens (`Zarobiliście MM:SS na zabawę!`). Overtime does not change the bank: a step that runs out earns nothing, and time already saved is never subtracted. Finishing the step before the last one opens the first celebration (bank so far, plus how long the last step itself will take). Finishing the last step adds its leftover too and opens `Wychodzimy! Miłego dnia!` with the bear in jacket and hat, every step's time, and the full play-time total.

While a morning is in progress, settings can reorder only the steps that have not started. Completed steps and the current step stay put, and applying that reorder does not reset the clock, the play-time bank, or the recorded durations.

Settings schema v4. Schema 1 renames `dressing` to `dress` and, when the saved order is still the old default (`breakfast`, `teeth`, `dress`, `jacket`), switches it to `dress`, `breakfast`, `teeth`, `jacket`. Schema 2 and anything older then insert `tidy` immediately before the last step, with tidy's default duration when the save has none. Schema 4 changes jacket from 5 minutes to 4 only when the save still has the schema-3 factory minutes and `manual` is not set. Custom orders, edited durations, and the target time are kept.

To replace the tidy art, edit `art/routine/bed.svg`, `hair.svg` and `backpack.svg` (viewBox `0 0 358 500`) and regenerate with `tools/extract_art.py`, or replace `SCENES.tidy_bed`, `SCENES.tidy_hair` and `SCENES.tidy_backpack` in `js/art.js`. `SCENE_WINDOW_Y` for all three is 150.
