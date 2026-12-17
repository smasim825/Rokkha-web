from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.modules.rescue.schemas import SosOutcome, TeamCreate


class PendingAccount(BaseModel):

    id: str
    name: str
    email: str
    created_at: datetime


class PendingAccountsResponse(BaseModel):

    accounts: list[PendingAccount]


class ApproveRequest(BaseModel):

    # Exactly one: an existing team, or a new one to create.
    team_id: str | None = Field(default=None, min_length=1, max_length=64)
    new_team: TeamCreate | None = None

    @model_validator(mode="after")
    def exactly_one(self):

        if (self.team_id is None) == (self.new_team is None):
            raise ValueError("Send exactly one of team_id or new_team.")

        return self


# Bangladesh and its waters, as used by the rest of the product.
MIN_LNG, MIN_LAT, MAX_LNG, MAX_LAT = 87.4, 20.3, 93.3, 26.9

Capability = Literal["boat", "medical", "food_water", "evacuation", "first_aid", "swimming"]
Equipment = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]


class Point(BaseModel):

    lng: float = Field(ge=MIN_LNG, le=MAX_LNG)
    lat: float = Field(ge=MIN_LAT, le=MAX_LAT)


class TeamPatch(BaseModel):

    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    capabilities: list[Capability] | None = None
    # Rescuers on duty and what they carry, as the team reports them (left unknown when not given).
    size: int | None = Field(default=None, ge=1, le=200)
    equipment: list[Equipment] | None = Field(default=None, max_length=20)
    base: Point | None = None


class DemoWorldToggle(BaseModel):

    enabled: bool


# ==========================================
# ORDERS AND TEAM STATUS
# ==========================================

MAX_ROUTE_POINTS = 2000


def inside_bangladesh(lng: float, lat: float) -> bool:

    return MIN_LNG <= lng <= MAX_LNG and MIN_LAT <= lat <= MAX_LAT


class OrderTarget(BaseModel):

    kind: Literal["sos", "demo_person", "area", "point"]
    # The SOS id or demo person id ("sos" / "demo_person"); an optional name for an area.
    ref: str | None = Field(default=None, min_length=1, max_length=100)
    # Needed for "area" / "point"; for an SOS without GPS, where to draw it (e.g. its upazila centre).
    lng: float | None = Field(default=None, ge=MIN_LNG, le=MAX_LNG)
    lat: float | None = Field(default=None, ge=MIN_LAT, le=MAX_LAT)
    label: str | None = Field(default=None, max_length=200)

    @model_validator(mode="after")
    def complete(self):

        if self.kind in ("sos", "demo_person") and self.ref is None:
            raise ValueError("Say which request or person the team is sent to (ref).")

        if (self.lng is None) != (self.lat is None):
            raise ValueError("Send both lng and lat, or neither.")

        if self.kind in ("area", "point") and self.lng is None:
            raise ValueError("An area or point target needs lng and lat.")

        return self


class OrderRequest(BaseModel):

    target: OrderTarget
    # Road route from the map's router, [[lng, lat], ...]; without it a straight line is estimated.
    route: list[list[float]] | None = Field(default=None, min_length=2, max_length=MAX_ROUTE_POINTS)
    distance_m: float | None = Field(default=None, ge=0)
    eta_s: float | None = Field(default=None, ge=0)
    # Go as a support team to an SOS another team already has (the primary team keeps it).
    as_support: bool = False

    @model_validator(mode="after")
    def support_only_for_sos(self):

        if self.as_support and self.target.kind != "sos":
            raise ValueError("Only an SOS can be supported.")

        return self

    @model_validator(mode="after")
    def route_in_bangladesh(self):

        for point in self.route or []:
            if len(point) != 2 or not inside_bangladesh(point[0], point[1]):
                raise ValueError("Every route point must be [lng, lat] inside Bangladesh.")

        return self


class TeamStatusUpdate(BaseModel):

    status: Literal["on_site", "returning", "available", "done"]
    location: Point | None = None
    # Required when "done" finishes a real SOS (same as the board's "completed").
    outcome: SosOutcome | None = None


# ==========================================
# PUBLIC LIVE VIEW (no personal data: the model is the allow-list)
# ==========================================

class PublicTeam(BaseModel):

    id: str
    name: str
    color: str | None
    status: str
    position: Point | None
    demo: bool


class PublicArea(BaseModel):

    pcode: str
    name: str
    state: str
    waiting: int
    # People a team is already on the way to or with (not counted as waiting).
    being_helped: int = 0
    by_need: dict[str, int]
    demo: bool


class RealDemo(BaseModel):

    real: int
    demo: int


class PublicCounts(BaseModel):

    # Real and demo apart: made-up need must never look like real totals.
    teams_active: RealDemo
    under_served: RealDemo
    # Requests still open (a request may be for several people).
    open_requests: RealDemo
    # People no team is helping yet.
    people_waiting: RealDemo


class PublicState(BaseModel):

    version: str
    teams: list[PublicTeam]
    areas: list[PublicArea]
    counts: PublicCounts


class ChatPost(BaseModel):

    channel: str = Field(min_length=1, max_length=80)
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class ChatSender(BaseModel):

    name: str
    team_name: str | None = None
    role_label: str


class ChatMessage(BaseModel):

    id: str
    channel: str
    text: str
    at: datetime
    sender: ChatSender
    auto: bool = False


class ChatMessages(BaseModel):

    messages: list[ChatMessage]


# ==========================================
# RESCUE ASSIGNMENTS (docs/RESCUE_ASSIGNMENTS_API.md)
# ==========================================

class AssignmentRoute(BaseModel):

    # The road route the moderator saw ([[lng, lat], ...]); without it the team's order is a straight-line estimate.
    coordinates: list[list[float]] = Field(min_length=2, max_length=MAX_ROUTE_POINTS)
    distance_m: float = Field(ge=0)
    eta_s: float = Field(ge=0)

    @model_validator(mode="after")
    def in_bangladesh(self):

        for point in self.coordinates:
            if len(point) != 2 or not inside_bangladesh(point[0], point[1]):
                raise ValueError("Every route point must be [lng, lat] inside Bangladesh.")

        return self


Note = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]


class AssignmentCreate(BaseModel):

    team_id: str = Field(min_length=1, max_length=100)
    # The id of the group as GET /ops/state lists it in "people" (an SOS id or a demo person id).
    group_id: str = Field(min_length=1, max_length=100)
    route: AssignmentRoute | None = None
    note: Note | None = None


class AssignmentReassign(BaseModel):

    team_id: str = Field(min_length=1, max_length=100)
    route: AssignmentRoute | None = None
    note: Note | None = None


RejectReason = Literal["team_unavailable", "cannot_reach", "lacks_equipment", "unsafe_route", "other"]
CancelReason = Literal["no_longer_needed", "duplicate", "wrong_team", "unsafe", "other"]


class AssignmentReject(BaseModel):

    reason: RejectReason
    note: Note | None = None


class AssignmentCancel(BaseModel):

    reason: CancelReason
    note: Note | None = None


class AssignmentComplete(BaseModel):

    people_helped: int = Field(ge=0, le=1000)
    # Required when a moderator records the team's confirmation (how and when it came in).
    note: Note | None = None


class IntelligenceQuestion(BaseModel):

    group_id: str = Field(min_length=1, max_length=100)
    question: str = Field(min_length=2, max_length=300)
    lang: Literal["en", "bn"] = "en"


class IntelligenceAnswer(BaseModel):

    # "ai": worded by the language model from the computed plans. "unavailable": `reason` says why.
    source: Literal["ai", "unavailable"]
    text: str | None = None
    reason: str = "ok"
