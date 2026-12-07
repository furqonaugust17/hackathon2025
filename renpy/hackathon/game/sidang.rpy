## Komunikasi dengan server dan alur sidang.
## Server memegang token, kuota, timer, skor, dan kunci jawaban; game hanya menampilkan.

# Ganti dengan domain HTTPS sebelum build APK/desktop (versi web memakai domain halamannya sendiri).
define server_url = "https://GANTI-DENGAN-DOMAIN-ANDA"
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
        headers = {"x-sidang": "1"}
        if renpy.session.get("credential"):
            headers["Authorization"] = "Bearer " + renpy.session["credential"]
        renpy.show_screen(layar)
        try:
            return renpy.fetch(backend_url() + "/api" + path, json=body, headers=headers, timeout=timeout, result="json")
        except Exception as e:
            # exception kontrol Ren'Py (mis. tombol Keluar saat menunggu) harus diteruskan
            if type(e).__name__ not in ("FetchError", "JSONDecodeError", "ValueError"):
                raise
            return {"ok": False, "code": "NETWORK", "message": "Tidak bisa menghubungi server."}
        finally:
            renpy.hide_screen(layar)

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
                token = renpy.input("Masukkan token Anda:", mask="*", length=64).strip()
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
                renpy.say(None, "Belum ada sidang yang siap. Upload dokumen di halaman utama.")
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

screen memuat():
    zorder 200
    frame:
        align (0.5, 0.5)
        padding (60, 40)
        text "Tunggu sebentar..."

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

screen tunggu_upload():
    modal True
    frame:
        align (0.5, 0.4)
        padding (60, 40)
        vbox:
            spacing 25
            text "Upload dokumen di browser, lalu kembali ke sini."
            textbutton "Periksa sekarang" action Return("cek")
            textbutton "Buka halaman upload lagi" action Return("buka")
            textbutton "Keluar" action Return("keluar")
    timer 5.0 action Return("cek")

## Di bagian atas layar supaya tidak tertutup keyboard HP.
screen jawab(q, total):
    modal True
    default isi = ""
    default sisa = q["secondsLeft"]
    timer 1.0 repeat True action If(sisa > 1, SetScreenVariable("sisa", sisa - 1), Return(("timeout", isi)))
    # Louisa berpikir selama mengetik; begitu ada jawaban, ia mendapat ide
    add ("louisa-dapat-ide" if isi.strip() else "louisa-bingung") at louisa_mikir
    frame:
        xalign 0.5
        ypos 20
        xsize 1560
        padding (30, 20)
        vbox:
            spacing 12
            text "Pertanyaan %d/%d  |  sisa %d detik  |  percobaan %d  |  %d/400" % (q["number"], total, sisa, q["attemptsLeft"], len(isi)) size 28
            text esc(q["text"]) size 30
            frame:
                xfill True
                yminimum 130
                input value ScreenVariableInputValue("isi") length 400 size 32
            hbox:
                spacing 60
                textbutton "Kirim" action If(isi.strip(), Return(("kirim", isi)), NullAction())
                textbutton "Lewati" action Return(("lewati", ""))

## ukuran dan posisi sama dengan Louisa di adegan lain (posisi_mc), hanya diturunkan supaya kepalanya di bawah kotak jawaban
transform louisa_mikir:
    # posisi_mc menempatkan dari tepi atas (yoffset 100); di sini 115 px lebih rendah
    xalign 0.0 ypos 0 yanchor 0 zoom 0.8 yoffset 215
    block:
        linear 1.2 yoffset 209
        linear 1.2 yoffset 215
        repeat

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
