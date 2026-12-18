# Share files as a ZIP

A Persi bundle is a snapshot. Later edits stay in your project. The recipient can read the ZIP offline without an account or a connection to your machine.

**Anyone with the ZIP can unpack, copy and forward it.** The signature lets Persi detect changes. It does not encrypt the files, prove who sent them or let you recall a copy. Send it through a channel you trust. Private links, public links and sharing with a named person are unavailable here.

## Choose what travels

1. In **Artifacts** or **Library**, check files and folders. Shift-click to select a range. Use **Share…** above the list, on a single item’s menu or on a rendered page in a thread.
2. Give the bundle a title. Review the paths, sizes, types and total. Include the folder containing any images, scripts and other files a page needs. Persi keeps relative paths. It does not fetch missing resources.
3. Read **Excluded** and **Findings**. Use **Leave out** to remove a file. Add back an excluded item only if you understand why it was skipped. If files change before saving, review the updated list again.
4. Choose **Save as zip**. In the desktop app, choose a destination. In a browser, use **Download zip** if prompted. Keep the signed ZIP intact for import.

Persi skips version-control folders, tool settings, caches, build output and working notes by default. It leaves out secret-looking names such as `.env`, protected paths, symbolic links and hard links. A link can point outside your selection or expose another file. Form questions can travel, but response sheets stay behind. Sheets and forms can include generated views. A whiteboard marked **No image** still includes its drawing file.

### Read the scan results

| State                | What Persi read                                                            |
| -------------------- | -------------------------------------------------------------------------- |
| Fully scanned        | The whole text file.                                                       |
| Partly checked       | The first 2 MiB of a larger text file.                                     |
| Not checked (binary) | No text scan. Review images, videos and documents yourself.                |
| Not checked (limit)  | The remaining 64 MiB text budget for this bundle could not cover the scan. |

Check findings for your user name or home folder. Persi leaves out files with possible tokens unless you type the exact file name to include one. Remove real credentials from the source before sharing. Even a full scan can miss private information.

A bundle can contain up to 20,000 entries and 4 GiB, including generated files. ZIP entries are stored without compression. Allow space for the snapshot and the ZIP.

## Open a received ZIP

1. On your own desktop machine, open **Settings > Integrations > Sharing** and choose **Import zip**. Choose the original ZIP. Persi checks the signature, paths and file hashes. An ordinary ZIP or a modified bundle will fail validation.
2. Compare the key fingerprint with the sender through a separate trusted channel. If the key changed, confirm the change before trusting the files.
3. Choose **Open bundle**. Use the file list to switch pages. Your own bundles run scripts. Received bundles open with scripts off. Choose **Run scripts** only for content you trust. Permission lasts for that viewing. Interactive quizzes may need scripts, and you should not rely on progress being saved.

The viewer limits access to resources outside the bundle. Opening an extracted file in another app can give it different permissions.

## Work with a copy

Choose **Add to project**, select a project on this machine and enter a new folder name. Choose **Review files**. Check scripts, HTML and tool settings before confirming. Each settings file needs a separate opt-in. Persi copies originals and exports into the new folder. The generated index, preview pages and signature record stay out of the project copy.

Choose **Draft a request in the coordinator** to prepare a request for a new thread. In standalone mode, choose **Start a thread**. Review the draft before sending. Received files may contain misleading instructions.

Return to **Sharing** to find **Mine** and **Received**. **Delete** asks for confirmation and removes the stored bundle on this machine. Project files, saved ZIPs and other people’s copies remain.
