# Hudu Asset Merge

A small Chrome and Edge extension that merges duplicate assets in Hudu. It moves the integration cards from the duplicates to the asset you want to keep, then deletes the duplicates.

It's for the case where two integrations create separate assets for the same thing, because they had no field in common to match on. For example, your RMM creates "Front Desk PC" and your EDR creates "DESKTOP-ABC123".

Built on Hudu v2.50.0 and updated for v2.50.3.

**This is unofficial and not made or supported by Hudu.** It can permanently delete assets. Try it with **Archive** first, which you can undo.

## Install

1. On GitHub, click **Code**, then **Download ZIP**. Unzip it somewhere permanent, because the browser runs the extension from there.
2. Open `extension/manifest.json` in a text editor and change `https://hudu.example.com/*` to your own Hudu address. Keep the `/*` at the end.
3. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
4. Click **Load unpacked** and choose the `extension` folder.
5. Reload any Hudu tabs that are already open.

If the **Merge** button doesn't appear, check the address in step 2, then click the reload icon on the extension.

To update, replace the files, set your address again, click the reload icon on the extension, then reload your Hudu tabs.

## Use

**From an asset table:** tick the assets that are all the same thing, then click **Merge** in the toolbar that appears (on v2.50.0 it's beside Bulk Actions). Choose the winner and click the button at the bottom.

**From an asset page:** click **Merge**. The asset you have open is the winner. Add the duplicate's URL or slug (the 12 characters after `/a/` in its address, like `0a1b2c3d4e5f`).

Either way you can add more assets, remove one, or choose a different winner. You can merge up to 10 at a time. Duplicates are handled one after another. If something goes wrong it stops there, tells you how many finished, and lets you carry on with the rest.

Everything you tick is merged into **one** winner. To fix two separate pairs, merge them one pair at a time.

Sorting a table by a column can hide assets that have nothing in that column, and those are often the duplicates. Sort by name, or search, to see them all.

## Safety

- It only runs on the address you set, asks for no other browser permissions, stores nothing, and sends nothing anywhere except your own Hudu.
- It uses your signed-in Hudu session, not an API key. Your Hudu role decides what you can move or delete.
- A duplicate is only deleted after the tool confirms that all of its cards are on the winner.
- Only integration cards are moved. Related items, passwords, files, photos, runs, comments and fields that exist only on a duplicate are listed, and that duplicate is kept unless you tick that you don't need them.
- It won't merge assets from different companies, or merge into an archived asset.
- Labels are not copied, and where a field differs, the winner's value stays. Both are shown as warnings.
- It warns you if the winner would end up with two cards from the same integration, because that can mean the assets are really separate devices.

## Limits

- Hudu's public API has no way to move cards, so this uses the same requests as Hudu's own **Move** and **Permanent delete** buttons. Hudu doesn't document those, so an update can change them. If that happens the tool should stop with a message and keep the duplicate it was working on.
- It was built and used on one Hudu instance, running v2.50.0 and then v2.50.3 in English, in December 2026. On other versions or languages it may not recognize some sections. When it can't check a section, it says so and keeps the duplicate by default.

## Testing without touching Hudu

The `mock` folder has a small fake Hudu with made-up data. It needs Python 3.12 or newer and nothing else.

1. Run `python mock/server.py` from this folder.
2. Open `http://localhost:8765`.
3. In the browser console, run `await (await import('/run-tests.js')).run()`

## License

[MIT](LICENSE). Use it, change it and share it. It comes with no warranty.
