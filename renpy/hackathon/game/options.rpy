## This file contains options that can be changed to customize your game.
##
## Lines beginning with two '#' marks are comments, and you shouldn't uncomment
## them. Lines beginning with a single '#' mark are commented-out code, and you
## may want to uncomment them when appropriate.
 






### Bars ######################################################################################

transform alpha_dissolve:
    alpha 0.0
    linear 0.5 alpha 1.0
    on hide:
        linear 0.5 alpha 0
    # This is to fade the bar in and out, and is only required once in your script



default respect = 50
define max_respect = 100
define respectOperation = 10

screen respect_bar():
    frame:
        xalign 0.85
        yalign 0.1
        xminimum 300
        yminimum 40
        has vbox
        spacing 2
        text "Respect Penguji" size 20 color "#efefef" xalign 0.5
        bar:
            value respect
            range max_respect
            ysize 20
            xsize 300

default confidence_value = 80
define max_confidence_bar = 100
define confidenceOperation = 10

screen confidence_bar():
    frame:
        xalign 0.18
        yalign 0.1
        xminimum 300
        yminimum 40
        has vbox
        spacing 2

        # Teks di atas bar
        text "Pede Louisa" size 20 color "#efefef" xalign 0.5

        # Bar itu sendiri
        bar:
            value confidence_value
            range max_confidence_bar
            xsize 300
            ysize 20


        
#end bars ####################################################################################

#transform chara###############################################################################

transform hshake(duration=0.25, *, old_widget=None, new_widget=None):
    delay duration

    # Shake the old scene horizontally
    old_widget
    xoffset 0
    ease (duration/4) xoffset -15
    ease (duration/4) xoffset 15
    ease (duration/4) xoffset -10
    ease (duration/4) xoffset 10
    xoffset 0

    # Show new scene normally
    new_widget


transform idle_mc:
    linear 1.2 yoffset -6
    linear 1.2 yoffset 0
    repeat

transform idle_dosen1:
    linear 0.9 yoffset -10
    linear 0.6 yoffset 0
    repeat

transform idle_dosen2:
    linear 0.7 yoffset -8
    linear 0.4 yoffset 0
    repeat

transform idle_dosen3:
    zoom 1.0
    linear 2.0 zoom 1.03
    linear 2.0 zoom 1.0
    repeat


transform posisi_mc:
    xalign 0.0
    zoom 0.8   # 0.5 = 50% ukuran
    yoffset 100  # Geser ke bawah sebanyak 100 piksel
    
transform posisi_dosen:
    zoom 0.8   # 0.5 = 50% ukuran
    yoffset 500  # Geser ke bawah sebanyak 100 piksel

#end transform##############################################################################




## Basics ######################################################################

## A human-readable name of the game. This is used to set the default window
## title, and shows up in the interface and error reports.
##
## The _() surrounding the string marks it as eligible for translation.

define config.name = _("Sidang Panic!!")


## Determines if the title given above is shown on the main menu screen. Set
## this to False to hide the title.

define gui.show_name = True


## The version of the game.

## Semver MAJOR.MINOR.PATCH; dikirim ke server sebagai X-Client-Version dan dibandingkan dengan latest.json.
define config.version = "1.0.1"

## Semua teks bawaan Ren'Py (konfirmasi, notifikasi) memakai terjemahan di tl/indonesian.
define config.language = "indonesian"


## Text that is placed on the game's about screen. Place the text between the
## triple-quotes, and leave a blank line between paragraphs.

define gui.about = _p("""
""")


## A short name for the game used for executables and directories in the built
## distribution. This must be ASCII-only, and must not contain spaces, colons,
## or semicolons.

define build.name = "SidangPanic"

## Membuat updates.json, updates.ecdsa, dan rpu/ untuk pembaru desktop (lihat pembaruan.rpy).
## Kunci tanda tangan update.pem dibuat launcher di folder proyek: jangan di-commit, cadangkan.
define build.include_update = True

## S-22: build rilis tanpa mode developer dan konsol.
define config.developer = False
define config.console = False


## Sounds and music ############################################################

## These three variables control, among other things, which mixers are shown
## to the player by default. Setting one of these to False will hide the
## appropriate mixer.

define config.has_sound = True
define config.has_music = True
define config.has_voice = True


## To allow the user to play a test sound on the sound or voice channel,
## uncomment a line below and use it to set a sample sound to play.

# define config.sample_sound = "sample-sound.ogg"
# define config.sample_voice = "sample-voice.ogg"


## Uncomment the following line to set an audio file that will be played while
## the player is at the main menu. This file will continue playing into the
## game, until it is stopped or another file is played.

# define config.main_menu_music = "main-menu-theme.ogg"


## Transitions #################################################################
##
## These variables set transitions that are used when certain events occur.
## Each variable should be set to a transition, or None to indicate that no
## transition should be used.

## Entering or exiting the game menu.

define config.enter_transition = vpunch
define config.exit_transition = hpunch


