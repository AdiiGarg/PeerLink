# PeerLink

PeerLink is a small real-time, one-to-one messaging application. Users create an account with a unique username, find other users, send connection requests and chat after the request is accepted.

It is built to make the networking pieces visible and explainable:
- HTTP REST endpoints handle accounts, discovery, connection requests and chat history.
- Socket.IO keeps a live connection open for messages, typing indicators and online presence.
- SQLite stores users, sessions, requests and messages.
- Passwords are hashed with bcrypt. The browser stores a random session token, not a password.

## Requirements

- Node.js 20 or newer
- npm (included with Node.js)

## Run locally

1. Extract the ZIP.
2. Open a terminal in the `peerlink` folder.
3. Install dependencies:

   ```bash
   npm install
   ```

4. Start the server:

   ```bash
   npm start
   ```

5. Open <http://localhost:3000> in your browser.
6. Create two accounts in two different browsers, or use one normal window and one incognito window.
7. Search for the other username, send a connection request, sign in to the other account and accept it.
8. Open the conversation and exchange messages.

The database file `peerlink.db` is created automatically in the project folder. Keep it if you want to retain local accounts and messages. Delete it only when you want a clean local database.

## Useful development command

```bash
npm run dev
```

This restarts the server when you edit server-side JavaScript.

## How the message flow works

1. The browser signs in through `POST /api/login` or creates an account through `POST /api/register`.
2. The server verifies the password and returns a random session token.
3. The browser opens a Socket.IO connection and sends that token during the connection handshake.
4. The server checks the token and associates the socket with the signed-in user.
5. When a user sends a message, the server checks that the two users have accepted each other's connection request.
6. The server saves the message in SQLite, then emits it to the sender's and receiver's personal socket rooms.
7. If the receiver is offline, the message remains in SQLite and appears when they open the conversation later.

Socket.IO normally uses WebSocket when possible and can fall back to HTTP long-polling. It is built on top of the browser/server transport connection; it is not a custom TCP protocol.

## Main API routes

| Method | Route | Purpose |
|---|---|---|
| POST | `/api/register` | Create an account |
| POST | `/api/login` | Sign in |
| POST | `/api/logout` | Sign out |
| GET | `/api/me` | Get the signed-in user |
| GET | `/api/users?q=name` | Search usernames |
| GET | `/api/requests` | List incoming requests |
| POST | `/api/requests/:userId` | Send a connection request |
| POST | `/api/requests/:requestId/accept` | Accept a request |
| GET | `/api/chats` | List accepted connections |
| GET | `/api/messages/:userId` | Load conversation history |

## Socket events

| Event | Direction | Purpose |
|---|---|---|
| `private-message` | Client → server | Send a message |
| `new-message` | Server → client | Deliver a saved message |
| `typing` | Both ways | Typing indicator |
| `presence` | Server → clients | Online/offline update |
| `request` | Server → recipient | New connection request |
| `connection-accepted` | Server → sender | Request accepted |

## Suggested project walkthrough

When explaining this project, be ready to explain:
- Why HTTP is used for account and history operations.
- Why a persistent socket connection is useful for real-time chat.
- How the server maps a user to their connected sockets.
- Why messages are saved before being emitted.
- What happens when the receiver is offline.
- Why the server checks accepted connections before sending a message.

## Current scope and limitations

This is a learning/MVP project, not a production-ready messaging service. Before exposing it publicly, add HTTPS, secure cookie-based sessions or stronger token lifecycle controls, request rate limits, input/output security review, database backups, structured logs, automated tests and deployment monitoring. Messages are stored in plaintext in the local SQLite database; end-to-end encryption is not implemented. Online presence is held in server memory, so it is intended for a single server instance. The app does not yet support group chats, file uploads or push notifications.

## Good next improvements

1. Add automated API and socket integration tests.
2. Add message pagination instead of loading the latest 500 messages.
3. Move authentication to secure, HttpOnly cookies.
4. Add rate limiting and abuse reporting.
5. Add Redis-backed presence and cross-server message routing.
6. Add end-to-end encryption only after designing and reviewing a sound key-management approach.
7. Deploy behind HTTPS and document measured load-test results.
