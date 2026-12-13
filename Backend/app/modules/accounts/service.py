import asyncio
import base64
import hashlib
import hmac
import secrets
from datetime import date, timedelta

from app.modules.accounts import repository
from app.modules.assets.service import assets_near
from app.modules.geospatial.schemas import GeoJSONPoint
from app.modules.geospatial.service import check_flood_at_point, find_district
from app.modules.prediction.service import (
    PREDICTION_ATTRIBUTION,
    PREDICTION_LIMITATIONS,
    stored_predictions,
)


# ==========================================
# SETTINGS
# ==========================================

# How long a login stays valid.
SESSION_DAYS = 30

# After this many wrong passwords for one email inside the window, logins
# for that email are refused until the window has passed. It slows down
# password guessing. (The database deletes the counters after 15 minutes.)
MAX_FAILED_LOGINS = 5
FAILED_LOGIN_WINDOW = timedelta(minutes=15)

# scrypt: a password hash that is slow and memory-hungry on purpose, so a
# stolen database cannot be searched quickly. It is in Python's standard
# library. These settings follow the OWASP password storage guidance
# (N=2^15, r=8, p=3) and use about 32 MB for a fraction of a second.
SCRYPT_N_LOG2 = 15
SCRYPT_R = 8
SCRYPT_P = 3
SCRYPT_MAXMEM = 64 * 1024 * 1024

NEAREST_ASSETS_RADIUS_M = 25_000
NEAREST_ASSETS_LIMIT = 5

REPORT_LIMITATIONS = [
    "The forecast is for the whole district, not for the saved point. It does not say "
    "that this exact place will flood.",
    "The flood history describes the ~90 m map cell under the saved point; satellites "
    "cannot see water between buildings.",
    "Only places registered in this system are listed as nearby. A missing shelter in "
    "the list does not mean there is none.",
]


class EmailTaken(Exception):
    pass


class WrongCredentials(Exception):
    pass


class TooManyAttempts(Exception):
    pass


class OutsideBangladesh(Exception):
    pass


class NoLocation(Exception):
    pass


class UserNotFound(Exception):
    pass


class AccountSuspended(Exception):
    pass


class LastAdmin(Exception):
    pass


class OwnRole(Exception):
    pass


# ==========================================
# PASSWORDS
# ==========================================

def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


def _scrypt(password: str, salt: bytes, n_log2: int, r: int, p: int) -> bytes:

    return hashlib.scrypt(
        password.encode(), salt=salt, n=2 ** n_log2, r=r, p=p, maxmem=SCRYPT_MAXMEM, dklen=32
    )


def hash_password(password: str) -> str:

    # A fresh random salt per password: two users with the same password get
    # different hashes. The settings are stored with the hash, so they can be
    # raised later without breaking old accounts.
    salt = secrets.token_bytes(16)
    digest = _scrypt(password, salt, SCRYPT_N_LOG2, SCRYPT_R, SCRYPT_P)

    return f"scrypt${SCRYPT_N_LOG2}${SCRYPT_R}${SCRYPT_P}${_b64(salt)}${_b64(digest)}"


def verify_password(password: str, stored: str) -> bool:

    try:
        scheme, n_log2, r, p, salt, digest = stored.split("$")
        if scheme != "scrypt":
            return False
        candidate = _scrypt(password, base64.b64decode(salt), int(n_log2), int(r), int(p))
        # compare_digest takes the same time whether the first or the last
        # byte differs, so the timing tells an attacker nothing.
        return hmac.compare_digest(candidate, base64.b64decode(digest))

    except (ValueError, TypeError):
        return False


# Checked when the email is unknown, so "no such user" takes as long as
# "wrong password" and the two cannot be told apart by timing.
_DUMMY_HASH = hash_password(secrets.token_urlsafe(16))


# ==========================================
# SESSIONS
# ==========================================

def _token_hash(token: str) -> str:

    # The token is 256 random bits, so a plain SHA-256 is enough here (the
    # slow hash is for human-chosen passwords). Only the hash is stored: a
    # leaked database does not give working tokens.
    return hashlib.sha256(token.encode()).hexdigest()


async def _open_session(user: dict) -> dict:

    token = secrets.token_urlsafe(32)
    expires_at = repository.now() + timedelta(days=SESSION_DAYS)

    await repository.create_session(_token_hash(token), user["id"], expires_at)

    return {"token": token, "token_type": "bearer", "expires_at": expires_at, "user": user}


