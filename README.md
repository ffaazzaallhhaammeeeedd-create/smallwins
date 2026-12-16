# SmallWins — The Little Things Jar

A free digital "happy jar" for the little things that make life worthwhile. Each entry becomes a small collectible that drops into a glass jar. There are no accounts, streaks, goals or scores.

## Run it

Open `index.html` in any modern browser by double-clicking it. You don't need a server, a build step or an internet connection.
(If you're online it loads the Fredoka and Nunito fonts from Google Fonts. Offline, it uses the system's rounded fonts instead.)

Optional, to test on a phone over your local network: `npx serve .` or `python -m http.server`, then open the address it prints.

## File structure

```
smallwins/
├── index.html        Markup for all views and dialogs, plus the inline SVG sprite
│                     (the 4 collectibles, glass spheres, UI icons and the jar illustration)
├── css/styles.css    Design tokens, layout, jar and card styling, sheets,
│                     animations, responsive rules, reduced-motion rules
├── js/
│   ├── store.js      Data model (jars + entries), localStorage, migration, validation,
│   │                 backup export/restore, cross-tab sync
│   ├── jar.js        Gravity-packs spheres into the jar; drop and fill animations
│   └── app.js        Navigation, rendering, add/edit/delete, search and filter, jars,
│                     rediscover, backups and reminder, toasts, dialogs
└── samples/
    └── full-jar-demo.json   A 69-entry demo backup that fills a jar
```

### Saved data

Everything is kept in `localStorage` under `smallwins:data:v2`:
`{ activeJarId, lastBackupAt, jars: [{ id, name, createdAt }], entries: [{ id, jarId, text, category, date, createdAt, updatedAt }] }`.
Data from the first version (`smallwins:entries:v1`, a flat list of entries) is moved into a first jar automatically, and the old key is left untouched as a safety copy.

The scripts are classic `<script>` files, not ES modules, so they also run from `file://`. They share one global namespace, `window.SW`.

## Features

- **My Jar**: a glass jar drawn in SVG, with a lid, highlights, a twine tag and a ground shadow. It's the centrepiece of the page and looks complete when empty and when full. Under it are the count, the two main actions and your 3 latest entries.
- **Several jars**: **My jars** (top left on My Jar) opens a list where you can switch jars, start a new one (with name ideas such as next year, "Work wins" or "Travel"), rename one, empty one or delete one. Emptying offers **Back up & empty**, and both emptying and deleting can be undone from the message that appears. The last remaining jar can be emptied but not deleted.
- **Backup reminder**: **Download backup** and **Restore** sit at the top of My Jar. While any entry isn't in a backup yet, the download button shows a badge (for example "3 new") and gives a short wiggle every few seconds. Both stop as soon as you download. With reduced motion turned on, the badge stays but there's no wiggle.
- **Collectibles**: heart for a happy moment, star for a little win, flower for gratitude, butterfly for a good memory. All are shaded SVG drawings, not emoji. Inside the jar, each one sits in a glass sphere tinted in its category colour. To use the bare shapes instead, set `OBJECT_STYLE = 'bare'` in `js/jar.js`.
- **Drop animation**: the lid lifts, the object falls through the neck, bounces slightly and settles, the jar wobbles and the count bumps. Objects of different sizes rest on each other in a natural heap with a domed top, so they never overlap badly. A softer back layer behind a light haze gives the pile depth.
- **Add / edit sheet**: a text field with a 500-character counter, four illustrated category cards (arrow keys work), an optional date (defaults to today, future dates are blocked) and gentle validation messages. Ctrl/Cmd+Enter saves.
- **My Memories**: scrapbook cards with washi tape and ruled paper, newest first. With more than one jar, chips at the top choose **All jars** or a single jar. Picking a jar also opens it, so new entries go there, and in All jars view each card shows its jar's name. You can search (matches are highlighted), filter by category (with counts), edit, and delete with a confirmation. After a delete you can Undo. The list shows 40 cards at a time.
- **Rediscover**: picks a random memory using a shuffled bag, so every memory comes up once before any repeats, and the same one never shows twice in a row.
- **Backups**: a download is one JSON file holding all your jars. A restore checks every entry first; damaged entries are skipped and you're told how many. Then you choose where the entries go:
  - **one of your jars**: entries already in that jar aren't duplicated, so restoring the same backup twice changes nothing; entries that live in another jar are added as copies
  - **a new jar**: named from the backup, and you can edit the name
  - **back into their original jars**: offered when the backup has several jars, and chosen for you on a fresh start

  **Replace what's already in this jar** is optional and asks a second time. A safety copy of your data is saved first under `smallwins:before-last-import`. After a restore, the app opens the jar and fills it ball by ball while the count ticks up. Tap the jar to skip.
- **Data safety**: if saved data is corrupted, it is never silently overwritten. The raw data is kept under a `smallwins:recovered:*` key and a notice is shown. If storage is blocked (some private-browsing modes), a notice warns that entries will only last for this session. Changes made in another tab are picked up automatically.
- **Accessibility**: a skip link, visible focus rings and native `<dialog>` (focus stays inside, Esc closes, focus returns to the button that opened it). ARIA labels on icon buttons, live regions for the count and toasts, and touch targets of at least 44px. With `prefers-reduced-motion`, objects fade in instead of falling.
- **Responsive**: on mobile there's a bottom tab bar plus a floating "+" button, so adding is always one tap away, and dialogs open as bottom sheets.
- **Sample data**: an empty jar offers "Fill the jar with a few example moments". It adds 14 realistic entries and only runs when you click it.

## Known limitations

- **Data stays on this device and in this browser.** Clearing site data, using private browsing or uninstalling the browser erases it. Download a backup regularly; the button on My Jar reminds you. Nothing syncs between devices; to move your jars, download a backup on one device and restore it on the other.
- When you open the page from `file://`, some browsers keep localStorage separately for each file path. Moving the folder can make the jar look empty; the data is still under the old path.
- The jar draws up to 69 spheres (a front pile plus a softer back layer for depth). Beyond that, every entry is still saved and counted, but the jar shows the first 69 and an "overflowing" note.
- `samples/full-jar-demo.json` is a 69-entry demo backup. Load it with **Restore from a backup** to see a full jar.
- localStorage holds about 5 MB, which is thousands of entries. If it fills up, the save fails with a message and your text stays in the form.
- The date picker looks different in each browser and operating system because it is the browser's own control.
