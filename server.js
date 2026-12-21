const express = require("express");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const { Server } = require("socket.io");

const PORT = process.env.PORT || 3000;
if (!process.env.DATABASE_URL) {
  console.error("Missing DATABASE_URL. Add your Supabase Session Pooler URI to the environment.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Supabase pooler connections require TLS. The connection string itself stays secret.
  ssl: { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true, credentials: true } });

app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name TEXT;
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS requests (
      id SERIAL PRIMARY KEY,
      from_user INTEGER NOT NULL REFERENCES users(id),
      to_user INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(from_user, to_user)
    );
    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      sender_id INTEGER NOT NULL REFERENCES users(id),
      receiver_id INTEGER NOT NULL REFERENCES users(id),
      body TEXT NOT NULL,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      delivered BOOLEAN NOT NULL DEFAULT FALSE,
      read_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS messages_pair_idx ON messages(sender_id, receiver_id, id);
    CREATE INDEX IF NOT EXISTS requests_to_status_idx ON requests(to_user, status);
  `);
}

async function findUserByToken(token) {
  const result = await pool.query(`
    SELECT users.id, users.username, users.display_name AS "displayName"
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token = $1
  `, [token]);
  return result.rows[0] || null;
}

async function currentUser(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const user = token ? await findUserByToken(token) : null;
    if (!user) return res.status(401).json({ error: "Please sign in again." });
    req.user = user;
    req.token = token;
    next();
  } catch (error) {
    next(error);
  }
}

function cleanUsername(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}
function validUsername(name) {
  return /^[a-z0-9_]{3,20}$/.test(name);
}

async function areConnected(a, b) {
  const result = await pool.query(`
    SELECT id FROM requests
    WHERE status = 'accepted'
      AND ((from_user = $1 AND to_user = $2) OR (from_user = $2 AND to_user = $1))
    LIMIT 1
  `, [a, b]);
  return result.rowCount > 0;
}

const onlineUsers = new Map();
function setOnline(userId, connected) {
  const count = onlineUsers.get(String(userId)) || 0;
  if (connected) onlineUsers.set(String(userId), count + 1);
  else if (count <= 1) onlineUsers.delete(String(userId));
  else onlineUsers.set(String(userId), count - 1);
  io.emit("presence", { userId: Number(userId), online: onlineUsers.has(String(userId)) });
}

app.post("/api/register", async (req, res, next) => {
  const username = cleanUsername(req.body.username);
  const password = req.body.password;
  if (!validUsername(username)) return res.status(400).json({ error: "Username must be 3–20 characters: letters, numbers or underscores." });
  if (typeof password !== "string" || password.length < 8 || password.length > 72) return res.status(400).json({ error: "Password must be between 8 and 72 characters." });
  try {
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query('INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id, username, display_name AS "displayName"', [username, hash]);
    const user = result.rows[0];
    const token = crypto.randomBytes(32).toString("hex");
    await pool.query("INSERT INTO sessions (token, user_id) VALUES ($1, $2)", [token, user.id]);
    res.json({ token, user });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "That username is already taken." });
    next(error);
  }
});

app.post("/api/login", async (req, res, next) => {
  try {
    const username = cleanUsername(req.body.username);
    const password = req.body.password;
    const result = await pool.query("SELECT * FROM users WHERE username = $1", [username]);
    const user = result.rows[0];
    if (!user || typeof password !== "string" || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: "Username or password is incorrect." });
    const token = crypto.randomBytes(32).toString("hex");
    await pool.query("INSERT INTO sessions (token, user_id) VALUES ($1, $2)", [token, user.id]);
    res.json({ token, user: { id: user.id, username: user.username, displayName: user.display_name || "" } });
  } catch (error) { next(error); }
});

app.post("/api/logout", currentUser, async (req, res, next) => {
  try { await pool.query("DELETE FROM sessions WHERE token = $1", [req.token]); res.json({ ok: true }); }
  catch (error) { next(error); }
});
app.get("/api/me", currentUser, (req, res) => res.json({ user: req.user }));

app.patch("/api/me", currentUser, async (req, res, next) => {
  const displayName = typeof req.body.displayName === "string" ? req.body.displayName.trim() : "";
  if (displayName.length > 40) return res.status(400).json({ error: "Display name must be 40 characters or fewer." });
  try {
    const result = await pool.query(
      'UPDATE users SET display_name = $1 WHERE id = $2 RETURNING id, username, display_name AS "displayName"',
      [displayName || null, req.user.id]
    );
    req.user = result.rows[0];
    res.json({ user: req.user });
  } catch (error) { next(error); }
});

app.get("/api/users", currentUser, async (req, res, next) => {
  try {
    const query = cleanUsername(req.query.q || "");
    if (query.length < 2) return res.json({ users: [] });
    const found = await pool.query('SELECT id, username, display_name AS "displayName" FROM users WHERE username ILIKE $1 AND id <> $2 ORDER BY username LIMIT 20', [`%${query}%`, req.user.id]);
    const users = await Promise.all(found.rows.map(async user => {
      const [outgoing, incoming, connected] = await Promise.all([
        pool.query("SELECT status FROM requests WHERE from_user = $1 AND to_user = $2", [req.user.id, user.id]),
        pool.query("SELECT status FROM requests WHERE from_user = $1 AND to_user = $2", [user.id, req.user.id]),
        areConnected(req.user.id, user.id)
      ]);
      return { ...user, online: onlineUsers.has(String(user.id)), relationship: connected ? "connected" : outgoing.rows[0]?.status === "pending" ? "sent" : incoming.rows[0]?.status === "pending" ? "received" : "none" };
    }));
    res.json({ users });
  } catch (error) { next(error); }
});

app.get("/api/requests", currentUser, async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT requests.id, users.id AS "userId", users.username, users.display_name AS "displayName"
      FROM requests JOIN users ON users.id = requests.from_user
      WHERE requests.to_user = $1 AND requests.status = 'pending'
      ORDER BY requests.created_at DESC
    `, [req.user.id]);
    res.json({ requests: result.rows });
  } catch (error) { next(error); }
});