async def register(name: str, email: str, password: str, role: str = "user") -> dict:

    # Hashing is slow on purpose: run it in a thread so other requests are not held up.
    password_hash = await asyncio.to_thread(hash_password, password)

    # A volunteer is "pending" until a moderator approves them into a team.
    user = await repository.create_user(name, email, password_hash, role, "pending" if role == "rescuer" else None)

    if user is None:
        raise EmailTaken()

    return await _open_session(user)


async def login(email: str, password: str) -> dict:

    since = repository.now() - FAILED_LOGIN_WINDOW

    if await repository.count_login_failures(email, since) >= MAX_FAILED_LOGINS:
        raise TooManyAttempts()

    found = await repository.find_password_hash(email)
    stored_hash = found[1] if found else _DUMMY_HASH

    correct = await asyncio.to_thread(verify_password, password, stored_hash)

    if not found or not correct:
        await repository.add_login_failure(email)
        raise WrongCredentials()

    await repository.clear_login_failures(email)

    user = await repository.find_user(found[0])

    # Checked only after a correct password, so the reply does not reveal whether an email exists.
    if user.get("status") == "suspended":
        raise AccountSuspended()

    user = await repository.update_user(user["id"], {"last_login_at": repository.now()})

    return await _open_session(user)


# ==========================================
# DEMO ENTRY (one click, no password)
# ==========================================

# One fixed account per role. Their stored "password hash" is not a valid
# hash, so nobody can log in to them with a password: only through demo_login,
# which is always enabled on the server.
DEMO_ACCOUNTS = {
    "rescuer": ("Rescue team member", "rescue-team@ops.rokkha.app"),
    "admin": ("Duty officer", "duty-officer@ops.rokkha.app"),
    "user": ("Citizen", "citizen@ops.rokkha.app"),
}
DEMO_TEAM = ("Rokkha Rapid Response Team", "Rokkha Response Network")
_NO_PASSWORD = "demo$no-password-login"
# The one-click accounts' domain, and the one they used before (sessions of those accounts stay demo).
DEMO_EMAIL_DOMAINS = ("@ops.rokkha.app", "@demo.rokkha.app")


def is_demo(user: dict | None) -> bool:

    # Demo accounts (one-click entry) are told apart by their email address.
    return bool(user) and str(user.get("email", "")).lower().endswith(DEMO_EMAIL_DOMAINS)


async def _demo_team_id() -> str:

    from app.modules.rescue import repository as rescue_repository

    name, organization = DEMO_TEAM
    team = await rescue_repository.insert_team(name, organization)
    if team is None:  # already there
        team = next(t for t in await rescue_repository.list_teams() if t["name"] == name and t["organization"] == organization)

    # Mark it (also on teams made before the flag existed): real accounts must never join it.
    from app.core.database import get_db
    await get_db()["rescue_teams"].update_one(
        {"_id": team["id"], "demo": {"$ne": True}}, {"$set": {"demo": True, "updated_at": rescue_repository.now()}}
    )

    return team["id"]


async def demo_login(role: str) -> dict:

    name, email = DEMO_ACCOUNTS[role]

    found = await repository.find_password_hash(email)
    if found is None:
        await repository.create_user(name, email, _NO_PASSWORD, role)
        found = await repository.find_password_hash(email)

    # Put the account back the way the demo needs it, whatever someone changed
    # with it last time (role, suspension, team).
    changes = {"role": role, "status": "active", "last_login_at": repository.now()}
    changes["team_id"] = await _demo_team_id() if role == "rescuer" else None

    user = await repository.update_user(found[0], changes)

    return await _open_session(user)


async def user_for_token(token: str) -> dict | None:

    session = await repository.find_session(_token_hash(token))

    # The database removes expired sessions about once a minute; check the
    # time here too so an expired one never works in between.
    if session is None or session["expires_at"] <= repository.now():
        return None

    user = await repository.find_user(session["user_id"])

    # Role and status are read from the database on every request, so a suspension or a role change
    # takes effect at once, whatever the browser still holds.
    if user is None or user.get("status") == "suspended":
        return None

    return user


async def logout(token: str) -> None:

    await repository.delete_session(_token_hash(token))


async def delete_account(user: dict) -> None:

    await repository.delete_user(user["id"])