## Between screens of the game menu.

define config.intra_transition = dissolve


## A transition that is used after a game has been loaded.

define config.after_load_transition = None


## Used when entering the main menu after the game has ended.

define config.end_game_transition = None


## A variable to set the transition used when the game starts does not exist.
## Instead, use a with statement after showing the initial scene.


## Window management ###########################################################
##
## This controls when the dialogue window is displayed. If "show", it is always
## displayed. If "hide", it is only displayed when dialogue is present. If
## "auto", the window is hidden before scene statements and shown again once
## dialogue is displayed.
##
## After the game has started, this can be changed with the "window show",
## "window hide", and "window auto" statements.

define config.window = "auto"


## Transitions used to show and hide the dialogue window

define config.window_show_transition = Dissolve(.2)
define config.window_hide_transition = Dissolve(.2)


## Preference defaults #########################################################

## Controls the default text speed. The default, 0, is infinite, while any
## other number is the number of characters per second to type out.


default preferences.text_cps = 60

define sounds = ['sfx/ms.mp3']

init python:
    def type_sound(event, interact=True, **kwargs):
        if not interact:
            return

        if event == "show": #if text's being written by character, spam typing sounds until the text ends
            renpy.sound.play(renpy.random.choice(sounds))
            renpy.sound.queue(renpy.random.choice(sounds))
            renpy.sound.queue(renpy.random.choice(sounds))
            renpy.sound.queue(renpy.random.choice(sounds))
            renpy.sound.queue(renpy.random.choice(sounds))
            renpy.sound.queue(renpy.random.choice(sounds))
            renpy.sound.queue(renpy.random.choice(sounds))
            renpy.sound.queue(renpy.random.choice(sounds))
            renpy.sound.queue(renpy.random.choice(sounds))
            renpy.sound.queue(renpy.random.choice(sounds))
            renpy.sound.queue(renpy.random.choice(sounds))
            renpy.sound.queue(renpy.random.choice(sounds))
            renpy.sound.queue(renpy.random.choice(sounds))
            #dumb way to do it but it works, dunno if it causes memory leaks but it's almost 6AM :v



        elif event == "slow_done" or event == "end":
            renpy.sound.stop()

#example of a character with the typing sound
define a = Character("Character with typing", callback=type_sound)


#just don't add the character callback if you don't want that ound
define NoType = Character("Character without typing")


## The default auto-forward delay. Larger numbers lead to longer waits, with 0
## to 30 being the valid range.

default preferences.afm_time = 15


## Save directory ##############################################################
##
## Controls the platform-specific place Ren'Py will place the save files for
## this game. The save files will be placed in:
##
## Windows: %APPDATA\RenPy\<config.save_directory>
##
## Macintosh: $HOME/Library/RenPy/<config.save_directory>
##
## Linux: $HOME/.renpy/<config.save_directory>
##
## This generally should not be changed, and if it is, should always be a
## literal string, not an expression.

define config.save_directory = "hackathon-1762613128"


## Icon ########################################################################
##
## The icon displayed on the taskbar or dock.

define config.window_icon = "gui/window_icon.png"


## Build configuration #########################################################
##
## This section controls how Ren'Py turns your project into distribution files.

init python:

    ## The following functions take file patterns. File patterns are case-
    ## insensitive, and matched against the path relative to the base directory,
    ## with and without a leading /. If multiple patterns match, the first is
    ## used.
    ##
    ## In a pattern:
    ##
    ## / is the directory separator.
    ##
    ## * matches all characters, except the directory separator.
    ##
    ## ** matches all characters, including the directory separator.
    ##
    ## For example, "*.txt" matches txt files in the base directory,
    ## "game/**.ogg" matches ogg files in the game directory or any of its
    ## subdirectories, and "**.psd" matches psd files anywhere in the project.

    ## Classify files as None to exclude them from the built distributions.

    build.classify('**~', None)
    build.classify('**.bak', None)
    build.classify('**/.**', None)
    build.classify('**/#**', None)
    # rahasia rilis di folder proyek tidak boleh ikut terbungkus
    build.classify('update.pem', None)
    build.classify('**.keystore', None)
    build.classify('**/thumbs.db', None)
    build.classify('game/saves/**', None)
    build.classify('game/cache/**', None)
    build.classify('*.txt', None)

    ## To archive files, classify them as 'archive'.

    # build.classify('game/**.png', 'archive')
    # build.classify('game/**.jpg', 'archive')

    ## Files matching documentation patterns are duplicated in a mac app build,
    ## so they appear in both the app and the zip file.

    build.documentation('*.html')
    build.documentation('*.txt')


## A Google Play license key is required to perform in-app purchases. It can be
## found in the Google Play developer console, under "Monetize" > "Monetization
## Setup" > "Licensing".

# define build.google_play_key = "..."


## The username and project name associated with an itch.io project, separated
## by a slash.

# define build.itch_project = "renpytom/test-project"
