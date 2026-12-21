# PeerLink | Real-Time Private Messaging Platform

**PeerLink** is a full-stack, one-to-one messaging application that allows users to discover other people through unique usernames, establish connections, and communicate in real time over the internet.

Built using Node.js, Express, Socket.IO and PostgreSQL, the project explores client-server architecture, real-time bidirectional communication and persistent data storage.

## 🚀 Live Demo

**Live Application:** [Open PeerLink](https://peerlink-smvi.onrender.com/)


## ✨ Features

- **User Authentication:** Register and log in using unique usernames and passwords.
- **User Discovery:** Find other registered users through username search.
- **Connection Management:** Send and accept connection requests before starting private conversations.
- **Real-Time Messaging:** Exchange messages instantly using Socket.IO.
- **Online Presence:** View the online status of other users.
- **Typing Indicators:** See when another user is typing.
- **Persistent Message History:** Store user accounts, connections and messages in PostgreSQL.
- **Remote Communication:** Connect with other users through a publicly accessible web application, regardless of their location.

## 🛠️ Tech Stack

| Layer | Technologies |
|---|---|
| Frontend | HTML5, CSS3, JavaScript |
| Backend | Node.js, Express.js |
| Real-Time Communication | Socket.IO |
| Database | PostgreSQL |
| Database Hosting | Supabase |
| Authentication | bcryptjs, server-side authentication |
| Deployment | Render |
| Version Control | Git, GitHub |

## 🏗️ Architecture

PeerLink follows a client-server architecture.

```text
       User A (Browser)              User B (Browser)
              |                             |
              |       HTTP / WebSocket      |
              |                             |
              +-------------+---------------+
                            |
                     Express Server
                       (Node.js)
                            |
                     Socket.IO Server
                            |
                  Authentication & Chat
                            |
                     PostgreSQL
                       (Supabase)
```

**Communication flow:**
1. Users access the application through their browsers.
2. Express handles HTTP requests and application routes.
3. Socket.IO enables real-time, bidirectional communication between connected clients and the server.
4. PostgreSQL stores user information, connection data and message history.
5. The server routes private messages to their intended recipients.

## ⚙️ Getting Started

### Prerequisites

- Node.js 20 or newer
- npm
- A Supabase account and PostgreSQL project
- Git

### 1. Clone the repository

```bash
git clone https://github.com/AdiiGarg/PeerLink.git
cd PeerLink
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create a `.env` file in the project root.

Copy the contents of `.env.example` and configure:

```env
DATABASE_URL=your_supabase_session_pooler_uri
PORT=3000
```

Get your PostgreSQL connection URI from:

**Supabase Dashboard → Connect → Session Pooler → URI**

Replace the password placeholder with your actual database password.

**Important:** Never commit `.env` or expose your database credentials publicly.

### 4. Start the application

```bash
npm start
```

Open:

```text
http://localhost:3000
```

### 5. Test the application

To test messaging between two users:

1. Open the application in a normal browser window.
2. Register your first account.
3. Open another browser session or an incognito window.
4. Register a second account.
5. Search for each other, send a connection request and accept it.
6. Start exchanging messages.

## ☁️ Deployment

PeerLink is deployed using **Render** with **Supabase PostgreSQL** as its database.

### Render Configuration

| Setting | Value |
|---|---|
| Runtime | Node.js |
| Branch | main |
| Build Command | `npm install` |
| Start Command | `npm start` |
| Instance Type | Free |

### Environment Variables

Configure the following variable in your Render dashboard:

| Variable | Description |
|---|---|
| `DATABASE_URL` | Supabase PostgreSQL Session Pooler connection URI |

Once configured, deploy the application and access it through the public Render URL.

### Hosting Considerations

- Render's free web services can spin down after inactivity, resulting in a delay when the application is accessed again.
- Supabase Free has database storage and usage limits.
- Check the providers' current pricing and usage policies before relying on continuous availability.

## 📁 Project Structure

```text
PeerLink/
│
├── public/
│   ├── index.html
│   ├── style.css
│   └── app.js
│
├── server.js
├── package.json
├── package-lock.json
├── .env.example
├── .gitignore
└── README.md
```

## 🔐 Security & Limitations

PeerLink is a learning-oriented MVP and is not intended for production use in its current form.

- Passwords are hashed using bcryptjs before storage.
- Messages are stored as plaintext in the database.
- End-to-end encryption is not implemented.
- Online presence and Socket.IO room state are maintained in server memory.
- The current deployment is intended for a single server instance.
- Production deployment would require additional security controls, rate limiting, stronger session management, monitoring, backups and automated testing.

**Never expose your Supabase database password or commit your `.env` file to GitHub.**

## 🎯 Learning Objectives

This project was built to explore practical concepts in:

- Client-server networking.
- Real-time bidirectional communication using WebSockets.
- Event-driven backend architecture.
- REST API development.
- Relational database design and persistence.
- Authentication and authorization.
- Cloud deployment and environment configuration.

## 👨‍💻 Author

**Aditya Garg**

- GitHub: [@AdiiGarg](https://github.com/AdiiGarg)

---

*Built as a hands-on exploration of full-stack development and real-time networking.*