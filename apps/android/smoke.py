"""Installs the app on a running emulator, opens it and checks it. Needs adb on the path."""
import os, re, subprocess, sys, time
OUT, APP = "smoke", "com.qevora.veyra"
os.makedirs(OUT, exist_ok=True)
failed = []
# The owner can close the site for a while. The app then says so, which is also a pass.
CHAT = "Meet Veyra|Veyra is closed"

def adb(*a, raw=False, check=False):
    try: r = subprocess.run(["adb", *a], capture_output=True, timeout=60)
    except subprocess.TimeoutExpired: print(f"The emulator stopped answering: adb {' '.join(a)}", flush=True); sys.exit(3)
    if check and r.returncode: sys.exit(r.stderr.decode() or r.stdout.decode())
    return r.stdout if raw else r.stdout.decode(errors="replace")

def shot(name): open(f"{OUT}/{name}.png", "wb").write(adb("exec-out", "screencap", "-p", raw=True))

# A fresh emulator updates Google Play services, and Android then closes every app that uses its fonts.
# That is the system's doing, so open the app again. Any other way of closing still fails the check.
UPDATED = rf"Killing \d+:{APP}/\S+ \(adj \S+\): depends on provider com\.google\.android\.gms/"
reopened = 0
def reopen():
    global reopened
    closed = len(re.findall(UPDATED, adb("logcat", "-d", "-s", "ActivityManager:I")))
    if closed > reopened:
        reopened = closed; print("Google Play services updated and Android closed the app, so opening it again", flush=True)
        adb("shell", "am", "start", "-W", "-n", f"{APP}/.MainActivity"); time.sleep(6)

def screen():
    reopen()
    # When the phone is too busy to be read, this writes nothing. Without rm, the last screen would be read again.
    adb("shell", "rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml")
    return adb("shell", "cat", "/sdcard/ui.xml")

def find(words, xml):
    for node in re.findall(r"<node [^>]*>", xml):
        text = " ".join(re.findall(r'(?:text|content-desc)="([^"]*)"', node)).strip()
        if re.search(words, text, re.I):
            b = list(map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', node).groups()))
            if b[2] > b[0] and b[3] > b[1]: return (b[0] + b[2]) // 2, (b[1] + b[3]) // 2

def wait(words, seconds=40):
    end, seen = time.time() + seconds, reopened
    while time.time() < end:
        at = find(words, screen())
        if at: return at
        if reopened > seen: end, seen = time.time() + seconds, reopened  # the app started over, so the wait does too
        time.sleep(1)

def step(name, ok):
    print(("PASS " if ok else "FAIL ") + name, flush=True)
    if not ok: failed.append(name)
    return ok

def front(): return adb("shell", "dumpsys activity activities | grep -E 'ResumedActivity'")

adb("install", "-r", "app/build/outputs/apk/release/app-release.apk", check=True)
adb("logcat", "-c")
version = adb("shell", "dumpsys webviewupdate | grep -i 'current webview package'").strip(); print(version)
film = subprocess.Popen(["adb", "shell", "screenrecord", "--time-limit", "15", "/sdcard/opening.mp4"])
time.sleep(1)
adb("shell", "am", "start", "-W", "-n", f"{APP}/.MainActivity", check=True)
film.wait(); adb("pull", "/sdcard/opening.mp4", f"{OUT}/opening.mp4")
if int(re.search(r", (\d+)\.", version).group(1)) < 111:
    step("an outdated Android System WebView is explained", bool(wait("Veyra needs a newer version", 30)))
    shot("update"); sys.exit(1 if failed else 0)
step("the opening finishes and the first screen shows", bool(wait(CHAT, 60)))
time.sleep(2); shot("home")

def tap(words, seconds=30):
    at = wait(words, seconds)
    if at: adb("shell", "input", "tap", *map(str, at))
    return bool(at)

step("the sidebar opens", tap("Show the sidebar") and bool(wait("Search everything", 30))); time.sleep(1); shot("sidebar")
step("settings open", tap("Not signed in") and bool(wait("Theme", 30))); time.sleep(1); shot("settings")
size = list(map(int, re.search(r"(\d+)x(\d+)", adb("shell", "wm", "size")).groups()))
for _ in range(4): adb("shell", "input", "swipe", str(size[0] // 2), str(size[1] * 8 // 10), str(size[0] // 2), str(size[1] * 4 // 10), "300")
step("the Qore part runs on the phone", bool(wait("run on Qore", 30))); shot("qore")
adb("shell", "input", "keyevent", "4"); time.sleep(1)
step("back closes settings but not the app", bool(wait("Search everything|Show the sidebar", 30)) and not find("Theme", screen()) and APP in front())
adb("shell", "input", "keyevent", "4"); time.sleep(1)

if step("Sign in button is there", tap("^Sign in$")):
    step("the sign-in panel shows", bool(wait("Open my browser", 30))); time.sleep(1); shot("signin")
    tap("Open my browser"); time.sleep(8); shot("browser")
    step("sign-in leaves for the browser", not re.search(rf"{APP}|launcher", front() or APP, re.I))
    # A made-up code must come back to the app, reach the server and be refused there.
    adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", "veyra://signin?code=not-a-real-code-000")
    step("the return link opens the app and a wrong code is refused", bool(wait("Sign-in didn.t finish", 25)))
    step("the app is in front again", APP in front()); shot("return")

adb("shell", "am", "force-stop", APP)
adb("shell", "am", "force-stop", "com.android.chrome")  # its welcome screen can pop up over the app
adb("shell", "svc", "wifi", "disable"); adb("shell", "svc", "data", "disable"); time.sleep(3)
adb("shell", "am", "start", "-n", f"{APP}/.MainActivity")
step("with no internet the app still opens and says it is offline", bool(wait("^Offline$", 40))); shot("offline")
adb("shell", "svc", "wifi", "enable"); adb("shell", "svc", "data", "enable")
step("it reconnects by itself", bool(wait("^Sign in$", 75))); shot("recovered")

log = adb("logcat", "-d"); open(f"{OUT}/log.txt", "w").write(log)
step("no crash", not re.search(rf"FATAL EXCEPTION[\s\S]{{0,300}}{APP}", log))
sys.exit(1 if failed else 0)
