# Pepper User Guide

## Pepper guide
<!-- overview -->

Choose a task or search for a control, a status or a question. Press **F1** in Pepper to open Help for the screen you're using.

### From footage to final

![The nine steps from opening Pepper to checking the final video](docs/pepper-flow.svg)

If the client requests changes, edit the source project and send the new version for review. After sign-off, approve that version in Pepper and check **Delivery** before publishing.

![Where revisions and approval fit into production](docs/production-flow.svg)

## Clients & board
<!-- production -->

Use **Clients** to work in one project. Use **Board** to see work across the workspace.

![Design Week with a pinned client and videos at different stages](docs/screenshots/production.jpg "20,17 78,17 91,17 59,38 70,54")

1. Open the **project name** to switch productions.
2. Select the **magnifying glass** to search. Clear filters if a client seems to be missing.
3. Use **+** for a new client, or the folder button beside it to add an existing client folder. The buttons to the right switch between **Clients** and **Board**.
4. Select a company to expand it. A count beside the name means there are several videos. Choose the guest or video number you need.
5. Hover over **Status** to see the next action or version. Hover over a client to reveal its pin.

### Find work across projects

![Board groups work by stage and shows the project under each client](docs/screenshots/board.jpg)

Look under **Editing**, **Review** or **Delivery**. Select an entry to open the client in its project. Check **Published** for finished work. Empty stages may be hidden.

### Check jobs

Use **Import media** in the title bar to bring in recordings. **Jobs** shows workspace renders and audio jobs started on this PC. Expand an audio job to see its recordings, or expand **Completed** for recent outputs. Render retries require Advanced mode.

## Projects
<!-- projects -->

Select the project name above the client list. Use **Find a project** to search by name. Check the number when shows have similar names.

![The current project is highlighted. Hover over a row to pin a project.](docs/screenshots/projects.jpg)

Choose **New project** at the bottom of the menu to set up a production.

## New client
<!-- client -->

Check the client list first. Choose **+** above the list or **New client** in Organise. Both forms use the video types available for the destination project. To include a client folder that Pepper did not create, choose the folder button beside **+**. Folders already in the project are listed in place. A folder from elsewhere is copied only after you confirm, and the original folder stays on disk.

![New client with a guest, a video call and a sponsored booking](docs/screenshots/client.jpg "49,37 95,24 95,52 84,87")

1. Enter **Company name**. Use **Add person** for a guest and optional job title. For a joint interview, choose **Add company** and put each person under the right company.
2. Choose **Video type**. This determines which folders and tools Pepper sets up.
3. Choose **Video call** or **In person** when offered. For Huddle, choose **Paid** or **Sponsored** under **Booking**. Select a season if the project requires one.
4. Select **Create client**. Check the name and video type in the list before assigning files.

> **Tip** You can add up to four people. To change the company order, drag the grip or focus it and use the up and down arrow keys.

### Missing options or folders

If a video type is missing, check the selected project and ask the workspace owner to check its profile. For an existing client, open the warning triangle and use **Create missing folders** when offered.

## Import media
<!-- import -->

Choose **Import media** at the top right of Production, then **Add media**. Choose the card, drive or folder containing your recordings.

![Choose your media with a video selected](docs/screenshots/browser.jpg "7,54 78,72 64,95 84,95")

1. Select files or folders. Use the selection count at the bottom to check what will be imported.
2. Preview a file and check its type. For example, use **Full resolution** for the original camera recording and **Proxy** for its editing copy.
3. Use **Assign to** if the selection belongs to one client. Leave mixed recordings **Unassigned** to sort them after import.
4. Choose **Import** with the displayed file count. Keep Pepper open while it copies and verifies the files.

### Follow the transfer

![Verified files in the inbox and client destinations](docs/screenshots/assign.jpg "39,29 84,15 25,95")

1. A tick means Pepper verified that file. You can organise verified files while other files are still copying.
2. Use **Add media** again when available to bring in another selection.
3. Check progress at the bottom. **Stop after current file** finishes the active file before stopping. Reconnect the original source and choose **Resume import** to continue.

