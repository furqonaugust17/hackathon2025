init:
    image dark = Solid("#000000")  # warna hitam penuh

define redflash = Fade(0.2, 0.05, 0.2, color="#ff0000")  # 0.2s fade in, 0.05s hold, 0.2s fade out

define flash = Fade(.1, .1, .1, color="#ffffff")
define louisa = Character("Louisa", color="#c8ffc8",callback=type_sound)
define dosen1 = Character("Mr.Frank", color="#FFC0CB", callback=type_sound)
define dosen2 = Character("Pak Bob", color="#ADD8E6", callback=type_sound)
define dosen3 = Character("Pak Jeffri", color="#90EE90", callback=type_sound)
define dospem = Character("Pak Teddy", color="#FFFFA0", callback=type_sound)
define n = Character("narrator")
define listDosen = [
    (dosen1, 'frank-santai'),
    (dosen2, 'bob-tenang'),
    (dosen3, 'jefri-senang')
]
define listLouisa4 = ['louisa-takut', 'louisa-nangis']
define listLouisa7 = ['louisa-tengil', 'louisa-percaya-diri']
define listDosen4 = [
    (dosen1, 'frank-marah-besar'),
    (dosen1, 'frank-bentak'),
    (dosen1, 'frank-kesal'),
    (dosen2, 'bob-nyeletuk'),
    (dosen2, 'bob-menyindir'),
    (dosen3, 'jefri-kesal'),
    (dosen3, 'jefri-berpikir'),
]
define listDosen7 = [
    (dosen1, 'frank-tegas'),
    (dosen1, 'frank-santai'),
    (dosen1, 'frank-datar'),
    (dosen2, 'bob-cengengesan'),
    (dosen3, 'jefri-yakin'),
    (dosen3, 'jefri-senang'),
]
image jefri_datar = "jefri/jefri-datar.png"
image frank_datar = "frank/frank-datar.png"
image bob_tenang = "bob/bob-tenang.png"





## Logo dibuka saat game dijalankan, lalu memudar ke menu utama. Klik/ketuk untuk melewati.
label splashscreen:
    scene black
    show logo-splash with Dissolve(0.6)
    $ renpy.pause(2.0)
    scene black with Dissolve(0.8)
    return

label start:

    

    with fade
    scene black with fade




    # if confidence_bar > 50:
    #     show dosen at posisi_mc,left,idle_dosen1
    # else:
    #     # show dosen2 at [posisi_dosen],right,idle_dosen2
    #     show dosen2 at posisi_mc,left,idle_dosen1


    
    show louisa-nangis at posisi_mc,idle_mc
    
   

    with dissolve

    
    louisa "Males banget,{w=1.0} Serius,{w=1.0} jalan dari tangga ke ruang sidang, rasanya kayak panjat tebing."
    hide louisa-nangis

    show louisa-tengil at posisi_mc,idle_mc
    
    louisa "Sidang doang padahal…{w=1.0} sidang DOANG?"
    scene kampus 
    hide louisa-tengil
    show louisa-sombong at posisi_mc,idle_mc
    
    play music "sfx/desk-slam.mp3" noloop
    with hpunch
    
    
    louisa "MUATAMUU sidang DOANG{w=1.0} penentu hidup gw ini."
    
    louisa "kenalin—gw Louisa, mahasiswa semester---, {w=1.0} gausa dibahas deh, lagi males."
    hide louisa-sombong
    show louisa-nangis at posisi_mc,idle_mc
    louisa "harusnya sih udah kelar perang sama revisi… tapi kenyataannya revisi yang nyerang gw duluan."
    hide louisa-nangis
    show louisa-netral at posisi_mc,idle_mc
    louisa "Hidup gw aman, damai sampe dosen bilang.."
    hide louisa-netral
    show louisa-sombong at posisi_mc,idle_mc
    louisa "‘ini rivisinyi gimping kik’"
    louisa "Halahhh omong kosong banget kayak mantan.."
    hide louisa-sombong
   

    


    
    show screen tombol_keluar
    $ state = masuk()
    if state["results"] or state["question"]["number"] > 1:
        "Melanjutkan sidang yang belum selesai."
        show screen respect_bar
        show screen confidence_bar
        scene kampus
        jump quiz_loop
    jump opening_sidang




label opening_sidang:
    
    $ renpy.movie_cutscene("animation/FULL.webm")
    show screen respect_bar
    show screen confidence_bar

    scene kampus
    show teddy-santai at right,posisi_dosen
    with dissolve
    dospem "Selamat siang, Louisa. Sudah siap? Tenang saja, kami hanya ingin tahu seberapa paham kamu dengan penelitianmu sendiri."
    hide teddy-santai
    show teddy-senang at right,posisi_dosen
    dospem "Baik, sebelum mulai, saya jelaskan aturan singkat sidang hari ini."
    hide teddy-senang
    show teddy-santai at right,posisi_dosen
    dospem "Pertama, setiap pertanyaan ada waktunya. Kalau lewat, ya dianggap nggak jawab."
    hide teddy-santai
    show teddy-kecewa at right,posisi_dosen
    dospem "Kedua, ketik jawabanmu sendiri, maksimal 400 karakter. Salah dikit, rasa hormat penguji turun—persis seperti sidang sungguhan."
    hide teddy-kecewa
    show teddy-senang at right,posisi_dosen
    dospem "Ketiga, penguji lain bisa muncul dan bertanya tiba-tiba. Jadi tetap waspada."
    hide teddy-senang
    
    show teddy-santai at right,posisi_dosen
    dospem "Keempat, nggak ada jalan pintas. Ini sidang, bukan sekadar cerita."
    dospem "Kalau semua jelas, dengan ini sidang saya nyatakan dibuka."
    hide teddy-santai

    play music "sfx/bgm.mp3"
    with flash
    with hpunch
    jump quiz_loop



label quiz_loop:
    $ hasil = jalankan_sidang()
    jump quiz_complete

label quiz_complete:
    dospem "Sidang telah selesai."
    python:
        renpy.say(None, "Nilai rata-rata: %d." % hasil["average"])
        if hasil["passed"]:
            renpy.show("teddy-senang", at_list=[right, posisi_dosen, idle_mc])
            renpy.say(dospem, "Selamat kamu lulus Louisa!!")
        else:
            renpy.show("teddy-kecewa", at_list=[right, posisi_dosen, idle_mc])
            renpy.with_statement(redflash)
            renpy.play("sfx/desk-slam.mp3")
            renpy.with_statement(hpunch)
            renpy.say(dospem, "Revisi besar besaran!!")
    jump game_over

label game_over:
    hide screen tombol_keluar
    n "Terima kasih telah bermain."
    return
