ALTER TABLE session ADD COLUMN studioPasskey INTEGER NOT NULL DEFAULT 0 CHECK(studioPasskey IN (0,1));

CREATE TABLE passkey (
  id TEXT PRIMARY KEY, name TEXT, publicKey TEXT NOT NULL,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  credentialID TEXT NOT NULL UNIQUE, counter INTEGER NOT NULL,
  deviceType TEXT NOT NULL, backedUp INTEGER NOT NULL,
  transports TEXT, createdAt TEXT, aaguid TEXT
);
CREATE INDEX passkey_user ON passkey(userId);

-- Only one email-verified session per account can set up its first passkey.
CREATE TABLE studio_passkey_setup (
  userId TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  sessionId TEXT NOT NULL UNIQUE REFERENCES session(id) ON DELETE CASCADE,
  expiresAt INTEGER NOT NULL
);