> **Check before disconnecting** Wait for copying and verification to finish before removing a card. Pepper leaves the original files in place. Follow your team's backup procedure before reusing a card.

## Organise media
<!-- organise -->

In **Import media**, the left column holds unassigned recordings. The right column lists clients in this production.

![Drag Interview_A.mp4 onto Northline](docs/screenshots/assign.jpg "23,29 69,36")

1. Select the files that belong together. Use **Ctrl** to add individual files or **Shift** for a range. Check suggestions based on recording times against the actual footage.
2. Drag the selection onto the correct client. Expand that client to inspect its files. Correct the assignment or media type before confirming.

![Four files assigned to Northline](docs/screenshots/assigned.jpg "84,36 81,95")

1. Check the count beside the client. Unassigned items stay in the project inbox for later.
2. Choose **Review and organise** to see what Pepper will copy.

![The final check groups files by client and media type](docs/screenshots/confirm.jpg "40,43 43,67 63,92")

1. Check the destination and total. Use **Back to import** to fix a mistake.
2. Match filenames to the correct groups. If a name already exists, review the conflict. Accepting an available name keeps both copies. Resolve any other warnings first.
3. Select **Confirm & organise** when the count is right. Wait for **Media organised**, then check **Editing → Media** in the client workspace.

> **Check before moving or removing media** Changing the type after organising moves the client copy and may require relinking in your editor. **Remove** in Import media takes the item out of the import list. The files stay on disk.

## Editing
<!-- files -->

Expand the client and choose **Editing**. Pepper remembers whether you last used **People & Notes** or **Media** for that client on this computer.

### Open a project

Click the filename beside the tabs to open the most recently modified Premiere project. If there is no Premiere file, Pepper shows the most recent editing project. When there are several projects, use the arrow beside the filename to open another one. The list is sorted by modification time. Select the health icon beside a Premiere project to check its linked media.

If there are no projects and the client type supports Premiere, choose **Create project** to copy the configured template into the edit folder. Click the new filename to open it.

### Browse media

Choose **Media**. The Stills and Stock filters appear when those folders contain supported media.

![Video files and the selected recording](docs/screenshots/files.jpg "24,20 20,33 44,90")

1. Choose **Video**, **Audio** or **All**. Use search to narrow a long list.
2. Select the filename and check its group. A proxy and the camera original can have similar names.
3. Play the preview to check picture and sound. Right-click a file and choose **Open file location** to find it on disk.

### Keep edit instructions with the client

![People and shared notes in Editing → People & Notes](docs/screenshots/notes.jpg)

1. Check the guest's name, role and company under **People**. Use the pencil to correct a person or **Add person** for another guest.
2. Choose **Add a note** and write one instruction per row. Use **@** to attach media. Open a linked recording to add a timestamp or range.
3. Tick an instruction when the change is complete. With several timestamps, the note completes when all are ticked. Open **Completed** and untick a note to reopen it.

> **Tip** A lock protects the author's text and attachments. Other editors can still complete or reopen the note and its timestamps. Changes sync through the shared client folder.

## Studio sessions
<!-- studio -->

Open **Studio** for a supported video-call session. If prompted, connect Restream in **Settings → Integrations** by choosing **Restream**. Other client types may have no Studio tab.

![A linked video-call session in the client workspace](docs/screenshots/studio.jpg "86,45 20,78 90,57")

1. Check existing sessions before choosing **New session**. Enter a title and choose **Create session**, or link an existing studio if offered.
2. Open the session to check the room. Use refresh if a new session has not appeared.
3. Copy the link or choose the envelope, check the recipient or enter a custom address, then choose **Send link**. This sends the invitation directly.

When recordings are available, open the recordings control, choose **Download** for the file you need and select a save location. Import the saved recording into the correct client.

> **Check the session name** The bin starts deletion. Read the confirmation before continuing.

## Drive transfers
<!-- drive -->

In Advanced mode, right-click the client and choose **Drive transfers** to take an entire client home or bring edits back to the project.

