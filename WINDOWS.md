# Running Zettel on the Windows laptop

The app can run entirely on your own machine: a small Node server holds the notes as files, and
GitHub becomes an off-site backup instead of the live store. Nothing outside the laptop is needed to
read or write notes.

Served from this server, the app talks to the filesystem. Served from GitHub Pages, the same code
still talks to the GitHub API, so the old setup keeps working as a fallback.

## 1. Install the pieces

- **Node.js 20 or newer** — https://nodejs.org (the LTS installer).
- **Git for Windows** — https://git-scm.com/download/win. During setup leave Git Credential Manager
  enabled; it stores the GitHub login once so background pushes work unattended.

Check both in a new PowerShell window:

```powershell
node --version
git --version
```

## 2. Get the code and the notes

```powershell
mkdir C:\zettel
cd C:\zettel
git clone https://github.com/aoyama-hub/zettel.git app
git clone https://github.com/aoyama-hub/notes.git notes
```

The first `git clone` of the private notes repo will prompt for a GitHub login. Complete it once;
Credential Manager remembers it, and later pushes run silently.

Keep line endings as the app writes them, so Windows checkouts don't show every file as modified:

```powershell
cd C:\zettel\notes
git config core.autocrlf false
```

## 3. Start the server

```powershell
C:\zettel\app\server\start-zettel.cmd
```

That wrapper sets the paths and runs the server; edit the two lines at the top if you put things
somewhere other than `C:\zettel`. It prints where the notes are, whether git is active, and whether
a token is required.

Open <http://localhost:8787> and the app loads with no setup screen — it detects the local server
and skips the token and repo fields.

Every save writes the file, commits it, and pushes about 30 seconds later. Ctrl+C stops it; nothing
is lost, since each change is already on disk.

### Settings worth knowing

Set these before launching, or edit `server\start-zettel.cmd`:

| Variable | Default | What it does |
|---|---|---|
| `ZETTEL_NOTES` | `C:\zettel\notes` | Folder holding `fleeting\`, `literature\`, `permanent\` |
| `ZETTEL_DRAFTS` | `C:\notes\drafts` | Where the Draft page pushes; must match `NOTES_DRAFTS_DIR` in md-stylizer |
| `ZETTEL_PORT` | `8787` | Port to listen on |
| `ZETTEL_HOST` | `127.0.0.1` | Local only. Set `0.0.0.0` to allow the LAN as well |
| `ZETTEL_TOKEN` | *(none)* | When set, every API call must carry it; enter it once in Settings |
| `ZETTEL_PUSH` | push | Set to `0` to commit locally and never push |

## 4. Reach it from your phone, with HTTPS

Binding to `127.0.0.1` means nothing on your Wi-Fi can reach the server. Tailscale then gives you a
private HTTPS address that works from anywhere, without exposing anything to the open internet.

1. Install Tailscale on the laptop and the phone: https://tailscale.com/download — sign in to the
   same account on both.
2. On the laptop:

   ```powershell
   tailscale serve --bg 8787
   tailscale serve status
   ```

   That prints an address like `https://laptop.tailnet-name.ts.net`.
3. Open that address on the phone and add it to the Home Screen.

Use `tailscale serve`, not `tailscale funnel`: serve stays inside your private network, funnel puts
it on the public internet.

HTTPS matters for more than privacy here: browsers refuse to register a service worker over plain
`http://192.168.x.x`, so without it the phone loses offline support and the share-sheet export.

## 5. Keep the server running

Register the wrapper as a task that starts at boot, with no window:

```powershell
$action   = New-ScheduledTaskAction -Execute "C:\zettel\app\server\start-zettel.cmd"
$trigger  = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName "Zettel" -Action $action -Trigger $trigger -Settings $settings `
  -User $env:USERNAME -RunLevel Limited
Start-ScheduledTask -TaskName "Zettel"
```

Check it with `Get-ScheduledTask -TaskName Zettel`, and confirm it answers:

```powershell
curl.exe http://localhost:8787/api/health
```

The wrapper carries its own settings, so the task doesn't depend on environment variables being
visible at boot.

## 6. Move the nightly pair ranking off GitHub

The ranking currently runs as a GitHub Action. With the laptop as the source of truth, run it there
instead — otherwise the Action commits to GitHub while the laptop pushes to it, and the two fight.

1. Put the API key in a user environment variable, once:

   ```powershell
   [Environment]::SetEnvironmentVariable("GEMINI_API_KEY", "paste-the-key", "User")
   ```

2. Schedule the sweep for 03:00 local time:

   ```powershell
   $action  = New-ScheduledTaskAction -Execute "C:\zettel\app\server\rank-pairs.cmd"
   $trigger = New-ScheduledTaskTrigger -Daily -At 3am
   Register-ScheduledTask -TaskName "Zettel pair ranking" -Action $action -Trigger $trigger `
     -User $env:USERNAME -RunLevel Limited
   ```

   Try it once now with `Start-ScheduledTask -TaskName "Zettel pair ranking"`, then check that
   `C:\zettel\notes\pairs\suggested.json` has a fresh timestamp.

3. The workflow in the notes repo no longer runs on a schedule, so nothing competes with it. It can
   still be triggered by hand from the Actions tab if the laptop is off.

The sweep writes `pairs\suggested.json` into the notes folder; the app picks it up on its next load.

## Where everything lives

```
C:\zettel\app      the application and this server (public repo)
C:\zettel\notes    your notes, a git clone of the private repo
  fleeting\        captures
  literature\      notes about a source
  permanent\       atomic notes
  pairs\           suggested.json, written by the nightly sweep
```

## If something looks wrong

- **The setup screen appears** — the page isn't being served by the local server. Check the address
  is the local one, not the GitHub Pages URL.
- **"The notes server is not responding"** — the server isn't running: `Get-ScheduledTask -TaskName Zettel`.
- **Nothing reaches GitHub** — run `git push` by hand in `C:\zettel\notes` to see the real error;
  it is almost always a login that Credential Manager never stored.
- **Everything shows as modified in git** — `core.autocrlf` is rewriting line endings. Step 2 fixes it.
- **The phone can't connect** — confirm Tailscale is on for both devices and `tailscale serve status`
  still lists the port.
