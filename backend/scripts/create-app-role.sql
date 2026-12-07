-- S-46: role khusus aplikasi dengan hak seminimal mungkin. Jalankan SEKALI sebagai pemilik database
-- (mis. role postgres di Supabase), setelah `npm run migrate`:
--   psql "$ADMIN_DATABASE_URL" -v pw="'password-acak-panjang'" -f scripts/create-app-role.sql
-- Lalu isi DATABASE_URL aplikasi dengan role ini (bukan role pemilik).
-- RLS aktif di semua tabel. Hanya role ini yang diberi policy, jadi role bawaan Supabase (anon, authenticated)
-- tetap tidak bisa membaca apa pun lewat API otomatis.
CREATE ROLE sidang_app LOGIN PASSWORD :pw NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
DO $$ DECLARE t text; sch text := current_schema(); BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO sidang_app', sch);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO sidang_app', sch);
  EXECUTE format('GRANT USAGE ON ALL SEQUENCES IN SCHEMA %I TO sidang_app', sch);
  EXECUTE format('REVOKE ALL ON %I.schema_migrations FROM sidang_app', sch);
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = sch AND tablename <> 'schema_migrations' LOOP
    EXECUTE format('CREATE POLICY app_all ON %I.%I FOR ALL TO sidang_app USING (true) WITH CHECK (true)', sch, t);
  END LOOP;
END $$;
