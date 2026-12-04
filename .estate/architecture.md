### Context

```mermaid
flowchart LR
  user[User in a browser] -->|canvas, Save, v+, Rename| qv[qara-view]
  qv -->|save, load, rename, screenshot over HTTP| srv[Bun API server]
  srv -->|JSON and PNG files| views[(Views directory)]
  srv -->|server-sent events on save and rename| user
```

### Components

```mermaid
flowchart TB
  main[src/main.tsx] --> app[src/App.tsx]
  app --> tl[tldraw canvas]
  app --> vs[useViewState hook]
  app --> ctx[view-context]
  ctx -.->|type only| vs
  app -->|loadView| persist[persistence.ts]
  app -->|EventSource /events| srv[server.ts]
  tl -->|TLComponents slot injection| save[SaveToolbar]
  tl -->|TLComponents slot injection| info[InfoPanel]
  save --> persist
  save --> ctx
  info --> ctx
  info -->|GET /health| srv
  vs --> persist
  persist -->|fetch /api| srv
  srv --> views[(Views directory)]
  srv -->|static files, SPA fallback| dist[(dist/)]
  vite[Vite dev proxy] -->|/api, /events, /health| srv
  guard[scripts/check-architecture.ts] -->|fails imports of App.tsx| app
```

### Main flow: save a view

```mermaid
sequenceDiagram
  participant U as User
  participant T as SaveToolbar
  participant P as persistence.ts
  participant S as server.ts
  participant D as Views directory
  U->>T: Save or Ctrl and S
  T->>P: saveView(filename, document)
  P->>S: POST /api/save
  S->>D: write name.json
  S-->>P: ok and savedAt
  S-->>U: SSE event to every client
  Note over U: a client skips the echo of its own save
  T->>P: saveScreenshot(filename, png)
  Note over T: skipped when the canvas is empty
  P->>S: POST /api/screenshot
  S->>D: write name.png
```

### Critique

| Area | Strength | Risk | Trade-off chosen | Debt id | Revisit when |
|---|---|---|---|---|---|
| API exposure | One small server with few moving parts | Listens on all interfaces, no auth, CORS *, server.ts:36-72 | Intended for local use only | — | Now: bind to 127.0.0.1 or add auth |
| Import guard | Catches static and dynamic imports, require and createRequire | Misses computed or aliased specifiers, scripts/check-architecture.ts:1-7 | Cheap static scan over a runtime check | — | A computed loader appears in src |
| Rename overwrite | Writes the new file before removing the old one | Overwrites an existing target unchecked, server.ts:158-170 | Last write wins | — | A user loses a view to a rename |
| Save overwrite | One plain JSON write per save | Overwrites in place, no backup, not atomic, server.ts:88-96 | Simple writes | — | A crash or bad save loses a view |
| Rename atomicity | Old file removed only after the new write | Not atomic, and the PNG is orphaned, server.ts:170-179 | Screenshot stays under the old name | — | A user reports a lost screenshot |
| Filenames | Sanitising blocks path separators | Lossy mapping can collide two names, server.ts:42-44 | Replace unsafe characters with underscore | — | Two views collide in use |
| Version save | v+ writes the next version file in one click | A failed save leaves the version advanced, SaveToolbar.tsx:39-52 | Optimistic local state | — | A failed v+ costs a user a version number |
| Dev ports | Vite and the API start with one command | The proxy hard-codes port 7201, so a custom PORT breaks dev, vite.config.ts:8-10 | Fixed port, documented in README Quickstart | — | A second API instance is needed |
| Storage | Plain JSON and PNG files are easy to read and back up | Screenshot is a second request and fires no SSE event, server.ts:103-117 | Separate PNG upload that never blocks the save | — | A view must show its screenshot live |
| Tests | Server and persistence logic have tests | No UI tests: SaveToolbar, InfoPanel, SSE, screenshot; tests/ has two files | Server tests only | — | A UI regression ships |
