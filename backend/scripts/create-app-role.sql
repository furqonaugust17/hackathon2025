-- S-46: role khusus aplikasi. Jalankan SEKALI sebagai pemilik database (mis. role postgres di Supabase):
--   psql "$ADMIN_DATABASE_URL" -v pw="'password-acak-panjang'" -f scripts/create-app-role.sql
-- Lalu isi DATABASE_URL aplikasi dengan role ini (bukan role postgres).
-- Tanpa policy di bawah, RLS menolak role ini; role anon/authenticated Supabase tetap ditolak karena tidak diberi policy.
CREATE ROLE sidang_app LOGIN PASSWORD :pw NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO sidang_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sidang_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO sidang_app;
REVOKE ALL ON schema_migrations FROM sidang_app;
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations' LOOP
    EXECUTE format('CREATE POLICY app_all ON %I FOR ALL TO sidang_app USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
