let token = localStorage.getItem("peerlink_token");
let me = null;
let socket = null;
let activeChat = null;
let authMode = "login";
let typingTimer = null;

const $ = id => document.getElementById(id);
const authScreen = $("authScreen");
const appScreen = $("appScreen");

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

function toast(message) {
  const node = $("toast");
  node.textContent = message;
  node.classList.add("show");
  setTimeout(() => node.classList.remove("show"), 2400);
}

function initials(name) { return (name || "?").slice(0, 1).toUpperCase(); }

function showAuth() {
  token = null; me = null; activeChat = null;
  localStorage.removeItem("peerlink_token");
  if (socket) socket.disconnect();
  authScreen.classList.remove("hidden");
  appScreen.classList.add("hidden");
}

function showApp(user) {
  me = user;
  $("myName").textContent = user.username;
  $("myAvatar").textContent = initials(user.username);
  authScreen.classList.add("hidden");
  appScreen.classList.remove("hidden");
  connectSocket();
  refreshSidebar();
}

async function startApp() {
  if (!token) return showAuth();
  try {
    const data = await api("/api/me");
    showApp(data.user);
  } catch { showAuth(); }
}

document.querySelectorAll(".tab").forEach(button => {
  button.addEventListener("click", () => {
    authMode = button.dataset.mode;
    document.querySelectorAll(".tab").forEach(tab => tab.classList.toggle("active", tab === button));
    $("authSubmit").textContent = authMode === "login" ? "Sign in" : "Create account";
    $("authPassword").autocomplete = authMode === "login" ? "current-password" : "new-password";
    $("authError").textContent = "";
  });
});

$("authForm").addEventListener("submit", async event => {
  event.preventDefault();
  $("authError").textContent = "";
  const username = $("authUsername").value.trim();
  const password = $("authPassword").value;
  try {
    const data = await api(`/api/${authMode}`, {
      method: "POST", body: JSON.stringify({ username, password })
    });
    token = data.token;
    localStorage.setItem("peerlink_token", token);
    $("authPassword").value = "";
    showApp(data.user);
  } catch (error) { $("authError").textContent = error.message; }
});

$("logoutBtn").addEventListener("click", async () => {
  try { await api("/api/logout", { method: "POST" }); } catch {}
  showAuth();
});

function connectSocket() {
  if (socket) socket.disconnect();
  socket = io({ auth: { token } });

  socket.on("connect_error", () => toast("Live connection could not be established."));
  socket.on("new-message", message => {
    if (activeChat && (message.senderId === activeChat.id || message.receiverId === activeChat.id)) {
      addMessage(message);
      if (message.senderId === activeChat.id) loadMessages(activeChat.id);
    }
    loadChats();
  });
  socket.on("presence", updatePresence);
  socket.on("typing", info => {
    if (activeChat && info.userId === activeChat.id) {
      $("typingLine").textContent = info.typing ? `${info.username} is typing…` : "";
    }
  });
  socket.on("request", info => { toast(`${info.from} sent you a connection request.`); loadRequests(); });
  socket.on("connection-accepted", info => { toast(`${info.by} accepted your request.`); refreshSidebar(); });
}

async function refreshSidebar() {
  await Promise.all([loadChats(), loadRequests()]);
}

async function loadChats() {
  try {
    const { chats } = await api("/api/chats");
    const list = $("chatList");
    list.innerHTML = "";
    if (!chats.length) list.innerHTML = '<p class="muted-note">No conversations yet.</p>';
    chats.forEach(person => {
      const row = makePerson(person, "", () => openChat(person));
      if (activeChat?.id === person.id) row.classList.add("selected");
      list.appendChild(row);
    });
  } catch {}
}

async function loadRequests() {
  try {
    const { requests } = await api("/api/requests");
    $("requestCount").textContent = requests.length;
    const list = $("requestList");
    list.innerHTML = "";
    if (!requests.length) list.innerHTML = '<p class="muted-note">No pending requests.</p>';
    requests.forEach(request => {
      const row = makePerson({ id: request.userId, username: request.username }, "", null);
      const button = document.createElement("button");
      button.className = "person-action";
      button.textContent = "Accept";
      button.addEventListener("click", async () => {
        try {
          await api(`/api/requests/${request.id}/accept`, { method: "POST" });
          toast("Connection accepted.");
          refreshSidebar();
        } catch (error) { toast(error.message); }
      });
      row.appendChild(button);
      list.appendChild(row);
    });
  } catch {}
}

