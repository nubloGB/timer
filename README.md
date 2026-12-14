# Poranny stoper dla dzieci

Static one-page morning timer (UI in Polish). Pure HTML + CSS + ES modules: **no build step, no runtime dependencies** - drop the folder on GitHub Pages as is (`.nojekyll` included).

```
index.html        markup skeleton + settings sheet
styles.css        palette/type/animations from Marek's mockups, rem-based responsive grid
js/timer.js       pure state/math (wall-clock timestamps, play-time bank, splits, day name)
js/storage.js     settings schema, validation, localStorage load/save (injectable storage)
js/art.js         GENERATED: Marek's SVG scenes/icons verbatim (tools/extract_art.py)
art/routine/      source SVGs for the tidy step (bed, hair, backpack)
art/icons/        source SVGs for the round bear icons (dress, breakfast, teeth, backpack, jacket, play)
js/app.js         DOM wiring, settings sheet, chime, wake lock
tests/timer.test.mjs   unit tests:  node --test tests/timer.test.mjs
tests/e2e_smoke.py     Playwright smoke test (needs: python3 -m http.server 8765)
tools/screenshots.py   renders screenshots/ ; tools/extract_art.py regenerates js/art.js
```

Run locally: `python3 -m http.server 8080` and open http://localhost:8080.

Default step order (29 min): Ubieranie się (6) → Śniadanie (8) → Mycie zębów (3) → Łóżko, włosy, plecak (8) → Kurtka i czapka (4). Quick totals are 25, 30, 35 and 40 minutes. An automatic split (a quick total, or "Do godziny") keeps Kurtka i czapka at 4 minutes and shares the rest by weight. The tidy step is one countdown; the bear crossfades through `tidy_bed`, `tidy_hair` and `tidy_backpack` at each third of that step's own planned time (no animation when `prefers-reduced-motion` is set). The visible name is `TIDY_LABEL` in `js/timer.js`.

The day pill sits on the illustration and shows the weekday and the device-local clock (`HH:MM`), updating on the minute.

The step screen is one big countdown (`MM:SS`, about 118 px on a phone and 150 px on a desktop) with a sun on the progress bar. The station bar is five bear icons with the short names `Ubieranie`, `Śniadanie`, `Zęby`, `Plecak`, `Kurtka`. `Plecak` is only the short label: the step title and its aria-label stay `Łóżko, włosy, plecak`. A finished icon gets a green check, and the time that step took (`M:SS`) sits under its name: green when it finished on time or faster, warm when it ran long. Current and upcoming icons keep an empty line of the same height so the bar does not jump. Saved play time is a small pill beside the title (`★ +4:30`). Back and pause are icon buttons; the primary button is `Gotowe!`, or `Wychodzimy!` on the last step, with no subtitle.

Play time (see header of `js/timer.js`): each step counts only its own planned duration. Seconds left when a step is finished are added to **Czas na zabawę** and are not given to the next step. The bank is the sum of those leftovers. Overtime does not change the bank: a step that runs out earns nothing, and time already saved is never subtracted. Finishing the step before the last one opens `Gratuluję!`: how long getting ready took, then `Teraz czas na zabawę` with the bank as a live `+M:SS` countdown. Pausing freezes it. At `0:00` the last step starts on its own (the same as the red button); starting early drops whatever play time is left. An empty bank still shows the screen for about three seconds, then starts the last step. The countdown is stored and read from the wall clock, so a reload continues it. Finishing that step opens `Wychodzimy!` with five tiles and `Od nowa`, centered, and no play-time total. The small `★` pill stays on the step screen. Both celebrations show the cheering bear. Confetti in that scene animates only when motion is allowed.

The departure time in "Do godziny" defaults to 08:00, and to 07:30 on Thursday, from the device's local weekday when the app starts or the morning is reset. Changing that time applies to the current day only; the next day uses the weekday default again.

To replace a bear icon, edit the matching file in `art/icons/` and regenerate with `tools/extract_art.py`. `bearIcon(stepId, prefix)` in `js/art.js` maps `tidy` to the backpack icon and rewrites clip-path ids so the same bear can appear more than once.

While a morning is in progress, settings can reorder only the steps that have not started. Completed steps and the current step stay put, and applying that reorder does not reset the clock, the play-time bank, or the recorded durations.

Settings schema v4. Schema 1 renames `dressing` to `dress` and, when the saved order is still the old default (`breakfast`, `teeth`, `dress`, `jacket`), switches it to `dress`, `breakfast`, `teeth`, `jacket`. Schema 2 and anything older then insert `tidy` immediately before the last step, with tidy's default duration when the save has none. Schema 4 changes jacket from 5 minutes to 4 only when the save still has the schema-3 factory minutes and `manual` is not set. Custom orders, edited durations, and the target time are kept.

To replace the tidy art, edit `art/routine/bed.svg`, `hair.svg` and `backpack.svg` (viewBox `0 0 358 500`) and regenerate with `tools/extract_art.py`, or replace `SCENES.tidy_bed`, `SCENES.tidy_hair` and `SCENES.tidy_backpack` in `js/art.js`. `SCENE_WINDOW_Y` for all three is 150.
