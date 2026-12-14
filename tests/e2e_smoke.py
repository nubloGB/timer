#!/usr/bin/env python3
"""Playwright smoke test (system Chrome). Needs a static server on :8765:

    python3 -m http.server 8765 --directory .
    python3 tests/e2e_smoke.py
"""
import json
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8765/index.html"
FIXED = "2026-12-11T07:20:00+01:00"  # Friday 07:20 in Europe/Zurich
fails, passes = [], 0

def check(cond, msg):
    global passes
    if cond: passes += 1
    else:
        fails.append(msg); print("  FAIL:", msg)

def new(b, w=390, h=844, reduced=False, init_storage=None):
    c = b.new_context(viewport={"width": w, "height": h}, timezone_id="Europe/Zurich", locale="pl-PL",
                      reduced_motion="reduce" if reduced else "no-preference")
    p = c.new_page()
    p.msgs = []
    p.on("console", lambda m: p.msgs.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    p.on("pageerror", lambda e: p.msgs.append(f"pageerror: {e}"))
    if init_storage is not None:
        c.add_init_script(f"if(!sessionStorage.getItem('seeded')){{localStorage.setItem('poranny-stoper:settings', {json.dumps(init_storage)});sessionStorage.setItem('seeded','1')}}")
    p.clock.install(time=FIXED)
    p.goto(BASE); p.wait_for_timeout(200)
    return c, p

def adv(p, sec):
    p.clock.run_for(int(sec * 1000))
    # The UI paints from a 250 ms interval, so a second boundary can stay one
    # tick stale. pageshow re-renders at the frozen clock without moving it.
    p.evaluate("window.dispatchEvent(new Event('pageshow'))")
    p.wait_for_timeout(30)
def txt(p, sel): return p.text_content(sel).replace("\n", " ").strip()
def clock(p): return p.inner_text("#clock")
def gos(p, sec=0):
    adv(p, sec); p.click("#btnGo"); adv(p, 0.5)
def station_states(p): return p.eval_on_selector_all("#stations .st", "e=>e.map(x=>x.className.replace('st ',''))")
def station_labels(p): return p.eval_on_selector_all("#stations .st .lb", "e=>e.map(x=>x.innerText.replace(/\\s+/g,' ').trim())")
def scene(p): return p.eval_on_selector(".scene.on", "e => e.dataset.scene")
def pause_label(p): return p.get_attribute("#btnPause", "aria-label")
def confetti_on(p):
    return p.evaluate("""() => {
      const scene = document.querySelector('.scene.on');
      if (!scene || scene.dataset.scene !== 'reward') return false;
      return scene.querySelectorAll('.conf').length > 8;
    }""")
def clipped_labels(p):
    return p.evaluate("""() => [...document.querySelectorAll('.st .lb, .st .took, .tile .lb, #stepTitle')]
      .filter(e => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1)
      .map(e => e.textContent.trim())""")
def clock_px(p):
    return p.evaluate("parseFloat(getComputedStyle(document.getElementById('clock')).fontSize)")
TIDY = "Łóżko, włosy, plecak"
PLECAK = "Plecak"
LABELS = ["Ubieranie", "Śniadanie", "Zęby", PLECAK, "Kurtka"]

def no_overflow(p, label):
    w, h, iw, ih = p.evaluate("[document.documentElement.scrollWidth,document.documentElement.scrollHeight,innerWidth,innerHeight]")
    check(w <= iw and h <= ih, f"{label}: overflow {w}x{h} > {iw}x{ih}")

TAP_JS = """() => [...document.querySelectorAll('button')].filter(b=>b.offsetParent!==null && getComputedStyle(b).visibility!=='hidden')
  .map(b=>{const r=b.getBoundingClientRect();return {n:(b.getAttribute('aria-label')||b.innerText||b.id).slice(0,28).replace(/\\n/g,' '),w:Math.round(r.width),h:Math.round(r.height),mv:!!b.closest('.mv')}})
  .filter(x=>x.w>0&&(x.mv ? (x.w<44||x.h<44) : (x.w<48||x.h<48)))"""

CONTRAST_JS = """() => {
 const parse=c=>{const m=c.match(/rgba?\\(([^)]+)\\)/);if(!m)return null;const a=m[1].split(',').map(Number);return {r:a[0],g:a[1],b:a[2],a:a.length>3?a[3]:1}};
 const lum=({r,g,b})=>{const f=v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)};return .2126*f(r)+.7152*f(g)+.0722*f(b)};
 const bgOf=el=>{let layers=[];for(let e=el;e;e=e.parentElement){const cs=getComputedStyle(e);if(cs.backgroundImage!=='none')return null;const c=parse(cs.backgroundColor);if(c&&c.a>0){layers.push(c);if(c.a>=1)break}}
   let base={r:255,g:246,b:233};for(const c of layers.reverse()){base={r:c.r*c.a+base.r*(1-c.a),g:c.g*c.a+base.g*(1-c.a),b:c.b*c.a+base.b*(1-c.a)}}return base};
 const out=[];
 for(const el of document.querySelectorAll('body *')){
  if(!el.childNodes.length||![...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()))continue;
  const r=el.getBoundingClientRect();if(!r.width||!r.height||el.closest('[hidden]')||el.closest('svg'))continue;
  const cs=getComputedStyle(el);if(cs.visibility==='hidden'||el.closest('button:disabled'))continue;
  const fg=parse(cs.color);const bg=bgOf(el);if(!bg||!fg)continue;
  const op=parseFloat(cs.opacity)||1;
  const L1=lum(fg),L2=lum(bg);const ratio=(Math.max(L1,L2)+.05)/(Math.min(L1,L2)+.05);
  if(ratio<4.5)out.push({t:el.textContent.trim().slice(0,30),ratio:Math.round(ratio*100)/100});
 }return out}"""

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    allmsgs = []

    def view(p):
        return p.get_attribute("#page", "data-view")

    # ---------------------------------------------------------------- flow
    print("flow: dress -> breakfast -> teeth -> tidy -> reward -> jacket -> final")
    c, p = new(b)
    check(p.inner_text("#dayNameCard") == "Piątek" and p.inner_text("#dayClockCard") == "07:20", "day pill shows Piątek and 07:20")
    check(p.locator("#dayNameBar").count() == 0 and p.locator("#dayClockBar").count() == 0, "day pill lives only on the illustration")
    adv(p, 45); check(p.inner_text("#dayClockCard") == "07:20", "clock stays 07:20 before the next minute")
    adv(p, 20); check(p.inner_text("#dayClockCard") == "07:21", "clock steps to 07:21 on the minute")
    check(station_labels(p) == LABELS, f"default station order/labels {station_labels(p)}")
    check(p.get_attribute("#stations .st:nth-child(4)", "aria-label") == f"{TIDY} – następny", "tidy keeps its full name as the aria-label")
    check(txt(p, "#stepTitle") == "Ubieranie się" and clock(p) == "06:00", "ready on step 1 at 06:00")
    check(pause_label(p) == "Start" and txt(p, "#btnPause") == "", "pause is an icon; aria says Start")
    check("Krok " not in txt(p, "#page") and "minęło" not in txt(p, "#page") and "zostało z" not in txt(p, "#page"), "step eyebrow and elapsed captions are gone")
    adv(p, 30); check(clock(p) == "06:00", "timer does not run before Start")
    p.click("#btnPause"); adv(p, 100)
    check(clock(p) == "04:20", f"countdown after 100 s (got {clock(p)})")
    check(pause_label(p) == "Pauza" and txt(p, "#btnPause") == "", "pause stays icon-only while running")
    check(txt(p, "#bankText") == "+0:00", f"play-time pill starts at +0:00 (got {txt(p, '#bankText')})")
    check(p.get_attribute("#bankPill", "aria-label") == "Czas na zabawę: 0 sekund", "bank aria speaks the zero bank")
    check("Gotowe!" in txt(p, "#btnGo") and "na zabawę" not in txt(p, "#btnGo"), f"no subtitle under Gotowe (got {txt(p, '#btnGo')})")
    p.click("#btnPause"); adv(p, 50); check(clock(p) == "04:20", "pause freezes")
    check(pause_label(p) == "Wznów", "paused button aria is Wznów")
    p.click("#btnPause"); adv(p, 20); check(clock(p) == "04:00", f"resume continues (got {clock(p)})")
    gos(p)  # complete step 1 with 04:00 left -> +04:00 play time; running time 2:00
    check(txt(p, "#stepTitle") == "Śniadanie", "advanced to step 2")
    check(station_states(p) == ["done", "active", "next", "next", "next"], f"stations {station_states(p)}")
    check(p.locator("#stations .took").count() == 5, "every station reserves a time line")
    check(p.inner_text("#stations .st.done .took") == "2:00", "done station shows the time it took")
    check("under" in (p.get_attribute("#stations .st.done .took", "class") or ""), "on-time station time is green")
    check(p.eval_on_selector_all("#stations .st:not(.done) .took", "e=>e.map(x=>x.textContent)") == ["", "", "", ""], "current and upcoming stations show no time")
    check(p.locator("#stations .st.done .chk").count() == 1, "done station has a green check")
    check(p.get_attribute("#stations .st.done", "aria-label") == "Ubieranie się – zrobione w 2 min 0 s", "done aria includes the elapsed time")
    check(clock(p) == "08:00", f"step 2 keeps its own 8:00 (got {clock(p)})")
    check(txt(p, "#bankText") == "+4:00", f"bank shows the 4:00 just earned (got {txt(p, '#bankText')})")
    check("z kroku" not in txt(p, "#page") and "Reszta czasu" not in txt(p, "#page"), "carry chips are gone")
    gos(p, 60)  # breakfast 8:00 used ~1:00 -> earn 7:00; teeth stays 3:00
    check(txt(p, "#stepTitle") == "Mycie zębów", "step 3")
    check(clock(p) == "03:00", f"step 3 is its own 3:00 (got {clock(p)})")
    check(txt(p, "#bankText") == "+11:00", f"bank is 4:00 + 7:00 (got {txt(p, '#bankText')})")
    gos(p)  # teeth earns its full 3:00; tidy is its own 8:00
    check(txt(p, "#stepTitle") == TIDY, "step 4 is the combined tidy step")
    check(scene(p) == "tidy_bed", f"tidy opens on the bed scene ({scene(p)})")
    check(clock(p) == "08:00", f"tidy is its own 8:00 (got {clock(p)})")
    p.click("#stations .st:nth-child(5)"); adv(p, 0.5)
    check(view(p) == "reward", f"reward after the step before last (view {view(p)})")
    check(p.is_visible("#reward") and p.is_hidden("#bye"), "mid celebration visible")
    check(confetti_on(p), "confetti on the mid-morning reward")
    check(p.is_hidden("#btnGo") and p.is_hidden("#stations"), "timer and the station bar are hidden on the celebration")
    check(txt(p, "#reward h2") == "Gratuluję!", "mid celebration heading is Gratuluję!")
    check(txt(p, "#btnAgain") == "" and p.get_attribute("#btnAgain", "aria-label") == "Zacznij od nowa", "restart is an icon; aria stays Zacznij od nowa")
    check(p.locator("#rewardTiles").count() == 0, "mid celebration has no per-step tiles")
    check("Przygotowanie" not in txt(p, "#reward") and "Teraz czas" not in txt(p, "#reward"), "long sentences are gone")
    check("Gotowe" in txt(p, "#reward") and "Zabawa" in txt(p, "#reward"), "captions are Gotowe and Zabawa")
    check(":" in p.inner_text("#prepTime"), f"prep time is a clock ({p.inner_text('#prepTime')})")
    check("Razem" not in txt(p, "#reward") and "Zarobiliście" not in txt(p, "#page"), "old table and heading are gone")
    saved = txt(p, "#rewardPlay"); print("  reward:", saved)
    check(saved == "22:00", f"play countdown (got {saved})")
    check("minut" in (p.get_attribute("#rewardPlay", "aria-label") or ""), "play countdown aria speaks the bank")
    cont = txt(p, "#btnContinue"); print("  continue:", cont)
    check("Kurtka" not in cont and "4:00" in cont, f"continue CTA shows only the time ({cont})")
    check("Kurtka i czapka" in (p.get_attribute("#btnContinue", "aria-label") or ""), "continue aria keeps the step name")
    check(p.inner_text("#dayNameCard") == "Piątek" and p.is_visible("#dayCard"), "day pill stays on the illustration")
    p.click("#btnContinue"); p.wait_for_timeout(80)
    check(view(p) == "timer" and txt(p, "#stepTitle") == "Kurtka i czapka", "continue opens the last step")
    check(clock(p) == "04:00", f"jacket is its own 4:00 (got {clock(p)})")
    check(txt(p, "#btnGo") == "Wychodzimy!" and "na zabawę" not in txt(p, "#btnGo"), f"last step button: {txt(p, '#btnGo')}")
    check(txt(p, "#bankText") == "+22:00", f"bank stays on the last step (got {txt(p, '#bankText')})")
    check(p.query_selector("#barBonus") is None, "bonus stripe is gone")
    p.click("#stations .st:nth-child(4)"); adv(p, 0.5)
    check(txt(p, "#stepTitle") == TIDY, "earlier station goes back to tidy")
    p.click("#btnBack"); adv(p, 0.5)
    check(txt(p, "#stepTitle") == "Mycie zębów", "‹ goes back")
    p.click("#btnGo"); adv(p, 0.5)
    check(txt(p, "#stepTitle") == TIDY, "forward to tidy")
    p.click("#btnGo"); adv(p, 0.5)
    check(view(p) == "reward", "completing tidy returns to the reward")
    p.click("#btnContinue"); adv(p, 0.5)
    check(txt(p, "#stepTitle") == "Kurtka i czapka" and "Wychodzimy!" in txt(p, "#btnGo"), "back at last step")
    p.click("#btnGo"); adv(p, 0.5)
    check(view(p) == "final", f"final celebration after Wychodzimy (view {view(p)})")
    check(confetti_on(p), "confetti on the final screen")
    check(p.is_visible("#bye") and p.is_hidden("#reward") and p.is_hidden("#btnContinue"), "final celebration has no continue button")
    check(txt(p, "#byeTitle") == "Wychodzimy!", f"final title (got {txt(p, '#byeTitle')})")
    check(scene(p) == "reward", "cheering bear on the final screen")
    check(p.locator("#finalPlay").count() == 0 and "na zabawę" not in txt(p, "#bye"), "final screen has no play-time block")
    check("Zabawa" in txt(p, "#reward"), "the mid celebration still has the play caption in the page")
    final_labels = p.eval_on_selector_all("#finalTiles .tile .lb", "e=>e.map(x=>x.textContent)")
    check(p.locator("#finalTiles .tile").count() == 5 and final_labels == LABELS, f"final lists every step ({final_labels})")
    check(p.locator("#finalTiles .star").count() == 5, "every on-time step has a star")
    check("Od nowa" in txt(p, "#btnByeAgain"), "restart on the final screen")
    p.click("#btnByeAgain"); adv(p, 0.5)
    check(txt(p, "#stepTitle") == "Ubieranie się" and clock(p) == "06:00" and pause_label(p) == "Start", "Zacznij od nowa -> step 1 ready")
    allmsgs += p.msgs; c.close()

    # station pills: from the reward, step 4 jumps straight there and steps 1-3 jump back
    c, p = new(b)
    p.click("#btnPause")
    for _ in range(4):
        p.click("#btnGo"); adv(p, 0.5)  # past the 400 ms double-tap guard
    check(view(p) == "reward", "quick path reaches the reward")
    check(p.is_hidden("#stations"), "no station bar to jump from the celebration")
    p.click("#btnContinue"); adv(p, 0.4)
    check(view(p) == "timer" and txt(p, "#stepTitle") == "Kurtka i czapka", "continue opens the leaving step")
    check("Wychodzimy!" in txt(p, "#btnGo"), "last step keeps Wychodzimy")
    allmsgs += p.msgs; c.close()

    # reward when nothing was saved
    c, p = new(b, 844, 390)
    p.click("#btnPause")
    for i in range(4): adv(p, 10000); p.click("#btnGo"); adv(p, 0.5)   # every step runs out
    check(view(p) == "reward", "overtime still reaches the reward before the last step")
    check(txt(p, "#rewardPlay") == "0:00", f"overtime leaves the bank at zero (got {txt(p, '#rewardPlay')})")
    check("4:00" in txt(p, "#btnContinue") and "Kurtka" not in txt(p, "#btnContinue"), f"last step keeps its base 4:00 (got {txt(p, '#btnContinue')})")
    allmsgs += p.msgs; c.close()

    # overtime does not crash
    c, p = new(b)
    p.click("#btnPause"); adv(p, 9999)
    check(clock(p) == "00:00" and "Czas minął" in (p.get_attribute("#clock", "aria-label") or "") and "Czas minął" not in txt(p, "#page"), "overtime stays 00:00, spoken only in the clock label")
    allmsgs += p.msgs; c.close()

    def to_reward(p, dress_seconds):
        p.click("#btnPause")
        adv(p, dress_seconds)
        p.click("#btnGo")
        p.wait_for_timeout(450)
        for _ in range(3):
            adv(p, 10000)
            p.click("#btnGo")
            p.wait_for_timeout(450)

    print("reward countdown: tick, pause, reload, auto-start, early CTA, zero bank")
    c, p = new(b)
    to_reward(p, 355)  # 5s left of dress; the other steps run out
    check(view(p) == "reward" and txt(p, "#rewardPlay") == "0:05", f"countdown opens at the bank ({txt(p, '#rewardPlay')})")
    adv(p, 2)
    check(txt(p, "#rewardPlay") == "0:03", f"countdown follows the clock ({txt(p, '#rewardPlay')})")
    p.click("#btnRewardPause")
    adv(p, 5)
    check(txt(p, "#rewardPlay") == "0:03" and p.get_attribute("#btnRewardPause", "aria-label") == "Wznów", "pause freezes the countdown")
    p.click("#btnRewardPause")
    adv(p, 1)
    check(txt(p, "#rewardPlay") == "0:02", f"resume continues ({txt(p, '#rewardPlay')})")
    check("until" in (p.evaluate("localStorage.getItem('poranny-stoper:session')") or ""), "countdown is stored")
    frozen = p.evaluate("Date.now()")
    blob = p.evaluate("localStorage.getItem('poranny-stoper:session')")
    c.close()
    c, p = new(b, init_storage=None)
    # A fresh page at the same frozen instant, with the saved countdown already in storage.
    c.add_init_script("localStorage.setItem('poranny-stoper:session', %s)" % json.dumps(blob))
    p.close()
    p = c.new_page()
    p.msgs = []
    p.clock.install(time=frozen / 1000)
    p.goto(BASE); p.wait_for_timeout(300)
    check(view(p) == "reward" and txt(p, "#rewardPlay") == "0:02", f"reload keeps the countdown ({txt(p, '#rewardPlay')} view {view(p)})")
    adv(p, 2)
    check(view(p) == "timer" and txt(p, "#stepTitle") == "Kurtka i czapka", "hitting 0:00 starts the jacket step")
    check(clock(p) == "04:00", f"auto-start uses only the jacket plan ({clock(p)})")
    allmsgs += p.msgs; c.close()

    c, p = new(b)
    to_reward(p, 330)  # 30s of play time
    check(txt(p, "#rewardPlay") == "0:30", f"early-cta bank ({txt(p, '#rewardPlay')})")
    p.click("#btnContinue"); p.wait_for_timeout(200)
    check(view(p) == "timer" and txt(p, "#stepTitle") == "Kurtka i czapka" and clock(p) == "04:00", f"early CTA drops unused play time ({clock(p)})")
    allmsgs += p.msgs; c.close()

    c, p = new(b)
    p.click("#btnPause")
    for _ in range(4):
        adv(p, 10000)
        p.click("#btnGo")
        p.wait_for_timeout(450)
    check(view(p) == "reward" and txt(p, "#rewardPlay") == "0:00", "zero bank still celebrates")
    adv(p, 2)
    check(view(p) == "reward", "zero bank stays up for the short celebration")
    adv(p, 2)
    check(view(p) == "timer" and txt(p, "#stepTitle") == "Kurtka i czapka", "zero bank then starts the jacket")
    check(clock(p) in ("04:00", "03:59"), f"jacket clock after the hold ({clock(p)})")
    allmsgs += p.msgs; c.close()

    # ------------------------------------------------------------ settings
    print("settings: reorder, persistence, close paths, corrupt JSON")
    c, p = new(b)
    p.click("#openSettings")
    check(p.is_visible("#sheet") and "Do godziny" in txt(p, "#sheet") and "Łączny czas" in txt(p, "#sheet"), "sheet opens with both modes")
    check(p.eval_on_selector("#page", "e=>e.inert"), "page inert behind sheet")
    p.click("#tabTarget")
    check(p.inner_text("#targetTime") == "08:00", f"Friday leave time defaults to 08:00 (got {p.inner_text('#targetTime')})")
    check("zostało 40 min → podział automatyczny" in txt(p, "#calc"), f"banner (got {txt(p, '#calc')})")
    p.click("#targetPlus"); check(p.inner_text("#targetTime") == "08:05", "+5 -> 08:05")
    check("zostało 45 min" in txt(p, "#calc"), "banner updates to 45 min")
    for _ in range(9): p.click("#targetMinus")
    check(p.inner_text("#targetTime") == "07:20", "target 07:20 (= now)")
    check("już minęła" in txt(p, "#calc") and "minimum 8 min" in txt(p, "#calc"), f"past clamp message (got {txt(p, '#calc')})")
    check(txt(p, "#sumLabel") == "razem 8 min", "sum 8 min on clamp")
    # Escape discards
    p.keyboard.press("Escape")
    check(p.is_hidden("#sheet") or p.is_hidden("#overlay"), "Escape closes")
    check(p.evaluate("localStorage.getItem('poranny-stoper:settings')") is None, "nothing saved by Escape")
    p.click("#openSettings"); p.click("#scrim", position={"x": 5, "y": 5}); check(p.is_hidden("#overlay"), "backdrop closes")
    p.click("#openSettings"); p.click("#btnClose"); check(p.is_hidden("#overlay"), "× closes")
    # reorder: Kurtka up twice, Śniadanie untouched; ↑ disabled on first, ↓ on last
    p.click("#openSettings"); p.click("#tabTotal"); p.click("[data-total='30']")
    check(txt(p, "#sumLabel") == "razem 30 min", "chip 30")
    check("4 min" in txt(p, "li[data-id=jacket]"), f"auto-split keeps jacket at 4 (got {txt(p, 'li[data-id=jacket]')})")
    check(p.get_attribute("[data-total='30']", "aria-pressed") == "true", "chip pressed")
    check(p.is_disabled("li[data-id=dress] [data-act=up]") and p.is_disabled("li[data-id=jacket] [data-act=down]"), "edge arrows disabled")
    p.click("li[data-id=jacket] [data-act=up]"); p.click("li[data-id=jacket] [data-act=up]")
    order = p.eval_on_selector_all("#stepList li", "e=>e.map(x=>x.dataset.id)")
    check(order == ["dress", "breakfast", "jacket", "teeth", "tidy"], f"order {order}")
    p.click("li[data-id=teeth] [data-act=plus]"); p.click("li[data-id=teeth] [data-act=plus]")
    check(txt(p, "#sumLabel") == "razem 32 min", f"sum after + + (got {txt(p, '#sumLabel')})")
    # tap audit inside the sheet
    small = p.evaluate(TAP_JS); check(not small, f"sheet tap targets: {small}")
    p.click("#btnApply"); adv(p, 1)
    check(p.is_hidden("#overlay"), "apply closes sheet")
    check(station_labels(p) == ["Ubieranie", "Śniadanie", "Kurtka", "Zęby", PLECAK], f"new order applied {station_labels(p)}")
    check(pause_label(p) == "Pauza" and clock(p) in ("06:00", "05:59"), f"apply restarts running from step 1 (clock {clock(p)})")
    saved = json.loads(p.evaluate("localStorage.getItem('poranny-stoper:settings')"))
    check(saved["order"] == ["dress", "breakfast", "jacket", "teeth", "tidy"] and saved["mode"] == "total" and saved["totalMinutes"] == 32 and saved["v"] == 4 and saved["minutes"]["jacket"] == 4, f"stored {saved}")
    # persistence across reload
    p.reload(); p.wait_for_timeout(300)
    check(station_labels(p) == ["Ubieranie", "Śniadanie", "Kurtka", "Zęby", PLECAK], "order survives reload")
    check(clock(p) == "06:00" and pause_label(p) == "Start", f"duration survives reload (clock {clock(p)})")
    # reordering changes the last step: tidy is now last, reward still after the step before it
    p.click("#btnPause")
    for _ in range(4): adv(p, 5); p.click("#btnGo"); adv(p, 0.5)
    check(view(p) == "reward" and TIDY in (p.get_attribute("#btnContinue", "aria-label") or ""), "reordered reward names the last step")
    p.click("#btnContinue"); adv(p, 0.4)
    check(txt(p, "#stepTitle") == TIDY and "Wychodzimy!" in txt(p, "#btnGo") and "Reszta czasu" not in txt(p, "#page"), "reordered last step behaves as the leaving step")
    # closing sheet without applying resumes a running timer
    p.click("#openSettings"); t0 = clock(p); adv(p, 30); check(clock(p) == t0, "timer paused while sheet open")
    p.keyboard.press("Escape"); adv(p, 10); check(clock(p) != t0, "timer resumes after closing sheet")
    allmsgs += p.msgs; c.close()

    c, p = new(b, init_storage="{broken json")
    check(station_labels(p) == LABELS and clock(p) == "06:00", "corrupt localStorage -> defaults")
    allmsgs += p.msgs; c.close()
    c, p = new(b, init_storage=json.dumps({"order": ["jacket", "teeth", "dressing", "breakfast"], "minutes": {"jacket": 2, "teeth": 2, "dressing": 2, "breakfast": 99}, "mode": "total"}))
    check(station_labels(p)[0] == "Kurtka" and clock(p) == "02:00", "partially invalid storage repaired per field")
    check(station_labels(p) == ["Kurtka", "Zęby", "Ubieranie", PLECAK, "Śniadanie"], f"legacy dressing id kept the custom order and gained tidy ({station_labels(p)})")
    allmsgs += p.msgs; c.close()
    legacy = json.dumps({
        "v": 1, "mode": "target", "targetTime": "08:10", "manual": True, "totalMinutes": 30,
        "order": ["breakfast", "teeth", "dressing", "jacket"],
        "minutes": {"breakfast": 12, "teeth": 4, "dressing": 8, "jacket": 6},
    })
    c, p = new(b, init_storage=legacy)
    check(station_labels(p) == LABELS, "old default order migrates and gains tidy")
    check(txt(p, "#stepTitle") == "Ubieranie się" and clock(p) == "08:00", f"custom dress duration kept (clock {clock(p)})")
    migrated = json.loads(p.evaluate("localStorage.getItem('poranny-stoper:settings')"))
    check(migrated["v"] == 4 and migrated["order"] == ["dress", "breakfast", "teeth", "tidy", "jacket"], f"migration persisted {migrated}")
    check(migrated["minutes"]["dress"] == 8 and migrated["minutes"]["tidy"] == 8 and migrated["targetTime"] == "08:10" and migrated["mode"] == "target" and migrated["manual"] is True, "durations and target time kept")
    allmsgs += p.msgs; c.close()
    factory = json.dumps({
        "v": 3, "mode": "total", "manual": False, "targetTime": "07:45", "totalMinutes": 30,
        "order": ["dress", "breakfast", "teeth", "tidy", "jacket"],
        "minutes": {"dress": 6, "breakfast": 8, "teeth": 3, "tidy": 8, "jacket": 5},
    })
    c, p = new(b, init_storage=factory)
    migrated = json.loads(p.evaluate("localStorage.getItem('poranny-stoper:settings')"))
    check(migrated["v"] == 4 and migrated["minutes"]["jacket"] == 4 and migrated["minutes"]["dress"] == 6 and migrated["totalMinutes"] == 29, f"factory jacket migrated {migrated['minutes']}")
    check(clock(p) == "06:00", "dress duration was not customised")
    allmsgs += p.msgs; c.close()

    # ------------------------------------------------ tidy scenes + mid-run reorder
    print("tidy scenes rotate; reorder upcoming steps without resetting")
    tidy_save = json.dumps({
        "v": 3, "mode": "total", "manual": True, "targetTime": "07:45", "totalMinutes": 7,
        "order": ["dress", "breakfast", "teeth", "tidy", "jacket"],
        "minutes": {"dress": 1, "breakfast": 1, "teeth": 1, "tidy": 3, "jacket": 1},
    })
    c, p = new(b, init_storage=tidy_save)
    p.click("#btnPause")
    for _ in range(3):
        adv(p, 70)  # use up each 1-minute step so tidy starts with no carried bonus
        p.click("#btnGo"); adv(p, 0.5)
    check(txt(p, "#stepTitle") == TIDY and clock(p) == "03:00", f"tidy is its own 3:00 ({clock(p)})")
    check(scene(p) == "tidy_bed", f"tidy starts on the bed ({scene(p)})")
    adv(p, 60)
    check(scene(p) == "tidy_hair", f"middle third is hair ({scene(p)})")
    adv(p, 60)
    check(scene(p) == "tidy_backpack", f"last third is the backpack ({scene(p)})")
    allmsgs += p.msgs; c.close()

    c, p = new(b)
    p.click("#btnPause"); adv(p, 30)
    p.click("#btnGo"); adv(p, 0.5)
    check(p.locator("#stations .st.done .chk").count() == 1 and p.inner_text("#stations .st.done .took") != "", "completed station shows a check and its duration")
    before = clock(p)
    p.click("#openSettings")
    check(p.is_disabled("li[data-id=dress] [data-act=up]") and p.is_disabled("li[data-id=dress] [data-act=down]"), "done step arrows locked")
    check(p.is_disabled("li[data-id=breakfast] [data-act=up]") and p.is_disabled("li[data-id=breakfast] [data-act=down]"), "current step arrows locked")
    check(not p.is_disabled("li[data-id=jacket] [data-act=up]"), "upcoming step can move")
    check("gotowe" in txt(p, "li[data-id=dress]") and "teraz" in txt(p, "li[data-id=breakfast]"), "locked rows are marked")
    check("Trwa poranek" in txt(p, "#lockNote"), "in-progress note")
    check(p.is_disabled("[data-total='30']"), "quick totals stay put while the morning is running")
    p.click("li[data-id=jacket] [data-act=up]"); p.click("li[data-id=jacket] [data-act=up]")
    order = p.eval_on_selector_all("#stepList li", "e=>e.map(x=>x.dataset.id)")
    check(order == ["dress", "breakfast", "jacket", "teeth", "tidy"], f"upcoming reorder {order}")
    check("Zastosuj" in txt(p, "#btnApply") and "start" not in txt(p, "#btnApply").lower(), "apply does not promise a restart")
    p.click("#btnApply"); adv(p, 0.4)
    check(txt(p, "#stepTitle") == "Śniadanie" and clock(p) != "06:00", f"timer not reset (title {txt(p, '#stepTitle')} clock {clock(p)} was {before})")
    check(station_labels(p) == ["Ubieranie", "Śniadanie", "Kurtka", "Zęby", PLECAK], "new order on the stations")
    check(p.locator("#stations .st.done .chk").count() == 1, "completed station stays done")
    stored = json.loads(p.evaluate("localStorage.getItem('poranny-stoper:settings')"))
    check(stored["order"] == order, f"reorder persisted {stored['order']}")
    p.click("#btnGo"); adv(p, 0.5)
    check(txt(p, "#stepTitle") == "Kurtka i czapka", "the next step follows the new order")
    allmsgs += p.msgs; c.close()

    RING_JS = """() => {
      const face = document.querySelector('#stations .st.active .face');
      if (!face) return -999;
      const raw = getComputedStyle(face).getPropertyValue('--ring').trim();
      const root = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const px = raw.endsWith('px') ? parseFloat(raw) : parseFloat(raw) * root;
      const limit = face.getBoundingClientRect().bottom + px;
      let gap = 999;
      for (const el of document.querySelectorAll('#stations .lb, #stations .took')) {
        const r = el.getBoundingClientRect();
        if (r.height < 1) continue;
        gap = Math.min(gap, r.top - limit);
      }
      return Math.round(gap * 10) / 10;
    }"""

    print("active ring clears labels at every step")
    for (w, h) in [(844, 390), (390, 844)]:
        c, p = new(b, w, h)
        p.click("#btnPause")
        for i in range(5):
            gap = p.evaluate(RING_JS)
            check(gap >= 4, f"{w}x{h} active step {i+1} ring clears labels by {gap}px")
            if i < 4:
                p.click("#btnGo"); adv(p, 0.4)
        no_overflow(p, f"{w}x{h} all five stations")
        allmsgs += p.msgs; c.close()

    # ------------------------------------------------- layout audits
    BOUNDS_JS = """() => {
      const bad = [];
      const vw = innerWidth, vh = innerHeight;
      for (const e of document.querySelectorAll('#route,#info,#ctl,.card,.bar,#btnGo,#btnPause,#btnBack,#openSettings,.st,#clock,#bankPill,#reward,#bye,#btnContinue')) {
        const r = e.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        if (r.right > vw + 1 || r.bottom > vh + 1 || r.left < -1 || r.top < -1)
          bad.push([e.id || String(e.className), Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]);
      }
      return bad;
    }"""
    def audit(p, label, kind):
        no_overflow(p, label)
        check(not p.evaluate(BOUNDS_JS), f"{label} element bounds {p.evaluate(BOUNDS_JS)}")
        check(not clipped_labels(p), f"{label} clipped labels {clipped_labels(p)}")
        if kind == "step":
            small = p.evaluate(TAP_JS); check(not small, f"{label} tap targets {small}")
            bad = p.evaluate(CONTRAST_JS); check(not bad, f"{label} contrast {bad}")
            sep = p.evaluate("""() => {
              const route = document.getElementById('route').getBoundingClientRect();
              const title = document.getElementById('stepTitle').getBoundingClientRect();
              return Math.round(title.top - route.bottom);
            }""")
            check(sep >= 0, f"{label} title clears the station bar ({sep}px)")
            ring = p.evaluate(RING_JS)
            check(ring >= 4, f"{label} active ring clears every label ({ring}px)")
        elif kind == "reward":
            check(txt(p, "#reward h2") == "Gratuluję!" and p.locator("#rewardTiles").count() == 0, f"{label} mid copy, no tiles")
            check(p.is_visible("#btnContinue") and p.is_visible("#btnRewardPause"), f"{label} mid actions visible")
            small = p.evaluate(TAP_JS); check(not small, f"{label} tap targets {small}")
            bad = p.evaluate(CONTRAST_JS); check(not bad, f"{label} contrast {bad}")
        elif kind == "final":
            check(p.locator("#finalTiles .tile").count() == 5 and p.is_hidden("#btnContinue"), f"{label} five tiles, no CTA")
            check(p.locator("#finalPlay").count() == 0 and "na zabawę" not in txt(p, "#bye"), f"{label} final has no play-time block")

    print("station times: green when on time, warm when over")
    c, p = new(b, 844, 390)
    p.click("#btnPause")
    adv(p, 90); p.click("#btnGo"); p.wait_for_timeout(450)          # 1:30 of 6:00
    adv(p, 8 * 60 + 30); p.click("#btnGo"); p.wait_for_timeout(450)  # 8:30 of 8:00
    check(p.inner_text("#stations .st:nth-child(1) .took") == "1:30", "first station 1:30")
    check("under" in (p.get_attribute("#stations .st:nth-child(1) .took", "class") or ""), "1:30 is on time")
    took2 = p.inner_text("#stations .st:nth-child(2) .took")
    check(took2 in ("8:30", "8:31"), f"second station about 8:30 (got {took2})")
    check("over" in (p.get_attribute("#stations .st:nth-child(2) .took", "class") or ""), "8:30 ran long")
    heights = p.eval_on_selector_all("#stations .took", "e=>e.map(x=>Math.round(x.getBoundingClientRect().height))")
    check(len(set(heights)) == 1 and heights[0] >= 10, f"time line keeps one height ({heights})")
    no_overflow(p, "844x390 two station times")
    allmsgs += p.msgs; c.close()

    print("layout: 844x390 every step + reward + final, taps, contrast")
    c, p = new(b, 844, 390)
    check(p.inner_text("#dayClockCard") == "07:20", "landscape day pill shows the clock")
    px = clock_px(p)
    check(112 <= px <= 126, f"844x390 clock is about 118px (got {px:.1f})")
    p.click("#btnPause")
    for step in range(4):
        adv(p, 20)
        audit(p, f"844x390 step {step+1}", "step")
        p.click("#btnGo"); adv(p, 0.5)
    audit(p, "844x390 reward", "reward")
    check(confetti_on(p), "landscape reward has confetti")
    check("Gratuluję!" in txt(p, "#reward") and ":" in txt(p, "#rewardPlay") and not txt(p, "#rewardPlay").startswith("+"), "landscape reward shows the countdown")
    p.click("#btnContinue"); adv(p, 20)
    audit(p, "844x390 last step", "step")
    p.click("#btnGo"); adv(p, 0.5)
    audit(p, "844x390 final", "final")
    check(confetti_on(p) and "Razem" not in txt(p, "#bye"), "landscape final is a confetti screen without a total row")
    allmsgs += p.msgs; c.close()

    for (w, h) in [(390, 844), (1024, 768), (1280, 800), (1440, 900), (360, 640), (667, 375), (768, 1024)]:
        c, p = new(b, w, h)
        p.click("#btnPause"); adv(p, 40)
        audit(p, f"{w}x{h} step 1", "step")
        px = clock_px(p)
        if (w, h) == (390, 844):
            check(112 <= px <= 126, f"phone portrait clock is about 118px (got {px:.1f})")
        if (w, h) in ((1280, 800), (1440, 900)):
            check(145 <= px <= 155, f"{w}x{h} clock stays near 150px (got {px:.1f})")
        p.click("#btnGo"); adv(p, 40); audit(p, f"{w}x{h} step 2", "step")
        p.click("#btnGo"); adv(p, 0.4); p.click("#btnGo"); adv(p, 0.4); p.click("#btnGo"); adv(p, 0.4)
        audit(p, f"{w}x{h} reward", "reward")
        if (w, h) == (1280, 800):
            gap = p.evaluate("""() => {
              const a = document.getElementById('rewardPlay').getBoundingClientRect();
              const b = document.getElementById('btnContinue').getBoundingClientRect();
              return Math.round(b.top - a.bottom);
            }""")
            check(0 <= gap <= 160, f"1280x800 cards stay with the button (gap {gap}px)")
        p.click("#btnContinue"); adv(p, 0.4)
        audit(p, f"{w}x{h} last step", "step")
        p.click("#btnGo"); adv(p, 0.4)
        audit(p, f"{w}x{h} final", "final")
        allmsgs += p.msgs; c.close()

    # ------------------------------------------------------ reduced motion
    c, p = new(b, reduced=True)
    anims = p.evaluate("document.getAnimations().filter(a=>a.playState==='running').length")
    check(anims == 0, f"prefers-reduced-motion: {anims} running animations")
    allmsgs += p.msgs; c.close()
    c, p = new(b)
    anims = p.evaluate("document.getAnimations().filter(a=>a.playState==='running').length")
    check(anims > 0, "animations run normally without reduced motion")
    c.close()

    b.close()
    check(not allmsgs, f"console errors/warnings: {allmsgs}")

print(f"\n{passes} checks passed, {len(fails)} failed")
for f in fails: print(" -", f)
raise SystemExit(1 if fails else 0)
