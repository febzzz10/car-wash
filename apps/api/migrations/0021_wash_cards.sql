-- WashPro Wash Card digital loyalty stamp cards (per-vehicle)

CREATE TABLE IF NOT EXISTS wash_cards (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'REWARD_READY', 'REDEEMED', 'EXPIRED')),
  stamps_earned INTEGER NOT NULL DEFAULT 0 CHECK (stamps_earned >= 0),
  stamps_required INTEGER NOT NULL CHECK (stamps_required >= 2 AND stamps_required <= 20),
  reward_service_id TEXT,
  reward_service_name_snapshot TEXT NOT NULL DEFAULT 'Free Wash',
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  completed_at TEXT,
  redeemed_at TEXT,
  redeemed_wash_job_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT,
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT,
  FOREIGN KEY (reward_service_id) REFERENCES services(id) ON DELETE RESTRICT,
  FOREIGN KEY (redeemed_wash_job_id) REFERENCES wash_jobs(id) ON DELETE RESTRICT,
  CHECK (stamps_earned <= stamps_required)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_wash_cards_active_vehicle
  ON wash_cards (organization_id, vehicle_id)
  WHERE status IN ('ACTIVE', 'REWARD_READY');

CREATE INDEX IF NOT EXISTS ix_wash_cards_org_status
  ON wash_cards (organization_id, status, expires_at);

CREATE INDEX IF NOT EXISTS ix_wash_cards_org_customer
  ON wash_cards (organization_id, customer_id, status);

CREATE TABLE IF NOT EXISTS wash_card_stamps (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  wash_card_id TEXT NOT NULL,
  wash_job_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('STAMP', 'REDEEM', 'REVERSAL')),
  created_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  FOREIGN KEY (wash_card_id) REFERENCES wash_cards(id) ON DELETE RESTRICT,
  FOREIGN KEY (wash_job_id) REFERENCES wash_jobs(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_wash_card_stamp_job
  ON wash_card_stamps (wash_job_id)
  WHERE event_type = 'STAMP';

CREATE UNIQUE INDEX IF NOT EXISTS ux_wash_card_redeem_job
  ON wash_card_stamps (wash_job_id)
  WHERE event_type = 'REDEEM';

CREATE INDEX IF NOT EXISTS ix_wash_card_stamps_card
  ON wash_card_stamps (wash_card_id, created_at DESC);

ALTER TABLE wash_jobs
  ADD COLUMN wash_card_discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (wash_card_discount_minor >= 0);
