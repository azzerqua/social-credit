async function runMigrations(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS supervisor_profiles (
      supervisor_id BIGINT PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
      quota_remaining INTEGER NOT NULL DEFAULT 0 CHECK (quota_remaining >= 0),
      updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW()
    )
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS supervisor_assignments (
      supervisor_id BIGINT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      contact_id BIGINT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      PRIMARY KEY (supervisor_id, contact_id)
    )
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS supervisor_actions (
      id BIGSERIAL PRIMARY KEY,
      supervisor_id BIGINT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      target_id BIGINT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      delta INTEGER NOT NULL,
      quota_before INTEGER NOT NULL,
      quota_after INTEGER NOT NULL,
      reason TEXT,
      created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW()
    )
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_supervisor_assignments_supervisor_id
    ON supervisor_assignments (supervisor_id)
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_supervisor_assignments_contact_id
    ON supervisor_assignments (contact_id)
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS bonus_malus (
      id SERIAL PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('bonus', 'malus')),
      threshold INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      icon TEXT NOT NULL,
      scope_mode TEXT NOT NULL DEFAULT 'all',
      scope_users JSONB NOT NULL DEFAULT '[]'::jsonb
    )
  `);

  await client.query(`
    ALTER TABLE bonus_malus
    ADD COLUMN IF NOT EXISTS scope_mode TEXT NOT NULL DEFAULT 'all'
  `);

  await client.query(`
    ALTER TABLE bonus_malus
    ADD COLUMN IF NOT EXISTS scope_users JSONB NOT NULL DEFAULT '[]'::jsonb
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS user_bonus_modes_state (
      user_id TEXT NOT NULL,
      bonus_malus_id TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('a_atteindre', 'normal', 'atteint')),
      updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, bonus_malus_id)
    )
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS user_release_state (
      user_id BIGINT PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
      last_seen_release_version TEXT,
      last_seen_sw_version TEXT,
      updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW()
    )
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id SERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL,
      key_p256dh TEXT NOT NULL,
      key_auth TEXT NOT NULL,
      active BOOLEAN DEFAULT true,
      created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW(),
      updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW(),
      UNIQUE(endpoint)
    )
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS notifications_history (
      id SERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT DEFAULT 'info',
      sent_at TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW()
    )
  `);
}

module.exports = {
  runMigrations
};
