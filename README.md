# My Scripts

One page where friends install my userscripts in one click and get updates automatically.

```
index.html            ← the install page (no editing needed)
scripts.json          ← list of script files shown on the page
scripts/
  example.user.js     ← example script (replace with your own)
```

## First-time setup (about 10 minutes)

1. **Create a GitHub account** at github.com if you don't have one.
2. **Create a new repository**: click **+** (top right) → **New repository**.
   - Name it, for example `scripts`.
   - Choose **Public**. GitHub Pages on the free plan needs a public repo.
   - Click **Create repository**.
3. **Upload the files**: on the new repo page click **uploading an existing file**, drag in
   `index.html`, `scripts.json`, `README.md` and the `scripts` folder, then click **Commit changes**.
4. **Turn on GitHub Pages**: repo **Settings** → **Pages** →
   under *Build and deployment* pick **Deploy from a branch**, branch **main**, folder **/ (root)** → **Save**.
5. Wait 1–2 minutes. Your page is at:
   `https://abhotline1.github.io/scripts/`
   This is the link you send to friends.

## Adding a script

1. Make sure its header has these lines, with your real username and repo name:
   ```js
   // @version      1.0
   // @updateURL    https://abhotline1.github.io/scripts/scripts/FILENAME.user.js
   // @downloadURL  https://abhotline1.github.io/scripts/scripts/FILENAME.user.js
   ```
   The file name **must end in `.user.js`**. That's how Tampermonkey knows to offer the install.
2. Upload it into the `scripts` folder on GitHub.
3. Add its file name to `scripts.json`:
   ```json
   [
     "example.user.js",
     "my-new-script.user.js"
   ]
   ```
   The page reads each script's name, description, version and sites from its header automatically.

## Updating a script

1. Edit the file on GitHub (pencil icon) or upload a new copy.
2. **Raise `@version`** (1.0 → 1.1). Without this, Tampermonkey won't see the update.
3. Commit. Friends get it within about a day. To get it right away, they can go to
   Tampermonkey → Dashboard → **Installed userscripts** → **Check for userscript updates**.

GitHub Pages can take up to ~10 minutes to show a change.

## Removing the example

Delete `scripts/example.user.js` and remove it from `scripts.json`.

## Good to know

- **Everything here is public.** Anyone with the link, or anyone browsing your GitHub profile, can see the scripts' code.
  Never put passwords, API keys or tokens in a script.
- To change the page title, edit `<title>` and `<h1>` in `index.html`.
