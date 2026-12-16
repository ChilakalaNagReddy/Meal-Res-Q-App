from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session
from typing import Any, List, Optional
import time
import jwt
from app.database import get_db
from app.models import User, ChatMessage, DonationChatMessage, CommunityChatMessage
from app.schemas import ChatMessageCreate, ChatMessageOut
from app.auth import get_current_user, SECRET_KEY, ALGORITHM

router = APIRouter(prefix="/api/v1/chat", tags=["chat"])


class DonationChatCreate(BaseModel):
    client_msg_id: Optional[str] = None
    donation_id: str
    thread_key: str
    sender_role: str
    sender_name: str
    sender_email: Optional[str] = ""
    sender_profile_image: Optional[str] = ""
    partner_role: Optional[str] = ""
    partner_email: Optional[str] = ""
    partner_name: Optional[str] = ""
    text: str
    time_str: Optional[str] = ""
    timestamp_ms: Optional[float] = None
    is_voice: Optional[bool] = False
    unread_for_donor: Optional[bool] = False
    unread_for_claimer: Optional[bool] = False


class ChatUpdateText(BaseModel):
    text: str


class MarkReadPayload(BaseModel):
    thread_key: str
    user_role: str


class CommunityChatCreate(BaseModel):
    client_msg_id: Optional[str] = None
    sender_name: str
    sender_role: str
    sender_email: Optional[str] = ""
    sender_profile_image: Optional[str] = ""
    text: str
    time_str: Optional[str] = ""
    date_str: Optional[str] = ""
    timestamp_ms: Optional[float] = None
    is_voice: Optional[bool] = False


def serialize_donation_chat(m: DonationChatMessage) -> dict:
    return {
        "id": m.id,
        "client_msg_id": m.client_msg_id,
        "donation_id": m.donation_id,
        "thread_key": m.thread_key,
        "senderRole": m.sender_role,
        "senderName": m.sender_name,
        "senderEmail": m.sender_email or "",
        "senderProfileImage": m.sender_profile_image or None,
        "partnerRole": m.partner_role or "",
        "partnerEmail": m.partner_email or "",
        "partnerName": m.partner_name or "",
        "text": m.text,
        "time": m.time_str or "",
        "timestamp": m.timestamp_ms,
        "isVoice": bool(m.is_voice),
        "edited": bool(m.edited),
        "unreadForDonor": bool(m.unread_for_donor),
        "unreadForClaimer": bool(m.unread_for_claimer),
        "seenByReceiver": bool(m.seen_by_receiver),
        "seenAtTimestamp": m.seen_at_timestamp,
    }


def serialize_community_chat(m: CommunityChatMessage) -> dict:
    return {
        "id": m.id,
        "client_msg_id": m.client_msg_id,
        "senderName": m.sender_name,
        "senderRole": m.sender_role,
        "senderEmail": m.sender_email or "",
        "senderProfileImage": m.sender_profile_image or None,
        "text": m.text,
        "time": m.time_str or "",
        "dateStr": m.date_str or "",
        "timestamp": m.timestamp_ms,
        "edited": bool(m.edited),
        "isVoice": bool(m.is_voice),
    }


def _find_donation_msg(db: Session, msg_id: str) -> Optional[DonationChatMessage]:
    msg = db.query(DonationChatMessage).filter(DonationChatMessage.client_msg_id == str(msg_id)).first()
    if msg:
        return msg
    try:
        num_id = int(float(msg_id))
        return db.query(DonationChatMessage).filter(DonationChatMessage.id == num_id).first()
    except (TypeError, ValueError):
        return None


def _find_community_msg(db: Session, msg_id: str) -> Optional[CommunityChatMessage]:
    msg = db.query(CommunityChatMessage).filter(CommunityChatMessage.client_msg_id == str(msg_id)).first()
    if msg:
        return msg
    try:
        num_id = int(float(msg_id))
        return db.query(CommunityChatMessage).filter(CommunityChatMessage.id == num_id).first()
    except (TypeError, ValueError):
        return None


@router.get("/donation-messages")
def get_all_donation_messages(db: Any = Depends(get_db)):
    rows = db.query(DonationChatMessage).order_by(
        DonationChatMessage.timestamp_ms.asc(),
        DonationChatMessage.id.asc(),
    ).all()
    return [serialize_donation_chat(r) for r in rows]


