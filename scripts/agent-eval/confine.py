#!/usr/bin/python3 -I
"""The shell of the agent under evaluation (CLAUDE_CODE_SHELL_PREFIX): one command, held to its throwaway folder.

Landlock, which needs no privilege: the command writes only under CONTOBOT_WORK_ROOT, reads only the system, the tools and
that folder (never this checkout, the person's home or a credential), and opens no TCP connection. Without Landlock in
the kernel nothing runs.
"""
import ctypes
import os
import struct
import sys

libc = ctypes.CDLL(None, use_errno=True)
CREATE, ADD, RESTRICT = 444, 445, 446
READ = 1 << 0 | 1 << 2 | 1 << 3  # execute, read a file, list a folder
FILE_BITS = 1 << 0 | 1 << 1 | 1 << 2 | 1 << 14
ALL = (1 << 15) - 1
NET = 1 << 0 | 1 << 1  # bind and connect


def call(number, *args):
    value = libc.syscall(number, *args)
    if value < 0:
        raise OSError(ctypes.get_errno(), "landlock")
    return value


def main():
    root = os.environ["CONTOBOT_WORK_ROOT"]
    home = os.path.expanduser("~")
    if call(CREATE, None, 0, 1) < 4:
        raise OSError("this kernel's Landlock can't hold the network back")
    rules = call(CREATE, struct.pack("QQ", ALL, NET), 16, 0)

    def allow(path, access):
        try:
            fd = os.open(path, os.O_PATH | os.O_CLOEXEC)
        except FileNotFoundError:
            return
        if not os.path.isdir(path):
            access &= FILE_BITS
        call(ADD, rules, 1, struct.pack("=Qi", access, fd), 0)
        os.close(fd)

    for path in ("/usr", "/bin", "/sbin", "/lib", "/lib64", "/etc", "/proc", "/sys", "/opt"):
        allow(path, READ)
    for path in (".bun/bin", ".claude/shell-snapshots", ".claude/rm-guard"):
        allow(os.path.join(home, path), READ)
    allow("/dev", ALL)
    allow(root, ALL)
    # The CLI reads the folder a command ended in from here.
    for name in os.listdir("/tmp"):
        if name.startswith("claude-") and name.endswith("-cwd"):
            allow(os.path.join("/tmp", name), ALL)
    libc.prctl(38, 1, 0, 0, 0)  # no new privileges
    call(RESTRICT, rules, 0)
    os.environ["HOME"] = os.path.join(root, "home")
    for name in [n for n in os.environ if n.startswith(("CLAUDE", "ANTHROPIC", "T3", "SSH", "GH_", "GITHUB"))]:
        del os.environ[name]
    os.execv("/bin/bash", ["bash", "-c", *sys.argv[1:]])


try:
    main()
except OSError as error:
    sys.exit(f"agent-eval: the command was not run, its confinement failed: {error}")