![Choose the portable drive on the right and check the transfer direction](docs/screenshots/drive.jpg)

### Take a client home

1. Check the client name under **Project NAS**. Choose **Select drive** and pick the destination on your portable drive.
2. Choose **To drive**. Keep the drive connected until the transfer finishes.
3. Open the project from the portable drive. If Premiere asks you to relink, point it to the media on that drive.

### Bring edits back

1. Select the same drive folder and choose **To NAS**.
2. Read the changes before confirming. If both copies changed, your drive copy wins and Pepper saves the previous NAS version. Files that only exist on the NAS stay there.
3. Confirm the sync and wait for it to finish. Open **Drive options** and choose **Saved versions** to review earlier copies.

> **Check before updating the drive** Bring your home edits back first if Pepper asks you to. Confirm the client and destination before you start either transfer.

## Approval versions
<!-- review -->

Export the clean video to the client's **03_EXPORTS** folder. Wait for the review copy to appear in Pepper. It includes a watermark and timecode so the client can point to a specific moment.

![Approval with the latest version selected](docs/screenshots/review.jpg "35,4 89,22 9,94")

1. Expand the client and choose **Approval → Main video**. Choose **Clips** to inspect available short edits.
2. Check **Latest** and the version number. Select an older version to compare edits. When no approvals exist, Approval may display a published final instead.
3. Play the entire approval. Check the opening, ending, sound and review markings. Right-click the player to **Copy timecode** for a change request.
4. If Frame.io is off, Approval says **Frame.io is off. Local mode is active.** Copy the file path or open the approval folder, then upload that copy yourself.

> **Check before sharing** An approval copy being ready means it can be reviewed. Confirm the client's decision separately before publishing.

## Frame.io links
<!-- frameio -->

Frame.io is optional. Pepper runs without it. When Frame.io is off, local mode is active: Pepper still creates the approval copy, and you upload that file yourself. If you use review links, go to **Approval → Main video**. Check the client and play the latest version before sharing it. To connect Frame.io, open **Settings → Integrations**, choose **Frame.io**, add the Adobe Client ID and scopes, then choose the account and project.

### Send for review

![Use the cloud icon beside Latest to send the video](docs/screenshots/send-review.jpg)

Choose **Send for review**. If Pepper asks you to create a new link, check the client and version, then confirm. Wait for **Shared** to appear.

![The confirmation when a separate link is needed](docs/screenshots/new-link.jpg)

### Open and copy the created link

![The link is ready when Shared appears](docs/screenshots/link-ready.jpg "56,22 72,22")

1. Choose the **chain** to open the review. Play the video and check the version.
2. Choose the **two squares** to copy the link. Paste it into your message to the client.

![The copy icon briefly changes to a tick. The separate circled tick approves a version.](docs/screenshots/copied.jpg)

> **Tip** A new version can use the same link. If an older version has no link buttons, look beside **Latest**.

![The shared version in the Approval workspace](docs/screenshots/shared.jpg)

> **Check before removing an upload** This deletes the video from Frame.io. Your local review copy stays in Pepper.

## Publish the final
<!-- publish -->

Confirm the client approved the **latest clean export**. If an edit changed after sign-off, resolve the version difference before delivery. In **Approval**, select the latest review copy and choose **Approve** for that version. **Publish** appears beside the client once approval is saved. A newer cut needs its own approval. On projects without shared Delivery, this decision is saved on this computer.

1. Check the client, version and final filename. Play the video to confirm the approved edit is clean, with no review watermark or timecode.
2. If you see **Thumbnails** or **Thumbnail**, select each image to enlarge it. Read the title and description in **INFO.txt**. Select a chapter to check its timing. Choose **Edit** beside the artwork or text to make corrections, then reopen **Publish**.
3. If you see **Clips**, select a clip to preview it. Untick any clips to leave out. The final video stays included. Check the count at the bottom.
4. Check the destination and choose **Publish final** once. Keep Pepper open until publishing finishes. Clips can finish after the main video.

