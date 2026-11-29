from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, Session
from app.models import Base
import os

# Get database URL from environment or use default SQLite
DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./data/chefiq.db")

# Create engine
engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False} if "sqlite" in DATABASE_URL else {},
    echo=False  # Set to True for SQL logging during development
)

# Create session factory
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def init_database():
    """Initialize database by creating all tables"""
    # Create data directory if it doesn't exist
    os.makedirs("data", exist_ok=True)

    # Alerts were replaced by cooks; remove their old tables if present
    with engine.begin() as conn:
        conn.exec_driver_sql("DROP TABLE IF EXISTS alert_logs")
        conn.exec_driver_sql("DROP TABLE IF EXISTS alerts")

    _migrate_single_probe_cooks()

    # Create all tables
    Base.metadata.create_all(bind=engine)
    _add_missing_columns()
    print("Database initialized successfully")


def get_db() -> Session:
    """
    Dependency for FastAPI endpoints to get database session.

    Usage in FastAPI:
        @app.get("/items")
        def read_items(db: Session = Depends(get_db)):
            ...
    """
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _add_missing_columns():
    """create_all() doesn't alter existing tables: add any model columns a
    table is missing (new columns must be nullable or have a default)."""
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            existing = {r[1] for r in conn.exec_driver_sql(f"PRAGMA table_info({table.name})")}
            for column in table.columns:
                if column.name in existing:
                    continue
                ddl = f"ALTER TABLE {table.name} ADD COLUMN {column.name} {column.type.compile(engine.dialect)}"
                default = column.default.arg if column.default is not None and column.default.is_scalar else None
                if default is not None:
                    ddl += f" DEFAULT {int(default) if isinstance(default, bool) else default}"
                conn.exec_driver_sql(ddl)
                print(f"Added column {table.name}.{column.name}")


def _migrate_single_probe_cooks():
    """Cooks used to belong to one probe (cooks.probe_id). Move each into the
    multi-probe layout: a cook row plus one cook_probes row. Runs as a single
    transaction (SQLite DDL is transactional), so it can't be left half-done."""
    with engine.begin() as conn:
        cols = [r[1] for r in conn.exec_driver_sql("PRAGMA table_info(cooks)")]
        if "probe_id" not in cols:
            return
        conn.exec_driver_sql("ALTER TABLE cooks RENAME TO cooks_v1")
        Base.metadata.create_all(bind=conn)
        conn.exec_driver_sql("""
            INSERT INTO cooks (id, name, notes, started_at, ended_at)
            SELECT id, name, notes, started_at, ended_at FROM cooks_v1
        """)
        conn.exec_driver_sql("""
            INSERT INTO cook_probes (cook_id, probe_id, label, protein, target_temp, carryover,
                added_at, done_at, start_temp, final_temp, peak_temp, avg_ambient_temp,
                notified_approaching, notified_done)
            SELECT id, probe_id, NULL, protein, target_temp, carryover,
                started_at, done_at, start_food_temp, final_food_temp, peak_food_temp,
                avg_ambient_temp, notified_approaching, notified_done
            FROM cooks_v1
        """)
        conn.exec_driver_sql("DROP TABLE cooks_v1")
    print("Migrated cooks to multi-probe layout")
