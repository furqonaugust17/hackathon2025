## Komunikasi dengan server dan alur sidang.
## Server memegang token, kuota, timer, skor, dan kunci jawaban; game hanya menampilkan.

# Ganti dengan domain HTTPS sebelum build APK/desktop (versi web memakai domain halamannya sendiri).
define server_url = "https://sidang-panic-app.furqonaugust.id"
# S-21: tanpa format lama %(nama)s pada dialog; teks AI berisi % tidak boleh membaca variabel game
define config.old_substitutions = False
define config.rollback_enabled = False
define config.has_autosave = False
define config.has_quicksave = False

define POSE_PREFIX = {"dosen1": "frank", "dosen2": "bob", "dosen3": "jefri"}

init python:
    def esc(value):
        # S-21: teks dari AI/PDF/pemain tidak boleh diproses sebagai interpolasi, tag, atau ruby
        return str(value).replace("[", "[[").replace("{", "{{").replace(u"【", u"【【")

    def backend_url():
        if renpy.emscripten:
            return renpy.emscripten.run_script_string("location.origin")
        return server_url.rstrip("/")

    def api(path, body=None, timeout=30, layar="memuat"):
        # S-23: kredensial hanya di renpy.session (tidak masuk save); di web berupa cookie HttpOnly
        headers = {"x-sidang": "1", "x-client-version": config.version}
        if renpy.session.get("credential"):
            headers["Authorization"] = "Bearer " + renpy.session["credential"]
        renpy.show_screen(layar)
        try:
            return renpy.fetch(backend_url() + "/api" + path, json=body, headers=headers, timeout=timeout, result="json")
        except Exception as e:
            # exception kontrol Ren'Py (mis. tombol Keluar saat menunggu) harus diteruskan
            if type(e).__name__ not in ("FetchError", "JSONDecodeError", "ValueError"):
                raise
            if getattr(e, "status_code", None) == 426:
                wajib_perbarui()
            return {"ok": False, "code": "NETWORK", "message": "Tidak bisa menghubungi server."}
        finally:
            renpy.hide_screen(layar)

    def platform_klien():
        if renpy.emscripten:
            return "web"
        if renpy.android:
            return "android"
        if renpy.windows:
            return "windows"
        if renpy.macintosh:
            return "macos"
        if renpy.linux:
            return "linux"
        return None

    def cek_versi():
        """Dipanggil saat game dibuka. Hasilnya disimpan di renpy.session["versi"]; gagal = tidak ada info."""
        p = platform_klien()
        if p is None:
            return None
        r = api("/version?platform=" + p, timeout=10)
        renpy.session["versi"] = r if r.get("ok") else None
        return renpy.session["versi"]

    def ke_halaman_web():
        renpy.emscripten.run_script("location.href = '/'")
        renpy.pause(hard=True)

    def pilih(items):
        return renpy.display_menu(items)

    def hitung_bar(results):
        # dihitung ulang dari skor server, jadi tetap benar setelah sidang dilanjutkan
        store.respect, store.confidence_value = 50, 80
        for score in results:
            r, c = (10, 4) if score >= 75 else (0, -5) if score >= 40 else (-10, -15)
            store.respect = max(0, min(max_respect, store.respect + r))
            store.confidence_value = max(0, min(max_confidence_bar, store.confidence_value + c))

    def masuk():
        """Kembali hanya setelah ada sidang aktif di server."""
        while True:
            s = api("/session")
            if s["ok"] and s["status"] == "active":
                return s
            if not s["ok"] and s["code"] == "NETWORK":
                renpy.say(None, esc(s["message"]))
                pilih([("Coba lagi", True)])
            elif not s["ok"]:
                renpy.session.pop("credential", None)
                if s["code"] != "AUTH":
                    renpy.say(None, esc(s["message"]))
                if renpy.emscripten:
                    renpy.say(None, "Masukkan token di halaman utama.")
                    ke_halaman_web()
                token = minta_token()
                r = api("/login", {"token": token})
                if r["ok"]:
                    renpy.session["credential"] = r["credential"]
                else:
                    renpy.say(None, esc(r["message"]))
            elif s["status"] != "generating" and s["remaining"] <= 0:
                renpy.say(None, "Kuota sidang untuk token ini sudah habis. Terima kasih sudah bermain.")
                pilih([("Keluar", True)])
                renpy.jump("keluar")
            elif renpy.emscripten:
                renpy.say(None, "Belum ada sidang yang siap. Unggah dokumen di halaman utama.")
                ke_halaman_web()
            else:
                tunggu_upload()

    def tunggu_upload():
        buka = True
        while True:
            if buka:
                r = api("/ticket", {})
                if not r["ok"]:
                    renpy.say(None, esc(r["message"]))
                    return
                # S-13: tiket sekali pakai di fragment URL
                renpy.run(OpenURL(backend_url() + "/#ticket=" + r["ticket"]))
            aksi = renpy.call_screen("tunggu_upload")
            if aksi == "keluar":
                renpy.jump("keluar")
            buka = aksi == "buka"
            s = api("/session")
            if not s["ok"] or s["status"] == "active":
                return

    def tampil_reaksi(r):
        for d in r["dosen"]:
            nama = POSE_PREFIX[d["who"]] + "-" + d["pose"]
            renpy.show(nama, at_list=[right, posisi_dosen])
            renpy.say(getattr(store, d["who"]), esc(d["text"]))
            renpy.hide(nama)
        nama = "louisa-" + r["mahasiswa"]["pose"]
        renpy.show(nama, at_list=[posisi_mc, idle_mc])
        renpy.say(louisa, esc(r["mahasiswa"]["text"]))
        renpy.hide(nama)

    def kirim_jawaban(question_id, answer):
        """Mengirim sampai berhasil atau pertanyaan sudah tidak bisa dijawab. Aman diulang."""
        # selama dinilai: satu penguji tampak menimbang jawaban, Louisa menunggu dengan cemas
        penguji = store.penguji_menilai = renpy.random.choice(["bob-berpikir", "jefri-berpikir"])
        renpy.show(penguji, at_list=[right, posisi_dosen])
        renpy.show("louisa-takut", at_list=[posisi_mc, idle_mc])
        try:
            return kirim_ulang(question_id, answer)
        finally:
            renpy.hide(penguji)
            renpy.hide("louisa-takut")

    def kirim_ulang(question_id, answer):
        while True:
            r = api("/answer", {"questionId": question_id, "answer": answer}, timeout=90, layar="menilai")
            if r["ok"]:
                return r
            renpy.say(None, esc(r["message"]))
            if r["code"] not in ("NETWORK", "LLM_FAIL", "BUSY", "RATE_LIMIT", "SERVER", "AI_OFF", "DAILY_LIMIT"):
                return None
            if not pilih([("Kirim lagi", True), ("Keluar", False)]):
                renpy.jump("keluar")

    def jalankan_sidang():
        while True:
            s = api("/session")
            if s["ok"] and s["status"] == "done":
                hitung_bar(s["results"])
                return s
            if not (s["ok"] and s["status"] == "active"):
                s = masuk()
            hitung_bar(s["results"])
            q = s["question"]
            daftar = listDosen4 if respect < 40 else listDosen7 if respect <= 70 else listDosen
            siapa, pose = renpy.random.choice(daftar)
            renpy.show(pose, at_list=[right, posisi_dosen])
            renpy.say(siapa, esc(q["text"]))
            # ambil sisa waktu terbaru setelah pertanyaan dibaca
            s = api("/session")
            renpy.hide(pose)
            if not (s["ok"] and s["status"] == "active" and s["question"]["id"] == q["id"]):
                continue
            q = s["question"]
            aksi, answer = renpy.call_screen("jawab", q=q, total=s["total"])
            answer = answer.strip()
            if not answer:
                renpy.say(None, "Waktu habis." if aksi == "timeout" else "Pertanyaan dilewati.")
                api("/next", {"questionId": q["id"]})
                continue
            renpy.show("louisa-santai", at_list=[posisi_mc, idle_mc])
            renpy.say(louisa, esc(answer))
            renpy.hide("louisa-santai")
            r = kirim_jawaban(q["id"], answer)
            if r is None:
                continue
            if r["verdict"] == "salah":
                renpy.with_statement(redflash)
                renpy.play("sfx/desk-slam.mp3")
                renpy.with_statement(hpunch)
            tampil_reaksi(r)
            renpy.say(None, "Penilaian: %s (skor %d)." % (r["verdict"], r["score"]))
            if not r["done"]:
                if not pilih([("Coba jawab lagi (sisa %d)" % r["attemptsLeft"], True), ("Lanjut", False)]):
                    api("/next", {"questionId": q["id"]})

