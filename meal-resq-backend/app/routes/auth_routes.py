from typing import Any
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import User, Donor, NGO, Volunteer
from app.schemas import (
    UserCreate, UserOut, UserLogin, Token, VerifyPasswordPayload,
    GoogleAuthPayload, UserUpdate
)
from app.auth import get_password_hash, verify_password, create_access_token, get_current_user
from app.utils import validate_email, validate_phone, validate_password

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])







@router.get("/check-email")
def check_email(email: str, role: str = None, db: Any = Depends(get_db)):
    clean_email = email.strip().lower()
    if role:
        clean_role = role.strip().lower()
        existing = db.query(User).filter(User.email == clean_email, User.role == clean_role).first()
    else:
        existing = db.query(User).filter(User.email == clean_email).first()
    return {"exists": bool(existing)}


@router.get("/sync-users")
def sync_all_users(db: Any = Depends(get_db)):
    users = db.query(User).all()
    res = []
    for u in users:
        res.append({
            "id": u.id,
            "name": u.name,
            "username": u.username,
            "email": u.email,
            "role": u.role,
            "phone": u.phone or "",
            "address": u.address or "",
            "profile_image": u.profile_image or None,
            "created_at": u.created_at.isoformat() if u.created_at else None,
            "created_at_ms": u.created_at_ms,
        })
    return res




@router.post("/verify-password")
def verify_user_password(payload: VerifyPasswordPayload, db: Any = Depends(get_db)):
    email = payload.email.strip().lower()
    target_role = (payload.role or "donor").strip().lower()
    user = db.query(User).filter(User.email == email, User.role == target_role).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Unauthorized email address. Account not found."
        )
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email password. Password verification failed."
        )
    return {"success": True, "message": "Password verified successfully!"}

@router.post("/register", response_model=UserOut)
@router.post("/signup", response_model=UserOut)
def register(user_data: UserCreate, db: Any = Depends(get_db)):

    email = user_data.email.strip().lower()
    if not validate_email(email):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid email format. Email must end with .com (e.g. name@domain.com)"
        )
    
    phone = (user_data.phone or "").strip()
    if phone and not validate_phone(phone):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid phone number. Phone number must be exactly 10 digits prefixed with +91."
        )

    if not validate_password(user_data.password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password must be at least 6 characters containing both letters and numbers."
        )

    target_role = user_data.role.strip().lower()
    
    # Enforce one signup per (email, role) so the same email can sign up in other roles
    existing_user = db.query(User).filter(User.email == email, User.role == target_role).first()
    if existing_user:
        role_label = existing_user.role.title()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"⚠️ This email address ({email}) is already registered as '{role_label}'! Please select the '{role_label}' role card and sign in."
        )
    
    # Generate unique username per user
    username = user_data.username or email.split("@")[0]
    base_username = username
    counter = 1
    while db.query(User).filter(User.username == username).first():
        username = f"{base_username}{counter}"
        counter += 1

    hashed_pwd = get_password_hash(user_data.password)
    user = User(
        name=user_data.name,
        username=username,
        email=email,
        password_hash=hashed_pwd,
        phone=phone,
        role=target_role,
        address=user_data.address
    )

    db.add(user)
    db.commit()
    db.refresh(user)

    if user.role == "donor":
        donor = Donor(
            user_id=user.id,
            donor_name=user.name,
            contact_email=user.email,
            phone=user.phone,
            address=user.address,
            verified=True,
        )
        db.add(donor)
        db.commit()
    elif user.role == "ngo":
        ngo = NGO(user_id=user.id, ngo_name=user.name, contact_email=user.email, verified=True)
        db.add(ngo)
        db.commit()
    elif user.role == "volunteer":
        volunteer = Volunteer(user_id=user.id, name=user.name, is_available=True)
        db.add(volunteer)
        db.commit()

    return user

