#!/usr/bin/env python3
"""Render the README screenshots with the system Chrome (same setup as the mockups' render.py).

Needs a static server on :8765 (python3 -m http.server 8765 --directory .).
Time is controlled with Playwright's fake clock so results are reproducible.
"""
import sys
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8765/index.html"
OUT = "screenshots/"
FIXED = "2026-12-11T07:20:00+01:00"   # Friday 07:20 in Europe/Zurich

def ctx(b, w, h, dpr=2):
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=dpr,
                      timezone_id="Europe/Zurich", locale="pl-PL", has_touch=w < 900)
    p = c.new_page()
    msgs = []
    p.on("console", lambda m: msgs.append(m.text) if m.type in ("error", "warning") else None)
    p.on("pageerror", lambda e: msgs.append(str(e)))
    p.clock.install(time=FIXED)
    p.goto(BASE)
    p.wait_for_timeout(300)
    return c, p, msgs

def advance(p, sec):
    p.clock.run_for(int(sec * 1000))
    p.wait_for_timeout(120)

def overflow(p):
    return p.evaluate("[document.documentElement.scrollWidth, document.documentElement.scrollHeight, document.body.scrollWidth, document.body.scrollHeight, innerWidth, innerHeight]")

def shot(p, name, label=None):
    p.wait_for_timeout(700)   # let cross-fade/animations settle
    p.screenshot(path=OUT + name)
    print(name, "overflow:", overflow(p))

def go(p, sec=0):
    """Press 'Gotowe!' / 'Wychodzimy!' after waiting sec seconds."""
    advance(p, sec)
    p.click("#btnGo")
    advance(p, 0.6)

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    all_msgs = []

    # --- desktop / tablet step 1 (running, 4:40 elapsed of 10:00 -> bar mid-way)
    for (w, h, name) in [(1440, 900, "desktop-1440-step1.png"), (1024, 768, "tablet-1024x768-step1.png")]:
        c, p, m = ctx(b, w, h, 1)
        p.click("#btnPause"); advance(p, 280)
        shot(p, name); all_msgs += m; c.close()

    # --- phone landscape: step 1, reward after the step before last, last step, final
    c, p, m = ctx(b, 844, 390)
    p.click("#btnPause"); advance(p, 280)
    shot(p, "landscape-844x390-step1.png")
    go(p, 0)                                  # step 1 done with bonus
    advance(p, 30); go(p, 0)                  # step 2
    advance(p, 30); go(p, 0)                  # step 3
    advance(p, 30); go(p, 0)                  # step 4 -> reward
    print("reward:", p.inner_text("#savedPill").replace("\n", " "), "|", p.inner_text("#btnContinue").replace("\n", " | "))
    shot(p, "landscape-844x390-reward.png")
    p.click("#btnContinue"); advance(p, 0.6)
    print("last-step button:", p.inner_text("#btnGo").replace("\n", " | "), "| pills:", p.inner_text("#pills").replace("\n", " / "))
    shot(p, "landscape-844x390-last.png")
    go(p, 20)
    shot(p, "landscape-844x390-final.png")
    all_msgs += m; c.close()

    # --- phone portrait
    c, p, m = ctx(b, 390, 844)
    p.click("#btnPause"); advance(p, 280)
    shot(p, "portrait-390x844-step1.png")
    p.click("#openSettings"); p.wait_for_timeout(500); p.click("#tabTarget")
    p.click("#targetPlus"); p.wait_for_timeout(100)
    shot(p, "portrait-390x844-settings.png")
    p.keyboard.press("Escape")
    p.click("#openSettings"); p.click("#tabTotal"); p.click("[data-total='30']")
    shot(p, "portrait-390x844-settings-total.png")
    p.keyboard.press("Escape")
    advance(p, 1); go(p, 0); go(p, 20); go(p, 20); go(p, 20)
    shot(p, "portrait-390x844-reward.png")
    p.click("#btnContinue"); advance(p, 0.6)
    shot(p, "portrait-390x844-last.png")
    go(p, 20)
    shot(p, "portrait-390x844-final.png")
    all_msgs += m; c.close()
    b.close()
    print("console warnings/errors:", all_msgs)