## Proses singkat selain penilaian (masuk, memeriksa sesi): titik bergerak supaya tidak terasa macet.
screen memuat():
    zorder 200
    default titik = 1
    timer 0.4 repeat True action SetScreenVariable("titik", titik % 3 + 1)
    frame:
        align (0.5, 0.5)
        padding (60, 30)
        text "Sebentar" + "." * titik + " " * (3 - titik) size (40 if renpy.variant("mobile") else 34)

## Saat jawaban dinilai: kalimat bergiliran dan titik yang bergerak, menggantikan "Tunggu sebentar".
## Kalimat mengikuti penguji yang sedang tampil.
default penguji_menilai = "bob-berpikir"
define MENILAI = {
    "bob-berpikir": ["Para penguji sedang menimbang jawabanmu", "Pak Bob membolak-balik dokumenmu", "Pak Bob mengangguk pelan", "Para penguji saling berbisik"],
    "jefri-berpikir": ["Para penguji sedang menimbang jawabanmu", "Pak Jeffri mengernyitkan dahi", "Pak Jeffri mencocokkan dengan dokumenmu", "Para penguji saling berbisik"],
}

screen menilai():
    zorder 200
    $ kalimat = MENILAI.get(penguji_menilai, MENILAI["bob-berpikir"])
    default i = 0
    default titik = 1
    timer 0.5 repeat True action SetScreenVariable("titik", titik % 3 + 1)
    timer 2.5 repeat True action SetScreenVariable("i", (i + 1) % len(kalimat))
    frame:
        xalign 0.5
        yalign 0.97
        xsize 1200
        padding (40, 24)
        text kalimat[i] + "." * titik size 34 xalign 0.5

