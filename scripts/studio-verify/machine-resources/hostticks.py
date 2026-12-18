# Independent host CPU counter: kernel HOST_CPU_LOAD_INFO ticks, one JSON line per second.
import ctypes, json, sys, time
lib = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
lib.mach_host_self.restype = ctypes.c_uint
host = lib.mach_host_self()
def ticks():
    buf = (ctypes.c_uint * 4)(); n = ctypes.c_uint(4)
    rc = lib.host_statistics(host, 3, buf, ctypes.byref(n))
    if rc != 0: raise SystemExit(f"host_statistics {rc}")
    return {"user": buf[0], "system": buf[1], "idle": buf[2], "nice": buf[3]}
period = float(sys.argv[1]) if len(sys.argv) > 1 else 1.0
while True:
    print(json.dumps({"atMs": int(time.time() * 1000), **ticks()}), flush=True)
    time.sleep(period)
