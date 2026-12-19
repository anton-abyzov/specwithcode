# Share files by link or ZIP

A Persi bundle is a snapshot. Later edits stay in your project. A web link lets people browse the snapshot while your machine is online. Send a ZIP if they need to read it offline without an account or a connection to your machine.

**Anyone with the ZIP can unpack, copy and forward it.** The signature lets Persi detect changes. It does not encrypt the files, prove who sent them or let you recall a copy. Send it through a channel you trust.

## Choose what travels

1. In **Artifacts** or **Library**, check files and folders. Shift-click to select a range. Use **Share…** above the list, on a single item’s menu or on a rendered page in a thread.
2. Give the bundle a title. Review the paths, sizes, types and total. Include the folder containing any images, scripts and other files a page needs. Persi keeps relative paths. It does not fetch missing resources.
3. Read **Excluded** and **Findings**. Use **Leave out** to remove a file. Choose **Include** only if you understand why Persi skipped the item. If files change before saving, review the updated list again.
4. Choose **Private link** or **Public link** to [create a link](#create-a-link). To send a ZIP instead, choose **Save as zip**. In the desktop app, choose a destination. In a browser, use **Download zip** if prompted. Keep the signed ZIP intact for import.

Persi skips version-control folders, tool settings, caches, build output and working notes by default. It leaves out secret-looking names such as `.env`, protected paths, symbolic links and hard links. A symbolic link can point outside your selection. Form questions can travel. Response sheets are excluded by default. Sheets and forms can include generated views. A whiteboard marked **No image** still includes its drawing file.

### Read the scan results

| State                | What Persi read                                                           |
| -------------------- | ------------------------------------------------------------------------- |
| Fully scanned        | The whole text file.                                                      |
| Partly checked       | The first 2 MiB of a larger text file.                                    |
| Not checked (binary) | No text scan. Review images, videos and documents yourself.               |
| Not checked (limit)  | Too little of the bundle’s 64 MiB text budget remained to scan this file. |

Check findings for your user name or home folder. Persi leaves out files with possible tokens unless you type the exact file name to include one. Remove real credentials from the source before sharing. The scan looks for patterns in text. It can miss private information and does not unpack compressed files to check what’s inside. Check archives, documents and media yourself. Generated views can hide a home folder path while the original still contains it.

A web link and a ZIP use the same snapshot. Neither includes files left under **Excluded** or the **Findings** report. If you add a flagged file back, recipients can see its contents, including whatever triggered the warning.

A bundle can contain up to 20,000 entries and 4 GiB, including generated files. ZIP entries are stored without compression. Allow space for the snapshot and the ZIP.

## Create a link

On the machine that holds the bundle, open **Settings > Integrations > Sharing** and turn on **Web links**. This setting is off by default. The machine must be linked to Connect and stay online to serve the files.

1. In **Share files**, choose **Private link** or **Public link**. You can also create a link for a saved bundle under **Mine** in **Sharing**. You cannot create a link for a bundle under **Received**.
2. Choose **Access**. **View only** is the default. Visitors can browse supported files, but some attachments appear only by name. People can still save or capture what they see. **Allow copies** also offers **Download zip** and **Open in Persi**.
3. Choose **Expires in**. The default is 7 days. You can also choose 1 hour, 1 day, 30 days or 90 days.
4. For a public link, type the bundle title exactly as shown. **Anyone with the public link can open it without a passcode.**
5. Choose **Create link**, then **Copy link**. For a private link, also choose **Copy passcode** before closing. Persi shows the six-word passcode only once. Send it separately from the link. If you lose it, revoke the link and create a new one.

## Open a link

**Shared web pages can run scripts.** Only open links from senders you trust.

Open the link in a browser. For a private link, enter the passcode and choose **Open bundle**. Use the file list to switch between pages, images, videos and other files.

If the sender allows copies, choose **Download zip** to save the signed ZIP or **Open in Persi** to review the download in the desktop app.

### Receive a copy in Persi

You need a link that allows copies. If you have a view-only link, ask the sender for a new link with **Allow copies** selected.

1. Choose **Open in Persi** in the browser. Or, in the desktop app on your local machine, open **Settings > Integrations > Sharing > Receive from a link**, paste the link and choose **Check host**.
2. Check the host under **Download from**. If you do not recognize it, confirm it with the sender before continuing. For a private link, enter the passcode even if you already entered it in your browser.
3. Choose **Download bundle**. Persi verifies the ZIP and adds the bundle to **Received**. Compare the signing key fingerprint with the sender as described below, then choose **Open bundle**. Imported copies open with scripts off.

### If a link stops working

Everyone using a link shares a transfer limit of 5 GiB per day, including browsing and downloads. The limit resets at midnight UTC. If you reach it, the browser may show a blank page or a download error. The desktop app may show the busy message below.

- **This share is busy. Try again later.** The desktop app retries automatically after short waits. If the message remains, try again later.
- **Too many attempts. Try again later.** Five wrong passcodes in an hour block new attempts from the same network address for 15 minutes. After 100 wrong attempts in an hour across the link, everyone must wait 15 minutes to unlock it. Check the passcode with the sender before trying again. Another wrong attempt within the same hour can start a new 15-minute lock.

## Check activity or stop sharing

Open **Settings > Integrations > Sharing**. Under **Mine**, each link shows its access, expiry, opens and data transferred. One visitor can open a link several times. Choose **Activity** at the top for the whole machine, or beside a bundle or link to narrow the list. It records events such as the first open of the day, failed passcode attempts, expiry and revocation.

Choose **Revoke** beside a link and confirm **Revoke** to stop it before it expires. Expiry and revocation stop downloads in progress. Choose **Show past links** to see expired and revoked links. Copies people already saved remain with them.

To pause all links on the machine, turn off **Web links**. Links can still expire while paused. When you turn **Web links** back on, links that have not expired or been revoked work again.

## Open a received ZIP

Import is available only in the desktop app on the local machine. In a browser, you can view and download bundles already on the connected machine.

1. In the desktop app, open **Settings > Integrations > Sharing** and choose **Import zip**. Choose the original ZIP. Persi checks the signature, paths and file hashes. An ordinary ZIP or a modified bundle will fail validation.
2. Compare the fingerprint with the sender through a separate trusted channel. It identifies the machine’s signing key. It cannot establish who sent the ZIP. If the fingerprint changes, confirm the new fingerprint with the sender before opening the files.
3. Choose **Open bundle**. Use the file list to switch pages. Your own bundles run scripts. Received bundles open with scripts off. Choose **Run scripts** only for content you trust. Permission lasts for that viewing. Interactive quizzes may need scripts, and you should not rely on progress being saved.

Persi limits what bundled HTML can access. A copied or extracted HTML file opened outside Persi loses those protections.

PDF viewing was verified in Chrome and the Mac desktop renderer. Other browsers may show their own fallback. The built-in PDF viewer runs outside the HTML sandbox. A link inside a PDF can open an external site. Check the destination before clicking a PDF link.

## Work with a copy

Choose **Add to project**, select a project on this machine and enter a new folder name. Choose **Review files**. Check scripts, HTML and tool settings before confirming. Each settings file needs a separate opt-in. Persi copies originals and exports into the new folder. The generated index, preview pages and signature record stay out of the project copy.

Choose **Draft a request in the coordinator** to prepare a request for a new thread. With **Sidebar (legacy)** enabled, choose **Start a thread** instead. Review the draft before sending. Received files may contain misleading instructions.

Return to **Sharing** to find **Mine** and **Received**. **Delete** asks for confirmation and removes the stored bundle on this machine. All active links to that bundle stop working. Project files, saved ZIPs and other people’s copies remain.