## Tombol utama dan tombol biasa untuk layar sidang. Di HP/tablet lebih besar supaya mudah disentuh.
## Patokannya "mobile" (semua Android/iOS), bukan "small": Ren'Py menganggap layar >= 6 inci sebagai tablet,
## padahal kebanyakan HP sekarang di atas 6 inci, dan keyboard layar menutupi bagian bawah di keduanya.
style tombol_utama is button:
    background Solid(gui.accent_color)
    hover_background Solid(gui.hover_color)
    insensitive_background Solid("#ffffff26")
    padding (36, 14)
style tombol_utama_text is button_text:
    color "#ffffff"
    insensitive_color "#ffffff66"
    bold True
    size 30
style tombol_biasa is button:
    padding (20, 14)
style tombol_biasa_text is button_text:
    size 30

style tombol_utama:
    variant "mobile"
    padding (48, 22)
style tombol_utama_text:
    variant "mobile"
    size 38
style tombol_biasa:
    variant "mobile"
    padding (28, 22)
style tombol_biasa_text:
    variant "mobile"
    size 38

## Waktu menjawab per soal dari server (LIMITS.answerSeconds); hanya untuk panjang bar waktu.
define WAKTU_SOAL = 120

## Louisa berdiri di posisi yang sama dengan adegan lain (posisi_mc); turun menggeser ke bawah.
transform louisa_di(turun=0):
    xalign 0.0 ypos 0 yanchor 0 zoom 0.8 yoffset 100 + turun
    block:
        linear 1.2 yoffset 94 + turun
        linear 1.2 yoffset 100 + turun
        repeat

## Potret wajah Louisa untuk HP, karena keyboard menutupi bagian bawah layar
transform potret_louisa:
    crop (280, 170, 520, 520) zoom 0.42

screen tunggu_upload():
    modal True
    default titik = 1
    timer 0.5 repeat True action SetScreenVariable("titik", titik % 3 + 1)
    timer 5.0 action Return("cek")
    add "louisa-santai" at louisa_di
    frame:
        xalign 0.92
        yalign 0.45
        xsize (1120 if renpy.variant("mobile") else 1060)
        padding (50, 40)
        vbox:
            spacing 24
            text "Unggah dokumenmu dulu" size 46 bold True color "#ffffff"
            text "Halaman unggah sudah terbuka di browser. Pilih Skripsi atau Proposal, unggah PDF-nya, lalu kembali ke sini." size 30
            text "Sidang dimulai otomatis setelah dokumen selesai dibaca" + "." * titik size 28 color gui.hover_color
            # di HP tombol turun ke baris berikutnya bila tidak muat
            hbox:
                box_wrap True
                spacing 24
                box_wrap_spacing 16
                textbutton "Periksa sekarang" style "tombol_utama" action Return("cek")
                textbutton "Buka halaman lagi" style "tombol_biasa" action Return("buka")
                textbutton "Keluar" style "tombol_biasa" action Return("keluar")