@router.post("/donation-messages")
def create_donation_message(payload: DonationChatCreate, db: Any = Depends(get_db)):
    if payload.client_msg_id:
        existing = db.query(DonationChatMessage).filter(
            DonationChatMessage.client_msg_id == payload.client_msg_id
        ).first()
        if existing:
            return serialize_donation_chat(existing)

    row = DonationChatMessage(
        client_msg_id=payload.client_msg_id,
        donation_id=str(payload.donation_id),
        thread_key=payload.thread_key,
        sender_role=payload.sender_role,
        sender_name=payload.sender_name,
        sender_email=(payload.sender_email or "").strip().lower(),
        sender_profile_image=payload.sender_profile_image or "",
        partner_role=payload.partner_role or "",
        partner_email=(payload.partner_email or "").strip().lower(),
        partner_name=payload.partner_name or "",
        text=payload.text,
        time_str=payload.time_str or "",
        timestamp_ms=payload.timestamp_ms or (time.time() * 1000.0),
        is_voice=bool(payload.is_voice),
        edited=False,
        unread_for_donor=bool(payload.unread_for_donor),
        unread_for_claimer=bool(payload.unread_for_claimer),
        seen_by_receiver=False,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return serialize_donation_chat(row)


@router.put("/donation-messages/{msg_id}")
def update_donation_message(msg_id: str, payload: ChatUpdateText, db: Any = Depends(get_db)):
    msg = _find_donation_msg(db, msg_id)
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found.")
    msg.text = payload.text
    msg.edited = True
    db.commit()
    db.refresh(msg)
    return serialize_donation_chat(msg)


@router.delete("/donation-messages/{msg_id}")
def delete_donation_message(msg_id: str, db: Any = Depends(get_db)):
    msg = _find_donation_msg(db, msg_id)
    if msg:
        db.delete(msg)
        db.commit()
    return {"success": True}


@router.post("/donation-messages/mark-read")
def mark_donation_messages_read(payload: MarkReadPayload, db: Any = Depends(get_db)):
    rows = db.query(DonationChatMessage).filter(
        DonationChatMessage.thread_key == payload.thread_key
    ).all()
    now_ms = time.time() * 1000.0
    user_role = (payload.user_role or "").strip().lower()
    for m in rows:
        is_my_sent = (user_role == "donor" and m.sender_role == "donor") or (user_role != "donor" and m.sender_role != "donor")
        if not is_my_sent:
            m.seen_by_receiver = True
            if not m.seen_at_timestamp:
                m.seen_at_timestamp = now_ms
        if user_role == "donor":
            m.unread_for_donor = False
        else:
            m.unread_for_claimer = False
    db.commit()
    return {"success": True}


@router.get("/community-messages")
def get_community_messages(
    request: Request,
    since_ms: Optional[float] = None,
    db: Any = Depends(get_db),
):
    effective_since_ms = since_ms
    auth_header = request.headers.get("authorization") or ""
    if auth_header.lower().startswith("bearer "):
        token = auth_header.split(" ", 1)[1].strip()
        try:
            payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
            email = (payload.get("sub") or "").strip().lower()
            role = (payload.get("role") or "").strip().lower()
            if email:
                q_user = db.query(User).filter(User.email == email)
                if role:
                    q_user = q_user.filter(User.role == role)
                user = q_user.first()
                if user and user.created_at_ms:
                    effective_since_ms = max(effective_since_ms or 0.0, user.created_at_ms)
        except Exception:
            pass

    query = db.query(CommunityChatMessage)
    if effective_since_ms is not None and effective_since_ms > 0:
        query = query.filter(CommunityChatMessage.timestamp_ms >= effective_since_ms)
    rows = query.order_by(
        CommunityChatMessage.timestamp_ms.asc(),
        CommunityChatMessage.id.asc(),
    ).all()
    return [serialize_community_chat(r) for r in rows]


@router.post("/community-messages")
def create_community_message(payload: CommunityChatCreate, db: Any = Depends(get_db)):
    if payload.client_msg_id:
        existing = db.query(CommunityChatMessage).filter(
            CommunityChatMessage.client_msg_id == payload.client_msg_id
        ).first()
        if existing:
            return serialize_community_chat(existing)

    row = CommunityChatMessage(
        client_msg_id=payload.client_msg_id,
        sender_name=payload.sender_name,
        sender_role=payload.sender_role,
        sender_email=(payload.sender_email or "").strip().lower(),
        sender_profile_image=payload.sender_profile_image or "",
        text=payload.text,
        time_str=payload.time_str or "",
        date_str=payload.date_str or "",
        timestamp_ms=payload.timestamp_ms or (time.time() * 1000.0),
        edited=False,
        is_voice=bool(payload.is_voice),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return serialize_community_chat(row)


@router.put("/community-messages/{msg_id}")
def update_community_message(msg_id: str, payload: ChatUpdateText, db: Any = Depends(get_db)):
    msg = _find_community_msg(db, msg_id)
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found.")
    msg.text = payload.text
    msg.edited = True
    db.commit()
    db.refresh(msg)
    return serialize_community_chat(msg)


@router.delete("/community-messages/{msg_id}")
def delete_community_message(msg_id: str, db: Any = Depends(get_db)):
    msg = _find_community_msg(db, msg_id)
    if msg:
        db.delete(msg)
        db.commit()
    return {"success": True}


@router.post("/messages", response_model=ChatMessageOut)
def send_chat_message(
    msg_in: ChatMessageCreate,
    db: Any = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    msg = ChatMessage(
        sender_id=current_user.id,
        receiver_id=msg_in.receiver_id,
        message=msg_in.message
    )
    db.add(msg)
    db.commit()
    db.refresh(msg)
    return msg


@router.get("/messages/{other_user_id}", response_model=List[ChatMessageOut])
def get_chat_history(
    other_user_id: int,
    db: Any = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    messages = db.query(ChatMessage).filter(
        ((ChatMessage.sender_id == current_user.id) & (ChatMessage.receiver_id == other_user_id)) |
        ((ChatMessage.sender_id == other_user_id) & (ChatMessage.receiver_id == current_user.id))
    ).order_by(ChatMessage.timestamp.asc()).all()
    return messages
