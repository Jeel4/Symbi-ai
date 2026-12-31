<div align="center">

# Symbi.ai

**A Socratic AI tutor that teaches through progressive hints, not instant answers.**

[![Python](https://img.shields.io/badge/Python-3.14-3776AB?style=flat&logo=python&logoColor=white)](https://python.org)
[![React](https://img.shields.io/badge/React-18-61DAFB?style=flat&logo=react&logoColor=black)](https://reactjs.org)
[![Flask](https://img.shields.io/badge/Flask-3.x-000000?style=flat&logo=flask)](https://flask.palletsprojects.com)
[![LangChain](https://img.shields.io/badge/LangChain-LCEL-1C3C3C?style=flat)](https://langchain.com)
[![LangGraph](https://img.shields.io/badge/LangGraph-State_Graph-1C3C3C?style=flat)](https://langchain-ai.github.io/langgraph)
[![Groq](https://img.shields.io/badge/Groq-gpt--oss--120b-F55036?style=flat)](https://groq.com)
[![PostgreSQL](https://img.shields.io/badge/Database-PostgreSQL_%28Neon%29-4169E1?style=flat&logo=postgresql&logoColor=white)](https://neon.tech)
[![Deployed on Vercel](https://img.shields.io/badge/Frontend-Vercel-000000?style=flat&logo=vercel)](https://vercel.com)
[![Deployed on Render](https://img.shields.io/badge/Backend-Render-46E3B7?style=flat)](https://render.com)

[Live Demo](https://symbi-ai-7ng5.vercel.app) · [Report Bug](../../issues)

</div>

---

## What is Symbi.ai?

Most AI tools give you the answer immediately. Symbi.ai doesn't.

Inspired by the **Socratic method**, it gives **three progressive hints** before it will reveal a full answer. Each hint goes one layer deeper: first the concept, then the strategy, then the implementation. Each hint is written with the earlier ones in view, so they build on each other instead of repeating.

The app records each session, lets students rate every hint, and shows the results in a personal dashboard.

> **Note:** The backend runs on Render's free tier and sleeps when idle. The first request after a quiet period can take about 30 seconds while it wakes up.

---

## Features

| Feature | Details |
|---|---|
| **Progressive hints** | Three levels: conceptual → strategic → implementation. Hints 2 and 3 are given the earlier hints, so they build on them |
| **Three hints, then the answer** | Enforced on the server: the full answer is refused before three hints, and a fourth hint is refused |
| **Clear next step** | A "Get hint 2 of 3" button under each hint, and a notice when all three are used |
| **Short, direct replies** | Word limits in each prompt and a token cap per reply (700 for a hint, 1500 for a full answer) |
| **Formatted replies** | Hints and answers are rendered as Markdown: headings, lists, code blocks and tables |
| **Model fallback** | If the primary model fails, the request is retried once on a second model. If both fail, nothing is saved and the user sees an error |
| **Session history** | Past questions are listed in the sidebar; any of them can be reopened with its hints and answer, and continued |
| **Free-tier limits** | Two free sessions per user every 4 hours and 4,000 tokens per session, shown on a Usage page. New sessions pause while Groq's own allowance is nearly used up |
| **Requesting more** | A user who has run out can send a request from the Usage page; admins see it there and grant extra sessions |
| **Accounts** | Sign up, sign in, change password, and delete the account with two confirmations and a password check |
| **Profile** | Bio and a profile picture, shrunk to 128×128 in the browser and stored with the account |
| **Ratings and analytics** | Thumbs up or down on every hint; a dashboard shows helpfulness rate, hints per session, direct-answer rate and response time |
| **Rate limiting** | Per IP address: 10 hints a minute, 10 password attempts per 15 minutes, 5 sign-ups per 5 minutes, with a countdown in the UI |
| **Health endpoint** | `GET /health` reports whether the server and database are up |

---

## Tech Stack

**Frontend** (`frontend/`)
- React 18 (Create React App), React Router v7
- Custom CSS design system, with no UI framework
- `react-markdown` + `remark-gfm` for rendering replies
- Login state kept in `localStorage`

**Backend** (`backend/`)
- Python 3.14, Flask 3
- Flask Blueprints: auth, hints, metrics, profile
- SQLAlchemy ORM
- PostgreSQL in production (Neon); SQLite by default for local development
- bcrypt password hashing (cost factor 12), JWT login tokens (PyJWT)

**AI**
- LangChain LCEL chain: `prompt | model | parser`
- LangGraph state graph around the chain (currently a single step)
- Groq API: `openai/gpt-oss-120b` (primary), `qwen/qwen3.8-27b` (fallback)

**Infrastructure**
- Frontend: Vercel, deployed from `main`
- Backend: Render (gunicorn), deployed from `main`, root directory `backend`
- Database: Neon PostgreSQL

---

## Project Structure

```
symbi-ai/
├── .githooks/pre-push            # Runs every test before a push
├── render.yaml                   # Render deployment config (backend)
├── README.md
├── LICENSE
├── backend/                      # Flask API — deployed on Render
│   ├── app.py                    # Application factory — registers blueprints
│   ├── models.py                 # SQLAlchemy ORM models
│   ├── auth.py                   # JWT helpers + require_auth decorator
│   ├── rate_limiter.py           # Sliding window rate limiter
│   ├── usage.py                  # Free-tier limits: sessions per window, tokens per session
│   ├── requirements.txt          # Pinned dependency versions
│   ├── requirements-dev.txt      # Extra packages for running the tests
│   ├── tests/                    # pytest suite
│   ├── .env.example              # Copy to .env and fill in
│   ├── migrations/               # Flask-Migrate configuration (no versions yet)
│   ├── ai/
│   │   └── chain.py              # Prompts, LangChain chain, LangGraph graph
│   └── routes/
│       ├── auth_routes.py        # /register, /login
│       ├── hint_routes.py        # /api/get_hint, /api/rate_hint
│       ├── metrics_routes.py     # /api/metrics
│       ├── profile_routes.py     # /api/profile
│       ├── session_routes.py     # /api/sessions (history)
│       └── usage_routes.py       # /api/usage, /api/admin
└── frontend/                     # React app — deployed on Vercel
    └── src/
        ├── App.jsx               # Routes, login state, current conversation
        ├── design-system.css     # Design tokens + global styles
        ├── components/
        │   ├── Logo.jsx
        │   └── Sidebar.jsx       # Shared sidebar: navigation, history, account
        └── pages/
            ├── Login.jsx
            ├── SignUp.jsx
            ├── HintGenerator.jsx # Main question and hint interface
            ├── MetricsDashboard.jsx
            ├── Usage.jsx         # Allowance bars, request form, admin section
            └── Profile.jsx       # Picture, bio, password, delete account
```

---

## Getting Started

### Prerequisites
- Python 3.14 (the version used in production) and Node.js 18 or newer
- A free [Groq API key](https://console.groq.com/keys)

### Setup

```bash
# 1. Clone
git clone https://github.com/Jeel4/Symbi-ai.git
cd Symbi-ai

# 2. Install Python dependencies
cd backend
pip install -r requirements.txt

# 3. Create environment file
cp .env.example .env
# Edit .env — add your GROQ_API_KEY and JWT_SECRET_KEY

# 4. Start backend (database tables are created automatically)
python app.py

# 5. Start frontend (new terminal, from the project root)
cd frontend
npm install
npm start
```

The backend runs on `http://localhost:5000` and the app opens at `http://localhost:3000`.

Generate a JWT secret:
```bash
python -c "import secrets; print(secrets.token_hex(32))"
```

### Environment variables

**Backend** (`backend/.env` locally, the Render dashboard in production)

| Variable | Required | Purpose |
|---|---|---|
| `GROQ_API_KEY` | Yes | Key for the Groq API. Without it every hint request fails |
| `JWT_SECRET_KEY` | Yes on Render | Signs login tokens. Locally, a temporary one is generated if it is missing |
| `DATABASE_URL` | Yes on Render | PostgreSQL address. Locally, leave it unset to use a SQLite file |
| `ADMIN_EMAILS` | No | Comma-separated emails of the accounts that can grant extra sessions on the Usage page |
| `FLASK_DEBUG` | No | `True` enables Flask debug mode with `python app.py` |

On Render the app refuses to start without `JWT_SECRET_KEY` and `DATABASE_URL`. Render's disk is wiped on every deploy and restart, so a SQLite file there would lose all data.

**Frontend**

| Variable | Purpose |
|---|---|
| `REACT_APP_API_URL` | Address of the backend. Defaults to `http://localhost:5000`; the production value is in `frontend/.env.production` |

---

## Tests

Both halves have automated tests. None of them need a Groq key, a network connection or a database: the backend tests use an empty in-memory database and a fake AI, and the frontend tests use a fake backend.

**Backend** (pytest, 183 tests)

```bash
cd backend
pip install -r requirements.txt -r requirements-dev.txt
pytest
```

**Frontend** (Jest and React Testing Library, 98 tests)

```bash
cd frontend
npm install
npm test
```

### Pre-push hook

The repository includes a Git hook that runs every test, and a frontend build, before each push. If anything fails, the push is stopped.

Turn it on once per clone:

```bash
git config core.hooksPath .githooks
```

A push then takes a couple of minutes longer. To skip the hook for one push, use `git push --no-verify`.

The hook tests the files as they are on disk, including changes you have not committed.

---

## Deployment

- **Vercel** builds the `frontend` folder on every push to `main`.
- **Render** builds the backend on every push to `main`. The service's **Root Directory** must be `backend`, with build command `pip install -r requirements.txt && flask db upgrade` and start command `gunicorn app:app`.
- **Neon** hosts the database. Put its connection string in Render as `DATABASE_URL`.
- The backend only accepts browser requests from the production Vercel address and `http://localhost:3000`. To serve the frontend from another address, add it to the CORS list in `backend/app.py`.

Dependency versions in `backend/requirements.txt` are pinned. To upgrade one, change its version, test locally, then deploy.

There are no migration files. Tables are created at startup, and a column added to a model later is added at startup by `_add_missing_columns` in `backend/app.py`.

---

## API Reference

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| POST | `/register` | None | Create an account |
| POST | `/login` | None | Sign in; returns a JWT, the username and the profile picture |
| POST | `/api/get_hint` | Bearer JWT | Next hint for a session, or the full answer once three hints are used |
| POST | `/api/rate_hint` | Bearer JWT | Rate one of your hints helpful or not |
| GET | `/api/metrics` | Bearer JWT | Personal analytics |
| GET | `/api/sessions` | Bearer JWT | The user's past sessions, newest first |
| GET | `/api/sessions/<id>` | Bearer JWT | One past session in full |
| GET | `/api/usage` | Bearer JWT | Sessions and tokens used, and what is left |
| POST | `/api/usage/request` | Bearer JWT | Ask the admins for more sessions |
| GET | `/api/admin/overview` | Admin | Open requests and every user's usage |
| POST | `/api/admin/grant` | Admin | Give a user extra sessions |
| POST | `/api/admin/requests/<id>/dismiss` | Admin | Close a request without granting |
| GET | `/api/profile` | Bearer JWT | Profile details and totals |
| PATCH | `/api/profile` | Bearer JWT | Update the bio or the profile picture |
| DELETE | `/api/profile` | Bearer JWT | Delete the account and all its data; requires the password |
| POST | `/api/profile/change-password` | Bearer JWT | Change the password |
| GET | `/health` | None | Server and database status |

`/api/get_hint` returns 403 if the full answer is requested before three hints, if the user has no sessions left, or if the session has used its tokens; 409 if a fourth hint is requested; 429 when rate limited; and 503 if the AI service fails or Groq's allowance is used up. Error responses carry a `code` field (`session_limit`, `session_token_cap`, `capacity`) where it helps the frontend.

---

## Security

| Concern | Approach |
|---|---|
| Password storage | bcrypt with cost factor 12; passwords are never stored or logged in plain text |
| Login tokens | JWT (HS256) valid for 24 hours, checked on every protected route. No built-in fallback secret |
| Password guessing | 10 password attempts per 15 minutes per IP address, shared by login and account deletion |
| API abuse | 10 hints a minute and 5 sign-ups per 5 minutes per IP address |
| Hint flow | The three-hint rule is enforced on the server, not only in the page |
| Account deletion | Two confirmations and the account password |
| Profile pictures | Only small PNG, JPEG or WebP images are accepted; SVG and links are refused |
| AI output | Rendered as Markdown with raw HTML disabled |
| Secrets | Read from environment variables; `.env` is ignored by Git |
| Cross-origin requests | Only the production site and `localhost:3000` are allowed |

### Known limitations

- The rate limiter is in memory. It resets when the server restarts and trusts the `X-Forwarded-For` header.
- Login tokens are kept in `localStorage`, which scripts on the page can read.
- A login token stays valid for up to 24 hours after its account is deleted, although requests with it fail.
- There is no email verification or password reset by email.
- The tests run on SQLite, not PostgreSQL, so they do not catch database-specific problems.
- The frontend tests do not cover choosing and resizing a profile picture, which needs a real browser.
- Groq's free tier allows a limited number of requests per day for each model. The app tracks what Groq reports and pauses new sessions when little is left, but that count is kept in memory and starts unknown after a restart.
- The sidebar, and so the history list, is hidden on phones.
- Admins learn of a new request only by opening the Usage page; there is no email notification.

---

## AI Architecture

```
Question, code, session id
      ↓
/api/get_hint — works out the hint number from the hints saved for the session
      ↓
LangGraph state graph (HintState) — one node
      ↓
hint_node() — picks the prompt for hint 1, 2, 3 or the full answer,
              and passes in the earlier hints
      ↓
  prompt | ChatGroq(openai/gpt-oss-120b) | StrOutputParser
      ↓
Hint saved to the database and returned
```

**Fallback:** if `openai/gpt-oss-120b` fails, the request is tried once on `qwen/qwen3.8-27b`. If both fail, the API returns 503 and saves nothing.

---

## License

MIT — Built by [Jeel Patel](https://github.com/Jeel4) and [Ishan Sinha](https://github.com/ishan-sinha-dev) · SIT Pune, 2026
