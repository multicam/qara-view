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
  app -->|loadView| persist[persistence.ts]
  app -->|EventSource /events| srv
  tl --> save[SaveToolbar]
  tl --> info[InfoPanel]
  save --> persist
  save --> ctx
  info --> ctx
  vs --> persist
  persist -->|fetch /api| srv[server.ts]
  srv --> views[(Views directory)]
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
  S-->>U: SSE event with name and savedAt
  T->>P: saveScreenshot(filename, png)
  P->>S: POST /api/screenshot
  S->>D: write name.png
```

### Critique

| Area | Strength | Risk | Trade-off chosen | Debt id | Revisit when |
|---|---|---|---|---|---|
| API exposure | One small server with no auth surface to configure | Any web page can write views: CORS allows every origin, server.ts:36-40 | Local-tool posture, no auth | — | The server is bound to a non-local host |
| Module layering | check-architecture.ts fails a reverse import of App.tsx | The guard scans literal imports only, scripts/check-architecture.ts:1-7 | Cheap static scan over a runtime check | — | A dynamic loader appears in src |
| Version save | v+ writes the next version file in one click | A failed save leaves the version advanced, SaveToolbar.tsx:39-52 | Optimistic local state | — | A failed v+ costs a user a version number |
| Dev ports | Vite and the API start with one command | The proxy hard-codes port 7201, so a custom PORT breaks dev, vite.config.ts:8-10 | Fixed port, documented in README Quickstart | — | A second API instance is needed |
| Storage | Plain JSON and PNG files are easy to read and back up | Screenshot is a second request and fires no SSE event, server.ts:103-117 | Separate PNG upload that never blocks the save | — | A view must show its screenshot live |
