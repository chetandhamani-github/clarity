CREATE TABLE IF NOT EXISTS user_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    token_hash VARCHAR(64) NOT NULL,
    installation_id VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    CONSTRAINT uq_user_sessions_token_hash UNIQUE (token_hash),
    CONSTRAINT fk_user_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions (expires_at);

-- Lossless backfill: preserve existing active sessions as SHA-256 hashes without signing users out.
-- Keeps legacy users.auth_token column intact for safe rollback during rollout.
INSERT INTO user_sessions (user_id, token_hash, created_at, expires_at)
SELECT id, encode(sha256(convert_to(auth_token, 'UTF8')), 'hex'), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '90 days'
FROM users
WHERE auth_token IS NOT NULL
  AND length(trim(auth_token)) > 0
ON CONFLICT (token_hash) DO NOTHING;
