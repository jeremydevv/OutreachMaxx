"""macOS physical footprint including the renderer, GPU and worker processes."""
import ctypes as ct
import os
import json
import subprocess as sp
import sys
from collections import Counter

lib = ct.CDLL("/usr/lib/libproc.dylib", use_errno=True)


class Usage(ct.Structure):
    _fields_ = [("uuid", ct.c_ubyte * 16)] + [
        (key, ct.c_uint64)
        for key in [
            "user",
            "system",
            "idle_wakeup",
            "interrupt_wakeup",
            "pageins",
            "wired",
            "resident",
            "footprint",
            "start",
            "exit",
        ]
    ]


def memory(pid):
    data = Usage()
    if lib.proc_pid_rusage(pid, 0, ct.byref(data)) != 0:
        raise OSError(ct.get_errno(), "proc_pid_rusage")
    return data.footprint


def processes():
    info = {}
    for line in sp.check_output(
        ["/bin/ps", "-axo", "pid=,ppid=,comm="], text=True
    ).splitlines():
        split = line.strip().split(None, 2)
        if len(split) == 3:
            a, b, c = split
            info[int(a)] = int(b), os.path.basename(c)
    return info


def snapshot(root, which, before):
    procs = processes()
    group = {root: "host"}
    if which == "electron":
        n = 0
        while len(group) > n:
            n = len(group)
            for pid, (ppid, name) in procs.items():
                if ppid in group:
                    assert "Electron" in name, "Unexpected process"
                    group[pid] = name.replace("Electron Helper", "helper")
    else:
        for pid,(parent,name) in procs.items():
            if parent==root:
                if name!='node': raise ValueError('Unexpected desktop child')
                group[pid]='service'
        for pid, (ppid, name) in procs.items():
            if pid not in before and name in {
                "com.apple.WebKit.GPU",
                "com.apple.WebKit.Networking",
                "com.apple.WebKit.WebContent",
            }:
                group[pid] = name.removeprefix("com.apple.WebKit.")
    parts = [(name, memory(pid)) for pid, name in group.items()]
    parts.sort()
    if which == "tauri" and Counter(group.values()) != Counter(
        ("host", "service", "WebContent", "GPU", "Networking")
    ):
        raise ValueError("unexpected WebKit set " + str(parts))
    if which == "electron" and len(group) < 4:
        raise ValueError("Missing Chromium processes")
    return {
        "MiB": round(sum(b for name, b in parts) / 2**20, 2),
        "parts": [[name, round(b / 2**20, 2)] for name, b in parts],
    }, set(group)


if len(sys.argv)==1:
    # Save only a set of pre-existing WebKit process IDs for disambiguation.
    print(json.dumps([pid for pid,(_,name) in processes().items() if name.startswith('com.apple.WebKit.')]))
else:
    result,group=snapshot(int(sys.argv[1]),sys.argv[2],set(json.loads(sys.argv[3])))
    print(json.dumps(result))
