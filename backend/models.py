from flask_sqlalchemy import SQLAlchemy
from datetime import datetime, timezone

db = SQLAlchemy()

class User(db.Model):
    __tablename__ = 'users'
    username   = db.Column(db.String(30),  primary_key=True)
    email      = db.Column(db.String(254), unique=True, nullable=False)
    password   = db.Column(db.String(255), nullable=False)
    created_at = db.Column(db.Float, nullable=False,
                           default=lambda: datetime.now(timezone.utc).timestamp())
    bio        = db.Column(db.String(300), nullable=True)
    # Login tokens issued before this moment are refused. Set when the account
    # is created and moved forward when the password changes, which signs out
    # every other device. Empty on accounts created before this column existed;
    # created_at is used for those. See auth.require_auth.
    auth_valid_from = db.Column(db.Float, nullable=True,
                                default=lambda: datetime.now(timezone.utc).timestamp())
    # Profile picture, stored as a small "data:image/...;base64," string.
    # The frontend shrinks pictures to 128x128 before sending, so this stays
    # around 10 KB and needs no separate file storage.
    avatar_url = db.Column(db.Text, nullable=True)
    hints        = db.relationship('Hint',       back_populates='user', cascade='all, delete-orphan')
    sessions     = db.relationship('Session',    back_populates='user', cascade='all, delete-orphan')
    hint_ratings = db.relationship('HintRating', back_populates='user', cascade='all, delete-orphan')
    access_requests = db.relationship('AccessRequest', back_populates='user', cascade='all, delete-orphan')
    # Sessions granted by an admin, on top of the free ones. See usage.py.
    extra_sessions  = db.Column(db.Integer, nullable=True, default=0)
    def to_dict(self):
        return {'username': self.username, 'email': self.email, 'bio': self.bio,
                'avatar_url': self.avatar_url, 'created_at': self.created_at}

class Hint(db.Model):
    __tablename__ = 'hints'
    id               = db.Column(db.Integer, primary_key=True, autoincrement=True)
    session_id       = db.Column(db.String(100))
    username         = db.Column(db.String(30), db.ForeignKey('users.username'), nullable=False)
    question         = db.Column(db.Text, nullable=False)
    hint_number      = db.Column(db.Integer, nullable=False)
    hint_text        = db.Column(db.Text, nullable=False)
    timestamp        = db.Column(db.Float, default=lambda: datetime.now(timezone.utc).timestamp())
    code_context     = db.Column(db.Text)
    response_time_ms = db.Column(db.Integer)
    # Tokens this request used, as reported by the AI provider.
    # tokens_in: what was sent (instructions, question, code, earlier hints).
    # tokens_out: what came back, including the model's reasoning.
    tokens_in        = db.Column(db.Integer)
    tokens_out       = db.Column(db.Integer)
    user    = db.relationship('User', back_populates='hints')
    ratings = db.relationship('HintRating', back_populates='hint', cascade='all, delete-orphan')

class Session(db.Model):
    __tablename__ = 'sessions'
    session_id        = db.Column(db.String(100), primary_key=True)
    username          = db.Column(db.String(30), db.ForeignKey('users.username'), nullable=False)
    question          = db.Column(db.Text, nullable=False)
    started_at        = db.Column(db.Float, default=lambda: datetime.now(timezone.utc).timestamp())
    ended_at          = db.Column(db.Float)
    total_hints       = db.Column(db.Integer, default=0)
    got_direct_answer = db.Column(db.Integer, default=0)
    outcome           = db.Column(db.String(30), default='in_progress')
    # 'free' = one of the user's free sessions; 'granted' = used an
    # extra session given by an admin. Only free ones count toward the free limit.
    source            = db.Column(db.String(10), default='free')
    user = db.relationship('User', back_populates='sessions')

class HintRating(db.Model):
    __tablename__ = 'hint_ratings'
    id        = db.Column(db.Integer, primary_key=True, autoincrement=True)
    hint_id   = db.Column(db.Integer, db.ForeignKey('hints.id'), nullable=False)
    username  = db.Column(db.String(30), db.ForeignKey('users.username'), nullable=False)
    rating    = db.Column(db.Integer, nullable=False)
    timestamp = db.Column(db.Float, default=lambda: datetime.now(timezone.utc).timestamp())
    hint = db.relationship('Hint', back_populates='ratings')
    user = db.relationship('User', back_populates='hint_ratings')

class AccessRequest(db.Model):
    """A user's request to the admins for more sessions."""
    __tablename__ = 'access_requests'
    id               = db.Column(db.Integer, primary_key=True, autoincrement=True)
    username         = db.Column(db.String(30), db.ForeignKey('users.username'), nullable=False)
    message          = db.Column(db.Text, nullable=False)
    status           = db.Column(db.String(12), nullable=False, default='open')   # open | granted | dismissed
    created_at       = db.Column(db.Float, default=lambda: datetime.now(timezone.utc).timestamp())
    resolved_at      = db.Column(db.Float)
    resolved_by      = db.Column(db.String(30))
    granted_sessions = db.Column(db.Integer)
    user = db.relationship('User', back_populates='access_requests')