> **Done when** The client shows **Published** and **Open FINAL folder** contains the expected files in **04_FINAL**. Open the final video to verify it.

## Delivery
<!-- thumbnail -->

### Prepare artwork and copy

If the client has a **Delivery** tab, check the latest version in **Approval**. Once the client approves it, choose **Approve V1** (or the current version number). Pepper opens **Delivery** and prepares missing copy. Each new cut needs approval. Advanced mode can open Delivery early without marking the cut approved. When the transcript is empty and you have editing control, Pepper starts paid OpenAI transcription automatically. The **Transcript** icon shows progress. Select a timestamp to jump to the passage or use the search icon beside Copy.

![Linked guest and company fields in Delivery / Description](docs/screenshots/delivery-copy.jpg)

In **Description**, type around linked names, titles and companies. Select a chip and click **×** to remove that occurrence. The source value stays intact. In Advanced mode, open the braces menu beside Description to update source values or insert a field at the cursor. Use **Add chapter** to add a title and time. Select the clock to edit minutes and seconds. The headline and subtitle form the exported title.

For Product Spotlight, choose **Use frame** in Artwork. Pick a sample from the video or pause the player and capture the current frame.

## Standalone Thumbnail Generator
<!-- generator -->

Use this section only if your team uses the separate **AI Thumbnail Generator**. Open it after publishing the video. Huddle, Exhibitor and Product videos usually appear automatically. Give the generator a few minutes to prepare the transcript.

### Find the right video

![Search the project picker by guest or company](docs/screenshots/picker.jpg "41,9 6,24")

1. Open the project picker and search for the guest or company. Check the match before creating another project.
2. Choose **Audio & Description** in the left toolbar.

![Original video, transcript and description tools](docs/screenshots/description.jpg "82,20 88,33 73,51")

1. Choose **Original video → Preview**. Check the video matches the one you published.
2. Use **Copy Transcript** to check names, quotes and technical terms. Review the **Headline & Subtitle** or **Quote** suggestions against what the guest actually said.
3. Read the **Description** and correct any errors. Use **Copy Title + Description** if you also need the text elsewhere.

### Build the thumbnail

![An interview layout before adding the guest photo](docs/screenshots/thumbnail.jpg "52,20 23,48 90,26 89,9 91,94")

1. Return to **Thumbnail**. Check **Interviews**, **Exhibitor** or **Product** against the video. Confirm **Sponsored** and the event **Show** where applicable.
2. Check **Guest Details** and **Companies & people**. For interviews, click the image area to add a cleared headshot. Adjust the scale and position so the face stays clear of the text. For Product, choose a suitable video frame when available or supply the product image.
3. Edit **Headline** and **Subtitle**. Check spelling, line breaks, logo, crop and the guest's lower third in the preview.
4. Use **Save project** to keep your edits. Saving the project alone does not deliver the artwork.
5. Choose the **Publish** icon at the bottom right of the preview.

### Deliver the artwork and text

![Link Folder appears if the project needs a destination](docs/screenshots/folder.jpg)

If **Link Folder** appears, choose the client's **04_FINAL** folder. Check both the project and client name.

![Publish Thumbnail + INFO.txt confirmation](docs/screenshots/artwork.jpg "44,16 84,16 84,92")

1. Check **Thumbnail Preview**. This example shows the text layout. Make sure all required imagery is in place before you publish.
2. Check **INFO.txt Output** for the final title and description. Correct mistakes before delivery.
3. Choose **Publish** and wait for confirmation. If a vertical version is required and available, preview and publish it separately.

> **Done when** Open the client's **04_FINAL** from Pepper. Verify the video, thumbnail and **INFO.txt** belong together. Only then use **Mark as complete** in the generator if your team uses it.

## Status & actions
<!-- status -->

Hover over a status in **Clients** to see its meaning and version. Three segments show the stage of a video. A continuous bar shows an operation in progress.

### Read the client row

![The same video from editing through publication](docs/screenshots/status.jpg)

