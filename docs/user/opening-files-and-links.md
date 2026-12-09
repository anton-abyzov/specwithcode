# Opening files and links

Agents name files in their replies: `/Users/you/project/reports/summary.md`, `~/Downloads/clip.mp4`
or `C:\Users\you\notes.txt`. SpecWithCode turns each one into a file chip. A path in backticks or in a
Markdown link is always a chip. A path written as plain text becomes one when it is a full path
(starting with `/`, `~/` or a drive letter) that ends in a file name with an extension, or in `/`
for a folder. Put a path with spaces in backticks. Click a chip to open the file in the viewer. The viewer shows HTML pages, Markdown, images, video, PDF and JSON.

## On this machine

- **Click** a chip to open the file in the viewer. A Markdown file opens as a document beside the
  conversation.
- **Right-click** a chip for more actions: **Open with default app**, **Reveal in Finder** (File
  Explorer on Windows, the file manager on Linux), your editor, and **Copy full path**.
- The viewer's header has the same actions: the folder button reveals the file, and the **⋯** menu
  has **Open with default app**.

### Links inside HTML and Markdown files

An HTML page opened in the viewer works like a page on disk, within limits:

- Images, video and audio load from the page's own folder. A page inside an increment's
  `reports/` folder can also load from anywhere in that `reports/` folder, for example
  `../out/clip.mp4` from `reports/gallery/index.html`.
- Click a link to another file, such as `../scripts/edl.json` or `notes.md`, to open it in the
  viewer. The same folders apply. A link that leads anywhere else does nothing, and a notice
  shows the path it pointed to.
- `http` and `https` links open in your browser. A `#section` link scrolls the page.
- Scripts in the page do not run.

In a Markdown file, relative links and images resolve from the file's own folder.

## Whiteboards from Finder, Explorer or a file manager

The desktop app opens Excalidraw whiteboards (`.excalidraw`). Double-click one and SpecWithCode
comes forward with the board in the editor.

- A stable release registers as the default app for `.excalidraw`. An app you pick yourself with
  **Get Info > Open with > Change All** (macOS) or **Open with > Choose another app** (Windows)
  still wins. Nightly and preview builds never become the default; on macOS they are listed under
  **Open With**.
- The app does not change what opens `.json`, `.xlsx` or `.docx` files.

### Which project the board opens in

A board belongs to a project because of where it is. Nothing is imported or copied.

- The board opens in the project whose folder contains it: the project's own folder, one of its
  extra folders, or the working copy of one of its threads. The viewer's breadcrumb says
  **Finder**. Edits save to the same file.
- When two projects' folders contain the file, the deepest folder wins. When two projects share
  one folder, the board opens in the one with the most recent thread activity.
- Every whiteboard, sheet and form under a project's own folder is also listed on that project's
  **Artifacts** tab, with or without SpecWeave. A very large folder is listed in part, and the tab
  says so.

### A board no project owns

A board outside every project opens at once as a loose file, under **Loose files**, with no
question first.

- **Opened from Finder, Explorer or a file manager**, the board is editable where it is. Edits
  save to that same file, and a change another app makes to the file shows up in the viewer.
  The desktop app asks its own SpecWithCode service on this machine for permission to edit that
  one file. Nothing else can ask for it: not a link, a web page, an agent or another machine.
- **Dropped on the window, or named by a link**, a loose board opens view-only.

A loose file still lacks what a project file has. It is on no **Artifacts** tab, has no link,
and cannot be opened from your other machines. The permission to edit it ends when SpecWithCode
restarts, or after 12 hours unused: open the file from Finder again to keep editing.

**Add to project…** copies the board into the artifacts folder of the project you choose and
opens the copy there. The original stays where it was, as last saved.

Apart from a loose board opened from Finder, SpecWithCode saves whiteboards, sheets and forms
only inside project folders. To keep a board where it is and give it a project, add its folder
to a project in **Project settings > Folders**.

### Links to a project file

**Copy link** in the viewer gives a link such as
`studio://app/artifact?project=<id>&path=diagrams/plan.excalidraw`. It names the project and the
path inside it, never a full path on a machine. Opening it on the machine that has the project
opens the board. A link that names another machine, a missing project or a path outside its
project opens nothing and says why. Opening a link never creates a folder or a file. Files in a
project's extra folders and in thread working copies have no link, because those folders differ
from machine to machine.

## On another machine

A thread runs on one machine, and the paths in its replies are paths on that machine. If you read
a thread that runs on another of your machines, its chips name that machine, for example
`summary.md · on Office Mac`. Clicking one opens the file read-only, fetched over that machine's
connection. You cannot edit it from here.

**Reveal** and **Open with default app** act on the machine that has the file. They appear only
for files on the machine you are using.

## On the phone

In the SpecWithCode phone app, a path in backticks or a Markdown link is a file chip. Press and
hold a chip for **Open in file viewer**, **Save or share** and **Copy full path**. The file is
read from the machine the thread runs on, read-only. The phone has no **Reveal** or **Open with
default app**.

The phone app does not make chips from paths written as plain text or paths that start with `~/`.
Copy the path and open it from that machine, or open the thread on a computer, where those paths
are chips too.

A phone browser signed in to SpecWithCode works like a computer that is not the thread's machine:
see [On another machine](#on-another-machine).

## When a file cannot be opened

The viewer always says why a file did not open:

- **File not found on Office Mac** means the path does not exist on the thread's machine. The
  notice shows the full path and suggests files with similar names. If another of your machines
  has a file at that path, the notice names that machine and offers **Open from** with the
  machine's name.
- **Office Mac is offline** means the machine that has the file cannot be reached right now, so
  the file cannot be read. Start the machine, or check its network or SpecWithCode service, then
  click the file again.
- **The link leads outside this page's folder** means a link in an HTML page points outside the
  folders described in [Links inside HTML and Markdown files](#links-inside-html-and-markdown-files).
  Open the file from the chat or the file tree instead.
