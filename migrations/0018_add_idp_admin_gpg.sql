-- IdP 管理面板：GPG 管理员登录与短期会话
ALTER TABLE admins ADD COLUMN gpg_public_key TEXT;
ALTER TABLE admins ADD COLUMN gpg_key_fingerprint TEXT;
ALTER TABLE admins ADD COLUMN gpg_key_uid TEXT;
ALTER TABLE admins ADD COLUMN gpg_key_updated_at INTEGER;

CREATE TABLE IF NOT EXISTS idp_admin_challenges (
    id TEXT PRIMARY KEY,
    admin_id INTEGER NOT NULL,
    challenge_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    consumed_at INTEGER,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_idp_admin_challenges_expiry
ON idp_admin_challenges (expires_at);

CREATE TABLE IF NOT EXISTS idp_admin_sessions (
    token_hash TEXT PRIMARY KEY,
    admin_id INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_idp_admin_sessions_admin
ON idp_admin_sessions (admin_id, expires_at);
