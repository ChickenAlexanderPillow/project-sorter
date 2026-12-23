# Pepper User Guide

## Production workflow
<!-- overview -->

Follow a video from recording to delivery. If the client asks for changes, return to the edit and share the revised version for review.

![The whole production, including revisions and approval](docs/production-flow.svg)

> **Tip** Share the review copy for feedback. Once the client approves the edit, publish the clean video and prepare the thumbnail and description.

### The usual Pepper workflow

![The nine steps from opening Pepper to checking the final video](docs/pepper-flow.svg)

Open **Thumbnail Generator** after publishing if the video needs artwork.

## Finding your way
<!-- production -->

Use **Current project** to check the production before adding footage. The example below follows Northline through Design Week. Your client types and folders depend on the workspace.

![Northline in Design Week with the guest name and Sponsored booking visible](docs/screenshots/production.jpg "44,11 91,11 44,42 64,42 88,85")

1. **Current project** switches productions. Search for a client in the field below it.
2. **Import media** opens the project inbox. The **+** beside the search field creates a client.
3. **Video type** shows the format. Hover over a Huddle row or open it to see **Sponsored** or **Paid**.
4. **Status** shows which files are ready. Click the client name to open its workspace.
5. **Open FINAL folder** takes you to a published delivery. Check the file before you share it.

Open **Jobs** in the top bar to see renders across the workspace and audio jobs started on this PC. Both queues are visible with Advanced mode off. The number counts running and waiting jobs. Expand **Completed** to find recent outputs.

Expand an audio job to see its recordings and controls. Render retries require Advanced mode.

> **Tip** Press **F1** from the screen you need help with. Click an image or its top-right icon to enlarge it. Press **Esc** to go back.

## Projects & clients
<!-- projects -->

Open **Current project** at the top of Production. Search by project name and choose the matching show. Check the number as well as the name when several productions cover the same event.

![The tick identifies the open production](docs/screenshots/projects.jpg)

Choose **New Project** if you need a new production. Select the relevant show and follow the prompts.

### Add a client

Search the production list first. If the client is missing, choose **+** beside the search field.

![New client form in the production list](docs/screenshots/client.jpg "45,17 22,52 81,90")

1. Enter the **Company name**. Use **Add person** for the guest and **Add company** for another organisation in the same video.
2. Choose the **Client type** and any session, sponsorship or season options. The type controls which folders and features Pepper creates.
3. Select **Create client**. Check the guest name under the company and the **Video type** before importing. If there are several videos without guest names, use the video number to tell them apart.

> **Tip** If an existing client is missing expected folders, use **Fix client** when offered. It adds missing folders and preserves existing media. Ask the workspace owner if a type is missing.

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

> **Check before moving or removing media** Changing the type after organising moves the client copy and may require relinking in your editor. **Remove** in Import media removes the inbox copy. Your original source stays in place.

## Editing
<!-- files -->

Expand the client and choose **Editing**. Pepper remembers whether you last used **People & Notes** or **Media** for that client on this computer.

### Open a project

Click the filename beside the tabs to open the most recently modified Premiere project. If there is no Premiere file, Pepper shows the most recent editing project. When there are several projects, use the arrow beside the filename to open another one. The list is sorted by modification time. Select the health icon beside a Premiere project to check its linked media.

If there are no projects and the client type supports Premiere, choose **Create project** to copy the configured template into the edit folder. Click the new filename to open it.

### Browse media

Choose **Media**. The Stills and Stock filters appear when those folders contain supported media.

![Video files and the selected recording](docs/screenshots/files.jpg "15,16 19,34 73,78")

1. Choose **Video**, **Audio** or **All**. Use search to narrow a long list.
2. Select the filename and check its group. A proxy and the camera original can have similar names.
3. Play the preview to check picture and sound. Right-click a file and choose **Open file location** to find it on disk.

### Keep edit instructions with the client

![People and shared notes in Editing → People & Notes](docs/screenshots/notes.jpg)

Open **People & Notes** to check the people listed for the video and review shared editing instructions. Use **Add a note** for a specific instruction, such as “Trim the opening pause”. Review any linked timestamps and tick the task when complete. Expand **Completed** to revisit finished notes.

> **Tip** Other editors can see shared client notes. Keep media in its assigned folders so their projects can still find it.

## Studio sessions
<!-- studio -->

Open **Studio** for a supported video-call session. If prompted, connect Restream in **Settings → Integrations**. Other client types may have no Studio tab.

![A linked video-call session in the client workspace](docs/screenshots/studio.jpg "84,44 28,73 89,73")

1. Check existing sessions before choosing **New session**. Enter a title and choose **Create session**, or link an existing studio if offered.
2. Open the numbered session to check the room. Use refresh if a new session has not appeared.
3. Copy the link or choose the envelope, check the recipient or enter a custom address, then choose **Send link**. This sends the invitation directly.

When recordings are available, open the recordings control, choose **Download** for the file you need and select a save location. Import the saved recording into the correct client.

> **Check the session number** The bin starts deletion. Read the confirmation before continuing.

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

![Approval with the latest version selected](docs/screenshots/review.jpg "18,12 93,25 17,92")