function makePerson(person, subtitle, action) {
  const row = document.createElement("div");
  row.className = "person-row";
  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = initials(person.username);
  const info = document.createElement("div");
  info.className = "person-info";
  const name = document.createElement("strong");
  name.textContent = person.username;
  const detail = document.createElement("small");
  detail.textContent = subtitle || (person.online ? "Online" : " ");
  info.append(name, detail);
  row.append(avatar, info);
  if (action) {
    const button = document.createElement("button");
    button.className = "person-action";
    button.textContent = "Open";
    button.addEventListener("click", action);
    row.appendChild(button);
  }
  return row;
}

let searchDelay;
$("searchInput").addEventListener("input", () => {
  clearTimeout(searchDelay);
  searchDelay = setTimeout(searchUsers, 220);
});

async function searchUsers() {
  const query = $("searchInput").value.trim();
  const list = $("searchResults");
  list.innerHTML = "";
  if (query.length < 2) return;
  try {
    const { users } = await api(`/api/users?q=${encodeURIComponent(query)}`);
    if (!users.length) list.innerHTML = '<p class="muted-note">No matching usernames.</p>';
    users.forEach(person => {
      const row = makePerson(person, person.online ? "Online" : "Offline", null);
      const button = document.createElement("button");
      button.className = "person-action";
      button.textContent = person.relationship === "connected" ? "Chat"
        : person.relationship === "sent" ? "Sent"
        : person.relationship === "received" ? "Check requests" : "Connect";
      button.disabled = person.relationship === "sent" || person.relationship === "received";
      button.addEventListener("click", async () => {
        if (person.relationship === "connected") return openChat(person);
        try {
          await api(`/api/requests/${person.id}`, { method: "POST" });
          button.textContent = "Sent"; button.disabled = true;
          toast("Connection request sent.");
        } catch (error) { toast(error.message); }
      });
      row.appendChild(button);
      list.appendChild(row);
    });
  } catch (error) { toast(error.message); }
}

async function openChat(person) {
  activeChat = person;
  $("emptyState").classList.add("hidden");
  $("chatView").classList.remove("hidden");
  $("chatName").textContent = person.username;
  $("chatAvatar").textContent = initials(person.username);
  $("chatPresence").textContent = person.online ? "Online" : "Offline";
  $("typingLine").textContent = "";
  await loadMessages(person.id);
  loadChats();
  $("messageInput").focus();
}

async function loadMessages(userId) {
  try {
    const { messages } = await api(`/api/messages/${userId}`);
    if (!activeChat || activeChat.id !== userId) return;
    const area = $("messages");
    area.innerHTML = "";
    messages.forEach(addMessage);
    area.scrollTop = area.scrollHeight;
  } catch (error) { toast(error.message); }
}

function addMessage(message) {
  const area = $("messages");
  const exists = area.querySelector(`[data-message-id="${message.id}"]`);
  if (exists) return;
  const bubble = document.createElement("div");
  bubble.className = `message ${message.senderId === me.id ? "mine" : ""}`;
  bubble.dataset.messageId = message.id;
  const body = document.createElement("div");
  body.textContent = message.body;
  const meta = document.createElement("div");
  meta.className = "message-meta";
  const time = new Date(message.sentAt.replace(" ", "T") + "Z");
  meta.textContent = `${time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}${message.senderId === me.id ? (message.readAt ? " · Read" : message.delivered ? " · Delivered" : " · Sent") : ""}`;
  bubble.append(body, meta);
  area.appendChild(bubble);
  area.scrollTop = area.scrollHeight;
}

$("messageForm").addEventListener("submit", event => {
  event.preventDefault();
  const body = $("messageInput").value.trim();
  if (!body || !activeChat || !socket?.connected) return;
  socket.emit("private-message", { receiverId: activeChat.id, body });
  $("messageInput").value = "";
  socket.emit("typing", { receiverId: activeChat.id, typing: false });
});

$("messageInput").addEventListener("input", () => {
  if (!activeChat || !socket?.connected) return;
  socket.emit("typing", { receiverId: activeChat.id, typing: true });
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => socket.emit("typing", { receiverId: activeChat.id, typing: false }), 900);
});

function updatePresence(info) {
  document.querySelectorAll(".person-row").forEach(row => {
    const name = row.querySelector(".person-info strong")?.textContent;
    if (activeChat && name === activeChat.username) {
      activeChat.online = info.online;
      $("chatPresence").textContent = info.online ? "Online" : "Offline";
    }
  });
  loadChats();
}

startApp();
