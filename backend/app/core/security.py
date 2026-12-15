from __future__ import annotations

import hashlib
import hmac
import ipaddress
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Request

from app.core.config import get_settings

_password_hasher = PasswordHasher(
    time_cost=3,
    memory_cost=65536,
    parallelism=4,
    hash_len=32,
    salt_len=16,
)


def hash_password(plain_password: str) -> str:
    """Hash a password using Argon2id."""
    return _password_hasher.hash(plain_password)


def verify_password(plain_password: str, password_hash: str) -> tuple[bool, bool]:
    """Verify a password against an Argon2id hash.

    Returns (is_valid, needs_rehash).
    """
    try:
        valid = _password_hasher.verify(password_hash, plain_password)
        if not valid:
            return False, False
        return True, _password_hasher.check_needs_rehash(password_hash)
    except VerifyMismatchError:
        return False, False
    except Exception:
        return False, False


def validate_password_strength(password: str) -> list[str]:
    """Enforce baseline password complexity policy."""
    errors: list[str] = []
    if len(password) < 10:
        errors.append("Password must be at least 10 characters long.")
    if not any(ch.isupper() for ch in password):
        errors.append("Password must include at least one uppercase letter.")
    if not any(ch.islower() for ch in password):
        errors.append("Password must include at least one lowercase letter.")
    if not any(ch.isdigit() for ch in password):
        errors.append("Password must include at least one number.")
    return errors


def generate_refresh_token() -> tuple[str, str]:
    """Generate a high-entropy opaque refresh token and its SHA-256 hex digest."""
    raw_token = secrets.token_urlsafe(48)
    return raw_token, hash_refresh_token(raw_token)


def hash_refresh_token(raw_token: str) -> str:
    """Return SHA-256 hex digest of an opaque refresh token."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_access_token(
    *,
    user_id: uuid.UUID,
    school_id: uuid.UUID | None,
    role: str,
    is_platform_admin: bool,
    session_id: uuid.UUID | None = None,
) -> tuple[str, str, int]:
    """Create a signed JWT access token.

    Returns (encoded_jwt, jti, expires_in_seconds).
    """
    settings = get_settings()
    now = datetime.now(UTC)
    expires_in = settings.access_token_expire_minutes * 60
    exp = now + timedelta(seconds=expires_in)
    jti = str(uuid.uuid4())
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "tid": str(school_id) if school_id is not None else None,
        "role": role,
        "adm": is_platform_admin,
        "jti": jti,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    if session_id is not None:
        payload["sid"] = str(session_id)
    token = jwt.encode(payload, settings.secret_key, algorithm=settings.jwt_algorithm)
    return token, jti, expires_in


def _normalize_ip_str(raw_ip: str) -> str:
    try:
        addr = ipaddress.ip_address(raw_ip)
        if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
            return str(addr.ipv4_mapped)
        return str(addr)
    except ValueError:
        return raw_ip


def extract_client_ip(request: Request) -> str:
    """Extract client IP, honoring X-Forwarded-For / X-Real-IP ONLY from trusted proxies."""
    peer_ip = _normalize_ip_str(request.client.host) if request.client else "unknown"
    settings = get_settings()
    is_trusted = False
    try:
        peer_addr = ipaddress.ip_address(peer_ip)
        for entry in settings.trusted_proxy_ips:
            try:
                if "/" in entry:
                    if peer_addr in ipaddress.ip_network(entry, strict=False):
                        is_trusted = True
                        break
                elif peer_addr == ipaddress.ip_address(entry):
                    is_trusted = True
                    break
            except ValueError:
                continue
    except ValueError:
        is_trusted = peer_ip in settings.trusted_proxy_ips

    if not is_trusted:
        return peer_ip

    xff = request.headers.get("X-Forwarded-For")
    if xff:
        candidate = xff.split(",")[0].strip()
        try:
            ipaddress.ip_address(candidate)
            return _normalize_ip_str(candidate)
        except ValueError:
            pass
    x_real = request.headers.get("X-Real-IP")
    if x_real:
        candidate = x_real.strip()
        try:
            ipaddress.ip_address(candidate)
            return _normalize_ip_str(candidate)
        except ValueError:
            pass
    return peer_ip


def generate_csrf_token() -> str:
    """Generate an HMAC-signed CSRF token for double-submit cookie validation."""
    settings = get_settings()
    nonce = secrets.token_urlsafe(24)
    sig = hmac.new(
        settings.secret_key.encode("utf-8"),
        nonce.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return f"{nonce}.{sig}"


def verify_csrf_token(cookie_token: str | None, header_token: str | None) -> bool:
    """Validate double-submit CSRF cookie/header pair and HMAC signature."""
    if not cookie_token or not header_token:
        return False
    if not hmac.compare_digest(cookie_token, header_token):
        return False
    if "." not in cookie_token:
        return False
    nonce, sig = cookie_token.split(".", 1)
    settings = get_settings()
    expected = hmac.new(
        settings.secret_key.encode("utf-8"),
        nonce.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(sig, expected)


def decode_access_token(token: str) -> dict[str, Any]:
    """Decode and validate a JWT access token."""
    settings = get_settings()
    payload = jwt.decode(
        token,
        settings.secret_key,
        algorithms=[settings.jwt_algorithm],
        options={"require": ["sub", "jti", "exp", "iat", "type"]},
    )
    if payload.get("type") != "access":
        raise jwt.InvalidTokenError("Token type must be access.")
    return payload
