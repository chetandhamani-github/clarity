ALTER TABLE devices ADD COLUMN IF NOT EXISTS device_key VARCHAR(128);
ALTER TABLE devices ADD COLUMN IF NOT EXISTS build_number VARCHAR(50);
ALTER TABLE devices ADD COLUMN IF NOT EXISTS device_model VARCHAR(255);
ALTER TABLE devices ADD COLUMN IF NOT EXISTS install_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS anonymous_user_id VARCHAR(128);
ALTER TABLE devices ADD COLUMN IF NOT EXISTS user_id UUID;

CREATE UNIQUE INDEX IF NOT EXISTS uq_devices_device_key ON devices (device_key);
CREATE INDEX IF NOT EXISTS idx_devices_anonymous_user_id ON devices (anonymous_user_id);
CREATE INDEX IF NOT EXISTS idx_devices_user_id ON devices (user_id);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_devices_user_id') THEN
        ALTER TABLE devices
            ADD CONSTRAINT fk_devices_user_id
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL;
    END IF;
END $$;

