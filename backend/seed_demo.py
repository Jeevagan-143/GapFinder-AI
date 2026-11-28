
import hashlib
from database import SessionLocal, User, init_db


def hash_password(password: str) -> str:
    return hashlib.sha256(password.encode()).hexdigest()


def seed_demo():
    init_db()
    db = SessionLocal()

    try:
        user = db.query(User).filter(
            User.email == "student@demo.com"
        ).first()

        if not user:
            user = User(
                name="Demo Student",
                email="student@demo.com",
                password_hash=hash_password("demo123")
            )
            db.add(user)
            db.commit()
            print("Demo student created successfully!")
        else:
            print("Demo student already exists!")

        print("Email: student@demo.com")
        print("Password: demo123")

    finally:
        db.close()


if __name__ == "__main__":
    seed_demo()