- **Scissors** show a video in Editing.
- **Paper plane** means you can open Approval to check the cut and send it for review.
- **Link** means the cut has been shared. Check the client's feedback before approving.
- **Arrow** means the approved version is ready to publish.
- **Tick** means published. Check the files in **04_FINAL**.

### Follow a transfer or render

![Progress indicators for exports, review copies, uploads and publishing](docs/screenshots/active-status.jpg)

![Exporting the clean video](docs/screenshots/clean-export.jpg)
![Rendering the review copy](docs/screenshots/approval-export.jpg)

Wait for the new version in **Approval / Main video**. The previous version can remain playable while the new cut is being prepared.

![Uploading the review to Frame.io](docs/screenshots/uploading.jpg)
![Publishing the approved files to FINAL](docs/screenshots/publishing.jpg)

Wait for **Shared** before copying the review link. During publishing, keep Pepper open until the transfer finishes. You can continue working on other clients.

### When a warning appears

Select the **warning triangle** to see the issue and available actions.

![A newer export is available](docs/screenshots/outdated.jpg)
![Pepper cannot match the final to the latest export](docs/screenshots/unverified.jpg)
![The last publish did not finish](docs/screenshots/publish-failed.jpg)

- **FINAL outdated** — compare the newer edit with the approved version before publishing again.
- **FINAL unverified** — open the final folder and check the delivered file against the approved export.
- **Publish failed** — check the shared folder is available and the export is complete, then choose **Retry publish**.

### Common actions

- **Refresh** rescans for new clients, exports and approvals.
- **Pin** keeps a client easy to find. **Edit details** corrects client information when available.
- **Undo last** applies to certain recent file-sorting actions in this session. It cannot reverse publishing or edits made in other software.

## Settings
<!-- settings -->

Choose the cog next to Help in the title bar. Check which workspace you are using before changing shared settings.

![Settings with General selected](docs/screenshots/settings.jpg "23,16 23,23 23,30")

1. **General** lets you check for updates. In Advanced mode, **Display** also includes **Float on top**, **Show non-client folders** and **Show project stats**. Stats are off by default.
2. **Workspace** controls which projects, client types and folders your team sees. Ask the workspace owner about missing options.
3. **Integrations** shows a grid of available connections. Choose one to connect. After it is added, the card shows that connection’s status. Confirm the intended account and project before sharing.

## Frequently Asked Questions
<!-- faq -->

Choose a question to see the answer. You can also search Help for a word such as **card**, **watermark** or **thumbnail**.

### Projects and importing

### Why is Create client disabled?
Enter each company and person name, select a video type and check the required options. Huddle needs a Paid or Sponsored booking. Some projects also require a season.

### Where is my client or destination?
Check the project name above the list, clear search and filters, then refresh. If the client is still missing, ask the workspace owner to check the project before creating another client.

### Can I import a card that contains several clients?
Yes. Leave **Assign to** set to **Unassigned**. In **Import media**, select the recordings for one client, drag them to that client and repeat for the next one.

### Does importing change my original files?
Pepper copies your recordings into the project inbox and leaves the originals on the card. Keep the originals until your team has verified its backups.

### Why is media waiting or verifying?
Keep the source connected. Watch the current file and wait for verification. Use **Resume import** for outstanding files when the current transfer stops. Only ticked files are ready to organise.

### Why is Review and organise disabled?
Assign at least one verified file to an available client. Wait for Pepper to save and check destinations. Check for an active import on another computer before attempting recovery.

### Can I organise files while the rest are copying?
Yes. Files with a tick are ready. **Review and organise** includes verified files with a destination. Leave the remaining files to finish copying.

### How do I pause an import or change cards?
Choose **Stop after current file** if available. Wait until the transfer stops before ejecting the card. Reconnect the original card and choose **Resume import** to finish its remaining files.

### What if I assigned footage to the wrong client?
Before confirming, choose **Back to import** and drag the files to the correct client. If you already organised them, check whether anyone has started editing before moving files. Moving them can break links in an edit.

### Why does Pepper say a filename already exists?
Another file at the destination has the same name. Compare the files. If you need both, accept the available name for the new copy. Go back if you selected the wrong recording.

