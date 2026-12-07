## Pembaruan game. Info versi diambil dari GET /api/version saat game dibuka (cek_versi di sidang.rpy).
## - Windows dan Linux: pembaru bawaan Ren'Py (format rpu), memakai updates.json di UPDATE_URL.
## - Android dan macOS: tombol ke halaman unduh dari server, beserta SHA-256 berkasnya.
## - Web: muat ulang halaman, karena game web selalu ikut versi yang di-deploy.
## Hanya ditawarkan dari menu utama, tidak pernah di tengah sidang.

define UPDATE_URL = "https://sidang-panic-update.furqonaugust.id/desktop/updates.json"

## Uji tampilan pembaru tanpa server: "available", "not_available", atau "error". Rilis: None.
define SIMULASI_PEMBARUAN = None

init python:

    def info_versi():
        return renpy.session.get("versi") or {}

    def pakai_pembaru_bawaan():
        # can_update() hanya benar di hasil build desktop yang memakai build.include_update
        return bool((renpy.windows or renpy.linux) and (SIMULASI_PEMBARUAN or updater.can_update()))

    def aksi_perbarui():
        """Aksi tombol perbarui sesuai platform; None bila belum ada tautan (tombol tidak aktif)."""
        if renpy.emscripten:
            return Function(renpy.emscripten.run_script, "location.reload()")
        if pakai_pembaru_bawaan():
            # Konfirmasi sudah di jendela versi baru ("Nanti saja"); pembaru Ren'Py 8.4.1 tidak bisa dibatalkan
            # di layar konfirmasinya sendiri (allow_cancel dipaksa False), jadi langkah itu dilewati.
            # Simulasi tidak membuka ulang game.
            return updater.Update(UPDATE_URL, simulate=SIMULASI_PEMBARUAN, confirm=False, restart=SIMULASI_PEMBARUAN is None)
        url = info_versi().get("url")
        return OpenURL(url) if url else None

    def label_perbarui():
        if renpy.emscripten:
            return "Muat ulang halaman"
        if pakai_pembaru_bawaan():
            return "Perbarui sekarang"
        return "Buka halaman unduh"

    def wajib_perbarui():
        """Server menolak versi ini (HTTP 426) di tengah permainan: kembali ke menu utama yang hanya menawarkan pembaruan."""
        v = dict(cek_versi() or info_versi())
        v["status"] = "update_required"
        renpy.session["versi"] = v
        renpy.say(None, "Versi game ini sudah tidak didukung. Perbarui game untuk melanjutkan.")
        renpy.full_restart()

    PESAN_PEMBARU = {
        "ERROR": "Pembaruan gagal. Coba lagi nanti, atau unduh versi terbaru dari halaman unduh.",
        "CHECKING": "Memeriksa pembaruan",
        "UPDATE NOT AVAILABLE": "Game ini sudah versi terbaru.",
        "PREPARING": "Menyiapkan unduhan",
        "DOWNLOADING": "Mengunduh pembaruan",
        "UNPACKING": "Memasang pembaruan",
        "FINISHING": "Hampir selesai",
        "DONE": "Pembaruan terpasang. Game akan dibuka lagi.",
        "DONE_NO_RESTART": "Pembaruan terpasang.",
        "CANCELLED": "Pembaruan dibatalkan.",
    }

    def pesan_pembaru(u):
        if u.state == u.UPDATE_AVAILABLE:
            baru = info_versi().get("latest") or u.pretty_version
            return "Versi %s siap dipasang. Game akan ditutup sebentar lalu dibuka lagi. Pasang sekarang?" % esc(baru)
        return PESAN_PEMBARU.get(u.state, "")

style kotak_versi is frame:
    background Solid("#1a0b2ef2")
    padding (60, 50)
    xalign 0.5
    yalign 0.5
    xsize 1180

style versi_judul is menu_judul:
    size 72

style versi_teks is text:
    size 32
    color "#ffffff"

style versi_kecil is text:
    size 24
    color "#d8c4f1"

style versi_teks:
    variant "mobile"
    size 40
style versi_kecil:
    variant "mobile"
    size 30
style kotak_versi:
    variant "mobile"
    xsize 1500

## Versi baru tersedia: jendela di atas menu utama, bisa ditutup.
screen versi_baru():
    zorder 100
    modal True
    add Solid("#1a0b2e99")
    use kartu_versi(False)

## Isi pemberitahuan. wajib=True dipakai menu utama saat versi terlalu lama (tanpa tombol main).
screen kartu_versi(wajib):
    $ v = info_versi()
    $ sha = v.get("sha256") if not (renpy.emscripten or pakai_pembaru_bawaan()) else None
    frame:
        style "kotak_versi"
        vbox:
            spacing 22
            text ("Perbarui dulu, ya" if wajib else "Versi baru tersedia") style "versi_judul"
            if wajib:
                text "Versi game ini sudah tidak bisa dipakai untuk sidang. Pasang versi terbaru untuk melanjutkan." style "versi_teks"
            else:
                text "Ada versi baru dengan perbaikan terbaru. Kamu tetap bisa main dengan versi ini." style "versi_teks"
            if pakai_pembaru_bawaan():
                text "Pembaruan langsung diunduh dan dipasang. Game akan ditutup sebentar lalu dibuka lagi." style "versi_kecil"
            text "Versi kamu: %s     Versi baru: %s" % (esc(config.version), esc(v.get("latest") or "-")) style "versi_teks"
            if sha:
                text "Kode pengecekan berkas (SHA-256):" style "versi_kecil"
                text esc(" ".join(sha[i:i + 16] for i in range(0, len(sha), 16))) style "versi_kecil"
            if aksi_perbarui() is None:
                text "Tautan unduh belum tersedia. Coba buka game lagi nanti." style "versi_kecil"
            null height 10
            hbox:
                spacing 24
                box_wrap True
                box_wrap_spacing 16
                textbutton label_perbarui() style "menu_tombol_utama" action aksi_perbarui()
                if not wajib:
                    textbutton "Nanti saja" style "menu_tombol" action Hide("versi_baru")

## Pengganti layar pembaru bawaan Ren'Py, dengan gaya menu.
screen updater(u=None):
    layer config.interface_layer
    add gui.main_menu_background
    add Solid("#1a0b2ed9")
    default titik = 1
    timer 0.5 repeat True action SetScreenVariable("titik", titik % 3 + 1)
    $ jalan = u.state in (u.CHECKING, u.PREPARING, u.DOWNLOADING, u.UNPACKING, u.FINISHING)
    frame:
        style "kotak_versi"
        vbox:
            spacing 22
            text "Pembaruan" style "versi_judul"
            text pesan_pembaru(u) + ("." * titik if jalan else "") style "versi_teks"
            if u.state == u.ERROR and u.message:
                text "Detail: " + esc(__(u.message)) style "versi_kecil"
            if u.progress is not None:
                bar:
                    value (u.progress or 0.0)
                    range 1.0
                    ysize 18
                    left_bar Solid(menu_kuning)
                    right_bar Solid("#ffffff33")
            null height 10
            hbox:
                spacing 24
                if u.can_proceed:
                    textbutton ("Pasang sekarang" if u.state == u.UPDATE_AVAILABLE else "Oke") style "menu_tombol_utama" action u.proceed
                if u.can_cancel:
                    textbutton "Batal" style "menu_tombol" action u.cancel
