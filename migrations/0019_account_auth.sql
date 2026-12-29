ALTER TABLE users ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE admins ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE idp_admin_sessions ADD COLUMN auth_version INTEGER;
ALTER TABLE idp_admin_sessions ADD COLUMN auth_method TEXT;

CREATE INDEX IF NOT EXISTS idx_users_username_nocase ON users (username COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_users_email_nocase ON users (email COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_idp_admin_challenges_admin ON idp_admin_challenges (admin_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_song_import ON idp_admin_sessions (admin_id) WHERE auth_method = 'song-import';
CREATE INDEX IF NOT EXISTS idx_idp_admin_sessions_expiry ON idp_admin_sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_admins_gpg ON admins (id) WHERE gpg_public_key IS NOT NULL AND gpg_public_key <> '';
CREATE INDEX IF NOT EXISTS idx_admins_super ON admins (id) WHERE role = 'super' OR permissions IS NULL;

CREATE TABLE IF NOT EXISTS auth_passkeys (
    credential_id TEXT PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    admin_id INTEGER REFERENCES admins(id) ON DELETE CASCADE,
    rp_id TEXT NOT NULL,
    user_handle TEXT NOT NULL,
    public_key BLOB NOT NULL,
    counter INTEGER NOT NULL,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    last_used_at INTEGER,
    CHECK ((user_id IS NULL) <> (admin_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_passkeys_user ON auth_passkeys (user_id, rp_id, created_at);
CREATE INDEX IF NOT EXISTS idx_passkeys_admin ON auth_passkeys (admin_id, rp_id, created_at);

CREATE TABLE IF NOT EXISTS auth_totp (
    user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    admin_id INTEGER UNIQUE REFERENCES admins(id) ON DELETE CASCADE,
    secret TEXT NOT NULL,
    last_counter INTEGER NOT NULL,
    CHECK ((user_id IS NULL) <> (admin_id IS NULL))
);

CREATE TABLE IF NOT EXISTS auth_challenges (
    token_hash TEXT PRIMARY KEY,
    purpose TEXT NOT NULL,
    role TEXT NOT NULL,
    origin TEXT NOT NULL,
    account_id INTEGER,
    auth_version INTEGER,
    parent_hash TEXT,
    verified_network TEXT,
    payload TEXT,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_challenges_expiry ON auth_challenges (expires_at);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
    bucket TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_limits_expiry ON auth_rate_limits (expires_at);

CREATE TABLE IF NOT EXISTS auth_recovery_codes (
    code_hash TEXT PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    admin_id INTEGER REFERENCES admins(id) ON DELETE CASCADE,
    CHECK ((user_id IS NULL) <> (admin_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_recovery_codes_user ON auth_recovery_codes (user_id);
CREATE INDEX IF NOT EXISTS idx_recovery_codes_admin ON auth_recovery_codes (admin_id);
