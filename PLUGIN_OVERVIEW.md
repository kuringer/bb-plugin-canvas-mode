## What you get

Every thread gets a **Chat | Canvas** switch in front of its title, with the number of cards on its canvas. The canvas is an infinite surface with a message box below it. The agent puts its results there as separate cards: HTML pages, texts, tables, charts, images, sounds and videos. Variants stand side by side, so you compare them instead of scrolling a chat.

It stays the same thread. Switch back to **Chat** at any time and the whole conversation is there.

In the chat, small pictures above each reply show the cards it made or changed. Click one and the canvas opens right at that card.

## Point at what you mean

- Compare sounds side by side. Click Play on one card and the previous sound or video pauses. Click or drag on the waveform to jump.
- Click a card and write. Your message is about that card, and the agent changes that same card.
- Press `C` to comment on one part: a heading or a button in a page, a few words in a text, a table cell, a bar in a chart, a spot in an image, a time on a waveform or a moment in a video. Press `Enter` to collect drafts, or `Cmd/Ctrl+Enter` to send all drafts now.
- Click a pin to read the agent's answer or reply. A green check means the card changed. Three dots mean the agent answered without changing it. The next message clears read answers.
- Double-click the canvas to leave a note. The agent reads new notes with your next message.

## Move around

Choose Hand (`H`) to drag the canvas even over a card. Slide two fingers or turn the wheel to pan in any tool. With a mouse, use `Shift` + wheel to move sideways, or drag with the middle button or `Space` held down. Pinch or use `Cmd/Ctrl` + wheel to zoom at the pointer. To scroll inside a text or table, select just that card first.

When you come back to a canvas, it opens where you left it, also in a folder or in the full view of a card. In the settings of the plugin you can choose to always see the whole canvas instead.

## Focus on one card

Double-click a card and it fills the canvas. Double-clicking a note starts editing instead. To see the whole note, right-click it and choose **Full view**. Pages are live in full view. Your message is about that card only, and you watch the agent change it.

## Go back to an older version

When the agent rewrites a card, the old one stays. Click the number on the card (`v4`) and go through its versions with the arrow keys, or see an old one side by side with the current one. Nothing changes until you put a version back, and the one it replaces stays in the list. Send a message while you look at an old version and the agent knows which one you mean.

## Keep it tidy

- Drag a card to the corner to throw it away. The trash keeps it until you empty it.
- The canvas opens in Select (`V` or `S`). Drag from empty space to select cards in a frame. Hold `Shift` to add to the selection or click a card to toggle it. With a finger, drag empty space to pan instead.
- Drag marked cards to the other corner to make a folder. Drop more cards on it, open it as its own canvas, take it apart again.
- Drag from the side of a card to another card to join them with an arrow, and write a few words on it. The agent reads your arrows and can draw its own.
- Moves, folders, arrows, deletes and versions put back can be undone with `Cmd/Ctrl+Z`.

The agent knows your folders and puts new cards into the one you have open. The agent sees your layout and leaves the cards you placed where they are, unless you ask it to move them. You can drag a card while the agent rewrites it: both changes stay.

## How it works

A thread gets the canvas tools with your first message or note from its canvas. Other threads are not affected. Cards are stored in bb's data folder on your machine, and the plugin calls no external service.

Pages run in a sandbox without network access, so their images and fonts must be embedded.

## Limits

- Desktop only. On a phone the thread stays in the regular chat.
- A card keeps up to 50 older versions (image 20, sound 10, video 3). Undo covers what you do with cards, not what the agent writes.
- The sandbox is not a full defence against a page built to leak data. Do not combine an untrusted script with confidential numbers in one page.
