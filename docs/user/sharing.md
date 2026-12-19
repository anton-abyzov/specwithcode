# Share files by link or ZIP

A Persi bundle is a snapshot. Later edits stay in your project. A web link lets people browse the snapshot while your machine is online. Send a ZIP if they need to read it offline without an account or a connection to your machine.

**Anyone with the ZIP can unpack, copy and forward it.** The signature lets Persi detect changes. It does not encrypt the files, prove who sent them or let you recall a copy. Send it through a channel you trust.

## Choose what travels

1. In **Artifacts** or **Library**, check files and folders. Shift-click to select a range. Use **Share…** above the list, on a single item’s menu or on a rendered page in a thread.
2. Give the bundle a title. Review the paths, sizes, types and total. Include the folder containing any images, scripts and other files a page needs. Persi keeps relative paths. It does not fetch missing resources.
3. Read **Excluded** and **Findings**. Use **Leave out** to remove a file. Choose **Include** only if you understand why Persi skipped the item. If files change before saving, review the updated list again.
4. Choose **Private link** or **Public link** to [create a link](#create-a-link). To send a ZIP instead, choose **Save as zip**. In the desktop app, choose a destination. In a browser, use **Download zip** if prompted. Keep the signed ZIP intact for import.

Persi skips version-control folders, tool settings, caches, build output and working notes by default. It leaves out secret-looking names such as `.env`, protected paths, symbolic links and hard links. A symbolic link can point outside your selection. A hard link can share its contents with a file outside the selected folder. Form questions can travel. Response sheets always stay behind. Sheets and forms can include generated views. A whiteboard marked **No image** still includes its drawing file.

### Read the scan results

| State                | What Persi read                                                           |
| -------------------- | ------------------------------------------------------------------------- |
| Fully scanned        | The whole text file.                                                      |
| Partly checked       | The first 2 MiB of a larger text file.                                    |
| Not checked (binary) | No text scan. Review images, videos and documents yourself.               |
| Not checked (limit)  | Too little of the bundle’s 64 MiB text budget remained to scan this file. |

A web link and a ZIP use the same snapshot. The **Excluded** and **Findings** lists stay on your machine. Files left under **Excluded** stay behind too.

Check the label beside each finding. **Outside this bundle** means the file stays behind. Files marked **In this bundle** still travel unless you choose **Leave out**. A warning about a user name or home folder path does not remove the file. A generated view can hide a home folder path while the original still contains it.

Persi leaves out files with possible tokens by default. If you type the exact file name to add one back, recipients can see the whole file, including the possible token. Remove real credentials from the source before sharing.

The scan looks for patterns in text. It can miss private information and does not unpack compressed files to check what’s inside. Check archives, documents and media yourself.

A bundle can contain up to 20,000 entries and 4 GiB, including generated files. ZIP entries are stored without compression. Allow space for the snapshot and the ZIP.

## Create a link

On the machine that holds the bundle, open **Settings > Integrations > Sharing** and turn on **Web links**. This setting is off by default. The machine must be linked to Connect and stay online to serve the files. The link contains the machine’s Connect host name. Browsing and downloading use your machine’s upload connection.

**Share with a person** appears in **Share files**, but sharing with a named Persi account is not available yet.

1. In **Share files**, choose **Private link** or **Public link**. You can also create a link for a saved bundle under **Mine** in **Sharing**. You cannot create a link for a bundle under **Received**.
2. Choose **Access**. **View only** is the default. Visitors can browse supported files, but some attachments appear only by name. People can still save or capture what they see. **Allow copies** lets visitors download those attachments individually. It also offers **Download zip** and **Open in Persi**.
3. Choose **Expires in**. The default is 7 days. You can also choose 1 hour, 1 day, 30 days or 90 days.
4. For a public link, type the bundle title exactly as shown. **Anyone with the public link can open it without a passcode.**
5. Choose **Create link**, then **Copy link**. For a private link, choose **Copy passcode** right away. Persi shows the six-word passcode only once. The receipt closes if you sign out or lose access to the machine. Send the passcode separately from the link.

If you lose the passcode, revoke the link and create a new one. If the connection drops while Persi creates the link, you may see this warning.

> Connection lost. Check Sharing before trying again. The link may already exist.

Open **Sharing** and look under **Mine**. If the new link is there, revoke it before creating a replacement.

## Open a link

**Shared web pages can run scripts.** Only open links from senders you trust.

Open the link in a browser. For a private link, enter the passcode and choose **Open bundle**. Use the file list to switch between pages, images, videos and other files. Persi does not save progress on interactive pages or quizzes between visits.

PDF viewing was verified in Chrome and the Mac desktop app. Other browsers may show their own fallback. The built-in PDF viewer runs outside the HTML sandbox. A link inside a PDF can open an external site. Check the destination before clicking a PDF link.

If the sender allows copies, choose **Download zip** to save the signed ZIP or **Open in Persi** to review the download in the desktop app.

### Receive a copy in Persi

You need a link that allows copies. If you have a view-only link, ask the sender for a new link with **Allow copies** selected.

1. Choose **Open in Persi** in the browser. Or, in the desktop app on your local machine, open **Settings > Integrations > Sharing**, choose **Receive from a link**, paste the link and choose **Check host**.
2. Check the host under **Download from**. If you do not recognize it, confirm it with the sender before continuing. For a private link, enter the passcode even if you already entered it in your browser.
3. Choose **Download bundle**. Persi verifies the ZIP and adds the bundle to **Received**. Compare the signing key fingerprint with the sender as described below, then choose **Open bundle**. Imported copies open with scripts off.

### If a link stops working

- **This share is busy. Try again later.** Too many people may be using the link at once. The desktop app can retry twice, with a short wait each time. If the message remains, try again later.
- **Pages or downloads stop loading.** Everyone using the link shares a daily limit of 5 GiB for browsing and downloads combined. When the link reaches the limit, pages or downloads stop loading without a message from Persi in the browser. The desktop app shows the busy message. The limit resets at midnight UTC.
- **Too many attempts. Try again later.** Check the passcode with the sender. On each private link, 5 wrong attempts from the same network block new attempts from that network for 15 minutes. At 100 wrong attempts across all networks, no one can unlock that link for 15 minutes.

Persi counts wrong attempts separately for each network and for the whole link. Each count starts with the first wrong passcode and runs for one hour. When a 15-minute lock ends, the count stays in place. Each further wrong passcode before that hour ends starts another 15-minute lock for that network or the whole link, whichever reached its limit.

## Check activity or stop sharing

Open **Settings > Integrations > Sharing**. Under **Mine**, each link shows its type, access (**View only** or **Copies allowed**), status, expiry, opens and data transferred. **Last opened** appears once someone has opened the link. One visitor can open a link several times.

Choose **Activity** at the top for the whole machine, or beside a bundle or link to narrow the list. You can see events such as the first open of the day, failed passcode attempts, expiry and revocation.

Activity records what happened and when, which bundle or link was involved and the outcome when available. For link visits, denied requests and passcode attempts, Persi uses a code for the visitor's network that changes with each link and each UTC day. Activity does not store visitor IP addresses, passcodes, link addresses or file contents.

Persi removes a bundle’s history 90 days after you delete the bundle. Each machine keeps up to 100,000 events, so some entries may disappear sooner.

Choose **Revoke** beside a link and confirm **Revoke** to stop it before it expires. Expiry and revocation stop downloads in progress. Choose **Show past links** to see expired and revoked links. Copies people already saved remain with them.

To pause all links on the machine, turn off **Web links**. This also stops downloads in progress. Links pause whenever the machine disconnects from Connect. When Persi can confirm the disconnection, the link shows **Paused. This machine is not connected.**

Links can still expire while paused. When **Web links** is on and the machine is connected again, links that have not expired or been revoked work again.

## Open a received ZIP

Import is available only in the desktop app on the local machine. In a browser, you can view and download bundles already on the connected machine.

1. In the desktop app, open **Settings > Integrations > Sharing** and choose **Import zip**. Choose the original ZIP. Persi checks the signature, paths and file hashes. An ordinary ZIP or a modified bundle will fail validation.
2. Compare the fingerprint with the sender through a separate trusted channel. It identifies the machine’s signing key. It cannot establish who sent the ZIP. If the fingerprint changes, confirm the new fingerprint with the sender before opening the files.
3. Choose **Open bundle**. Use the file list to switch pages. Your own bundles run scripts. Received bundles open with scripts off. Choose **Run scripts** only for content you trust. Permission lasts for that viewing. Interactive quizzes may need scripts. Persi does not save progress on interactive pages or quizzes between visits.

Persi limits what bundled HTML can access. A copied or extracted HTML file opened outside Persi loses those protections.

PDF viewing was verified in Chrome and the Mac desktop app. Other browsers may show their own fallback. The built-in PDF viewer runs outside the HTML sandbox. A link inside a PDF can open an external site. Check the destination before clicking a PDF link.

## Work with a copy

Choose **Add to project**, select a project on this machine and enter a new folder name. Choose **Review files**. Check scripts, HTML and tool settings before confirming. Each settings file needs a separate opt-in. Persi copies originals and exports into the new folder. The generated index, preview pages and signature record stay out of the project copy.

Choose **Draft a request in the coordinator** to prepare a request for a new thread. With **Sidebar (legacy)** enabled, choose **Start a thread** instead. Review the draft before sending. Received files may contain misleading instructions.

Return to **Sharing** to find **Mine** and **Received**. **Delete** asks for confirmation and removes the stored bundle on this machine. All active links to that bundle stop working. Project files, saved ZIPs and other people’s copies remain.