@router.post("/login", response_model=Token)
def login(credentials: UserLogin, db: Any = Depends(get_db)):
    login_id = credentials.login_id.strip().lower()
    target_role = (credentials.role or "donor").strip().lower()

    role_labels = {
        "donor": "Food Donor",
        "ngo": "NGO / Shelter",
        "volunteer": "Volunteer / Driver",
        "needer": "Person in Need",
        "admin": "System Admin"
    }

    # 1. Strict match for login_id AND requested role
    user = db.query(User).filter(
        (User.email == login_id) | (User.username == login_id),
        User.role == target_role
    ).first()
    
    # 2. If not found under target role, strictly reject login with clear role mismatch error
    if not user:
        any_user = db.query(User).filter(
            (User.email == login_id) | (User.username == login_id)
        ).first()

        if any_user:
            registered_label = role_labels.get(any_user.role, any_user.role)
            target_label = role_labels.get(target_role, target_role)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"⚠️ Account not registered as '{target_label}'! This email is currently signed up as '{registered_label}'. Please sign up as '{target_label}' first before signing in."
            )
        else:
            target_label = role_labels.get(target_role, target_role)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"⚠️ Account Not Found! No account registered as '{target_label}' under email '{login_id}'. Please sign up first."
            )

    if not verify_password(credentials.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="⚠️ Incorrect password! Please check your password and try again."
        )



    
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is deactivated. Please contact administrator."
        )

    access_token = create_access_token(data={"sub": user.email, "role": user.role})
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user_id": user.id,
        "name": user.name,
        "username": user.username,
        "email": user.email,
        "role": user.role,
        "phone": user.phone,
        "address": user.address,
        "profile_image": user.profile_image,
        "created_at": user.created_at,
        "created_at_ms": user.created_at_ms,
    }

@router.post("/google", response_model=Token)
def google_auth(payload: GoogleAuthPayload, db: Any = Depends(get_db)):
    email = payload.email.strip().lower() if payload.email else "googleuser@gmail.com"
    name = payload.name or "Google User"
    target_role = (payload.role or "donor").strip().lower()

    user = db.query(User).filter(User.email == email, User.role == target_role).first()
    is_first_time = False

    if not user:
        is_first_time = True
        username = email.split("@")[0]
        counter = 1
        base_username = username
        while db.query(User).filter(User.username == username).first():
            username = f"{base_username}{counter}"
            counter += 1

        user = User(
            name=name,
            username=username,
            email=email,
            password_hash=get_password_hash("GoogleAuthPass123"),
            role=target_role,
            phone="+91 9876543210",
            address="MG Road, Bengaluru, Karnataka",
            is_active=True
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        if user.role == "donor":
            donor = Donor(
                user_id=user.id,
                donor_name=user.name,
                contact_email=user.email,
                phone=user.phone,
                address=user.address,
                verified=True,
            )
            db.add(donor)
            db.commit()
        elif user.role == "ngo":
            ngo = NGO(user_id=user.id, ngo_name=user.name, contact_email=user.email, verified=True)
            db.add(ngo)
            db.commit()
        elif user.role == "volunteer":
            volunteer = Volunteer(user_id=user.id, name=user.name, is_available=True)
            db.add(volunteer)
            db.commit()

    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account deactivated.")

    access_token = create_access_token(data={"sub": user.email, "role": user.role})
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user_id": user.id,
        "name": user.name,
        "username": user.username,
        "email": user.email,
        "role": user.role,
        "phone": user.phone,
        "address": user.address,
        "is_first_time": is_first_time,
        "created_at": user.created_at,
        "created_at_ms": user.created_at_ms,
    }

@router.put("/profile", response_model=UserOut)
def update_profile(
    user_update: UserUpdate,
    db: Any = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    if user_update.name:
        current_user.name = user_update.name
    if user_update.phone:
        current_user.phone = user_update.phone
    if user_update.address:
        current_user.address = user_update.address
    if "profile_image" in getattr(user_update, "model_fields_set", set()) or user_update.profile_image is not None:
        current_user.profile_image = user_update.profile_image

    db.commit()
    db.refresh(current_user)
    return current_user

@router.get("/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)):
    return current_user
