"""Installs the app on a running emulator, opens it and checks it. Needs adb on the path."""
import os, re, subprocess, sys, time
OUT, APP = "smoke", "com.qevora.veyra"
os.makedirs(OUT, exist_ok=True)
failed = []
# The owner can close the site for a while. The app then shows that page, which is also a pass.
CHAT = "Meet Veyra|Ask Veyra|Veyra is closed"

def adb(*a, raw=False, check=False):
    r = subprocess.run(["adb", *a], capture_output=True, timeout=120)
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
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml")
    return adb("shell", "cat", "/sdcard/ui.xml")

def find(words, xml):
    for node in re.findall(r"<node [^>]*>", xml):
        text = " ".join(re.findall(r'(?:text|content-desc)="([^"]*)"', node)).strip()
        if re.search(words, text, re.I):
            b = list(map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', node).groups()))
            if b[2] > b[0] and b[3] > b[1]: return (b[0] + b[2]) // 2, (b[1] + b[3]) // 2

def wait(words, seconds=40):
    end = time.time() + seconds
    while time.time() < end:
        at = find(words, screen())
        if at: return at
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
if int(re.search(r", (\d+)\.", version).group(1)) < 108:
    step("an outdated Android System WebView is explained", bool(wait("Veyra needs a newer version", 30)))
    shot("update"); sys.exit(1 if failed else 0)
step("the opening finishes and the live chat shows", bool(wait(CHAT, 60)))
shot("chat")

wait(CHAT, 30); closed = bool(find("Veyra is closed", screen())); print("the site is", "closed" if closed else "open")
if step("Sign in button is there", bool(at := wait("Admin sign-in with GitHub" if closed else "^Sign in$", 10))):
    if not closed: adb("shell", "input", "tap", *map(str, at)); time.sleep(3); shot("signin")
    if closed or step("Continue with Google is there", bool(at := wait("Continue with Google", 15))):
        adb("shell", "input", "tap", *map(str, at)); time.sleep(8); shot("browser")
        step("sign-in leaves for the browser", APP not in front())
        # A made-up code must come back to the app, reach the server and be refused there.
        adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", "veyra://signin?code=not-a-real-code-000")
        step("the return link opens the app and a wrong code is refused", bool(wait("Sign-in did not finish", 25)))
        step("the app is in front again", APP in front()); shot("return")

adb("shell", "am", "force-stop", APP)
adb("shell", "am", "force-stop", "com.android.chrome")  # its welcome screen can pop up over the app
adb("shell", "svc", "wifi", "disable"); adb("shell", "svc", "data", "disable"); time.sleep(3)
adb("shell", "am", "start", "-n", f"{APP}/.MainActivity")
offline = wait("Try again", 40); shot("offline")
step("with no internet it says so and offers Try again", bool(offline))
adb("shell", "svc", "wifi", "enable"); adb("shell", "svc", "data", "enable"); time.sleep(3)
if offline:
    adb("shell", "input", "tap", *map(str, offline))
    step("Try again recovers", bool(wait(CHAT, 75))); shot("recovered")

log = adb("logcat", "-d"); open(f"{OUT}/log.txt", "w").write(log)
step("no crash", not re.search(rf"FATAL EXCEPTION[\s\S]{{0,300}}{APP}", log))
sys.exit(1 if failed else 0)
