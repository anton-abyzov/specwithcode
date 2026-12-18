# Known-answer workload: burns a measured amount of CPU and memory under one parent.
# The parent reads its own and its reaped children's CPU from getrusage, the kernel's
# own accounting, which no sampler can miss.
import json, os, resource, subprocess, sys, time
out = sys.argv[1]
BURN = "import time\nwhile time.process_time() < %s: pass"
def cpu():
    s, c = resource.getrusage(resource.RUSAGE_SELF), resource.getrusage(resource.RUSAGE_CHILDREN)
    return s.ru_utime + s.ru_stime + c.ru_utime + c.ru_stime
phases = []
def phase(name, work):
    start, before = time.time(), cpu()
    extra = work() or {}
    phases.append({"name": name, "startMs": int(start * 1000), "endMs": int(time.time() * 1000), "cpuSeconds": cpu() - before, **extra})
def steady():
    kids = [subprocess.Popen([sys.executable, "-I", "-c", BURN % 15]) for _ in range(2)]
    for k in kids: k.wait()
def churn():
    end, count = time.time() + 20, 0
    while time.time() < end:
        kids = [subprocess.Popen([sys.executable, "-I", "-c", BURN % 0.25]) for _ in range(6)]
        for k in kids: k.wait()
        count += len(kids)
    return {"children": count}
def memory():
    block = bytearray(1536 * 1024 * 1024)
    for i in range(0, len(block), 4096): block[i] = 1
    time.sleep(14)
    return {"bytes": len(block), "pid": os.getpid()}
phase("idle-1", lambda: time.sleep(12))
phase("steady", steady)
phase("idle-2", lambda: time.sleep(12))
phase("churn", churn)
phase("idle-3", lambda: time.sleep(12))
phase("memory", memory)
phase("idle-4", lambda: time.sleep(12))
json.dump({"pid": os.getpid(), "thread": os.environ.get("SPECWEAVE_STUDIO_THREAD_ID"), "phases": phases}, open(out, "w"), indent=1)