## Kotak jawab di atas layar supaya tidak tertutup keyboard HP.
## Desktop: Louisa berdiri di bawah kotak. HP: potret wajah Louisa di dalam kotak.
## Louisa bingung saat kotak kosong, lalu mendapat ide begitu jawaban diketik.
## Mobile: kolom tidak aktif sampai diketuk. Ren'Py membuka ulang keyboard selama ada kolom aktif
## (core.update_text_rect), jadi keyboard hanya bisa ditutup dengan menonaktifkan kolomnya:
## ketuk di luar kolom atau tekan Enter. Desktop: kolom langsung aktif seperti biasa.
init python:
    # Pemain menutup keyboard (tombol Kembali / sembunyikan keyboard): Ren'Py 8.4.1 membukanya lagi selama
    # kolom aktif. Di sini kolomnya dinonaktifkan sebagai gantinya. Hanya bila keyboard sudah pernah
    # terlihat terbuka, supaya jeda saat keyboard baru muncul tidak dianggap ditutup.
    # shortcut: menambal Interface.update_text_rect milik Ren'Py 8.4.1; periksa lagi saat SDK diperbarui.
    if renpy.android or renpy.ios:
        import pygame_sdl2 as _pg
        import renpy.display.core as _inti
        _update_text_rect_asli = _inti.Interface.update_text_rect

        def _update_text_rect(self):
            if self.text_rect is None or not _pg.key.has_screen_keyboard_support():
                self._keyboard_terlihat = False
            elif _pg.key.is_screen_keyboard_shown():
                self._keyboard_terlihat = True
            elif getattr(self, "_keyboard_terlihat", False):
                self._keyboard_terlihat = False
                nilai, aktif = renpy.get_editable_input_value()
                if nilai is not None and aktif:
                    renpy.set_editable_input_value(nilai, False)
                    renpy.restart_interaction()
                    return
            return _update_text_rect_asli(self)

        _inti.Interface.update_text_rect = _update_text_rect

    def buka_keyboard(nilai):
        """Ketuk kolom: aktifkan, atau buka lagi keyboardnya bila kolom sudah aktif. Tombol sembunyikan di
        keyboard (mis. Gboard) menutup keyboard tanpa memberi tahu SDL, jadi Enable saja tidak cukup."""
        aktif, nyala = renpy.get_editable_input_value()
        if aktif == nilai and nyala:
            import pygame_sdl2
            pygame_sdl2.key.start_text_input()
        else:
            renpy.run(nilai.Enable())

    def petunjuk_keyboard(nilai, untuk):
        aktif, nyala = renpy.get_editable_input_value()
        if aktif == nilai and nyala:
            return "Ketuk di luar kolom untuk menutup keyboard."
        return "Ketuk kolom untuk %s." % untuk

screen tutup_keyboard(nilai):
    # tombol Kembali saat keyboard sudah tertutup: jangan rollback di tengah layar token atau jawaban
    key "K_AC_BACK" action nilai.Disable()
    button:
        xfill True
        yfill True
        action nilai.Disable()

