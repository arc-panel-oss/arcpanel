#!/usr/bin/env python3
"""The TOTP code (RFC 6238, SHA-1, 6 digits) of a Base32 secret: totp.py SECRET [STEP]."""

import base64
import hashlib
import hmac
import struct
import sys
import time

secret = sys.argv[1].upper()
key = base64.b32decode(secret + "=" * (-len(secret) % 8))
step = int(sys.argv[2]) if len(sys.argv) > 2 else int(time.time()) // 30
digest = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
offset = digest[-1] & 15
code = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
print(f"{code % 10**6:06d}")
