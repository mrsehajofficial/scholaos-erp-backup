from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote

import jwt

from app.core.config import get_settings


def _derive_enc_key() -> bytes:
    secret = get_settings().secret_key.encode("utf-8")
    return hashlib.sha256(b"scholaos-totp-enc-v1:" + secret).digest()


def _derive_mac_key() -> bytes:
    secret = get_settings().secret_key.encode("utf-8")
    return hashlib.sha256(b"scholaos-totp-mac-v1:" + secret).digest()


def encrypt_totp_secret(plain_secret: str) -> str:
    """Encrypt a TOTP Base32 secret with authenticated stream encryption."""
    raw = plain_secret.encode("utf-8")
    nonce = secrets.token_bytes(16)
    keystream = hashlib.sha256(_derive_enc_key() + nonce).digest()
    ct = bytes(b ^ keystream[i % len(keystream)] for i, b in enumerate(raw))
    tag = hmac.new(_derive_mac_key(), nonce + ct, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(nonce + ct + tag).decode("ascii")


def decrypt_totp_secret(token: str) -> str:
    """Verify MAC and decrypt a stored TOTP secret."""
    blob = base64.urlsafe_b64decode(token.encode("ascii"))
    if len(blob) < 48:
        raise ValueError("Invalid encrypted TOTP secret.")
    nonce, ct, tag = blob[:16], blob[16:-32], blob[-32:]
    expected = hmac.new(_derive_mac_key(), nonce + ct, hashlib.sha256).digest()
    if not hmac.compare_digest(tag, expected):
        raise ValueError("TOTP secret integrity check failed.")
    keystream = hashlib.sha256(_derive_enc_key() + nonce).digest()
    plain = bytes(b ^ keystream[i % len(keystream)] for i, b in enumerate(ct))
    return plain.decode("utf-8")


def generate_totp_secret() -> str:
    """Generate a 160-bit Base32 TOTP secret (without padding)."""
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def build_otpauth_uri(*, secret: str, email: str, issuer: str = "School OS") -> str:
    label = quote(f"{issuer}:{email}")
    return f"otpauth://totp/{label}?secret={secret}&issuer={quote(issuer)}&digits=6&period=30"


def _totp_at(secret: str, counter: int) -> str:
    padded = secret.upper() + "=" * ((8 - len(secret) % 8) % 8)
    key = base64.b32decode(padded, casefold=True)
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = (struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF) % 1_000_000
    return f"{code_int:06d}"


def verify_totp_code(
    secret: str, code: str, *, window: int = 1, now_ts: float | None = None
) -> bool:
    """Verify a 6-digit RFC 6238 TOTP code with +/- window step tolerance."""
    clean = code.strip().replace(" ", "")
    if len(clean) != 6 or not clean.isdigit():
        return False
    ts = int(now_ts if now_ts is not None else time.time())
    step = ts // 30
    for delta in range(-window, window + 1):
        if hmac.compare_digest(_totp_at(secret, step + delta), clean):
            return True
    return False


def generate_backup_codes(count: int = 8) -> tuple[list[str], list[str]]:
    """Generate single-use recovery codes and their SHA-256 hashes."""
    plain: list[str] = []
    hashes: list[str] = []
    for _ in range(count):
        code = f"{secrets.token_hex(2).upper()}-{secrets.token_hex(2).upper()}"
        plain.append(code)
        hashes.append(hashlib.sha256(code.encode("utf-8")).hexdigest())
    return plain, hashes


def hash_backup_code(code: str) -> str:
    return hashlib.sha256(code.strip().upper().encode("utf-8")).hexdigest()


def create_mfa_challenge_token(
    *,
    user_id: uuid.UUID,
    school_id: uuid.UUID | None,
    client_type: str,
    device_info: str | None,
    ip_address: str | None,
) -> str:
    settings = get_settings()
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "tid": str(school_id) if school_id is not None else None,
        "ct": client_type,
        "dev": device_info[:120] if device_info else None,
        "ip": ip_address,
        "type": "mfa_challenge",
        "jti": str(uuid.uuid4()),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=5)).timestamp()),
    }
    return jwt.encode(payload, settings.secret_key, algorithm=settings.jwt_algorithm)


def decode_mfa_challenge_token(token: str) -> dict[str, Any]:
    settings = get_settings()
    payload = jwt.decode(
        token,
        settings.secret_key,
        algorithms=[settings.jwt_algorithm],
        options={"require": ["sub", "jti", "exp", "iat", "type"]},
    )
    if payload.get("type") != "mfa_challenge":
        raise jwt.InvalidTokenError("Invalid MFA challenge token.")
    return payload
