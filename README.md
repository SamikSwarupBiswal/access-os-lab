# Access OS Lab

Classroom remote-control system for a Windows professor host and browser-only student clients.

## Components

- `apps/student` - Netlify-hosted Chrome/Edge client.
- `apps/host` - Electron professor dashboard and overlay.
- `services/server` - MongoDB-backed REST and Socket.IO control service.
- `packages/protocol` - shared event schemas, state machine, and WebRTC signaling helpers.
- `native/AccessOS.InputBridge` - .NET 8 Win32 hook and `SendInput` sidecar.
- MongoDB indexes are created automatically by the control service on startup.

## Local setup

1. Copy `.env.example` to `.env` and supply MongoDB Atlas, JWT, professor access code, and public API settings.
2. Allow the server's IP address in MongoDB Atlas Network Access.
3. Run `npm install`.
4. Run `npm run dev:server`, then `npm run dev:student` or `npm run dev:host`.

`CLIENT_ORIGINS` must include the Netlify URL. The literal `null` origin is added
automatically for the packaged Electron app; authorization still requires its professor JWT.

## Builds

- `npm test` - protocol, server, and host tests.
- `npm run build` - all TypeScript applications.
- `npm run build:bridge` - self-contained Windows input sidecar.
- `npm run build:installer` - professor Windows installer.

The web app is deployed to Netlify. The persistent `services/server` process must be deployed
to a Node/Docker host that supports WebSockets; Netlify Functions cannot host the Socket.IO
connection.

For the free deployment path, set `PROFESSOR_ACCESS_CODE` on the API host and give
that private code only to the professor. The installed host signs in with the
professor's name and the access code, so it does not require an email provider.
`PROFESSOR_NAME_ALLOWLIST` is optional and accepts a comma-separated list of approved
professor names.

Build both frontends with the public API URL:

```powershell
$env:VITE_API_URL = "https://your-api.example.com"
$env:VITE_STUDENT_APP_URL = "https://your-site.netlify.app"
npm run build:installer
```

The professor host intentionally runs unelevated. It cannot control UAC, the secure desktop, or applications running at a higher integrity level.
