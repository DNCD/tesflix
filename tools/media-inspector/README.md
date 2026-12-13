# Media inspector

A small Chrome extension for the PC you develop on. On any site it shows what the page tells the system's media controls and what it plays through, so a site whose card works in the vehicle can be set beside TesFlix.

It shows, for the page and each frame in it:

- the title, artist and album given to the media controls, and how many times they were set
- each picture: the size and type the page said, its real size, how it is served, and whether another page may read it
- the position, and which buttons the page answers (play, pause, next…)
- every audio and video element (playing or paused, silent, looping, on the page or made in script, where its sound comes from) and whether Web Audio is running
- a log of what happened, with times

## Use

1. Open `chrome://extensions`, switch on **Developer mode**, press **Load unpacked** and choose this folder.
2. Open a site and play something. A **Media** button sits in the bottom left corner of every page ("nothing yet" until the page does something with media).
3. Press it for the panel. Its top is a card like the system's: the picture, the words, and a button for each thing the page answers. Pressing a button calls the page's own handler, as the system's controls or a steering wheel would. Under it are every picture offered, and the full report. **Copy report** puts everything on the clipboard as text.
4. The bar under the title shows where the page says it is (the position it gave the media controls, moved on by the clock as the system does; a click on it asks the page to move there). **Mini** leaves only the player: the picture, the words, the bar and the buttons, as a system's card would show them.
5. Drag the panel by its bar to move it.

After changing the files, press the reload arrow on its card in `chrome://extensions` and reload the page.

Chrome's own Media panel (DevTools → More tools → Media) shows the other side: each player's decoder, frames and errors.

Switch the extension off in `chrome://extensions` when you are done: it runs on every site while it is on. It reads nothing but the page it is on and sends nothing anywhere.
