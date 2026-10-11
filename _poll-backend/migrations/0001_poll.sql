CREATE TABLE sessions (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','closed','revealed')),
 active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0,1)),
 created_at TEXT NOT NULL
);
CREATE TABLE votes (
 session TEXT NOT NULL REFERENCES sessions(id),
 voter TEXT NOT NULL,
 value INTEGER NOT NULL CHECK(value BETWEEN -75 AND 150),
 submitted_at TEXT NOT NULL,
 PRIMARY KEY(session,voter)
);
CREATE UNIQUE INDEX one_active_session ON sessions(active) WHERE active=1;
