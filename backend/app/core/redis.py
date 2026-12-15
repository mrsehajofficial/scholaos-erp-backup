from __future__ import annotations

import time

from redis.asyncio import Redis

from app.core.config import get_settings

_redis_client: Redis | None = None


def get_redis() -> Redis:
    """Return singleton async Redis client."""
    global _redis_client
    if _redis_client is None:
        settings = get_settings()
        _redis_client = Redis.from_url(settings.redis_url, decode_responses=True)
    return _redis_client


async def close_redis() -> None:
    """Close the Redis client pool cleanly."""
    global _redis_client
    if _redis_client is not None:
        await _redis_client.aclose()
        _redis_client = None


async def blocklist_access_jti(jti: str, ttl_seconds: int) -> None:
    """Store revoked access token JTI in Redis until its natural expiration."""
    if ttl_seconds <= 0:
        return
    redis = get_redis()
    await redis.setex(f"auth:blocklist:jti:{jti}", ttl_seconds, "1")


async def is_access_jti_blocklisted(jti: str) -> bool:
    """Check whether an access token JTI has been explicitly revoked."""
    redis = get_redis()
    return bool(await redis.exists(f"auth:blocklist:jti:{jti}"))


async def check_rate_limit(key: str, limit: int, window_seconds: int) -> tuple[bool, int]:
    """Fixed-window Redis rate limiter returning (allowed, retry_after_seconds)."""
    redis = get_redis()
    bucket = int(time.time() // window_seconds)
    redis_key = f"rl:{key}:{bucket}"
    current = await redis.incr(redis_key)
    if current == 1:
        await redis.expire(redis_key, window_seconds)
    if current > limit:
        ttl = await redis.ttl(redis_key)
        return False, max(int(ttl), 1)
    return True, 0
