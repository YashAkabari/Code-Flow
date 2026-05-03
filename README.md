 # 🚀 Code Flow

<img width="1633" height="791" alt="image" src="https://github.com/user-attachments/assets/1314202c-ce2d-45c7-ba5b-e696bc4c09df" />


**Code Flow** is a real-time collaborative coding workspace that lets teams edit together, chat, draw, execute programs, and share code snippets inside secure rooms.

You can view the live preview of the project [here](https://codeflow-live.vercel.app/).

---

## ✨ Features

- 🔄 Real-time collaboration powered by Socket.IO  
- 📁 Multi-file workspace (create, edit, and manage files and folders)  
- 👥 Presence awareness with live user status and room roles  
- 🔐 Role-Based Access Control (Owner / Admin / User)  
- ⚙️ Room-level permissions with per-member overrides  
- 💬 Group chat with optional persistence (MongoDB)  
- 🎨 Collaborative drawing canvas (tldraw)  
- 📞 WebRTC group audio calls (Start/Join/Leave/End + mute/kick moderation)  
- ▶️ Code execution via a secure server-side Piston proxy  
- 🔗 Shareable code snippet links (MongoDB-backed)  
- 🤖 AI Copilot for on-demand code generation (Pollinations)  
- 🧾 Real-time activity & audit logs (files, folders, roles, permissions, executions)
- 🚪 Unique room-based collaboration with shareable room IDs  

---

## 🛠 Tech Stack

### 🖥 Client
- React + TypeScript (Vite)
- Tailwind CSS
- CodeMirror 6
- Socket.IO Client
- tldraw

### 🗄 Server
- Node.js + TypeScript
- Express
- Socket.IO
- MongoDB + Mongoose
- JWT room tokens

---

## 📂 Project Structure

```text
Code-Flow/
├── client/   # Frontend (React + Vite)
└── server/   # Backend (Express + Socket.IO)
```

---

## 🚀 Getting Started

### ✅ Prerequisites
- Node.js 18+
- npm
- MongoDB (recommended; required for persistence + share links)

### Clone

```bash
git clone https://github.com/YashAkabari/Code-Flow.git
cd Code-Flow
```

---

## ⚙️ Environment Configuration

### 🗄 Server (`server/.env`)

```env
PORT=3000
CORS_ORIGIN=<frontend-url>
MONGODB_URI=<mongodb-connection-string>
JWT_SECRET=<jwt-secret>
JWT_EXPIRES_IN=7d
JUDGE0_URL=<judge0-base-url>
REDIS_URL=redis://localhost:6379
JUDGE0_AUTH_TOKEN=<optional-token>
JUDGE0_AUTH_USER=<optional-user>
JUDGE0_RAPIDAPI_KEY=<optional-rapidapi-key>
JUDGE0_RAPIDAPI_HOST=<optional-rapidapi-host>
```

Notes:
- For a fully free setup without VPS, you can use Judge0 CE public endpoint: `JUDGE0_URL=https://ce.judge0.com`.
- If your Judge0 provider requires auth, set the matching auth variables above.
- `REDIS_URL` enables the Redis-backed Socket.IO adapter for multi-instance scaling.
- If you put multiple server replicas behind a load balancer, keep sticky sessions enabled for Socket.IO transports.

### 🖥 Client (`client/.env`)

```env
VITE_BACKEND_URL=<backend-url>
```

---

## ▶️ Install and Run

```bash
# Backend
cd server
npm install
npm run dev

# Frontend
cd ../client
npm install
npm run dev
```

Open: http://localhost:5173

---

## 🐳 Run with Docker

Run the full stack locally using Docker Compose.

### Services

- Client (Vite + nginx) → http://localhost:5173
- Server (Express + Socket.IO) → http://localhost:3000
- MongoDB → persistent database (Docker volume)
- Redis → shared Socket.IO pub/sub for horizontal scaling

### 1️⃣ Environment variables (optional)

Docker Compose automatically reads a root `.env` file.

```bash
cp .env.docker.example .env
```

Notes:
- `VITE_BACKEND_URL` is baked into the frontend at build time.
- `CORS_ORIGIN` can be a comma-separated list.

### 2️⃣ Build & run

From the repo root:

```bash
docker compose up --build
```

Open: http://localhost:5173

Tip: After the first build, use `docker compose up` for faster restarts. 

### 3️⃣ Stop

```bash
docker compose down
```

---

## 🤝 Contributing

Contributions welcome! Fork the repo, create a branch, and submit a pull request. 