# ==========================================
# ROLES (admin only)
# ==========================================

async def list_users(
    limit: int, q: str | None = None, role: str | None = None, status: str | None = None, skip: int = 0
) -> dict:

    users = await repository.list_users(limit, q, role, status, skip)
    total = await repository.count_users(q, role, status)

    return {"count": len(users), "total": total, "skip": skip, "users": users}


async def find_user(user_id: str) -> dict | None:

    return await repository.find_user(user_id)


async def set_role(admin: dict, user_id: str, role: str) -> dict:

    # An admin cannot change their own role: otherwise the last admin could
    # lock everyone out by mistake.
    if user_id == admin["id"]:
        raise OwnRole()

    target = await repository.find_user(user_id)

    if target is None:
        raise UserNotFound()

    # Never leave the platform without an active admin.
    if target["role"] == "admin" and role != "admin" and target.get("status") != "suspended":
        if await repository.count_active_admins() <= 1:
            raise LastAdmin()

    after = await repository.update_user(user_id, {"role": role})

    # Two admins demoting each other at the same moment both pass the check above; re-check after the
    # change and undo it if no active admin is left (worst case both are undone, never zero admins).
    if target["role"] == "admin" and role != "admin" and await repository.count_active_admins() == 0:
        await repository.update_user(user_id, {"role": "admin"})
        raise LastAdmin()

    return after


async def set_status(admin: dict, user_id: str, status: str) -> tuple[dict, dict]:
    """Suspend or reactivate an account. Returns (before, after). Suspension ends all its sessions."""

    if user_id == admin["id"]:
        raise OwnRole()

    target = await repository.find_user(user_id)

    if target is None:
        raise UserNotFound()

    if status == "suspended" and target["role"] == "admin" and target.get("status") != "suspended":
        if await repository.count_active_admins() <= 1:
            raise LastAdmin()

    after = await repository.update_user(
        user_id, {"status": status, "status_changed_at": repository.now()}
    )

    # Same race protection as for roles: never end with zero active admins.
    if status == "suspended" and target["role"] == "admin" and await repository.count_active_admins() == 0:
        await repository.update_user(user_id, {"status": target.get("status", "active")})
        raise LastAdmin()

    if status == "suspended":
        await repository.delete_sessions_of(user_id)

    return target, after


# ==========================================
# HOME LOCATION
# ==========================================

async def set_location(user: dict, location: GeoJSONPoint, label: str | None) -> dict:

    district = find_district(location)

    if district is None:
        raise OutsideBangladesh()

    return await repository.update_user(user["id"], {
        "location": location.model_dump(),
        "location_label": label.strip() if label and label.strip() else None,
        "district": district,
        "location_updated_at": repository.now(),
    })


async def clear_location(user: dict) -> dict:

    return await repository.update_user(user["id"], {
        "location": None,
        "location_label": None,
        "district": None,
        "location_updated_at": None,
    })


# ==========================================
# REPORT FOR THE USER'S LOCATION
# ==========================================

async def location_report(user: dict, target: date) -> dict:

    if user["location"] is None:
        raise NoLocation()

    point = GeoJSONPoint(**user["location"])
    district = user["district"]

    # The stored forecast for that day, if any. Nothing is computed here and
    # no other day is used in its place: no forecast is reported as exactly that.
    stored = await stored_predictions(target)
    forecast = None

    if stored is not None:
        forecast = next(
            (p for p in stored["predictions"] if p["pcode"] == district["pcode"]), None
        )

    history = check_flood_at_point(point)
    nearby = await assets_near(point, NEAREST_ASSETS_RADIUS_M)

    return {
        "target_date": target,
        "location": user["location"],
        "location_label": user["location_label"],
        "district": district,
        "forecast_status": "available" if forecast else "no_forecast_for_this_day",
        "forecast": forecast,
        "alert_thresholds": stored["alert_thresholds"] if stored and forecast else None,
        "flood_history": {"district": history["district"], "cell": history["cell"]},
        "nearest_assets": nearby["results"][:NEAREST_ASSETS_LIMIT],
        "nearest_assets_radius_meters": NEAREST_ASSETS_RADIUS_M,
        "attribution": [history["attribution"], *PREDICTION_ATTRIBUTION],
        "limitations": REPORT_LIMITATIONS + PREDICTION_LIMITATIONS,
    }
