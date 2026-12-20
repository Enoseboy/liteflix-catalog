"""Passive LiteFlix live-state sampler. No input events, APK installation, media capture or network interception."""
from __future__ import annotations
import argparse, datetime, json, os, pathlib, re, shutil, subprocess, sys, time
import xml.etree.ElementTree as ET

PACKAGE = "app.liteflix.mobile.a3pauseqa"
STATES = ("正在播", "正在连接", "缓冲中", "已暂停", "等待重试", "已结束", "播放失败")

def wifi_unmetered(text):
    default = re.search(r"Active default network:\s*(\d+)", text)
    if not default:
        return False
    line = next((s for s in text.splitlines() if "NetworkAgentInfo" in s and
                 "network{" + default[1] + "}" in s), "")
    return bool(re.search(r"\bTransports:\s*WIFI\b", line) and re.search(r"\bNOT_METERED\b", line))

def foreground(text):
    return any("topResumedActivity=" in s and " " + PACKAGE + "/" in s for s in text.splitlines())

def state_from_tree(raw, station):
    start, end = raw.find("<?xml"), raw.rfind("</hierarchy>")
    if start < 0 or end < start:
        return "未观察到"
    try:
        tree = ET.fromstring(raw[start:end+len("</hierarchy>")])
    except ET.ParseError:
        return "未观察到"
    labels = {v for n in tree.iter("node") if n.get("package") == PACKAGE
              for v in (n.get("text"), n.get("content-desc")) if v}
    return next((state for state in STATES if station + " " + state in labels), "未观察到")

def collect(read, station, duration, interval, clock=time.monotonic, sleep=time.sleep):
    started, rows = clock(), []
    def safe():
        return foreground(read("shell","dumpsys","activity","activities")) and \
            wifi_unmetered(read("shell","dumpsys","connectivity"))
    while True:
        if not safe():
            return rows, "非目标应用前台或非未计费Wi-Fi，已停止"
        raw = read("exec-out","uiautomator","dump","/dev/tty")
        if not safe():
            return rows, "读取期间前台或网络变化，已丢弃本次读数"
        elapsed = clock()-started
        rows.append({"seconds": round(elapsed, 2), "state": state_from_tree(raw, station)})
        if elapsed >= duration:
            return rows, "完成采样"
        if len(rows) >= 3 and all(item["state"] == "未观察到" for item in rows[-3:]):
            return rows, "未定位到该频道的播放状态"
        sleep(max(0, min(interval, duration-elapsed)))

def main(args=None):
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--serial",default=os.environ.get("ANDROID_SERIAL"),help="explicitly authorized ADB device")
    p.add_argument("--adb",default=shutil.which("adb"))
    p.add_argument("--station",required=True,help="exact channel display name, currently playing in normal QA app")
    p.add_argument("--seconds",type=int,default=60);p.add_argument("--interval",type=int,default=15)
    p.add_argument("--output",type=pathlib.Path,required=True)
    a=p.parse_args(args)
    if not a.adb or not a.serial or not a.station.strip() or len(a.station)>80:
        p.error("specify --adb, an explicit device serial and a channel name")
    if not (5<=a.seconds<=1200 and 5<=a.interval<=60):
        p.error("duration 5..1200 seconds; interval 5..60 seconds")
    if a.output.exists():
        p.error("choose a new JSON output; previous evidence will not be overwritten")
    def read(*cmd):
        return subprocess.check_output([a.adb,"-s",a.serial,*cmd],timeout=18,stderr=subprocess.DEVNULL,
                                       encoding="utf8",errors="replace")
    try:
        samples, outcome=collect(read,a.station,a.seconds,a.interval)
    except (subprocess.SubprocessError,OSError):
        print("ADB sampling unavailable or timed out; nothing assumed",file=sys.stderr);return 2
    record={"station":a.station,"observedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "count":len(samples),"playingCount":sum(s["state"]=="正在播" for s in samples),
            "outcome":outcome,"samples":samples,"limits":"Sampled app state only; no audio, quality or zero-stall guarantee."}
    with a.output.open("x",encoding="utf8") as f:json.dump(record,f,ensure_ascii=False,indent=2)
    print(f'{outcome}: {record["playingCount"]}/{record["count"]}')
    return 0 if outcome=="完成采样" and record["playingCount"] else 1
if __name__=="__main__":sys.exit(main())