### Editing and Studio

### Why is a video missing from Media?
Check whether it is still in the inbox. Expand the assigned client in **Import media**, finish **Review and organise**, then look under **Editing → Media → Video** or **All**. Clear any search filter.

### Can I complete a locked note?
Yes. Tick the circle beside the note or timestamp. To reopen it, expand **Completed** and clear the tick. The author retains control of the content.

### Who can see my edit notes?
Notes are shared with other editors working on the same client. Add a timestamp to make the moment easy to find. Tick the note when done and look under **Completed** to find it again.

### Why can’t I see Studio?
**Studio** appears for supported video-call sessions. Check the client and interview type first. If Studio asks you to connect Restream, open **Settings → Integrations** and choose **Restream**.

### Does Send link open my email app?
**Send link** sends the Studio invitation directly. Check the address before selecting it. To write your own message, use the copy icon instead.

### Where are my Studio recordings?
Open the correct numbered session in **Studio** and check its recordings. Choose **Download** and a save location. Use **Import media** to add the saved file to the client.

### Approval and Frame.io

### Does Approval ready mean the client approved it?
It means the review copy is ready to watch. Get the client’s approval for that version before publishing.

### Why is my approval missing or unplayable?
Check the export finished in the correct folder. Wait for approval processing, refresh and try playback again. If other videos work, report the affected filename and version.

### Why does the previous version still say Latest?
The next version may still be **Exporting** or **Rendering**. The previous version stays available while you wait. Check the number beside the new copy before sharing it.

### Why is the Frame.io link missing?
If Frame.io is off, local mode is active and Pepper does not create a review link. Copy the approval file path or open the approval folder, then upload that copy yourself. If Frame.io is connected, confirm the active project and connection. Wait until upload activity ends. If the upload finished but the link failed, choose **Send for review** again on the same version. Check the latest version for a reused link.

### How do I copy a review link that already exists?
Open **Approval → Main video** and find **Shared**. The chain opens the review. The two squares copy the link. A tick confirms you can paste it into a message.

### Why do two versions have the same link?
Frame.io can keep revisions together. Pepper shows the shared link controls beside **Latest**. Open the link to confirm the intended version is visible before sending it.

### Why is there a watermark on my video?
The review copy includes a watermark and timecode for feedback. Check **Publish → Main video** for the clean version. If that preview also has a watermark, check your export before publishing.

### Which version should I send?
Match the preview and version to the edit the client approved. Send a review link for feedback and the clean final for delivery. If uncertain, confirm with the approver first.

### Publishing and thumbnails

### Why is Publish disabled or failing?
Check that the latest clean export is complete and the shared location is available. Wait for any active publish to finish. Use the offered retry after a failure, then refresh and verify **04_FINAL**.

### Can I keep working while Pepper publishes?
Yes. Leave Pepper open and check progress in **Notifications**. Wait for the main video and any selected clips to finish before sharing the delivery.

### Why is the main video published but a clip is missing?
Clips can finish later. Check **Approval → Clips** for progress and confirm the clip was selected. If it was left out, use the clip’s publish action when available.

### What happens to the previous final if I publish again?
Pepper keeps the previous final in the client’s archive. Check the new delivery with **Open FINAL folder** before sending it to anyone.

### Why is the project missing from Thumbnail Generator?
Check that the video is **Published** in Pepper. Sending it for review alone will not add it to the generator. Wait a few minutes, then search by guest and company. If it still does not appear, ask support before creating a duplicate.

### Why is my thumbnail or INFO.txt missing?
**Save project** stores edits. Open the thumbnail preview's **Publish** control, confirm the linked client folder and complete the publish dialog. Check the success message and refresh the folder.

### Which folder should I choose in Link Folder?
Use **Open FINAL folder** in Pepper to check the correct location. Match the production and client in Thumbnail Generator, then choose that client’s **04_FINAL** folder.

### What should I send support if I’m still stuck?
Include the project, client, filename or version, what you clicked and the exact message you saw. A screenshot helps if you can share it without exposing private material.
