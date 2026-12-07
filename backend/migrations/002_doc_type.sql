-- Jenis dokumen yang diunggah: thesis (skripsi) atau proposal. Diisi server dari init unggahan, tidak dari client saat complete.
ALTER TABLE uploads ADD COLUMN doc_type text NOT NULL DEFAULT 'thesis' CHECK (doc_type IN ('thesis','proposal'));
ALTER TABLE sessions ADD COLUMN doc_type text NOT NULL DEFAULT 'thesis' CHECK (doc_type IN ('thesis','proposal'));