1. Expand the client and choose **Approval → Main video**. Choose **Clips** to inspect available short edits.
2. Check **Latest** and the version number. Select an older version to compare edits. When no approvals exist, Approval may display a published final instead.
3. Play the entire approval. Check the opening, ending, sound and review markings. Right-click the player to **Copy timecode** for a change request.

> **Check before sharing** An approval copy being ready means it can be reviewed. Confirm the client's decision separately before publishing.

## Frame.io links
<!-- frameio -->

Go to **Approval → Main video**. Check the client and play the latest version before sharing it. If Pepper asks you to connect Frame.io, open **Settings → Integrations** and check the account and project.

### Send for review

![Use the cloud icon beside Latest to send the video](docs/screenshots/send-review.jpg)

Choose **Send for review**. If Pepper asks you to create a new link, check the client and version, then confirm. Wait for **Shared** to appear.

![The confirmation when a separate link is needed](docs/screenshots/new-link.jpg)

### Open and copy the created link

![The link is ready when Shared appears](docs/screenshots/link-ready.jpg "76,23 91,23")

1. Choose the **chain** to open the review. Play the video and check the version.
2. Choose the **two squares** to copy the link. Paste it into your message to the client.

![A tick confirms the link was copied](docs/screenshots/copied.jpg)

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

If the client has a **Delivery** tab, check the latest version in **Approval**. Once the client approves it, choose **Approve V1** (or the current version number). Pepper opens **Delivery** and prepares missing copy. Each new cut needs approval. Advanced mode can open Delivery early without marking the cut approved. When the transcript is empty and you have editing control, Pepper starts paid OpenAI transcription automatically. The **Transcript** icon shows progress. Select a timestamp to jump to the passage or use the search icon beside Copy.

In **Description**, type around linked names, titles and companies. Select a chip and click **×** to remove that occurrence. The source value stays intact. In Advanced mode, open the braces menu beside Description to update source values or insert a field at the cursor. Use **Add chapter** to add a title and time. Select the clock to edit minutes and seconds. The headline and subtitle form the exported title.

For Product Spotlight, choose **Use frame** in Artwork. Pick a sample from the video or pause the player and capture the current frame.

### Standalone Thumbnail Generator

Once the video is published, open **AI Thumbnail Generator**. Huddle, Exhibitor and Product videos usually appear automatically. Give the generator a few minutes to prepare the transcript.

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

Hover a status icon in Production for its meaning. The number beside it identifies the version. Open **Approval → Main video** for a closer look at an export.

### While the video exports

![Production status icons during export and when a file needs attention](docs/screenshots/active-status.jpg "13,29 13,50 13,72 13,93")

1. **Single ring · Clean export in progress** — the editing software is still writing the video. Let it finish.
2. **Ring with a centre dot · Approval export in progress** — Pepper is preparing the watermarked review copy.
3. **Document with a tick · Export ready** — the clean file is available. Wait for **Approval ready** before sending a review.
4. **Warning triangle · Client issues** — click the triangle to see what needs attention.

![Exporting · The clean video is being made](docs/screenshots/clean-export.jpg)
![Rendering · The review copy is being made](docs/screenshots/approval-export.jpg)

> **Check the version** In both examples, V3 is still in progress. V2 is the latest playable copy. Wait until V3 is ready before checking and sharing the new edit.

### Ready, shared and published

![Production status icons and their available actions](docs/screenshots/status.jpg "7,19 7,33 7,47 7,89")

1. **Play icon · Approval ready** — open Approval and check the version.
2. **Link · Shared** — open the Frame.io link and verify the cut.
3. **Clapperboard · Awaiting export** — finish the edit and export to the client folder.
4. **Tick · Published** — choose the folder icon to check the current delivery.

### Uploading and publishing

![Frame.io upload in Approval](docs/screenshots/uploading.jpg)
![Publishing in Production](docs/screenshots/publishing.jpg)

During a Frame.io upload, wait for **Shared** before copying the link. When publishing, the progress bar replaces the status icon and **Publish** is disabled. Keep Pepper open until the transfer finishes.

### When a warning appears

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

1. **General** controls floating above other windows, showing non-client folders and checking for updates.
2. **Workspace** controls which projects, client types and folders your team sees. Ask the workspace owner about missing options.
3. **Integrations** is where you check connections for review and recording services. Confirm the intended account and project before sharing.

## Frequently Asked Questions
<!-- faq -->

Choose a question to see the answer. You can also search Help for a word such as **card**, **watermark** or **thumbnail**.

### Projects and importing

### Where is my client or destination?
Check **Current project** and refresh. If the client is still missing, ask the workspace owner to check the project before creating another client.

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

### Who can see my edit notes?
Notes are shared with other editors working on the same client. Add a timestamp to make the moment easy to find. Tick the note when done and look under **Completed** to find it again.

### Why can’t I see Studio?
**Studio** appears for supported video-call sessions. Check the client and interview type first. If Studio asks you to connect Restream, open **Settings → Integrations**.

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
Confirm the active project and connection. Wait until upload activity ends. If the upload finished but the link failed, choose **Send for review** again on the same version. Check the latest version for a reused link.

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
