#!/usr/bin/env python3
"""Writes the upload-key signing properties file that app/build.gradle.kts reads.

Usage: write-signing-properties.py <keystore path> <properties path>
Reads UPLOAD_STORE_PASSWORD, UPLOAD_KEY_ALIAS and UPLOAD_KEY_PASSWORD from the environment, so
they never appear on a command line, and escapes them as java.util.Properties.store does: values
may hold spaces, '=', ':', '#', '!', backslashes, control characters or any Unicode character.
"""
import os
import sys


def escape(text: str, key: bool = False) -> str:
    out = []
    for index, ch in enumerate(text):
        if ch == "\\":
            out.append("\\\\")
        elif ch == "\t":
            out.append("\\t")
        elif ch == "\n":
            out.append("\\n")
        elif ch == "\r":
            out.append("\\r")
        elif ch == "\f":
            out.append("\\f")
        elif ch == " " and (key or index == 0):
            out.append("\\ ")
        elif ch in "=:#!":
            out.append("\\" + ch)
        elif ord(ch) < 0x20 or ord(ch) > 0x7E:
            units = ch.encode("utf-16-be")
            out.extend("\\u%04x" % int.from_bytes(units[i:i + 2], "big") for i in range(0, len(units), 2))
        else:
            out.append(ch)
    return "".join(out)


def main() -> None:
    keystore, target = sys.argv[1], sys.argv[2]
    values = {
        "storeFile": keystore,
        "storePassword": os.environ["UPLOAD_STORE_PASSWORD"],
        "keyAlias": os.environ["UPLOAD_KEY_ALIAS"],
        "keyPassword": os.environ["UPLOAD_KEY_PASSWORD"],
    }
    descriptor = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w", encoding="ascii") as file:
        for key, value in values.items():
            file.write(escape(key, key=True) + "=" + escape(value) + "\n")


if __name__ == "__main__":
    main()
