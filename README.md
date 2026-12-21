# PeerLink

A one-to-one real-time chat app built with Node.js, Express, Socket.IO and PostgreSQL (Supabase).

## Requirements
- Node.js 20 or newer
- A Supabase project

## Run locally

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and set `DATABASE_URL` to your Supabase **Session pooler** URI. Replace the password placeholder with your database password. Keep this value secret.
3. Start the app:
   ```bash
   npm start
   ```
4. Open `http://localhost:3000` in two browser sessions (normal and incognito) to test two accounts.

## Supabase setup

In the Supabase dashboard, select **Connect**, choose **Session pooler**, and copy the **URI** connection string. Use that as `DATABASE_URL`. Do not commit `.env` or share the URI. The app creates its tables automatically on first start.

## Deploy on Render

1. Push this project to GitHub (do not commit `.env` or `node_modules`).
2. In Render, create a **Web Service** from the repository.
3. Runtime: Node. Build command: `npm install`. Start command: `npm start`.
4. Add an environment variable named `DATABASE_URL` with your Supabase Session pooler URI.
5. Deploy and open the Render URL. Share it with your friend.

Render's free web service may spin down after inactivity, so the first visit after a quiet period can take some time. Supabase Free projects have usage limits and may pause after a period of inactivity. Check current provider limits before relying on the app continuously.

## Features
- Account registration and login with bcrypt password hashing
- Username search
- Connection requests and acceptance
- Private messages stored in PostgreSQL
- Socket.IO real-time message delivery
- Online presence and typing indicator
- Message history

## Notes and limitations
- This is a learning-project MVP, not production-ready.
- Messages are stored in plaintext in the database; there is no end-to-end encryption.
- Presence and Socket.IO rooms are held in process memory, so run a single Render instance for this version.
- Add HTTPS (provided by Render), rate limiting, secure cookie-based sessions, input moderation, backups, monitoring and automated tests before production use.
- Never publish your Supabase database password or `DATABASE_URL`.
