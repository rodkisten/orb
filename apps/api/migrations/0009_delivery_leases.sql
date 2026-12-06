ALTER TABLE delivery_operations
ADD COLUMN lease_token TEXT;

ALTER TABLE delivery_operations
ADD COLUMN lease_until INTEGER;

CREATE INDEX IF NOT EXISTS delivery_lease_expiry
ON delivery_operations(state, lease_until);
