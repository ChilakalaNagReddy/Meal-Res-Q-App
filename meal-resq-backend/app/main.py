import builtins
import sqlalchemy.orm.session
builtins.JoinTransactionMode = getattr(sqlalchemy.orm.session, 'JoinTransactionMode', None)

try:
    from dotenv import load_dotenv
    load_dotenv(override=True)
except ImportError:
    pass

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from app.database import engine, Base
from app.routes import (
    auth_routes, donor_routes, ngo_routes, volunteer_routes,
    needer_routes, admin_routes, chat_routes
)

# Initialize database tables
Base.metadata.create_all(bind=engine)

# Migrate legacy unique email index to composite (email, role) uniqueness
try:
    with engine.begin() as conn:
        idx_row = conn.execute(
            text("SELECT sql FROM sqlite_master WHERE type='index' AND name='ix_users_email'")
        ).fetchone()
        if idx_row and idx_row[0] and "UNIQUE" in idx_row[0].upper():
            conn.execute(text("DROP INDEX IF EXISTS ix_users_email"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_email ON users (email)"))
        conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_role ON users (email, role)"))
        for drop_sql in [
            "DROP TABLE IF EXISTS notifications",
            "DROP TABLE IF EXISTS chat_messages",
            "DROP TABLE IF EXISTS food_requests",
        ]:
            conn.execute(text(drop_sql))
        conn.execute(text(
            "INSERT INTO donors (user_id, donor_name, contact_email, phone, address, verified) "
            "SELECT id, name, email, phone, address, 1 FROM users "
            "WHERE lower(role) = 'donor' AND id NOT IN (SELECT user_id FROM donors WHERE user_id IS NOT NULL)"
        ))
except Exception as e:
    print(f"Users index migration note: {e}")

app = FastAPI(
    title="Meal_ResQ API Platform",
    description="Backend services for food rescue donation matching and role-based workflows.",
    version="1.0.0"
)

# Configure CORS Middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register Route Blueprints
app.include_router(auth_routes.router)
app.include_router(donor_routes.router)
app.include_router(ngo_routes.router)
app.include_router(volunteer_routes.router)
app.include_router(needer_routes.router)
app.include_router(admin_routes.router)
app.include_router(chat_routes.router)

@app.get("/")
def read_root():
    return {
        "status": "healthy",
        "app": "Meal_ResQ API Platform",
        "version": "1.0.0",
        "docs": "/docs"
    }
