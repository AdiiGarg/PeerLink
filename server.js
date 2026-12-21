const express = require("express");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const { Server } = require("socket.io");

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server);
const db = new Database("peerlink.db");

app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_user INTEGER NOT NULL REFERENCES users(id),
    to_user INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(from_user, to_user)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL REFERENCES users(id),
    receiver_id INTEGER NOT NULL REFERENCES users(id),
    body TEXT NOT NULL,
    sent_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    delivered INTEGER NOT NULL DEFAULT 0,
    read_at TEXT
  );
`);

const findUserByToken = db.prepare(`
  SELECT users.id, users.username
  FROM sessions JOIN users ON users.id = sessions.user_id
  WHERE sessions.token = ?
`);

function currentUser(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const user = token ? findUserByToken.get(token) : null;
  if (!user) return res.status(401).json({ error: "Please sign in again." });
  req.user = user;
  req.token = token;
  next();
}

function cleanUsername(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function validUsername(name) {
  return /^[a-z0-9_]{3,20}$/.test(name);
}

function areConnected(a, b) {
  return Boolean(db.prepare(`
    SELECT id FROM requests
    WHERE status = 'accepted'
      AND ((from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?))
  `).get(a, b, b, a));
}

const onlineUsers = new Map(); // user id -> number of active sockets

function setOnline(userId, connected) {
  const count = onlineUsers.get(userId) || 0;
  if (connected) onlineUsers.set(userId, count + 1);
  else if (count <= 1) onlineUsers.delete(userId);
  else onlineUsers.set(userId, count - 1);
  io.emit("presence", { userId, online: onlineUsers.has(userId) });
}

app.post("/api/register", async (req, res) => {
  const username = cleanUsername(req.body.username);
  const password = req.body.password;

  if (!validUsername(username)) {
    return res.status(400).json({ error: "Username must be 3–20 characters: letters, numbers or underscores." });
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 72) {
    return res.status(400).json({ error: "Password must be between 8 and 72 characters." });
  }

  try {
    const hash = await bcrypt.hash(password, 12);
    const result = db.prepare("INSERT INTO users (username, password_hash) VALUES (?, ?)").run(username, hash);
    const token = crypto.randomBytes(32).toString("hex");
    db.prepare("INSERT INTO sessions (token, user_id) VALUES (?, ?)").run(token, result.lastInsertRowid);
    res.json({ token, user: { id: result.lastInsertRowid, username } });
  } catch (error) {
    if (String(error.message).includes("UNIQUE")) return res.status(409).json({ error: "That username is already taken." });
    console.error(error);
    res.status(500).json({ error: "Could not create your account." });
  }
});

app.post("/api/login", async (req, res) => {
  const username = cleanUsername(req.body.username);
  const password = req.body.password;
  const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);

  if (!user || typeof password !== "string" || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: "Username or password is incorrect." });
  }

  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions (token, user_id) VALUES (?, ?)").run(token, user.id);
  res.json({ token, user: { id: user.id, username: user.username } });
});

app.post("/api/logout", currentUser, (req, res) => {
  db.prepare("DELETE FROM sessions WHERE token = ?").run(req.token);
  res.json({ ok: true });
});

app.get("/api/me", currentUser, (req, res) => res.json({ user: req.user }));

app.get("/api/users", currentUser, (req, res) => {
  const query = cleanUsername(req.query.q || "");
  if (query.length < 2) return res.json({ users: [] });

  const users = db.prepare(`
    SELECT id, username FROM users
    WHERE username LIKE ? AND id != ?
    ORDER BY username LIMIT 20
  `).all(`%${query}%`, req.user.id);

  const result = users.map(user => {
    const outgoing = db.prepare("SELECT status FROM requests WHERE from_user = ? AND to_user = ?").get(req.user.id, user.id);
    const incoming = db.prepare("SELECT status FROM requests WHERE from_user = ? AND to_user = ?").get(user.id, req.user.id);
    return {
      ...user,
      online: onlineUsers.has(user.id),
      relationship: areConnected(req.user.id, user.id) ? "connected"
        : outgoing?.status === "pending" ? "sent"
        : incoming?.status === "pending" ? "received"
        : "none"
    };
  });
  res.json({ users: result });
});

app.get("/api/requests", currentUser, (req, res) => {
  const incoming = db.prepare(`
    SELECT requests.id, users.id AS userId, users.username
    FROM requests JOIN users ON users.id = requests.from_user
    WHERE requests.to_user = ? AND requests.status = 'pending'
    ORDER BY requests.created_at DESC
  `).all(req.user.id);
  res.json({ requests: incoming });
});

app.post("/api/requests/:userId", currentUser, (req, res) => {
  const targetId = Number(req.params.userId);
  if (!Number.isInteger(targetId) || targetId === req.user.id) return res.status(400).json({ error: "Invalid user." });
  if (!db.prepare("SELECT id FROM users WHERE id = ?").get(targetId)) return res.status(404).json({ error: "User not found." });

  try {
    db.prepare("INSERT INTO requests (from_user, to_user) VALUES (?, ?)").run(req.user.id, targetId);
    io.to(`user:${targetId}`).emit("request", { from: req.user.username });
    res.json({ ok: true });
  } catch {
    res.status(409).json({ error: "A request already exists between these accounts." });
  }
});

app.post("/api/requests/:requestId/accept", currentUser, (req, res) => {
  const requestId = Number(req.params.requestId);
  const result = db.prepare(`
    UPDATE requests SET status = 'accepted'
    WHERE id = ? AND to_user = ? AND status = 'pending'
  `).run(requestId, req.user.id);
  if (!result.changes) return res.status(404).json({ error: "Request not found." });

  const request = db.prepare("SELECT from_user FROM requests WHERE id = ?").get(requestId);
  io.to(`user:${request.from_user}`).emit("connection-accepted", { by: req.user.username });
  res.json({ ok: true });
});

app.get("/api/chats", currentUser, (req, res) => {
  const chats = db.prepare(`
    SELECT u.id, u.username,
      (SELECT body FROM messages m
       WHERE (m.sender_id = u.id AND m.receiver_id = ?) OR (m.sender_id = ? AND m.receiver_id = u.id)
       ORDER BY m.id DESC LIMIT 1) AS lastMessage,
      (SELECT sent_at FROM messages m
       WHERE (m.sender_id = u.id AND m.receiver_id = ?) OR (m.sender_id = ? AND m.receiver_id = u.id)
       ORDER BY m.id DESC LIMIT 1) AS lastMessageAt
    FROM users u
    WHERE EXISTS (
      SELECT 1 FROM requests r
      WHERE r.status = 'accepted'
        AND ((r.from_user = ? AND r.to_user = u.id) OR (r.from_user = u.id AND r.to_user = ?))
    )
    ORDER BY COALESCE(lastMessageAt, '') DESC, u.username
  `).all(req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id);
  res.json({ chats: chats.map(c => ({ ...c, online: onlineUsers.has(c.id) })) });
});

app.get("/api/messages/:userId", currentUser, (req, res) => {
  const otherId = Number(req.params.userId);
  if (!areConnected(req.user.id, otherId)) return res.status(403).json({ error: "You are not connected to this user." });

  db.prepare(`
    UPDATE messages SET delivered = 1
    WHERE sender_id = ? AND receiver_id = ? AND delivered = 0
  `).run(otherId, req.user.id);

  db.prepare(`
    UPDATE messages SET read_at = CURRENT_TIMESTAMP
    WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL
  `).run(otherId, req.user.id);

  const messages = db.prepare(`
    SELECT id, sender_id AS senderId, receiver_id AS receiverId, body, sent_at AS sentAt,
           delivered, read_at AS readAt
    FROM messages
    WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
    ORDER BY id ASC LIMIT 500
  `).all(req.user.id, otherId, otherId, req.user.id);
  res.json({ messages });
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  const user = token ? findUserByToken.get(token) : null;
  if (!user) return next(new Error("Sign in to connect."));
  socket.user = user;
  next();
});

io.on("connection", socket => {
  const user = socket.user;
  socket.join(`user:${user.id}`);
  setOnline(user.id, true);

  socket.on("private-message", payload => {
    const receiverId = Number(payload?.receiverId);
    const body = typeof payload?.body === "string" ? payload.body.trim() : "";

    if (!Number.isInteger(receiverId) || receiverId === user.id || !body || body.length > 2000) return;
    if (!areConnected(user.id, receiverId)) return;

    const result = db.prepare(`
      INSERT INTO messages (sender_id, receiver_id, body)
      VALUES (?, ?, ?)
    `).run(user.id, receiverId, body);

    const message = db.prepare(`
      SELECT id, sender_id AS senderId, receiver_id AS receiverId, body, sent_at AS sentAt,
             delivered, read_at AS readAt
      FROM messages WHERE id = ?
    `).get(result.lastInsertRowid);

    io.to(`user:${user.id}`).emit("new-message", message);
    io.to(`user:${receiverId}`).emit("new-message", message);
  });

  socket.on("typing", payload => {
    const receiverId = Number(payload?.receiverId);
    if (Number.isInteger(receiverId) && areConnected(user.id, receiverId)) {
      io.to(`user:${receiverId}`).emit("typing", { userId: user.id, username: user.username, typing: Boolean(payload.typing) });
    }
  });

  socket.on("disconnect", () => setOnline(user.id, false));
});

server.listen(PORT, () => {
  console.log(`PeerLink is running at http://localhost:${PORT}`);
});