app.post("/api/requests/:userId", currentUser, async (req, res, next) => {
  const targetId = Number(req.params.userId);
  if (!Number.isInteger(targetId) || targetId === Number(req.user.id)) return res.status(400).json({ error: "Invalid user." });
  try {
    const target = await pool.query("SELECT id FROM users WHERE id = $1", [targetId]);
    if (!target.rowCount) return res.status(404).json({ error: "User not found." });
    await pool.query("INSERT INTO requests (from_user, to_user) VALUES ($1, $2)", [req.user.id, targetId]);
    io.to(`user:${targetId}`).emit("request", { from: req.user.username });
    res.json({ ok: true });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "A request already exists between these accounts." });
    next(error);
  }
});

app.post("/api/requests/:requestId/accept", currentUser, async (req, res, next) => {
  try {
    const result = await pool.query(`UPDATE requests SET status = 'accepted' WHERE id = $1 AND to_user = $2 AND status = 'pending' RETURNING from_user`, [req.params.requestId, req.user.id]);
    if (!result.rowCount) return res.status(404).json({ error: "Request not found." });
    io.to(`user:${result.rows[0].from_user}`).emit("connection-accepted", { by: req.user.username });
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get("/api/chats", currentUser, async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT u.id, u.username, u.display_name AS "displayName",
        (SELECT body FROM messages m WHERE (m.sender_id = u.id AND m.receiver_id = $1) OR (m.sender_id = $1 AND m.receiver_id = u.id) ORDER BY m.id DESC LIMIT 1) AS "lastMessage",
        (SELECT sent_at FROM messages m WHERE (m.sender_id = u.id AND m.receiver_id = $1) OR (m.sender_id = $1 AND m.receiver_id = u.id) ORDER BY m.id DESC LIMIT 1) AS "lastMessageAt"
      FROM users u
      WHERE EXISTS (SELECT 1 FROM requests r WHERE r.status = 'accepted' AND ((r.from_user = $1 AND r.to_user = u.id) OR (r.from_user = u.id AND r.to_user = $1)))
      ORDER BY "lastMessageAt" DESC NULLS LAST, u.username
    `, [req.user.id]);
    res.json({ chats: result.rows.map(c => ({ ...c, online: onlineUsers.has(String(c.id)) })) });
  } catch (error) { next(error); }
});

app.get("/api/messages/:userId", currentUser, async (req, res, next) => {
  const otherId = Number(req.params.userId);
  try {
    if (!await areConnected(req.user.id, otherId)) return res.status(403).json({ error: "You are not connected to this user." });
    await pool.query("UPDATE messages SET delivered = TRUE WHERE sender_id = $1 AND receiver_id = $2 AND delivered = FALSE", [otherId, req.user.id]);
    await pool.query("UPDATE messages SET read_at = NOW() WHERE sender_id = $1 AND receiver_id = $2 AND read_at IS NULL", [otherId, req.user.id]);
    const result = await pool.query(`
      SELECT id, sender_id AS "senderId", receiver_id AS "receiverId", body, sent_at AS "sentAt", delivered, read_at AS "readAt"
      FROM messages WHERE (sender_id = $1 AND receiver_id = $2) OR (sender_id = $2 AND receiver_id = $1)
      ORDER BY id ASC LIMIT 500
    `, [req.user.id, otherId]);
    res.json({ messages: result.rows });
  } catch (error) { next(error); }
});

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    const user = token ? await findUserByToken(token) : null;
    if (!user) return next(new Error("Sign in to connect."));
    socket.user = user;
    next();
  } catch (error) { next(error); }
});

io.on("connection", socket => {
  const user = socket.user;
  socket.join(`user:${user.id}`);
  setOnline(user.id, true);

  socket.on("private-message", async payload => {
    try {
      const receiverId = Number(payload?.receiverId);
      const body = typeof payload?.body === "string" ? payload.body.trim() : "";
      if (!Number.isInteger(receiverId) || receiverId === Number(user.id) || !body || body.length > 2000) return;
      if (!await areConnected(user.id, receiverId)) return;
      const result = await pool.query("INSERT INTO messages (sender_id, receiver_id, body) VALUES ($1, $2, $3) RETURNING id, sender_id AS \"senderId\", receiver_id AS \"receiverId\", body, sent_at AS \"sentAt\", delivered, read_at AS \"readAt\"", [user.id, receiverId, body]);
      const message = result.rows[0];
      io.to(`user:${user.id}`).emit("new-message", message);
      io.to(`user:${receiverId}`).emit("new-message", message);
    } catch (error) { console.error("Message send failed:", error); }
  });

  socket.on("typing", async payload => {
    try {
      const receiverId = Number(payload?.receiverId);
      if (Number.isInteger(receiverId) && await areConnected(user.id, receiverId)) {
        io.to(`user:${receiverId}`).emit("typing", { userId: user.id, username: user.display_name || user.username, typing: Boolean(payload.typing) });
      }
    } catch (error) { console.error("Typing event failed:", error); }
  });
  socket.on("disconnect", () => setOnline(user.id, false));
});

app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) return next(error);
  res.status(500).json({ error: "Something went wrong on the server." });
});

initDb().then(() => {
  server.listen(PORT, () => console.log(`PeerLink is running on port ${PORT}`));
}).catch(error => {
  console.error("Could not initialize database:", error);
  process.exit(1);
});