screen jawab(q, total):
    modal True
    default isi = ""
    default nilai = ScreenVariableInputValue("isi", default=not renpy.variant("mobile"))
    default sisa = q["secondsLeft"]
    timer 1.0 repeat True action If(sisa > 1, SetScreenVariable("sisa", sisa - 1), Return(("timeout", isi)))
    $ hp = renpy.variant("mobile")
    $ pose = "louisa-dapat-ide" if isi.strip() else "louisa-bingung"
    $ genting = sisa <= 20
    $ warna_waktu = "#ff6b6b" if genting else gui.accent_color
    if hp:
        use tutup_keyboard(nilai)
    else:
        add pose at louisa_di(115)
    frame:
        # HP: lebih lebar, tetapi berhenti sebelum tombol Keluar di pojok kanan atas
        xpos (30 if hp else 180)
        ypos 16
        xsize (1750 if hp else 1560)
        padding (30, 20)
        hbox:
            spacing 26
            if hp:
                add pose at potret_louisa yalign 0.0
            vbox:
                spacing 12
                hbox:
                    spacing 40
                    text "Pertanyaan %d dari %d" % (q["number"], total) size (32 if hp else 28) bold True
                    text "Sisa percobaan %d" % q["attemptsLeft"] size (32 if hp else 28) color "#cccccc"
                    text "%d detik" % sisa size (32 if hp else 28) bold True color warna_waktu
                bar:
                    value StaticValue(sisa, max(WAKTU_SOAL, q["secondsLeft"]))
                    ysize 10
                    left_bar Solid(warna_waktu)
                    right_bar Solid("#ffffff26")
                text esc(q["text"]) size (36 if hp else 30)
                button:
                    style "frame"
                    xfill True
                    yminimum (110 if hp else 130)
                    action Function(buka_keyboard, nilai)
                    input value nilai length 400 size (36 if hp else 32) action nilai.Disable()
                if hp:
                    text petunjuk_keyboard(nilai, "menjawab") size 26 color "#aaaaaa"
                hbox:
                    spacing 30
                    textbutton "Kirim" style "tombol_utama" sensitive bool(isi.strip()) action Return(("kirim", isi))
                    textbutton "Lewati" style "tombol_biasa" action Return(("lewati", ""))
                    text "%d/400" % len(isi) size (30 if hp else 26) color "#aaaaaa" yalign 0.5

## Token admin: 32 karakter base64url (A-Z a-z 0-9 - _), huruf besar dan kecil dibedakan.
define KARAKTER_TOKEN = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

init python:
    import re

    def ambil_clipboard():
        """Isi clipboard perangkat (SDL, juga di Android), hanya karakter token."""
        try:
            import pygame_sdl2.scrap as scrap
            t = scrap.get(scrap.SCRAP_TEXT) or b""
            if isinstance(t, bytes):
                t = t.decode("utf-8", "ignore")
        except Exception:
            t = ""
        return re.sub(r"[^A-Za-z0-9_-]", "", t)[:64]

    def minta_token():
        # Ren'Py hanya menempel lewat Ctrl+V, yang tidak ada di keyboard HP: tombol Tempel menggantikannya
        isi, pesan = "", ""
        while True:
            aksi, isi = renpy.call_screen("masuk_token", awal=isi, pesan=pesan)
            if aksi != "tempel":
                return isi.strip()
            tempel = ambil_clipboard()
            isi, pesan = (tempel, "") if tempel else (isi, "Clipboard kosong. Salin token dulu, lalu tekan Tempel token.")

screen masuk_token(awal="", pesan=""):
    modal True
    default isi = awal
    default nilai = ScreenVariableInputValue("isi", default=not renpy.variant("mobile"))
    $ hp = renpy.variant("mobile")
    if hp:
        use tutup_keyboard(nilai)
    frame:
        xalign 0.5
        yalign (0.08 if hp else 0.3)
        xsize (1500 if hp else 1100)
        padding (40, 30)
        vbox:
            spacing 18
            text "Masukkan token kamu" size (44 if hp else 36) bold True
            text "Token ada di pesan dari panitia. Huruf besar dan kecil dibedakan." size (30 if hp else 24) color "#cccccc"
            button:
                style "frame"
                xfill True
                action Function(buka_keyboard, nilai)
                # Enter atau tombol kirim di keyboard: langsung masuk bila token sudah diisi
                input value nilai length 64 allow KARAKTER_TOKEN size (40 if hp else 32) action (Return(("masuk", isi)) if isi.strip() else nilai.Disable())
            if hp:
                text petunjuk_keyboard(nilai, "mengetik token") size 26 color "#aaaaaa"
            if pesan:
                text pesan size (28 if hp else 24) color "#ffd60a"
            hbox:
                spacing 30
                textbutton "Masuk" style "tombol_utama" sensitive bool(isi.strip()) action Return(("masuk", isi))
                textbutton "Tempel token" style "tombol_biasa" action Return(("tempel", isi))
                text "%d karakter" % len(isi) size (30 if hp else 24) color "#aaaaaa" yalign 0.5

screen tombol_keluar():
    zorder 100
    frame:
        align (0.995, 0.005)
        padding (10, 4)
        textbutton "Keluar":
            text_size 22
            action Confirm("Keluar dari akun?", Jump("keluar"))

label keluar:
    hide screen respect_bar
    hide screen confidence_bar
    hide screen tombol_keluar
    $ api("/logout", {})
    $ renpy.session.pop("credential", None)
    if renpy.emscripten:
        $ ke_halaman_web()
    "Anda sudah keluar."
    return
