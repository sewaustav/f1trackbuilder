-- Copyright (C) 2026 Vsevolod Ustav
--
-- This program is free software: you can redistribute it and/or modify
-- it under the terms of the GNU General Public License as published by
-- the Free Software Foundation, either version 3 of the License, or
-- (at your option) any later version.
--
-- This program is distributed in the hope that it will be useful,
-- but WITHOUT ANY WARRANTY; without even the implied warranty of
-- MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
-- GNU General Public License for more details.
--
-- You should have received a copy of the GNU General Public License
-- along with this program.  If not, see <https://www.gnu.org/licenses/>.
--
-- Split the single opaque session token into a short-lived access token and a
-- long-lived refresh token. Both are still random opaque values and only their
-- SHA-256 digests are stored.
--
-- Existing rows keep their old token as the refresh credential so already
-- signed-in clients survive the migration: the frontend uses the old token to
-- call /auth/refresh once. Until then the same value also works as an access
-- token, but for at most one hour.

ALTER TABLE sessions RENAME COLUMN token_hash TO refresh_token_hash;
ALTER TABLE sessions RENAME COLUMN expires_at TO refresh_expires_at;

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS access_token_hash TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS access_expires_at TIMESTAMPTZ;

UPDATE sessions
SET access_token_hash = refresh_token_hash,
    access_expires_at = LEAST(refresh_expires_at, now() + interval '1 hour')
WHERE access_token_hash IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_access_token
    ON sessions (access_token_hash)
    WHERE access_token_hash IS NOT NULL;
