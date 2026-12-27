# Krikbuzz Live

Real-time cricket match centre built with React, Vite, Tailwind, Node.js, Express, Socket.IO, MongoDB, JWT, and Gemini AI.

## Setup

1. Install dependencies:

```bash
npm install
```

2. Copy environment examples and add secrets:

```bash
cp .env.example .env
cp server/.env.example server/.env
```

Set `MONGODB_URI` to a running MongoDB instance. Set `GEMINI_API_KEY` to enable Gemini. Set `ADMIN_EMAIL` to the signup email that should receive the admin role. If MongoDB is unavailable or `MONGODB_URI` is omitted, the server uses an in-memory development store.

3. Start backend and frontend:

```bash
npm run dev
```

Open `http://localhost:5173`. The API runs on `http://localhost:4000`.

## Core behavior

- The `demo` match starts automatically and emits a persisted delivery every 3 seconds.
- Socket.IO clients join `match:demo` and replay missed deliveries using `since`.
- Native WebSocket is available at `ws://localhost:4000/ws?matchId=demo&since=0`.
- Predictions lock to the current over and are scored after each completed six legal balls.
- Chat is limited to 5 messages per 10 seconds and rejects abusive text by Gemini fallback/moderation rules.
- Ask the Match uses stored match and ball records; Gemini may add prose but fallback answers remain grounded.

## Tests

Start the server first, then run:

```bash
npm test
```

The test suite checks health, signup/login, JWT fan authorization, ordered replay, late predictions, and grounded AI responses.

## Environment

See `.env.example` and `server/.env.example`. Never place the Gemini key in the client.
