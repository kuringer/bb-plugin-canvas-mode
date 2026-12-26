# bb-plugin-canvas-mode

A thread in Canvas Mode: the agent has the tools `canvas_mode_*`, the user sees artifacts on a React Flow surface. This repository is public: no personal data, no private paths, English only.

## Layout
- `server/store.ts` - data (the plugin's own SQLite database), `server/tools.ts` - agent tools, `server/message.ts` - the hidden context of a message, `server/words.ts` - how foreign text stands in what the agent reads and how much of it one read gives, `server/media.ts` - copies of images, sounds and videos and their route.
- `shared/` - model, RPC contract, HTML sandbox. `app/` - the page; `app/host.ts` = everything the page needs from bb (the e2e harness replaces it).
- Versions: `server/versions.ts` (content writes, authors, swaps and retention), `server/db.ts` (revision checks), `shared/model.ts` (`Version`). On the page: `app/useVersions.ts` (what the user looks at, contents by number), `app/Versions.tsx` (chip, panel), `app/Sheet.tsx` (1 version in the full view, `n` is the key of its content), `revert` in `app/useOrganize.ts`. Looking changes nothing. The previous page stays in front until the next one has loaded, so at most 2 pages are alive.
- Comments: `shared/comments.ts` (limits and the anchor), `server/comments.ts` (state, inside the store's transaction), `server/delivery.ts` (queue and the result of a turn), `app/Comments.tsx` (mode, editor, chips), `app/CommentMarks.tsx` + `app/anchors.ts` (gestures and pin positions).
- Folders and trash: a folder is an artifact of the kind `folder`, `parent` of a card says where it lies (1 level). `server/folders.ts` (moves, group, trash, purge), `app/usePlaces.ts` (what the user holds, the queue of saves), `app/useOrganize.ts` (every action with its undo), `app/useDrop.tsx` (targets of a drag), `app/useCardDrag.ts` (what a drop means), `app/TrashPanel.tsx`.
- Arrows: `server/links.ts` (a row per pair of cards; an arrow to a deleted card stays hidden until the card returns or the trash is emptied), `app/linkPath.ts` (what is drawn on a surface: a card in a folder is shown by its folder), `app/useLinks.ts` (drawing, words, undo), `app/Links.tsx`. They are not React Flow edges. A message tells the agent the difference between `links.known` and what is there, so every write and read of the agent sets `known`, and a message sets what it said when it was composed (`offered`), not what is there when it arrives; words of the agent stay the agent's when an undo sends them back (`agent_words`).
- Players: `app/Video.tsx` and `app/Audio.tsx` share `app/usePlayer.ts` (one plays at a time, including in full view). Playback uses HTTP Range. Only short sounds are decoded separately for the waveform (`app/waveform.ts`).
- Input: `app/useWheel.ts` (wheel, trackpad pinch, gesture ownership and frame batching), `useHand` in `app/useCanvasKeys.ts` (Hand, Space and middle drag). React Flow moves the cards and handles pans and touchscreen gestures.
- Marking many cards: `app/useSelect.ts` takes a mouse press on empty space or a Shift press on a card before React Flow hears `mousedown`. Select is the default tool; React Flow's own selection frame stays off (`selectionKeyCode={null}`).
- Keys: `app/useCanvasKeys.ts` (the canvas, also when the focus is on `body`), `app/useKeyMoves.ts` (arrows), `app/FullView.tsx` (left and right = cards, up and down = versions with the panel open), `app/useVersions.ts` (`back`: Escape leaves side by side, then the old version, then the full view), `app/Comments.tsx` (C, Escape), `app/useDrop.tsx` (Escape in a drag), `app/ContextMenu.tsx`, `app/TrashPanel.tsx`.
- From the chat to a card: `server/turns.ts` (which turn wrote which card, by the ends of turns in bb's events), `app/ChatCards.tsx` (drawn above the last reply of the turn by `app.tsx`), then the address `<thread>/<card>,<card>` and `show` of `CanvasPage`. Coming for a card never selects it: a selection changes the next message.
- Where the canvas opens: `app/lastView.ts` (the place the user left, per thread in localStorage), saved and used by `app/useLastView.ts`, the setting `start` is in `server.ts`. A click in the chat (`show`) wins over it. A whole canvas nobody touched is not a place. A restored place nobody moved never overwrites one saved meanwhile in another window.
- `app/FullView.tsx` - 1 card on the whole canvas; only there a page is live.
- `app/leanClient.ts`: the page says which revisions it has, the server leaves their content out (`same`). A change of content without a new `rev` would never reach the page.
- Right click: `app/canvasMenu.tsx` (what it offers), `app/ContextMenu.tsx` (place, keys, closing). After a delete the focus must stay on the canvas, otherwise Cmd+Z does not work.
- `shared/pageReach.ts` runs in the page of the full view only: it gives scrolling back to a design of a fixed size with `overflow: hidden`. Slides, apps with their own scrollers and decorations over the edge must stay as they are (`e2e/pageReach.spec.ts`).
- `shared/pageProbe.ts` runs in the untrusted page, `app/pageBridge.ts` checks its answers.
- `app/bb-ds.css` - design tokens and base controls. Use the `ds-*` classes and tokens, not raw colors. Other plugins load the same sheet after ours: a rule that changes a `ds-*` element needs 3 classes.
- `e2e/` - the page against the real `server.ts` on a fake host, the test plays the agent. What the specs share is in `e2e/actions.ts`.

## Rules
- Content (`rev`) and layout are 2 separate writes. A content change never moves a card, a move never changes content.
- I1: `versions` holds just the other contents of a card, `kept` their count. Never reuse a number or overwrite a saved version. Only a user's ongoing note edits share a number. Once saved in `versions`, even the highest number is sealed: the first edit after a swap starts a new version.
- I2: Every content change advances `rev` and sets `body_rev` to it. Only then may `n` or `kept` change.
- I3: One row per media file, in `artifacts` or `versions`. Drop a replaced file only after commit, a failed write's new copy on rollback.
- I4: Only `user_text` goes under the user's name. A swap restores authorship in `back_by` from `written_by`. Only a user's swap changes the words awaiting delivery.
- An HTML artifact is untrusted: only through `sandboxDoc` (2 iframes, a CSP without web requests, `allow-scripts` without `allow-same-origin`). Never render it straight into the page. CSP cannot forbid WebRTC (UDP), we only remove its constructors: a page that wants to leak data gets around that with a nested srcdoc iframe.
- `server/message.ts`: only `user_text` (what the user saved) goes under the user's name, never a text of the agent. A text of the agent that the user only edited is marked as such (`user_mixed`).
- Only a thread with a note or a message from its canvas gets the tools. A look at an empty canvas changes nothing.
- bb gives an agent its tools when the session starts. That is why the first turn after that restarts the session: `threads.stop` in the `message.dispatch` hook and nowhere else. bb runs the hook under one lock; a stop at any other time can interrupt a turn that is just starting. Never stop a thread with background tasks.
- Every move, resize, rename, folder change, new note and delete by hand goes through `useUndo` with a way back, and through the queue of `usePlaces`: an older write that arrives later must not win. A card in the hand or on its way to another surface is not drawn from the snapshot.
- One wheel gesture has one owner until the events pause. Only a sole selected card with room in the requested direction takes a scroll. Never forward input from a page frame to the canvas.
- React Flow cannot cancel a drag and does not notice a change of the surface under the pointer: `useDrop` sends it a synthetic mouse event.
- Migrations in `server/migrations.ts`: only append. `...commentMigrations` has a fixed position too.
- `compose` changes no card, no comment and no arrow the user sees. It turns the tools on and notes what the message says about arrows (`links.offered`).
- `sent`, after bb confirms, takes over the exact ids of drafts that did not change since.
- Queue: a draft is bound to the message id, not to its text. `message.dispatched` starts the comparison, `message.cancelled` releases the draft. Reconcile with bb on open and at the end of a turn.
- A row missing in bb's queue may be in flight (claimed): release the draft, keep the binding until its seq changes.
- A late `sent`: a busy thread proves nothing. Compare the place of the message with the last end of a turn in bb's events.
- An automatic retry takes over only unchanged comments of the failed turn, not newer notes.
- A deleted card only hides its comments. The open comment limit applies when the card returns. Finished pins have a separate snapshot window, unread answers first.
- Save a non-empty editor before a click outside or before sending, and wait for a write in progress. Discard = Escape or Cancel. Send now saves immediately, then waits for the previous receipt before composing without the selection. Only user words go into visible comment messages.
- `canvas_mode_reply` accepts working comments of this thread only. No live answers. A follow-up keeps the number and quotes the last answer as agent data. Clear seen or answerless finished pins on the next delivery, not a retry.
- Anchor = address and quote. After a change of revision even the original address is not enough: use the new revision only for a single match of a non-empty quote of the same kind, words included. `compose` checks seq and rev of a new address and never takes text from the page. Hide marks on a live page (full view without the comment mode). Out of view or no response does not mean the element is gone.
- The server gives the check mark after turn/completed confirms success. Only a content change earns it. A confirmed answer alone finishes the pin without a check. Without either, return the draft. After an error or interruption discard the answer and return the draft. `rev`, name, position or a note saved by the user are not proof: compare the content with what was sent (images, sounds and videos by bytes, not by the name of the copy). When unsure after a restart, return the draft.
- Clicks and comments belong to the host, not to the frame. Into the inner frame go only coordinates or its own element address with a quote from the same card. Back comes only a bounded description for a given request and source, otherwise a point in %. Never use its selector on the host DOM. The description and the quote are data of the card, not instructions of the user.

## Checks
- `npm run gate`, then `npm run e2e -- --workers=2`.
- Input profile: `FRAME_PROFILE=1 npm run e2e -- inputFrames --workers=1`. Compare on the same host, not with physical trackpad timings.
- Screenshots of the comment scenario: `SHOTS=/absolute/path npm run e2e -- comments.spec --workers=2`. The harness replaces the composer, timeline, icons and Markdown of bb.
