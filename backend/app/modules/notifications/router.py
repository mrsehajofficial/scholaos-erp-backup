from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.auth.models import User
from app.modules.notifications.models import (
    Announcement,
    DeviceToken,
    DirectMessage,
    Notification,
    NotificationPreference,
)
from app.modules.rbac.evaluator import EffectiveAccess, require_permission

router = APIRouter(prefix="/notifications", tags=["Notifications & Messaging"])


def _require_school(principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Notifications require a school-scoped user.",
        )
    return principal.school_id


class DeviceTokenRequest(BaseModel):
    platform: str = Field(default="android", pattern="^(android|ios|web)$")
    fcm_token: str = Field(min_length=8, max_length=255)


class PreferencesUpdate(BaseModel):
    in_app_enabled: bool = True
    push_enabled: bool = True
    email_enabled: bool = True
    sms_enabled: bool = False


class AnnouncementCreate(BaseModel):
    title: str = Field(min_length=3, max_length=180)
    body: str = Field(min_length=3)
    target_role: str | None = Field(default="all", max_length=32)


# Audience groups map to every primary_role that belongs to them.
AUDIENCE_ROLES: dict[str, set[str]] = {
    "teacher": {"teacher", "class_teacher"},
    "staff": {
        "teacher",
        "class_teacher",
        "school_admin",
        "principal",
        "vice_principal",
        "exam_controller",
        "accountant",
    },
    "admin": {"school_admin", "principal", "vice_principal"},
    "student": {"student"},
    "parent": {"parent"},
}
AUDIENCE_LABELS = {
    "all": "Everyone",
    "teacher": "Teachers",
    "staff": "All Staff",
    "admin": "Administration",
    "student": "Students",
    "parent": "Parents",
}


async def _audience_user_ids(
    session: AsyncSession, school_id: uuid.UUID, audience: str, exclude: uuid.UUID | None
) -> list[uuid.UUID]:
    q = select(User.id).where(
        User.school_id == school_id,
        User.is_active.is_(True),
        User.is_platform_admin.is_(False),
        User.primary_role != "super_admin",
    )
    if audience != "all":
        roles = AUDIENCE_ROLES.get(audience, {audience})
        q = q.where(User.primary_role.in_(roles))
    if exclude is not None:
        q = q.where(User.id != exclude)
    return list((await session.execute(q)).scalars().all())


class DirectMessageCreate(BaseModel):
    recipient_user_id: uuid.UUID
    subject: str = Field(min_length=2, max_length=180)
    body: str = Field(min_length=2)


