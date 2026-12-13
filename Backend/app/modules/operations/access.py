"""Who is looking at the Command centre: public, a pending volunteer, a team member or a moderator."""

from typing import Literal

from fastapi import Depends, HTTPException, status

from app.modules.accounts.router import current_user, optional_user
from app.modules.accounts.service import is_demo

__all__ = ["is_demo", "viewer_kind", "moderator", "real_moderator", "member_or_moderator"]

ViewerKind = Literal["public", "pending", "member", "demo_moderator", "moderator"]


def viewer_kind(user: dict | None) -> ViewerKind:

    if user is None:
        return "public"

    if user["role"] == "admin":
        return "demo_moderator" if is_demo(user) else "moderator"

    # Only an active rescuer who is in a team is a member; every other account is "pending".
    if user["role"] == "rescuer" and user.get("status", "active") == "active" and user.get("team"):
        return "member"

    return "pending"


def _refuse() -> HTTPException:

    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Your account is not allowed to do this.")


async def moderator(user: dict = Depends(current_user)) -> dict:

    # A real or a demo administrator.
    if user["role"] != "admin":
        raise _refuse()

    return user


async def real_moderator(user: dict = Depends(moderator)) -> dict:

    if is_demo(user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="The demo moderator cannot do this.")

    return user


async def member_or_moderator(user: dict = Depends(current_user)) -> dict:

    if viewer_kind(user) not in ("member", "moderator", "demo_moderator"):
        raise _refuse()

    return user
