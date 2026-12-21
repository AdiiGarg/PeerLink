let token = localStorage.getItem("peerlink_token");
let me = null;
let socket = null;
let activeChat = null;
let authMode = "login";
let typingTimer = null;
let searchDelay = null;

const $ = id => document.getElementById(id);
const authScreen = $("authScreen");
const appScreen = $("appScreen");

function displayName(user) {
  return user?.displayName?.trim() || user?.username || "Unknown user";
}
function initials(name) { return (name || "?").trim().slice(0, 1).toUpperCase(); }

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

function applyTheme(theme) {
  const selected = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = selected;
  $("themeBtn").textContent = selected === "dark" ? "☀" : "☾";
  $("themeBtn").title = selected === "dark" ? "Switch to light theme" : "Switch to dark theme";
  localStorage.setItem("peerlink_theme", selected);
}
applyTheme(localStorage.getItem("peerlink_theme") || "light");
$("themeBtn").addEventListener("click", () => {
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});

function showAuth() {
  token = null; me = null; activeChat = null;
  localStorage.removeItem("peerlink_token");
  if (socket) socket.disconnect();
  authScreen.classList.remove("hidden");
  appScreen.classList.add("hidden");
}

function updateMyProfile() {
  $("myName").textContent = displayName(me);
  $("myUsername").textContent = `@${me.username} · My profile`;
  $("myAvatar").textContent = initials(displayName(me));
}

function showApp(user) {
  me = user;
  updateMyProfile();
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
    const data = await api(`/api/${authMode}`, { method: "POST", body: JSON.stringify({ username, password }) });
    token = data.token;
    localStorage.setItem("peerlink_token", token);
    $("authPassword").value = "";
    showApp(data.user);
  } catch (error) { $("authError").textContent = error.message; }
});

$("profileOpen").addEventListener("click", () => {
  $("displayNameInput").value = me.displayName || "";
  $("profileUsername").value = me.username;
  $("profileModal").classList.remove("hidden");
});
$("profileClose").addEventListener("click", () => $("profileModal").classList.add("hidden"));
$("profileModal").addEventListener("click", event => {
  if (event.target === $("profileModal")) $("profileModal").classList.add("hidden");
});
$("profileForm").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const { user } = await api("/api/me", {
      method: "PATCH",
      body: JSON.stringify({ displayName: $("displayNameInput").value.trim() })
    });
    me = user;
    updateMyProfile();
    $("profileModal").classList.add("hidden");
    toast("Profile updated.");
    if (activeChat) renderChatHeader();
  } catch (error) { toast(error.message); }
});

$("logoutBtn").addEventListener("click", async () => {
  try { await api("/api/logout", { method: "POST" }); } catch {}
  $("profileModal").classList.add("hidden");
  showAuth();
});

function connectSocket() {
  if (socket) socket.disconnect();
  socket = io({ auth: { token } });
  socket.on("connect_error", () => toast("Live connection could not be established."));
  socket.on("new-message", message => {
    if (activeChat && (Number(message.senderId) === Number(activeChat.id) || Number(message.receiverId) === Number(activeChat.id))) {
      addMessage(message);
      if (Number(message.senderId) === Number(activeChat.id)) loadMessages(activeChat.id);
    }
    loadChats();
  });
  socket.on("presence", updatePresence);
  socket.on("typing", info => {
    if (activeChat && Number(info.userId) === Number(activeChat.id)) {
      $("typingLine").textContent = info.typing ? `${info.username} is typing…` : "";
    }
  });
  socket.on("request", info => { toast(`${info.from} sent you a connection request.`); loadRequests(); });
  socket.on("connection-accepted", info => { toast(`${info.by} accepted your request.`); refreshSidebar(); });
}

async function refreshSidebar() { await Promise.all([loadChats(), loadRequests()]); }

async function loadChats() {
  try {
    const { chats } = await api("/api/chats");
    const list = $("chatList");
    list.innerHTML = "";
    if (!chats.length) list.innerHTML = '<p class="muted-note">No conversations yet.</p>';
    chats.forEach(person => {
      const row = makePerson(person, person.online ? "Online" : "Offline", () => openChat(person));
      if (Number(activeChat?.id) === Number(person.id)) row.classList.add("selected");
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
      const person = { id: request.userId, username: request.username, displayName: request.displayName };
      const row = makePerson(person, "Wants to connect", null);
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
  avatar.textContent = initials(displayName(person));
  const info = document.createElement("div");
  info.className = "person-info";
  const name = document.createElement("strong");
  name.textContent = displayName(person);
  const detail = document.createElement("small");
  detail.textContent = subtitle || `@${person.username}`;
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
      button.textContent = person.relationship === "connected" ? "Chat" : person.relationship === "sent" ? "Sent" : person.relationship === "received" ? "Check requests" : "Connect";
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

function renderChatHeader() {
  if (!activeChat) return;
  $("chatName").textContent = displayName(activeChat);
  $("chatAvatar").textContent = initials(displayName(activeChat));
  $("chatPresence").textContent = activeChat.online ? "Online" : "Offline";
}

async function openChat(person) {
  activeChat = person;
  $("emptyState").classList.add("hidden");
  $("chatView").classList.remove("hidden");
  renderChatHeader();
  $("typingLine").textContent = "";
  await loadMessages(person.id);
  loadChats();
  $("messageInput").focus();
}

async function loadMessages(userId) {
  try {
    const { messages } = await api(`/api/messages/${userId}`);
    if (!activeChat || Number(activeChat.id) !== Number(userId)) return;
    const area = $("messages");
    area.innerHTML = "";
    messages.forEach(addMessage);
    area.scrollTop = area.scrollHeight;
  } catch (error) { toast(error.message); }
}

function addMessage(message) {
  const area = $("messages");
  if (area.querySelector(`[data-message-id="${message.id}"]`)) return;
  const bubble = document.createElement("div");
  bubble.className = `message ${Number(message.senderId) === Number(me.id) ? "mine" : ""}`;
  bubble.dataset.messageId = message.id;
  const body = document.createElement("div");
  body.textContent = message.body;
  const meta = document.createElement("div");
  meta.className = "message-meta";
  const time = new Date(message.sentAt.replace(" ", "T") + "Z");
  meta.textContent = `${time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}${Number(message.senderId) === Number(me.id) ? (message.readAt ? " · Read" : message.delivered ? " · Delivered" : " · Sent") : ""}`;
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

$("emojiBtn").addEventListener("click", () => $("emojiPicker").classList.toggle("hidden"));
$("emojiPicker").addEventListener("emoji-click", event => {
  const input = $("messageInput");
  const emoji = event.detail.unicode;
  const start = input.selectionStart;
  const end = input.selectionEnd;
  input.value = input.value.slice(0, start) + emoji + input.value.slice(end);
  input.focus();
  input.setSelectionRange(start + emoji.length, start + emoji.length);
  $("emojiPicker").classList.add("hidden");
});
document.addEventListener("click", event => {
  if (!$("emojiPicker").contains(event.target) && event.target !== $("emojiBtn")) $("emojiPicker").classList.add("hidden");
});

function updatePresence(info) {
  if (activeChat && Number(info.userId) === Number(activeChat.id)) {
    activeChat.online = info.online;
    renderChatHeader();
  }
  loadChats();
}

startApp();
