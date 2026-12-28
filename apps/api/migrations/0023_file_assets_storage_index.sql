CREATE INDEX IF NOT EXISTS ix_file_assets_storage_usage
  ON file_assets (upload_status, bucket_name, asset_type, created_at, size_bytes);
