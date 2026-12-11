#!/usr/bin/env python3
"""Playwright smoke test (system Chrome). Needs a static server on :8765:

    python3 -m http.server 8765 --directory .
    python3 tests/e2e_smoke.py
"""
import json
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8765/index.html"
FIXED = "2026-12-11T07:20:00"  # Friday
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

def adv(p, sec): p.clock.run_for(int(sec * 1000)); p.wait_for_timeout(60)
def txt(p, sel): return p.text_content(sel).replace("\n", " ").strip()
def clock(p): return p.inner_text("#clock")
def gos(p, sec=0):
    adv(p, sec); p.click("#btnGo"); adv(p, 0.5)
def station_states(p): return p.eval_on_selector_all("#stations .st", "e=>e.map(x=>x.className.replace('st ',''))")
def station_labels(p): return p.eval_on_selector_all("#stations .st .lb", "e=>e.map(x=>x.textContent)")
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

    # ---------------------------------------------------------------- flow
    print("flow: 1 -> 2 -> 3 -> 4 -> reward")
    c, p = new(b)
    check(txt(p, "#dayBar") == "Piątek" and txt(p, "#dayCard") == "Piątek", "day of week pill shows Piątek")
    check(station_labels(p) == ["Śniadanie", "Zęby", "Ubieranie", "Kurtka"], "default station order/labels")
    check(txt(p, "#stepTitle") == "Śniadanie" and clock(p) == "10:00", "ready on step 1 at 10:00")
    check("Start" in txt(p, "#btnPause"), "ready shows Start")
    adv(p, 30); check(clock(p) == "10:00", "timer does not run before Start")
    p.click("#btnPause"); adv(p, 100)
    check(clock(p) == "08:20", f"countdown after 100 s (got {clock(p)})")
    check("Pauza" in txt(p, "#btnPause"), "Pauza label while running")
    check("Reszta czasu przejdzie do kroku 2" in txt(p, "#pills"), "soft pill on step 1")
    check("+8 min bonusu dla kroku 2" in txt(p, "#btnGo"), f"button subtitle (got {txt(p, '#btnGo')})")
    p.click("#btnPause"); adv(p, 50); check(clock(p) == "08:20", "pause freezes")
    check("Dalej" in txt(p, "#btnPause"), "Dalej label while paused")
    p.click("#btnPause"); adv(p, 20); check(clock(p) == "08:00", "resume continues")
    gos(p)  # complete step 1 with 8:00 left -> bonus 480 s
    check(txt(p, "#stepTitle") == "Mycie zębów", "advanced to step 2")
    check(station_states(p) == ["done", "active", "next", "next"], f"stations {station_states(p)}")
    check(clock(p) == "11:00", f"step 2 = 3:00 + 8:00 bonus (got {clock(p)})")
    check("+08:00 z kroku 1" in txt(p, "#pills"), "bonus pill with exact carry")
    gos(p, 60)  # 10:00 left -> carries 10:00 to step 3 (not 18:00!)
    check(txt(p, "#stepTitle") == "Ubieranie się", "step 3")
    check(clock(p) == "17:00", f"step 3 = 7:00 + 10:00 carried, no double counting (got {clock(p)})")
    # tap NEXT station completes current step
    p.click("#stations .st:nth-child(4)"); adv(p, 0.5)
    check(txt(p, "#stepTitle") == "Kurtka i czapka", "tapping next station completes + advances")
    check("Wychodzimy!" in txt(p, "#btnGo") and "bonus" not in txt(p, "#btnGo").lower(), f"last step button: {txt(p, '#btnGo')}")
    check("Reszta czasu" not in txt(p, "#pills"), "no 'Reszta czasu' on last step")
    # go back via earlier station, then forward again
    p.click("#stations .st:nth-child(3)"); adv(p, 0.5)
    check(txt(p, "#stepTitle") == "Ubieranie się", "earlier station goes back")
    p.click("#btnBack"); adv(p, 0.5)
    check(txt(p, "#stepTitle") == "Mycie zębów", "‹ goes back")
    p.click("#btnGo"); adv(p, 0.5); p.click("#btnGo"); adv(p, 0.5)
    check(txt(p, "#stepTitle") == "Kurtka i czapka", "back at last step")
    check(p.is_hidden("#reward"), "reward hidden before the last step is done")
    adv(p, 30)
    p.click("#btnGo"); adv(p, 1)
    check(p.is_visible("#reward"), "reward visible after Wychodzimy!")
    check(p.is_hidden("#btnGo"), "controls hidden on reward")
    saved = txt(p, "#savedPill"); print("  reward:", saved)
    check(saved == "Zaoszczędziliście 16:59 na jedzeniu, zębach i ubieraniu!", f"saved-time pill text (got {saved})")
    check(p.eval_on_selector_all("#goldStars .gs .lb", "e=>e.map(x=>x.textContent)") == ["Śniadanie", "Zęby", "Ubieranie", "Kurtka"], "4 gold stars in order")
    check(txt(p, "#dayCard") == "Piątek" and p.is_visible("#dayCard"), "day pill on reward")
    p.click("#btnAgain"); adv(p, 0.5)
    check(txt(p, "#stepTitle") == "Śniadanie" and clock(p) == "10:00" and "Start" in txt(p, "#btnPause"), "Zacznij od nowa -> step 1 ready")
    allmsgs += p.msgs; c.close()

    # reward when nothing was saved
    c, p = new(b, 844, 390)
    p.click("#btnPause")
    for i in range(3): adv(p, 10000); p.click("#btnGo"); adv(p, 0.5)   # every step runs out
    adv(p, 5); p.click("#btnGo"); adv(p, 1)
    check("Wszystko gotowe na czas — super poranek!" in txt(p, "#savedPill"), f"zero-saved text (got {txt(p, '#savedPill')})")
    allmsgs += p.msgs; c.close()

    # overtime does not crash
    c, p = new(b)
    p.click("#btnPause"); adv(p, 9999)
    check(clock(p) == "00:00" and "Czas minął" in txt(p, "#pills"), "overtime stays 00:00 with gentle pill")
    allmsgs += p.msgs; c.close()

    # ------------------------------------------------------------ settings
    print("settings: reorder, persistence, close paths, corrupt JSON")
    c, p = new(b)
    p.click("#openSettings")
    check(p.is_visible("#sheet") and "Do godziny" in txt(p, "#sheet") and "Łączny czas" in txt(p, "#sheet"), "sheet opens with both modes")
    check(p.eval_on_selector("#page", "e=>e.inert"), "page inert behind sheet")
    p.click("#tabTarget")
    check("zostało 25 min → podział automatyczny" in txt(p, "#calc"), f"banner (got {txt(p, '#calc')})")
    p.click("#targetPlus"); check(p.inner_text("#targetTime") == "07:50", "+5 -> 07:50")
    check("zostało 30 min" in txt(p, "#calc"), "banner updates to 30 min")
    for _ in range(6): p.click("#targetMinus")
    check(p.inner_text("#targetTime") == "07:20", "target 07:20 (= now)")
    check("już minęła" in txt(p, "#calc") and "minimum 4 min" in txt(p, "#calc"), f"past clamp message (got {txt(p, '#calc')})")
    check(txt(p, "#sumLabel") == "razem 4 min", "sum 4 min on clamp")
    # Escape discards
    p.keyboard.press("Escape")
    check(p.is_hidden("#sheet") or p.is_hidden("#overlay"), "Escape closes")
    check(p.evaluate("localStorage.getItem('poranny-stoper:settings')") is None, "nothing saved by Escape")
    p.click("#openSettings"); p.click("#scrim", position={"x": 5, "y": 5}); check(p.is_hidden("#overlay"), "backdrop closes")
    p.click("#openSettings"); p.click("#btnClose"); check(p.is_hidden("#overlay"), "× closes")
    # reorder: Kurtka up twice, Śniadanie untouched; ↑ disabled on first, ↓ on last
    p.click("#openSettings"); p.click("#tabTotal"); p.click("[data-total='30']")
    check(txt(p, "#sumLabel") == "razem 30 min", "chip 30")
    check(p.get_attribute("[data-total='30']", "aria-pressed") == "true", "chip pressed")
    check(p.is_disabled("li[data-id=breakfast] [data-act=up]") and p.is_disabled("li[data-id=jacket] [data-act=down]"), "edge arrows disabled")
    p.click("li[data-id=jacket] [data-act=up]"); p.click("li[data-id=jacket] [data-act=up]")
    order = p.eval_on_selector_all("#stepList li", "e=>e.map(x=>x.dataset.id)")
    check(order == ["breakfast", "jacket", "teeth", "dressing"], f"order {order}")
    p.click("li[data-id=teeth] [data-act=plus]"); p.click("li[data-id=teeth] [data-act=plus]")
    check(txt(p, "#sumLabel") == "razem 32 min", f"sum after + + (got {txt(p, '#sumLabel')})")
    # tap audit inside the sheet
    small = p.evaluate(TAP_JS); check(not small, f"sheet tap targets: {small}")
    p.click("#btnApply"); adv(p, 1)
    check(p.is_hidden("#overlay"), "apply closes sheet")
    check(station_labels(p) == ["Śniadanie", "Kurtka", "Zęby", "Ubieranie"], f"new order applied {station_labels(p)}")
    check("Pauza" in txt(p, "#btnPause") and clock(p) in ("12:00", "11:59"), f"apply restarts running from step 1 (clock {clock(p)})")
    saved = json.loads(p.evaluate("localStorage.getItem('poranny-stoper:settings')"))
    check(saved["order"] == ["breakfast", "jacket", "teeth", "dressing"] and saved["mode"] == "total" and saved["totalMinutes"] == 32, f"stored {saved}")
    # persistence across reload
    p.reload(); p.wait_for_timeout(300)
    check(station_labels(p) == ["Śniadanie", "Kurtka", "Zęby", "Ubieranie"], "order survives reload")
    check(clock(p) == "12:00" and "Start" in txt(p, "#btnPause"), f"duration survives reload (clock {clock(p)})")
    # reordering changes the last step: Ubieranie is now last
    p.click("#btnPause")
    for _ in range(3): adv(p, 5); p.click("#btnGo"); adv(p, 0.5)
    check(txt(p, "#stepTitle") == "Ubieranie się" and "Wychodzimy!" in txt(p, "#btnGo") and "Reszta czasu" not in txt(p, "#pills"), "reordered last step behaves as last step")
    # closing sheet without applying resumes a running timer
    p.click("#openSettings"); t0 = clock(p); adv(p, 30); check(clock(p) == t0, "timer paused while sheet open")
    p.keyboard.press("Escape"); adv(p, 10); check(clock(p) != t0, "timer resumes after closing sheet")
    allmsgs += p.msgs; c.close()

    c, p = new(b, init_storage="{broken json")
    check(station_labels(p) == ["Śniadanie", "Zęby", "Ubieranie", "Kurtka"] and clock(p) == "10:00", "corrupt localStorage -> defaults")
    allmsgs += p.msgs; c.close()
    c, p = new(b, init_storage=json.dumps({"order": ["jacket", "teeth", "dressing", "breakfast"], "minutes": {"jacket": 2, "teeth": 2, "dressing": 2, "breakfast": 99}, "mode": "total"}))
    check(station_labels(p)[0] == "Kurtka" and clock(p) == "02:00", "partially invalid storage repaired per field")
    allmsgs += p.msgs; c.close()

    # ------------------------------------------------- layout audits (844x390)
    print("layout: 844x390 every step + reward, taps, contrast")
    c, p = new(b, 844, 390)
    p.click("#btnPause")
    for step in range(4):
        adv(p, 20)
        no_overflow(p, f"844x390 step {step+1}")
        r = p.evaluate("""()=>{const bad=[];const vw=innerWidth,vh=innerHeight;for(const e of document.querySelectorAll('#route,#info,#ctl,.card,.pills,.head,.bar,.ticks,#btnGo,#btnPause,#btnBack,#openSettings,.st')){const r=e.getBoundingClientRect();if(r.right>vw+0.5||r.bottom>vh+0.5||r.left<-0.5||r.top<-0.5)bad.push([e.id||e.className,Math.round(r.right),Math.round(r.bottom)])}
          const q=(s)=>document.querySelector(s).getBoundingClientRect();const info=q('#info'),ctl=q('#ctl'),route=q('#route');return {bad, gap1:Math.round(info.top-route.bottom), gap2:Math.round(ctl.top-info.bottom), pillsH:Math.round(q('#pills').height)}}""")
        check(not r["bad"] and r["gap1"] >= 0 and r["gap2"] >= 0, f"844x390 step {step+1} element bounds/overlaps {r}")
        small = p.evaluate(TAP_JS); check(not small, f"844x390 step {step+1} tap targets {small}")
        bad = p.evaluate(CONTRAST_JS); check(not bad, f"844x390 step {step+1} contrast {bad}")
        p.click("#btnGo"); adv(p, 0.5)
    no_overflow(p, "844x390 reward")
    small = p.evaluate(TAP_JS); check(not small, f"reward tap targets {small}")
    bad = p.evaluate(CONTRAST_JS); check(not bad, f"reward contrast {bad}")
    pillbox = p.evaluate("(()=>{const a=document.getElementById('dayCard').getBoundingClientRect();return [a.left,a.top,a.width,a.height].map(Math.round)})()")
    print("  day pill box (reward):", pillbox)
    allmsgs += p.msgs; c.close()

    for (w, h) in [(390, 844), (1024, 768), (1440, 900), (360, 640), (667, 375), (768, 1024)]:
        c, p = new(b, w, h)
        p.click("#btnPause"); adv(p, 40)
        no_overflow(p, f"{w}x{h} step 1")
        small = p.evaluate(TAP_JS); check(not small, f"{w}x{h} tap targets {small}")
        bad = p.evaluate(CONTRAST_JS); check(not bad, f"{w}x{h} contrast {bad}")
        p.click("#btnGo"); adv(p, 40); no_overflow(p, f"{w}x{h} step 2 (bonus pill)")
        for _ in range(3): p.click("#btnGo"); adv(p, 0.5)
        no_overflow(p, f"{w}x{h} reward")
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
