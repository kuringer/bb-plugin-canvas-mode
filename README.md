# Canvas Mode

A [bb](https://getbb.app) plugin that turns a thread into a canvas. The agent lays out pages, texts, tables, charts, images, sounds and videos on an infinite surface, and what you write below the canvas goes to the same thread.

![A thread in Canvas Mode](./screenshots/canvas.png)

## Install

```sh
bb plugin install git:https://github.com/kuringer/bb-plugin-canvas-mode
```

## Use

1. Open a thread and click **Canvas** in front of its title. The number there says how many cards the canvas has. **Chat** takes you back.
2. Say below what the agent should make. Cards appear on the canvas as they are ready.
   Or stay in the chat and ask there, for example "show me on a canvas how this works".
   In the chat, each reply shows the cards it made or changed. Click one and the canvas opens right at it.
3. Click a card and write: the message is about that card. Or press `C` and comment on one part of it.

| What | How |
| --- | --- |
| Comment on a part | `C`, then click an element or select words. `Enter` saves a draft, `Shift+Enter` starts a new line |
| Send comments | **Send now** (`Cmd/Ctrl+Enter`) sends all drafts without selected cards. Or send them with your next message |
| Read an answer | Click the pin. A green check means the card changed, three dots mean an answer without a change. **Reply** continues at the same pin. **Clear** removes it |
| Add a note | double-click the empty canvas in Select, or click Add a note |
| Add your own picture, sound or video | drop the files on the canvas, paste them with `Cmd/Ctrl+V`, or right-click the empty canvas and choose **Add a file…**. The agent hears about them with your next message |
| Copy a card | `Cmd/Ctrl+C` on a selected card, or right-click and choose **Copy**: the text, the HTML of a page, a table for a sheet or a document, a chart or a picture as a picture |
| Download a card | right-click and choose **Download**: `.html`, `.md`, `.txt`, `.csv`, `.png`, or the original picture, sound or video. Works for more selected cards at once. The full view has both buttons, also for an older version. In a table, a text a sheet would run as a formula (`=1+2`) gets an apostrophe; numbers such as `-5 %` or `+421 905 123 456` stay as they are |
| Move, resize | drag a card, drag the corner of a selected card |
| Delete | drag to the trash in the corner, or `Backspace` |
| Select cards | Select (`V` or `S`) is on when the canvas opens. Drag from empty space to draw a new frame. Hold `Shift` to add a frame or toggle a card. Click empty space to clear the selection |
| Switch tools | Select, Hand and Comment are exclusive. `Esc` closes the editor or clears the selection first, then returns to Select. `C` in Comment returns to Select |
| Make a folder | select cards, then drag them to the other corner, or `Cmd/Ctrl+G` |
| Put a card into a folder | drop it on the folder; stay over the folder and it opens |
| Open a folder, go back | double-click it, `Esc` |
| Join two cards with an arrow | drag a dot on the side of a card to another card; `Enter` then writes a few words on it |
| Change the words on an arrow, remove it | double-click it, `Backspace` |
| Take a folder apart, rename it | `Shift+Cmd/Ctrl+G`, `F2` |
| One card on the whole canvas | double-click it or `Enter` (for a note, right-click and choose **Full view**); arrows go to the next card, `Esc` back |
| Zoom a picture | open it in the full view, then pinch or `Cmd/Ctrl` + wheel; drag to move it. **Show whole picture** goes back |
| Look at older versions of a card | click its number (`v4`), for a note right-click and choose **Versions**; `Up` and `Down` go through them, **Side by side** compares one with the current card |
| Put an older version back | **Put version 2 back** in the list; the current one stays in the list |
| Select all, move with the keyboard | `Cmd/Ctrl+A`, arrow keys |
| Undo | `Cmd/Ctrl+Z`: moves, sizes, folders, names, arrows, new notes, added files, deletes, versions put back |
| Give up a drag | `Esc` |
| Menu of a card or of the canvas | right click |
| Use a page | open it in the full view; a page bigger than the view scrolls in all directions |
| Play or pause a sound | click its round button, or press `Space` or `Enter` on it |
| Jump in a sound | click or drag on the waveform, or focus it and use the arrow keys |
| Comment on a sound | press `C` to pause, then click a time on the waveform or click beside it for the paused time |
| See the canvases of all threads | **Canvases** in the sidebar, or the arrow in front of the title of a canvas |
| Go on with the canvas of another thread | **Use the canvas of another thread…** on an empty canvas, or right-click the empty canvas. See [Share a canvas](#share-a-canvas) |
| Find a text | `Cmd+F` (`Ctrl+F` on Windows and Linux) or the **Find** button, then write a part of it. `Up` and `Down` go through the places and the canvas moves along, `Enter` stays, `Esc` takes you back |
| Pan | Hand (`H`): drag anywhere, even on a card. In any tool, slide two fingers, turn the wheel, or drag with the middle button or `Space` held down |
| Pan sideways with a mouse | `Shift` + wheel |
| Zoom at the pointer | pinch or `Cmd/Ctrl` + wheel |
| See all cards | the **Show whole canvas** button |
| Scroll a text or table | select just that card and scroll over its content |

If the card cannot scroll in that direction, the canvas moves instead. Once a gesture starts, it stays with the card or the canvas until you pause. A note you are editing and the message list keep their own scroll.

Kinds of cards: page (HTML), text, table, chart, image (png, jpg, webp or gif, up to 15 MB), audio (wav, mp3, m4a, ogg or opus, up to 50 MB), video (mp4 or webm, up to 500 MB), note. Sounds and videos play on the card and in full view. Starting one pauses the other.

To compare sounds, ask the agent to put each file on a separate card. The agent gives `canvas_mode_create` the absolute path in `audio`. The canvas keeps a copy. To replace it, the agent gives `canvas_mode_update` the new path, the card's id and its revision.

The search reads names, texts, tables, notes, the words in pages, labels of charts, words on arrows, comments and cards in folders. Accents and capitals do not matter, and a word is found also with another Slovak or Czech ending. Each card with the words has the same number in the list and on the canvas, the other cards step back. The view moves only when the place is not in front of you, and zooms only when the letters would be too small to read. After `Enter` a button (or `Esc`) still takes you back to where you were, also out of a folder.

**Canvases** in the sidebar shows every thread that has a card, the last changed first. Threads in the archive stay there, with a label: a click opens the canvas and the thread stays archived. The search takes names of threads and cards, and a click on a found card opens the canvas right at it.

An arrow follows its cards. When a card lies in a folder, the canvas shows a dashed arrow to the folder. An arrow between two cards of one folder is seen only in the folder. The agent sees the arrows, and can draw and remove them.

## Share a canvas

Work often goes on in a new thread. Two or more threads can have 1 canvas: each sees and changes the same cards, and so do their agents.

- **In a new thread**, name the old one in the first message (`@` and its name, or its id). A line over the message box offers **Share its canvas**. The new thread then starts on that canvas.
- **On an empty canvas**, a button offers the canvas of the thread the first message names, or a list of all.
- **On a canvas with cards**, right-click the empty space. Your cards move to the other canvas, below what is there, with their arrows, folders, versions and trash. Sharing itself has no undo.
- A script or an agent that starts a thread puts the line `@canvas:<thread id>` into its first message. In a quote or a block of code it does nothing.

**Shared with …** at the top of the canvas says who else is there. **Stop sharing here** gives this thread an empty canvas; all cards stay with the others. Send or remove your comments first.

An archived thread keeps its canvas and you can share it. When bb deletes a thread, a shared canvas stays as long as another thread has it. Each agent hears what you did on the canvas since its own last message, not what the other agent did: it looks when it needs to. Comments stay with the thread where you wrote them. When two agents change the same card, the second one must read it again first, nothing is overwritten.

## Settings

**When you open a canvas** (bb's settings, Canvas Mode):

- **Where I left off** (default): the same view, the same open folder and the same card in the full view. New cards of the agent out of sight are announced, with a button that takes you to them.
- **The whole canvas**: always all cards.

Each browser remembers its own places, for the last 200 threads. A click on a card in the chat always goes to that card.

**Experimental navigation** (off by default) puts a strip over the message box when the canvas has 4 cards or more:

- One line is one card, in the order you read the canvas: rows from the top, each from the left, with a gap before a new row. The color is the kind of the card, the same as the mark at its name. Taller lines are in view.
- Point at a line to see the card, click it or drag along the strip to go there. The arrows at the ends go by one card. With the keyboard: `Tab` to the strip, arrow keys, `Home`, `End`, `Enter`. Going to a card does not select it.
- A red dot marks a card the agent made or changed since you last saw it. **3 new** takes you through them, also into folders. A dot goes away when you go to the card, select it, or have it readable in front of you for 2 seconds. Your own cards are never new.

## Limits

- Files dropped or pasted on the message box are attachments of the message, not cards. One drop adds up to 50 files. A file dropped on a card or on a folder becomes a new card next to them, it does not replace the card. A picture over 2000 px or 3.5 MB the agent opens from the disk instead of seeing it at once.
- Desktop only. On a phone the thread stays in the regular chat, and **Canvases** opens the chat of the thread.
- **Canvases** shows a thread that bb deleted or no longer knows in gray: its canvas cannot be opened.
- A thread opened from the sidebar starts in the chat view.
- An agent session that started before the plugin was installed or updated learns about the canvas when it starts again, or after your first message from the canvas.
- Pages have no network: images and fonts must be inside the page. A page cannot reach bb, your cookies or other threads. This is not a full defence against a page built to leak data (Chromium cannot block WebRTC completely, Safari may still open a connection for `preconnect`), so do not put somebody else's script and confidential numbers into one page.
- A page runs in the same browser tab as bb. A page with an endless loop freezes the tab, also when you open that canvas again: reload, stay in **Chat** and ask the agent to delete the card.
- The search finds pictures, sounds and videos only by their name and comments. Words that a page in a closed folder writes with a script are found once the folder is open. The key works on the canvas; over the messages and in the rest of bb it belongs to bb.
- A page takes the keyboard only after you click into it in the full view.
- A card keeps up to 50 older versions (image 20, sound 10, video 3), the oldest ones go first. Versions start with the first rewrite: your own typing in a note does not make one each time. Undo covers what you do with cards (moves, folders, deletes, versions put back), not what the agent writes. It forgets when you leave the canvas; the trash stays.
- Sound and video playback depends on the codecs in your browser. For audio, try a PCM wav; for video, an mp4 with H.264.
- A canvas can show 50 open comments and 50 finished pins. Unread answers come first. Your next canvas message clears finished pins you opened and those without an answer.
- A sound over 90 seconds or 12 MB shows a progress line instead of a waveform. You can still seek and comment on it.
- Folders have one level: a folder cannot lie in another folder.
- Everything stays in bb's data folder on your machine. The plugin itself sends nothing anywhere. A text card is drawn like a chat message: a web image in it is loaded from its address.

## Development

```sh
npm install
npm run gate                      # lint, types, unit tests, build, unused code, SDK types
npx playwright install chromium   # once, the browser for e2e
npm run e2e -- --workers=2        # the page against the real server.ts on a fake host
```

Rules for changes are in [AGENTS.md](./AGENTS.md).

## License

MIT