@router.get("")
async def list_my_notifications(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("notifications.preferences.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    principal, _ = auth
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(Notification)
                .where(
                    Notification.school_id == school_id,
                    Notification.recipient_user_id == principal.user.id,
                )
                .order_by(Notification.created_at.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(n.id),
            "channel": n.channel,
            "category": n.category,
            "title": n.title,
            "body": n.body,
            "is_read": n.is_read,
            "created_at": n.created_at.isoformat(),
        }
        for n in rows
    ]


@router.get("/unread-count")
async def unread_count(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("notifications.preferences.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Lightweight poll endpoint for the bell badge."""
    principal, _ = auth
    school_id = _require_school(principal)
    count = (
        await session.execute(
            select(func.count())
            .select_from(Notification)
            .where(
                Notification.school_id == school_id,
                Notification.recipient_user_id == principal.user.id,
                Notification.is_read.is_(False),
            )
        )
    ).scalar_one()
    critical_count = (
        await session.execute(
            select(func.count())
            .select_from(Notification)
            .where(
                Notification.school_id == school_id,
                Notification.recipient_user_id == principal.user.id,
                Notification.is_read.is_(False),
                Notification.category == "critical_alert",
            )
        )
    ).scalar_one()
    latest = (
        await session.execute(
            select(
                Notification.id,
                Notification.title,
                Notification.created_at,
                Notification.category,
            )
            .where(
                Notification.school_id == school_id,
                Notification.recipient_user_id == principal.user.id,
                Notification.is_read.is_(False),
            )
            .order_by(Notification.created_at.desc())
            .limit(1)
        )
    ).first()
    return {
        "unread": int(count),
        "critical_unread": int(critical_count),
        "latest_id": str(latest[0]) if latest else None,
        "latest_title": latest[1] if latest else None,
        "latest_at": latest[2].isoformat() if latest else None,
        "latest_category": latest[3] if latest else None,
    }


@router.post("/read-all")
async def mark_all_read(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("notifications.preferences.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    res = await session.execute(
        update(Notification)
        .where(
            Notification.school_id == school_id,
            Notification.recipient_user_id == principal.user.id,
            Notification.is_read.is_(False),
        )
        .values(is_read=True, read_at=datetime.now(UTC))
    )
    await session.commit()
    return {"marked": int(res.rowcount or 0)}


@router.post("/{notification_id}/read")
async def mark_notification_read(
    notification_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("notifications.preferences.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    notif = (
        await session.execute(
            select(Notification).where(
                Notification.school_id == school_id,
                Notification.id == notification_id,
                Notification.recipient_user_id == principal.user.id,
            )
        )
    ).scalar_one_or_none()
    if notif is None:
        raise AppError(status_code=404, title="Not Found", detail="Notification not found.")
    notif.is_read = True
    notif.read_at = datetime.now(UTC)
    await session.commit()
    return {"id": str(notif.id), "is_read": True}


@router.post("/{notification_id}/unread")
async def mark_notification_unread(
    notification_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("notifications.preferences.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    notif = (
        await session.execute(
            select(Notification).where(
                Notification.school_id == school_id,
                Notification.id == notification_id,
                Notification.recipient_user_id == principal.user.id,
            )
        )
    ).scalar_one_or_none()
    if notif is None:
        raise AppError(status_code=404, title="Not Found", detail="Notification not found.")
    notif.is_read = False
    notif.read_at = None
    await session.commit()
    return {"id": str(notif.id), "is_read": False}


@router.delete("/{notification_id}")
async def delete_my_notification(
    notification_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("notifications.preferences.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    notif = (
        await session.execute(
            select(Notification).where(
                Notification.school_id == school_id,
                Notification.id == notification_id,
                Notification.recipient_user_id == principal.user.id,
            )
        )
    ).scalar_one_or_none()
    if notif is None:
        raise AppError(status_code=404, title="Not Found", detail="Notification not found.")
    await session.delete(notif)
    await session.commit()
    return {"id": str(notification_id), "deleted": True}


@router.put("/preferences")
async def update_preferences(
    payload: PreferencesUpdate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("notifications.preferences.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    pref = (
        await session.execute(
            select(NotificationPreference).where(
                NotificationPreference.school_id == school_id,
                NotificationPreference.user_id == principal.user.id,
            )
        )
    ).scalar_one_or_none()
    if pref is None:
        pref = NotificationPreference(
            school_id=school_id,
            user_id=principal.user.id,
            **payload.model_dump(),
        )
        session.add(pref)
    else:
        pref.in_app_enabled = payload.in_app_enabled
        pref.push_enabled = payload.push_enabled
        pref.email_enabled = payload.email_enabled
        pref.sms_enabled = payload.sms_enabled
    await session.commit()
    return payload.model_dump()


@router.post("/device-tokens", status_code=status.HTTP_201_CREATED)
async def register_device_token(
    payload: DeviceTokenRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("notifications.preferences.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    existing = (
        await session.execute(
            select(DeviceToken).where(
                DeviceToken.school_id == school_id,
                DeviceToken.fcm_token == payload.fcm_token,
            )
        )
    ).scalar_one_or_none()
    if existing is None:
        existing = DeviceToken(
            school_id=school_id,
            user_id=principal.user.id,
            platform=payload.platform,
            fcm_token=payload.fcm_token,
        )
        session.add(existing)
    else:
        existing.user_id = principal.user.id
        existing.platform = payload.platform
    await session.commit()
    return {"id": str(existing.id), "platform": existing.platform}


@router.post("/announcements", status_code=status.HTTP_201_CREATED)
async def publish_announcement(
    payload: AnnouncementCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("announcements.publish")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    audience = (payload.target_role or "all").strip().lower() or "all"
    if audience not in AUDIENCE_LABELS:
        raise AppError(
            status_code=422, title="Invalid Audience", detail=f"Unknown audience '{audience}'."
        )
    ann = Announcement(
        school_id=school_id,
        title=payload.title.strip(),
        body=payload.body.strip(),
        target_role=audience,
        published_by=principal.user.id,
    )
    session.add(ann)

    recipient_ids = await _audience_user_ids(session, school_id, audience, principal.user.id)

    for uid in recipient_ids:
        session.add(
            Notification(
                school_id=school_id,
                recipient_user_id=uid,
                channel="in_app",
                category="announcement",
                title=ann.title,
                body=ann.body,
            )
        )
    await session.commit()
    return {
        "id": str(ann.id),
        "notified_users": len(recipient_ids),
        "audience_label": AUDIENCE_LABELS[audience],
    }


@router.get("/announcements")
async def list_announcements(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("announcements.publish")
    ),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Sent announcements history for publishers."""
    principal, _ = auth
    school_id = _require_school(principal)
    rows = (
        await session.execute(
            select(Announcement, User.full_name)
            .outerjoin(User, User.id == Announcement.published_by)
            .where(Announcement.school_id == school_id)
            .order_by(Announcement.created_at.desc())
            .limit(100)
        )
    ).all()
    out: list[dict[str, Any]] = []
    for ann, publisher in rows:
        out.append(
            {
                "id": str(ann.id),
                "title": ann.title,
                "body": ann.body,
                "target_role": ann.target_role,
                "audience_label": AUDIENCE_LABELS.get(ann.target_role, ann.target_role),
                "published_by_name": publisher,
                "created_at": ann.created_at.isoformat(),
            }
        )
    return out


@router.delete("/announcements/{announcement_id}")
async def delete_announcement(
    announcement_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("announcements.publish")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Withdraw an announcement and remove its inbox notifications."""
    principal, _ = auth
    school_id = _require_school(principal)
    ann = (
        await session.execute(
            select(Announcement).where(
                Announcement.school_id == school_id, Announcement.id == announcement_id
            )
        )
    ).scalar_one_or_none()
    if ann is None:
        raise AppError(status_code=404, title="Not Found", detail="Announcement not found.")
    removed = await session.execute(
        delete(Notification).where(
            Notification.school_id == school_id,
            Notification.category == "announcement",
            Notification.title == ann.title,
            Notification.body == ann.body,
            Notification.created_at >= ann.created_at - timedelta(minutes=1),
            Notification.created_at <= ann.created_at + timedelta(minutes=1),
        )
    )
    await session.delete(ann)
    await session.commit()
    return {"id": str(announcement_id), "removed_notifications": int(removed.rowcount or 0)}


@router.post("/messages", status_code=status.HTTP_201_CREATED)
async def send_direct_message(
    payload: DirectMessageCreate,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("notifications.preferences.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    recipient = (
        await session.execute(
            select(User).where(User.school_id == school_id, User.id == payload.recipient_user_id)
        )
    ).scalar_one_or_none()
    if recipient is None:
        raise AppError(status_code=404, title="Not Found", detail="Recipient not found in school.")
    msg = DirectMessage(
        school_id=school_id,
        sender_user_id=principal.user.id,
        recipient_user_id=recipient.id,
        subject=payload.subject,
        body=payload.body,
    )
    session.add(msg)
    session.add(
        Notification(
            school_id=school_id,
            recipient_user_id=recipient.id,
            channel="in_app",
            category="message",
            title=f"Message: {payload.subject}",
            body=payload.body,
        )
    )
    await session.commit()
    return {"id": str(msg.id), "recipient_user_id": str(recipient.id)}


@router.get("/{notification_id}")
async def get_my_notification(
    notification_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("notifications.preferences.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    n = (
        await session.execute(
            select(Notification).where(
                Notification.school_id == school_id,
                Notification.id == notification_id,
                Notification.recipient_user_id == principal.user.id,
            )
        )
    ).scalar_one_or_none()
    if n is None:
        raise AppError(status_code=404, title="Not Found", detail="Notification not found.")
    return {
        "id": str(n.id),
        "channel": n.channel,
        "category": n.category,
        "title": n.title,
        "body": n.body,
        "is_read": n.is_read,
        "read_at": n.read_at.isoformat() if n.read_at else None,
        "created_at": n.created_at.isoformat(),
    }
