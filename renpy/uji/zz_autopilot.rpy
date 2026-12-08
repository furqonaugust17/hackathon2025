## HANYA UNTUK UJI (salinan proyek). Memainkan game otomatis.
init 999 python:
    import os, time, io
    UJI = os.environ["UJI_DIR"]
    SKENARIO = os.environ.get("UJI_SKENARIO", "penuh")

    def catat(*a):
        with io.open(UJI + "/jejak-" + SKENARIO + ".log", "a", encoding="utf-8") as f:
            f.write(u" ".join(u"%s" % x for x in a) + u"\n")

    def catat_say(event, interact=True, what=None, **kw):
        if event == "begin" and what:
            catat("SAY", what)
    config.all_character_callbacks.append(catat_say)

    TOKEN = os.environ.get("UJI_TOKEN", "token-uji")
    PDF = os.environ.get("UJI_PDF", UJI + "/skripsi.pdf")

    def OpenURL(url):
        # meniru halaman unggah di browser: redeem tiket, minta URL, PUT PDF ke R2, selesaikan, buat soal
        def browser():
            import requests
            base, ticket = url.split("/#ticket=")
            s = requests.Session()
            H = {"x-sidang": "1", "x-client-version": config.version}
            r = s.post(base + "/api/ticket/redeem", headers=H, json={"ticket": ticket}).json()
            pdf = open(PDF, "rb").read()
            init = s.post(base + "/api/uploads/init", headers=H, json={"size": len(pdf), "consent": "yes"}).json()
            put = requests.put(init["url"], headers=init["headers"], data=pdf).status_code if init.get("ok") else None
            done = s.post(base + "/api/uploads/complete", headers=H, json={"uploadId": init.get("uploadId")}).json() if put == 200 else {"ok": False, "put": put, "init": init.get("code")}
            gen = s.post(base + "/api/session/generate", headers=H, json={}).json() if done.get("ok") else {"ok": False}
            catat("BROWSER redeem", r["ok"], "init", init.get("ok"), "put", put, "complete", done.get("ok"), done.get("code"), "generate", gen.get("ok"), gen.get("code"))
        return Function(browser)

    antre = {"token": ["salah-token", TOKEN] if SKENARIO != "nyata" else [TOKEN], "jawab": [], "menu": []}
    if SKENARIO == "penuh":
        antre["jawab"] = [u"[config] {b}x{/b} 【a|b】 %s", u"salah", u"sebagian", u"benar", u"", u"gagal-sekali", "TIMEOUT"]
    elif SKENARIO == "putus":
        antre["jawab"] = [u"benar", u"benar", "BERHENTI"]
    elif SKENARIO == "nyata":
        antre["jawab"] = [u"Jawaban uji otomatis tentang isi dokumen.", "BERHENTI"]
    elif SKENARIO == "lanjut":
        antre["jawab"] = ["KELUAR"]

    st = {"t": 0, "shot": set(), "mulai": time.time()}

    def foto(nama):
        if nama not in st["shot"]:
            st["shot"].add(nama)
            renpy.screenshot(UJI + "/shot/" + SKENARIO + "-" + nama + ".png")

    def selesai(kata):
        catat(kata)
        renpy.quit()

    def auto():
        now = time.time()
        if now - st["mulai"] > 150:
            selesai("GAGAL batas waktu uji")
        if now - st["t"] < 0.8:
            return
        st["t"] = now
        if SKENARIO in ("tersedia", "galat", "wajib"):
            return pembaruan_uji()
        if renpy.get_screen("menilai"):
            foto("menilai-%d" % len(st["shot"]))
            return
        if renpy.get_screen("memuat"):
            return
        j = renpy.get_screen("jawab")
        if j:
            q = j.scope["q"]
            foto("jawab-%d-%d" % (q["number"], q["attemptsLeft"]))
            if not antre["jawab"]:
                selesai("GAGAL tidak ada jawaban tersisa")
            a = antre["jawab"][0]
            if a == "BERHENTI":
                selesai("BERHENTI di soal %d" % q["number"])
            if a == "KELUAR":
                antre["jawab"].pop(0)
                catat("LANJUT di soal", q["number"], "sisa", q["secondsLeft"], "bar", store.respect, store.confidence_value)
                renpy.run(Jump("keluar"))
            if a == "TIMEOUT":
                if not st.get("to"):
                    st["to"] = True
                    j.scope["sisa"] = 1
                    catat("MENUNGGU timer habis soal", q["number"])
                    renpy.restart_interaction()
                return
            antre["jawab"].pop(0)
            catat("JAWAB soal", q["number"], "percobaan", q["attemptsLeft"], repr(a), "bar", store.respect, store.confidence_value)
            renpy.end_interaction(("kirim" if a else "lewati", a))
        c = renpy.get_screen("choice")
        if c:
            items = c.scope["items"]
            catat("MENU", [i.caption for i in items])
            if SKENARIO == "mati":
                st["n"] = st.get("n", 0) + 1
                if st["n"] >= 3:
                    selesai("SELESAI server mati ditangani")
            foto("menu-%d" % len(st["shot"]))
            v = renpy.run(items[0].action)
            if v is not None:
                renpy.end_interaction(v)
            return
        i = renpy.get_screen("masuk_token")
        if i:
            if not st.get("tempel"):
                # seperti pemain HP: salin token (ikut spasi dan baris baru), lalu tekan Tempel token
                st["tempel"] = antre["token"].pop(0)
                import pygame_sdl2.scrap as scrap
                scrap.put(scrap.SCRAP_TEXT, (" " + st["tempel"] + "\n").encode("utf-8"))
                catat("INPUT tempel")
                renpy.end_interaction(("tempel", ""))
                return
            t, st["tempel"] = st["tempel"], None
            isi = i.scope["isi"]
            catat("TEMPEL", "cocok" if isi == t else "TIDAK COCOK %r" % isi)
            foto("token")
            renpy.end_interaction(("masuk", isi))
        if renpy.get_screen("tunggu_upload"):
            catat("LAYAR tunggu_upload")
            foto("tunggu")
            renpy.end_interaction("cek")
        # sekali di awal: foto menu utama dan pengaturan, lalu kembali ke menu utama
        if renpy.get_screen("preferences") and not st.get("main"):
            if time.time() - st["menu_foto"] < 2:  # tunggu transisi selesai
                return
            foto("pengaturan")
            renpy.run(ShowMenu("main_menu"))
            return
        if renpy.get_screen("main_menu") and not st.get("menu_foto"):
            st["menu_foto"] = time.time()
            catat("VERSI", renpy.session.get("versi"))
            foto("menu-utama")
            renpy.run(ShowMenu("preferences"))
            return
        if renpy.get_screen("main_menu"):
            if st.get("main"):
                selesai("SELESAI kembali ke menu utama")
            st["main"] = True
            renpy.run(Start())
        if renpy.get_screen("say"):
            if len([s for s in st["shot"] if s.startswith("say")]) < 40:
                foto("say-%02d" % len(st["shot"]))
            renpy.queue_event("dismiss")
        else:
            renpy.queue_event("dismiss")

    # skenario pembaruan: tersedia/galat memakai simulasi pembaru bawaan, wajib berpura-pura Android
    if SKENARIO == "tersedia":
        store.SIMULASI_PEMBARUAN = "available"
    elif SKENARIO == "galat":
        store.SIMULASI_PEMBARUAN = "error"
    elif SKENARIO == "wajib":
        store.platform_klien = lambda: "android"

    def pembaruan_uji():
        u = renpy.get_screen("updater")
        if u:
            u = u.scope["u"]
            foto("pembaru-" + u.state.replace(" ", "_"))
            if u.state == u.UPDATE_AVAILABLE and st.get("terlihat") == u.state:
                catat("PEMBARU pasang")
                u.proceed()
            elif u.state in (u.DONE, u.DONE_NO_RESTART, u.ERROR) and st.get("terlihat") == u.state:
                catat("PEMBARU pesan", u.message)
                selesai("SELESAI pembaru " + u.state)
            st["terlihat"] = u.state
            return
        if renpy.get_screen("versi_baru"):
            if st.get("terlihat") != "versi_baru":
                st["terlihat"] = "versi_baru"
                return
            foto("versi-baru")
            catat("AKSI", label_perbarui())
            renpy.run(aksi_perbarui())
            return
        if renpy.get_screen("main_menu"):
            if not st.get("menu"):
                st["menu"] = now = time.time()
                catat("VERSI", renpy.session.get("versi"))
            if time.time() - st["menu"] < 2:
                return
            foto("menu-versi")
            if SKENARIO == "wajib":
                v = info_versi()
                catat("WAJIB", v.get("status"), label_perbarui(), v.get("url"), v.get("sha256"))
                selesai("SELESAI wajib " + str(v.get("status")))
            renpy.run(Show("versi_baru"))
            return
        renpy.queue_event("dismiss")

    config.periodic_callbacks.append(auto)
    preferences.text_cps = 0
