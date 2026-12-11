# Poranny stoper dla dzieci

Static one-page morning timer (UI in Polish). Pure HTML + CSS + ES modules: **no build step, no runtime dependencies** - drop the folder on GitHub Pages as is (`.nojekyll` included).

```
index.html        markup skeleton + settings sheet
styles.css        palette/type/animations from Marek's mockups, rem-based responsive grid
js/timer.js       pure state/math (wall-clock timestamps, rollover rule, splits, day name)
js/storage.js     settings schema, validation, localStorage load/save (injectable storage)
js/art.js         GENERATED: Marek's SVG scenes/icons verbatim (tools/extract_art.py)
js/app.js         DOM wiring, settings sheet, chime, wake lock
tests/timer.test.mjs   unit tests:  node --test tests/timer.test.mjs
tests/e2e_smoke.py     Playwright smoke test (needs: python3 -m http.server 8765)
tools/screenshots.py   renders screenshots/ ; tools/extract_art.py regenerates js/art.js
```

Run locally: `python3 -m http.server 8080` and open http://localhost:8080.

Saved-time rule (see header of `js/timer.js`): unused seconds of steps before the last carry into the next step as bonus; the pool is the latest carry (not a sum), so nothing is counted twice. The last step earns nothing; the reward shows the time saved before it.
